# Measuring results

The engine scores a result (a document's shapes) against the original image
and phase 2's shape-label map, to the targets in the umbrella issue's "How we
know v1 works" (upliftsecurity/logo-rewind#1). The targets and phase 0's
measured baselines are in `experiments/phase-0/FINDINGS.md`, "The targets,
tested". The code is in `packages/engine/src/measure`, and the target values
are its `TARGETS`, `REAL_GEOMETRY`, `STRAIGHT_RUN`, `CIRCLE` and
`POINT_TARGET` constants.
Each can be changed for one call, so a change to the targets is a small
one: `measureOverlay` takes `targets`, and `checkRealGeometry` takes
`limits`, `straightRun` and `circle`. `measureResult` takes `targets` and
`realGeometry`, which holds the other three.

```ts
const report = await measureResult({ result, original, labels, background, rasterizer, tracer });
report.overlay;      // shapes, edges, false edges, colour
report.realGeometry; // straight runs and circles
report.points;       // anchor points, against the baseline when given a tracer
```

`original` is an image layer and `labels` a label layer, both placed in the
result's logo coordinates. `background` is the original's background colour,
or `null` when the original is transparent. `tracer` is VTracer
(`createTracer`, or `loadTracer()` from `@logo-rewind/raster-node` in Node),
for the point baseline; without it the report has none. Each part can also
be run on its own: `measureOverlay`, `checkRealGeometry`, `countPoints`,
`baselinePoints` and `contrastRatio`. The seam measures, `seamsInside` and
`seamsAlongBoundaries`, are separate: they draw the shapes at a given size,
for #6's stacking and for phase 9.

## The frame

Every measurement is made on one pixel grid, the frame. The logo's extent is
the box of the label map's labelled pixels. The frame scales that box so its
longer side is 1024 px and adds a 32 px margin of background.

- **The label contract.** A label map must have at least 1000 pixels across
  the logo's longer side, counted over its labelled pixels. It is put on the
  frame with each frame pixel taking the label covering most of it: shrunk
  when it has 1024 or more, enlarged by at most 2.4% when it has 1000 to
  1023, so no label pixel covers more than 2 frame pixels across. The
  tolerance is there because separating a logo gives its faintest outermost
  pixels (anti-aliasing, the end of a fade) to the background, so a map made
  at 1024 pixels comes out a few short. A coarser map is rejected with a
  `LabelContractError` that says so. Phase 2 makes its maps at 1024 pixels
  across the logo's longer side or finer. Where separating gives so much of
  the logo's faint outskirts to the background that its shapes would span
  fewer than 1000, such as a glow that reaches far, it crops the image again
  to the box its shapes fill, so they span 1024.
- **The original** is placed by its layer's bounds. It is enlarged with the
  Mitchell–Netravali cubic (B = C = 1/3) or shrunk by area averaging, both in
  premultiplied alpha.
- **The result** is drawn by the `Rasterizer` with its viewBox set to the
  frame's area of the logo.
- **Backgrounds.** Both are drawn over the original's background colour. A
  transparent original is measured over white and over black. A colour
  difference counts the worse of the two, and an edge is hard if it is hard
  over either.

## Hard edges

A hard edge is where colour steps from one value to another within a few
pixels. A fade changes slowly and is not a hard edge. Phase 0's detector
(`hardEdges`) blurs the CIELAB image at two scales (Gaussian sigma 1 and 3)
and compares the colour gradients. A pixel is on a hard edge when its fine
gradient is over 2.5 ΔE (CIE76) per pixel and at least 2.0 times its coarse
one.

- Phase 0 used a ratio of 1.5, which let ramps up to about 6 px wide count as
  hard. At 2.0, a clean step measures about 2.5, a 3 px ramp 2.1, and a 4 px
  ramp 1.85, so ramps of 4 px or more are fades. Along the shape boundaries of
  phase 0's three logos, the two settings agree on 99.4 to 99.9% of the edge
  length. The few places where they differ are the lotus keel's upper
  corners, which fade into the background, and band ends on the knot that
  darken into the gap beside the star's hard edge.
- The detector runs at the coarser of the original's own resolution and the
  frame's. An image enlarged onto the frame spreads a sharp step over several
  frame pixels, where it would look like a fade.
- A frame position is on a hard edge when a detected pixel is within 1.5
  detector pixels of it.
- The band's centre line is where the edge is. Each point is placed where
  the colour across the edge is halfway between its two sides: a pixel's
  colour mixes the two by how much of it each covers, so that is the edge's
  exact position. Where the two sides barely differ, the peak of a parabola
  through the gradient is used instead. On an enlarged original this is done
  at its own resolution, where an edge's gradient has a clear peak. On the
  enlarged image it can be a flat plateau. Only chains that span at least 20
  frame px across or down count, which keeps compact clumps of compression
  noise out.

The umbrella leaves out edges where a shape fades into the background, and
edges where shading darkens to the background colour right beside a hard
edge. These are exactly the boundaries the detector finds soft.

## Edge sites and the element raster

An **edge site** is the boundary between two neighbouring pixels (left and
right, or above and below) with different IDs. It sits midway between their
centres. Each site stands for the edge length its local direction gives it,
`1 / (|nx| + |ny|)` px for the boundary's normal `n`. A diagonal staircase
then counts its true length rather than its number of steps, to within 1%.

The result's **element raster** gives each frame pixel to the topmost shape
covering at least half of it. Each shape is drawn alone through the
`Rasterizer` for this. A shape stands for the label in its `labelId`.
Without one, it stands for the label it covers most. A shape painted opaquely
in the background colour (under 2 ΔE2000 from it) counts as background.
Tracers often draw such a backdrop rectangle.

## Overlay match (`measureOverlay`)

- **Shapes.** Each label's IoU against the frame pixels of the result shapes
  standing for it. IoU is judged (at least 0.98) for shapes larger than 2% of
  the logo's labelled area and at least 100 px thick (twice the largest
  distance from a pixel inside to one outside), whether or not their outline
  is hard. Every shape's IoU is reported, with the share of its outline on a
  hard edge for information. A result that merges two shapes into one scores
  low on the shape it absorbed.
- **Edges.** The reference is every hard edge of the original, where the
  original puts it: the detector's centre lines, as phase 0 measured. Edges
  that fade aren't hard, which leaves out the umbrella's two exclusions. Hard
  edges inside shapes count too: centre lines more than 3 edge px (below)
  from every shape boundary, such as the folds of the knot's metallic
  shading, where phase 2 didn't split. Their length and share within 2 px
  are also reported on their own (`insideShapes`).

  The result's edges are its edge sites (any change of shape) plus the hard
  edges its drawing shows away from them, such as a gradient's sharp step,
  from chains spanning at least 20 px. For each reference point, the distance
  to the nearest result edge is taken. Reported: the share of edge length
  within 2 px and within 4 px (targets 99% and 99.5%), the distance 99% is
  within, the largest, and the longest connected stretch beyond 4 px. That
  stretch tells a lost edge from a stray junction.

  Edge distances are in edge px. When the original is enlarged at most 4
  times onto the frame, so its logo is at least 256 px across, an edge px is
  a frame px. When it is enlarged more, an edge px is a px of the frame
  scaled down until the original is enlarged exactly 4 times. The 2 px and
  4 px lines are then half and one of the original's pixels: at 8 times, 4
  and 8 frame px. An original's own pixels can't place an edge more finely.
  Anti-aliasing that measures coverage in quarter pixels, as the tests'
  drawing does across horizontal edges, puts an edge up to an eighth of a
  pixel off. Where two stacked shapes share an outline, the lower one shows
  through the edge pixels. Together they put an edge up to about 0.45 of a
  pixel off, which at 5 times is 2.3 frame px. The distances are measured on
  the frame and scaled down, which is the same as measuring on the smaller
  frame with the result drawn more finely. The report gives the enlargement
  and `edgePx`, the frame px in an edge px. The distance 99% is within and
  the largest are in edge px; lengths are in frame px. An exact redraw of
  two stacked shapes sharing an outline passes both lines at 96 sizes from
  3.9 to 21 times, reading at worst 99.6% within 2 edge px. Measured in
  frame px instead, its worst pixel alignment at 4.93 times reads 82% within
  2 px. Phase 0's originals are enlarged at most 2.6 times.
- **False edges.** These are result edge sites a person can see (hard in the
  drawing) that lie more than 4 edge px from every hard edge of the
  original: its hard shape boundaries and every centre line, so a result may
  draw a fold the original has. Their length, as a share of the reference
  edge length, must be at most 5%. This catches fades chopped into bands.

  Centre lines found on an enlarged original are followed between their
  points, which are as far apart as its pixels. A line also stops a pixel or
  two short of where it meets another edge, so each end is carried on along
  the original's hard-edge band for up to 3 of its pixels. An exact redraw
  of a square with a hard diagonal inside it reads at most 0.34% false edges
  from 3.4 to 13.7 times.
- **Silhouette IoU**: the logo against the background, for information.

## Colour

For each label: CIEDE2000 between the drawing and the original. It is
measured where the original's shape and the result's matching shape overlap,
each shrunk by 2 px (pixels more than 2 px from the outside, as phase 0
measured). An outline error then counts once, in the edge rule, and not again
as colour. Reported per shape: the mean and the 95th percentile (nearest
rank), targets 5 and 10.

An enlarged original blurs every edge over several frame pixels, wider than
the 2 px left out. So for colour the result is drawn at the original's own
pixel size and enlarged onto the frame the same way, and the two are
compared like with like. An exact redraw of a thin ring drawn at 240 px then
reads a 95th percentile under 2.

The colour target judges shapes painted in a solid colour or a simple fade:
the umbrella's rule is that the best 2–3 stop linear, radial or elliptical
fit reaches p95 10 or less. Which labels those are is passed in as
`colorJudgedLabels`, taken from the fixture's manifest. Every shape is judged
when it is left out. Repainting applies the rule itself (see
[DOCUMENT-MODEL.md](DOCUMENT-MODEL.md), "Repainting"): a shape whose closest
fill misses p95 10 is flagged `complex-shading`. A repainted logo's colour is
judged on each shape its manifest marks solid or a simple fade, and on each
shape it leaves undetermined that repainting doesn't flag
(`colorJudgedLabels` in `packages/fixtures/src/repaint.ts`), with any glow
drawn. A shape that fades out under a glow is also judged drawn over white,
against the original lifted off its background: separation's paint samples
drawn over white (`liftedOverWhite`).

A glow is checked as drawn, too (`glowOutlineMatch` and `glowAloneGap`):

- **Its outline.** Followed in points 0.1 px apart, it lies within 0.01 px of
  its shapes' visible parts (the fit's cut shapes), encloses their area to
  within 1 part in 10,000, and is as long as the parts of their outlines no
  two of them share to within 1 part in 1,000: it has no edge where two of
  them meet. This is checked on the outlines, not on pixels: the renderer
  anti-aliases the same edge differently in different paths, by up to 45 in
  255 at an edge pixel.
- **Drawn alone,** with no background, every pixel more than one pixel
  inside its outline shows its gradients' opacity at the pixel's centre to
  within 1 in 255. Each gradient is an element of its own, which the
  renderer draws in steps of 1 in 255, so the opacity is reckoned the same
  way: each gradient's in those steps, laid over the last in those steps.
  Two or three such roundings stray up to 1.4 in 255 from the exact opacity
  with no line anywhere.

A glow has no edge where two shapes meet, but drawn over its shapes it
anti-aliases the logo's outer outline a second time, so the seam check along
shared boundaries (below) counts that as coverage. In the repainted test
logos that check is judged with any glow left out, to stacking's 1.8%, and
with it drawn to 2.0% (`GLOW_BOUNDARY_SEAM` in
`packages/fixtures/src/stack.ts`): a limit that stops the glow's share
growing, not a target (#13).

## Real geometry (`checkRealGeometry`)

The outlines of the label map's shapes, outer and hole, are traced on the
frame.

- **Straight runs** are stretches at least 80 px long that stay within 2 px of
  their best-fit line and bow less than a circle of radius 1,500 px would
  over that length (phase 0's `straightRuns`). A segment draws a run when at
  least half of it lies within 2 px of the run's line, between its ends, or
  when it covers at least half of the run: the search goes greedily from one
  point and can report one straight edge as two runs, and a line drawn along
  the whole edge draws both. The run's segment is the one that draws most of
  it. A run passes when the
  segments drawing it are all straight (lines, or a rectangle's sides), or,
  where the run visibly bows, of any kind; the run's segment alone draws at
  least 90% of it; and no anchor point within 2 px of the line between its
  ends breaks it. Coverage is counted in 1 px bins along the run, each bin a
  sample on the run lies in and those between two neighbouring samples on
  it, as a curve's samples spread further apart where it moves faster. An anchor breaks the run in
  three cases, each a place where the run is drawn in two pieces: it is on
  the outline the run's segment belongs to; the run's segment doesn't draw
  the run on both sides of it, so another shape's outline carries the run
  on; or its own outline carries on along the run on both sides of it.
  Another shape's corner, where that shape's outline turns off the run,
  doesn't break the run when the run's segment draws straight across it
  (`cornersTouching` counts them). A shape whose outline leaves the run and
  comes back, as an arch standing on two feet does, touches it at corners.
  Anchors within 6 px of an end belong to the corner. So does one further
  in where the run's segment ends and the outline turns off the run, when
  the segment on its other side leaves the run's band no nearer it than the
  run's reported end lies: past a corner that turns little, the next side
  stays within the band for some way (about 2 / sin of the turn), and the
  search's run takes it in. The band is taken half a pixel wider there, as
  far as the map's outline can lie off the edge it follows. Past a rounded
  corner that leaves the run along it, the corner's own curve stays within
  the band for some way too (about 2√r for a corner of radius r, and
  further past a squarer one); where the
  drawing turns less than 1° at the anchor, the band is taken half a pixel
  wider again, as such a curve parts from the run's line so slowly that a
  fraction of a pixel across moves where it leaves the band several pixels
  along, and a curve fitted to the outline's pixel steps can lie as far to
  one side of the edge as they do. A piece drawn
  almost in line with the run never leaves the band, and a corner drawn
  short of where the edge turns leaves it too soon, so each still breaks it.
  The run's coverage is counted up to such a corner: past it, the next side
  draws the run's last stretch within its band. Without that, a short run
  meeting a circle or another run at a slight turn could not pass drawn
  exactly: a 127 px run meeting a circle at 7° runs on 18 px past where its
  line crosses the circle, and its own segment covers 0.896 of it.
- **A run that visibly bows** may be drawn by one curve instead of one line,
  with no anchor between its ends either way (#91). It visibly bows when its
  middle stands at least 1 px off the line between its ends
  (`REAL_GEOMETRY.VISIBLE_BOW`): the smallest offset a drawing at the
  frame's 1,024 px shows. Under it, a line strays from the run's outline by
  under 2/3 px, so a line and a curve there look the same. The bow is read
  two ways that must agree (`steadyBow`): over the whole run, and over its
  middle, a tenth of its length left off each end, scaled to the run's
  length as a circle's sagitta scales. The smaller counts, or none where they
  bow opposite ways, so neither a hook where a straight edge rounds into its
  corner (which the whole reads as bow) nor a bump in its middle (which the
  middle reads as bow) counts. No run under about 110 px can bow 1 px, since
  a run bows at most its length squared over 12,000. Where real runs fall:
  on made-up logos, straight edges read at most 0.55 px, but one that runs
  smoothly on into a curve reads 0.97; curves meant as curves read 1.51 to
  2.97 for most runs and 0.53 to 1.19 for a few, such as a horizon's tapered
  tips; on the test logos some runs read just either side of 1 px (0.74 to
  1.12), and the knot's diagonal bands, which look straight, really bow 1.1
  to 3.3 px, so they may be curves.
  A segment lies on a bowed run within 2 px of its line or of its own curve
  (`StraightRun.curve`, the quadratic its outline follows), which a curve
  drawing it follows up to 2 px off the line.
- **Circles** are whole outlines within 2 px of a circle of radius 10 px or
  more that go at least 90% of the way round it (`CIRCLE.MIN_COVERAGE`, the
  same share a circle's drawing must cover). A circle passes when the result
  draws it with arcs only (a circle or round ellipse shape, or a path's
  arcs), at most four per shape, covering at least 90% of it. The line a
  straight run checked with it is drawn by (the segment drawing most of the
  run) doesn't count: where a shape's straight side touches a circle, it
  lies within 2 px of the circle along the stretch they touch, over half its
  length where the side is short, and draws the side, not the circle
  (#149). Coverage is
  counted in one-degree bins, but none shorter than 1 px of the circle
  (`circleBins`): segments are sampled about 1 px apart, so a small circle
  drawn whole fills every bin. An outline fills every bin each step between
  neighbouring points crosses, as outlines along the original's edges are
  sampled more sparsely. A thin strip, under 4 px thick, along part of a
  large circle lies within 2 px of it but goes only part of the way round,
  so it is no circle: its long edges are runs, which bow where its circle is
  large (#91). A thin ring with a small gap, going 90% or more of the way
  round, is still a circle, and stays checked as one. A thin arc going less
  than 90% round whose radius is under 1,500 px is checked by neither rule,
  as a thicker open arc never was.
- **Round parts** (#84): a circle that runs on into another part, such as a
  keyhole's round end into its slot, is no whole outline. A stretch of an
  outline is a round part (`roundParts`) when it lies within 2 px of the
  circle fitted to it, of radius 10 px or more; the outline past each of its
  ends runs on outside the circle, more than 2 px out, so another part is
  attached there; and the circle goes more than half way round, by more than
  2 px at each end. Where the outline turns inside the circle instead (a
  half disc's straight side, a C's outer edge at its cut, a notch), the
  circle is cut and has no round part. A part ends where its circle does,
  not where the outline leaves the 2 px band about the circle. The outline
  runs on along a line: a straight run of the outline carrying on from the
  part; else the stretch past its end within 2 px of one line, where that
  runs on 15 outline points or more (about 15 px, a quarter of the smallest
  circle's round); else, where the outline turns again sooner, as at a thin
  C's cut, the straight stretch where it leaves the circle, up to the corner
  it turns at each way. It follows both the circle and the line for a while
  about where one gives way to the other, as far either side as each leaves
  the other's band, and the circle ends midway along that: at the tangent
  point where the line touches the circle, at the crossing where it crosses
  it. So a stadium's round ends, exactly half way round, and a stroke's
  square end with softly rounded corners are no round parts, a map pin's
  head, 230° round between its tangent sides, is one, and so is a thin C's
  inner edge, 300° round to its short cut. An outline within 2 px of one ellipse has none: an oval, or
  a circle the image draws slightly out of round, is drawn as the image
  draws it, and offered as one exact circle (`suggest/round.ts`). A round
  part passes as a circle does, judged on its own stretch of the circle:
  the segments drawing it are those with at least half of their samples
  within 2 px of the circle along that stretch, and its coverage is counted
  there, 6 px at each end left out, where it joins the next part.
  `CircleCheck.sweep` says how far round a circle goes: 360° for a whole one.

A run or circle two shapes share is listed once. Where two runs overlap,
the longer is kept: a shape's long edge with a short one standing on part
of it is checked whole. Where a circle is seen whole from one shape and as a
round part from another, or as two round parts, the one going further round
is kept.

`checkFeatures` makes the same checks on runs and circles found some other
way. Phase 9 finds them along the original's own hard edges too, so a run or
circle the label map lost is still checked ([EVALUATION.md](EVALUATION.md)).
It also checks a circle other parts cut into arcs (`CutCircle`), such as a
round window's inner edge that its cross cuts into four openings, which the
search here doesn't find: judged as a round part is, on the arcs' stretches
of the circle, 6 px at each end left out, with arcs per shape counted over
the whole circle. The evaluation finds such circles among those its notes
list.

## Seams (`seamsInside`, `seamsAlongBoundaries`)

Shapes that only meet at a shared boundary each anti-alias their own edge,
so about a quarter of the background shows along it: a seam. Stacking
removes it (#6; [DOCUMENT-MODEL.md](DOCUMENT-MODEL.md), "Stacking"). Both
measures draw the shapes with no background at `size` px across the logo's
longer side (`seamView`), and their constants are `SEAMS`. They read only
how covered each pixel is, so each shape whose paint hides what lies under
it is drawn in solid black (`coverageDrawing`); a see-through paint and any
glow are drawn as painted. Skia rounds a gradient's edge pixels differently
on x64 and on ARM64, by enough to move the knot's seams along shared
boundaries at 16 px by 0.15 points. Drawn in solid black, the knot's figures
there were the same on both (#130).

- **Inside the logo** (`seamsInside`): the most background any pixel lying
  wholly inside the logo shows. Inside is the shape-label map shrunk by 2 px
  at the 1024 scale, so no pixel the logo's own outline passes through is
  judged, and covered whole by the shapes drawn as one path, which has no
  edge where two shapes meet: a fit draws sharp a corner the map's pixels
  round, by up to 4 px, and that isn't a seam. For stacked shapes the path
  is the same shapes cut at their shared boundaries (`outline`), which cover
  the same with no continuation's outline inside them for the renderer to
  round. Pixels within 6 px at the 1024 scale of a pixel corner where three
  regions meet are reported apart (`nearJunctions`, `worstNearJunctions`):
  there a continuation stops short of the shared boundary's end, to stay
  clear of the shape above's other edge or of a straight run.
- **Along shared boundaries** (`seamsAlongBoundaries`): at tab sizes few
  pixels lie wholly inside a logo of thin strokes, so the drawing is
  compared with the same drawing made 16 times as large and averaged down,
  where no seam can show. In the pixels the label map's shared boundaries
  pass through (`sharedBoundarySites`), how much more covered the drawing
  is, averaged along every shared boundary and over 256 placements of the
  logo across a pixel (`placement`, a low-discrepancy sequence): negative
  is a line of background, positive a continuation showing. A single
  placement can move the figure by ten points, and a regular grid lines up
  with the renderer's own sub-pixel sampling. The average is signed, so
  closing a gap raises it just as adding darkening does. Each site's own
  average over the placements is also summed by its sign: the gap share
  (`gaps`) and the darkening share (`darkening`), whose difference is the
  average.

The test logos' stacking checks (`packages/fixtures/src/stack.ts`) add one
more: **hidden continuations**. The stacked shapes must match the same
shapes cut at their shared boundaries to within 1 in 255, in every channel
and in alpha, everywhere more than one pixel from a shared boundary
(`continuationsShow`). Each shape's continuations are drawn there as a shape
of their own, directly above its own cut shape and below every shape painted
above it (`fitAndStack`'s `pieces`, at its shape's order + 0.5), and each
stacked shape is checked to cover exactly its cut shape and its
continuations (`sameRegion`): drawn as
one path, the renderer rounds the same edge differently with the
continuations in the path (a lotus edge pixel reads 154 of 255 with them,
178 without, 173 exact), so comparing paths would measure the renderer.
The same comparison at sixteen sizes between 20 and 448 px may differ by up
to 40 in 255 (`TINT`): there a continuation that reaches more than about two
fifths of the way across a thin shape above can share a pixel with that
shape's far edge.

## Points (`countPoints`)

These are anchor points, as phase 0 counted them. A path counts each
subpath's start and each segment's end. A closed subpath whose last segment
returns to its start counts that point once. A circle or ellipse counts 4, a
rectangle 4, and a rounded rectangle 8.

The umbrella's point target compares a result with a plain trace: VTracer
at its defaults on the same shape-label image. `baselinePoints(labels,
background, tracer)` counts it on the image phase 0 set the target against
(`experiments/phase-0/scripts/separate.mjs`): each label *k* in phase 0's
colour for it (`phase0LabelColor`), the background in the original's
background colour, or white for a transparent original, which phase 0
didn't have. The colours matter: VTracer at its defaults joins close colours
and splits paths differently, so on the knot the same separation counts
1,046 points on the colours the trace step uses and 1,333 on phase 0's.

The count is the plain trace's whole drawing of the logo; only the image's
edge is left out. VTracer stacks its shapes: it paints a shape with openings
as a filled outline, with shapes in the background's colour over it for the
openings, and those count like any other shape. It also starts by painting a
canvas over the whole image, in the background's colour or in a shape's.
Over a shape's canvas it paints the backdrop in the background's colour,
with the image's edge outside and the logo's outline inside. So the rule
goes by where an outline runs, not by its colour: an outline whose every
segment lies on one of the image's sides, its points and a curve's controls
all on that side (within float noise, `TRACE.BASELINE_EDGE`), draws the
image's edge and nothing of the logo, and isn't counted. Every other outline
is, even one whose every point is on the image's edge, as when a part runs
across the image from side to side. The owner chose to count the
openings (#137); phase 0 left out every shape within 5 ΔE2000 of the
background, which left them out with the backdrop.

On phase 0's own shape-label images it gives phase 0's baselines exactly on
the lotus and the knot, 677 and 1,275. On the Kansei logo it gives 611,
phase 0's 587 and the openings VTracer paints over two of its letters.
Given a `tracer`, `measureResult` reports the baseline, the result's share
of it, and whether that share is at most 40% (`POINT_TARGET`).

## Contrast ratio (`contrastRatio`)

This is WCAG 2.x's contrast ratio, from 1 to 21. A colour with an opacity
below 1 is composited over the background first, since that is the colour a
person sees.

## Against phase 0

`packages/engine/test/measure-phase0.test.ts` measures phase 0's tracer
results with these tools and checks them against phase 0's numbers in
`experiments/phase-0/results/metrics.json`. It runs when `experiments/phase-0`
is present. Measured on the three tracers and three logos:

- **Edges.** The shares within 2 px and within 4 px are within 0.4 of a
  percentage point of phase 0's, with the same verdicts: Kansei passes both
  lines for all three tracers, and the lotus (its flame's lost top) and the
  knot (its folds) fail. On Kansei, the longest stretch beyond 4 px is 16 to
  18 px, at the tip of the K mark's slit, where FINDINGS found 11 to 12.
- **False edges.** On Kansei the shares are within 1.2 points of phase 0's.
  On the lotus and the knot they are 0.4 to 6.8 points lower (for example
  41.7% against 48.2% for VTracer on the knot). Two things lower them: the
  original's edge length they are divided by is about 4% longer, and result
  edges are taken from the shapes' outlines rather than detected in the
  drawing. Every verdict is the same: all over 5%.
- **Phase 0's separated shapes** ("sketch") are within 0.4 of a point
  everywhere. On Kansei the simplified one reads 98.9% within 2 px against
  phase 0's 99.2%, so that one 2 px verdict turns from a pass into a fail.
  Its misses are in the lettering and at the slit's tip. Phase 0 measured
  distances between whole pixels; these tools measure them between exact
  positions.

The test also checks that the two hard-edge settings agree along each logo's
shape boundaries.
