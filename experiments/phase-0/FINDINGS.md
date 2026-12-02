# Phase 0 findings

What actually goes wrong when an AI-generated logo is turned into SVG, measured
on the owner's three concepts, and what to build on. Every number here comes
from [results/summary.md](results/summary.md) (generated from
`results/metrics.json` and `results/defects.json`); the pictures are on the
comparison page, [report/index.html](report/index.html). How each step and
measurement works is in [README.md](README.md).

Sizes are in pixels at the measurement scale: the logo's longer side is 1024 px.

## In short

- **The AI drawings' geometry is nearly right already.** Straight edges are
  within 2 px of a true line, arcs within 1.5 px of a circle, stroke widths
  within about 3%. The umbrella's wobble, near-circles and uneven widths are
  real but small on these inputs.
- **The damage comes from the paint and from tracing it.** Fades turn into
  colour bands (half again as much edge as the original), bands erase real
  edges, dark fade ends turn into solid fills, and tracers spend up to 81
  anchor points on a straight line that needs none.
- **Tracers place outlines accurately; the Claude redraw understands the
  design.** Traced edges sit within 2 px of the original's for 95.5 to 99.6%
  of their length. Claude's hand-drawn outlines manage 74 to 87%, and none of
  Kansei's letters reach IoU 0.98. But Claude uses 76 to 128 points per logo
  (10 to 13% of the baseline), names every shape, reads the knot's
  over/under weave, and paints the lotus's glow with gradients (mean ΔE 3.1
  to 3.7 on five of six shapes, where every tracer is at 5.6 or worse).
- **Recommendation for phases 3 and 4: tracer plus fitting, on separated
  shapes.** Trace the shape-label image from phase 2 with VTracer 1.0 (its
  MIT-licensed WebAssembly build), then fit lines, arcs and curves. Keep the
  Claude redraw out of v1, and take its lessons into phase 4b's paint model.
- **Phase 2's split:** hard edges where colour changes within a few pixels,
  shapes seeded away from the background, and fades kept inside shapes. It
  works on Kansei; it needs a matte for fades into the background, a separate
  layer for glows that cross shapes, and a warning where shading decides
  which shape is on top (the knot).
- **Several umbrella targets need adjusting** (see *The targets, tested*): IoU
  ≥ 0.98 can't be met on Kansei's 40 px strokes even by a tracer; "no edge
  more than 4 px off" fails on one ambiguous junction; the colour target
  passes the knot's posterised bands; and VTracer's own settings already
  beat the 60%-fewer-points target.

## What was run

Three inputs, as the owner supplied them:

| Input | What it tests |
|-------|---------------|
| `concept-a-lotus` | Fades and a glow that runs across several shapes, on a near-black background |
| `concept-b-knot` | Metallic shading that decides which band crosses over which |
| `concept-c-kansei` | A mark plus lettering on a light background: flat colours, one simple fade, and the thinnest strokes |

No thin-line or solid-colour logo arrived before measuring started, so the
thin-stroke input is **`concept-c-kansei`**: its lettering's strokes are 38 to
52 px wide at this scale, the thinnest shapes in the set.

Every method starts from the same crop. The tracers trace the quantized image
(lotus and knot in 6 colours, Kansei in 4). The Claude redraw saw the cropped
original. The methods:

| Row | Method |
|-----|--------|
| Quantized | The tracers' shared input, measured as a raster |
| Potrace | Potrace 1.16, once per colour layer, defaults |
| VTracer | VTracer 1.0.0 (official WebAssembly build), defaults |
| ImageTracerJS | ImageTracerJS 1.2.6, defaults, given the quantized palette |
| Sketch | The separated shapes (see *Separating shapes from paint*), traced by VTracer at its defaults and filled with each shape's fitted gradient. VTracer on the shape-label image is the umbrella's point-count baseline |
| Sketch simplified | The same, with VTracer 1.0's seam-free `cutout` mode and `simplify 1.5` |
| Claude draft / final | Claude Opus 5.5 (xhigh) drawing each logo by hand: a draft, then two revision rounds, each comparing its render with the original |

How the Claude redraw worked, from its own notes
([claude-redraw/NOTES.md](claude-redraw/NOTES.md)): it read coordinates by eye
from zoomed crops with a coordinate grid it drew, checked each round with its
outlines laid over the original, sampled colours with an eyedropper, fitted
circles through edge points it had read by hand, and built the knot by
mirroring one hand-drawn quarter with a short script. It never extracted
edges from the image automatically. Two departures from the prompt: the
knot's draft used sampled colours (not looking alone), and after finishing it
removed a `<defs>` wrapper from all six files, renders unchanged. All of it,
helper scripts included, is in `claude-redraw/`. Three logos took about 45
minutes.

## Defects seen

### In the AI drawings themselves

These are what a rebuild has to correct, and how big they are.

- **Straight edges are already straight, to within about 2 px.** The ten
  longest straight runs on each logo (up to 536 px) bow by at most 1.7 px
  from a true line (the knot's long band edge from (1054,367) to (676,747)),
  and wobble around that bow by at most 0.46 px RMS and 2 px at worst. Pixel
  steps alone account for about 0.3 px. The lotus's straight edges bow by 0.1
  to 0.6 px over 208 to 384 px, Kansei's stems by 0.3 px over 380 px.
- **Circles and arcs are close, and consistent.** Kansei's i-dot is round to
  0.63 px RMS (radius 27.9, axis ratio 1.01). The knot's four outer arcs have
  radii 407.6 to 411.3, within 0.5% of each other, and the star's four
  concave sides 108.1 to 110.6. Curved outline stretches fit a circle within
  1.5 px on all three logos.
- **Near-symmetry, not exact.** The lotus mirrors about x = 537 with logo IoU
  0.994; its wings mirror each other within 1.4 px. The knot is not square:
  its four loop centres form a 215 × 154 px rectangle, so a quarter turn
  overlaps only 0.74, and its over/under weave breaks the mirror (0.87).
  Whether that's intended is the owner's call; a rebuild that "fixes"
  symmetry would change the design.
- **Widths are even.** At mid x-height Kansei's vertical stems measure 38 to
  40 px (K, a, n, n, i); the knot's bands 96 to 102 px wherever they're
  measured cleanly.
- **Ambiguous junctions.** Kansei's K arms meet its stem through a soft grey
  bridge a pixel or two wide, so they are one shape or two depending on a
  threshold. The slit in the K mark narrows to the same kind of point. These
  are the places where methods disagree with the reference.
- **Fades into the background.** The lotus flame's dark top fades into the
  background, so 27% of its outline has no edge at all. The knot's shading
  darkens to the background colour beside its crossings, so 14 to 27% of the
  outlines of four of its eight facets vanish.
- **Noise is low.** The backgrounds stay within ΔE 1 of their colour for 95%
  of pixels (mean 0.07 to 0.52), with a few specks up to ΔE 9. Flat shapes
  vary inside by mean ΔE 1.3 to 2.0 (Kansei's letters); no flat redraw can
  score below that.

The wobble, near-circles and uneven widths the umbrella expects are present,
but 2 px or less on these inputs. The large problems come from the paint
(fades, glows, shading) and from the conversion.

### Added by tracing

- **Fades become bands.** Quantized to 6 colours, the lotus and the knot get
  48 to 54% more edge length than the original has: band edges where the
  original fades. On the lotus no shape meets the colour target (worst mean
  ΔE 11.4, p95 20.9). On the knot all eight shapes *pass* it (worst 5.0 /
  8.6) while plainly banded: the colour target can't see banding.
- **Bands erase real edges.** Where two shapes fall into the same band, their
  edge disappears. The lotus flame's lower edge (a 155 to 159 px stretch) and
  the knot's folds (98 px) are missing from every trace. Otherwise traced
  edges are accurate: 95.5 to 99.7% of the original's hard edges are within
  2 px of a traced edge.
- **Points pile up on straight lines and circles.** A straight edge needs no
  anchor points between its ends. Along the longest straight edges, VTracer
  places 8 to 81 points per edge, Potrace 0 to 20, ImageTracerJS 0 to 26.
  Kansei's i-dot, one circle, takes 31 to 49 points in two paths, because
  quantizing its fade split it in two. In total, VTracer on the quantized
  image uses 128 to 212% of the baseline's points, Potrace 65 to 119%,
  ImageTracerJS 81 to 151%.
- **Tracing adds little wobble of its own.** Along those straight edges the
  traced outlines wobble by at most 1.4 px RMS, close to the original's own
  pixel steps. At this size the problem is how many points describe a line,
  not where they are.
- **Seams.** Potrace, traced one colour at a time, leaves hairline gaps where
  colour layers meet: 829 to 4,006 px of background showing through inside
  the logo. VTracer's stacked layers leave 25 to 183 px, ImageTracerJS's 1 px
  outline strokes 185 to 600.
- **Specks.** 0 to 5 paths under 30 px² per logo.
- **Dark fade ends turn solid.** Where a glow or shading darkens towards the
  background, the quantized colour is dark but opaque. Lifted off the
  background, the tracers' lotus flame and the knot's crossings show as dark
  blobs on white, where the original fades out.
- **Merged shapes.** Every tracer draws the Kansei K's stem and arms as one
  path (the soft junction above). VTracer draws the lotus's two wings as one
  path: they touch at the bottom tip and share a band colour.

### In the Claude redraw

- **Outlines are off by 2 to 4 px.** Edges within 2 px: lotus 86.9%, knot
  74.1%, Kansei 78.5%. Within 4 px: 99.4%, 90.0% and 90.8%. The drift is on
  curves: the letters' bowls, the leaf's upper edge, the knot's holes. On the
  thin-stroke input that costs IoU: 0.884 to 0.977 per letter, none at 0.98.
  The knot's star, a plain white shape, scores 0.897.
- **The comparison rounds matter.** From draft to final, the lotus's edges
  within 2 px rose from 58.2% to 86.9% and its extra edges fell from 23.0% to
  0.7%; the knot's rose from 55.0% to 74.1%. A redraw from looking alone is
  not usable; it needs to see its own render.
- **Butted pieces show seams.** The knot is drawn as 26 visible pieces
  (lobes, bands, crossing halves, star, overlays). Where they meet, faint
  hairlines appear: 16.7% extra edge length.
- **Geometry is clean.** 0 to 4 anchor points on each straight edge, the
  i-dot as one `<circle>`, mirrored parts mirrored exactly, every shape named
  (`petal-lower-left`, `letter-e`, `crossing-top-left`).
- **Paint is the best measured on fades.** The lotus uses 11 gradients (8
  radial, 5 of them stretched into ellipses with a transform; 6 fade to
  transparent as overlays). Five of its six shapes reach mean ΔE 3.1 to 3.7;
  the centre, 6.2. The knot uses 16 mostly linear gradients, with 5
  overlays darkening or lightening the band ends, clipped to their lobes.

### At small sizes

- **Gaps close.** Kansei's mark is three shapes separated by 8 to 9 px gaps:
  0.13 px at 16 px and 0.25 to 0.28 px at 32 px, so the mark becomes one
  blob. Its letters are 15 to 20 px apart (0.23 to 0.31 px at 16 px). The
  knot's band ends are 7.9 px apart (0.25 px at 32 px).
- **Strokes thin out.** Kansei's letters are 40 to 50 px thick: 0.63 to 0.78
  px at 16 px and 1.25 to 1.56 px at 32 px. The lettering is unreadable at
  16 px in every method, the original included.
- **The background matters more than the method.** Kansei's dark lettering
  disappears on a dark background; on white, the lotus and knot keep their
  dark shading as visible fills in every trace.
- The small-size notes written in the owner's place, from the comparison
  page's VTracer rows, are in [SMALL-SIZE-NOTES.md](SMALL-SIZE-NOTES.md).

## Separating shapes from paint

**Method.** A hard edge is where colour changes within a few pixels: the
change is about twice as steep at a fine scale (Gaussian sigma 1) as at a
coarse one (sigma 3). A fade looks equally steep at both. Pixels close to the
background colour seed the background; pixels far from it and off any hard
edge seed shapes, one per connected area; anti-aliasing, edges and the faint
ends of fades join the neighbouring seed closest in colour. Each shape's paint
is then fitted as flat, or as a linear or radial gradient with 2 or 3 stops.

**Results.**

| Input | Shapes | What worked | Where it failed |
|-------|--------|-------------|-----------------|
| Kansei | 11 | Every shape and letter, each with a fully hard outline. Nine are flat (mean ΔE 1.3 to 2.0, the noise floor); the leaf and the i-dot are simple 2-stop fades (0.9 and 2.0) | The K's stem and arms split at their soft junction (a threshold call either way) |
| Lotus | 6 | Petals, wings, centre and flame, all hard-edged except the flame's top | The flame's top fades into the background, so where it ends is a threshold. The peach glow runs across the wings, the centre and the flame, and no per-shape gradient can draw it: the wings' best 3-stop radial fit leaves mean ΔE 7.1, p95 14.7 |
| Knot | 8 | The star, and the bands where their edges are hard | Shading decides which band is on top. Under-crossings darken into the background, so bands lose their ends; one band splits at its folds while two different bands join where their shading is continuous. The best 2–3 stop gradient leaves the two largest facets at p95 ΔE 15.7 and 22.3 |

Separating first fixes the tracers' worst defects. Traced from the
shape-label image (the *Sketch* rows), extra edge length drops from about 50%
to between 0.1 and 7.3%, and every shape is one path.

## Recommendations

### Phases 3 and 4: tracer plus fitting

Build on **VTracer 1.0 tracing phase 2's shape-label image, followed by
geometry fitting**, not on a Claude redraw.

- *Why a tracer.* Traced outlines are where the pixels are: 93.8 to 99.2% of
  the original's hard edges within 2 px when traced from the shape-label
  image, against 74 to 87% for the hand redraw. No hand-drawn outline in
  this run met the edge rule, and none of the thin-stroke letters met the
  IoU target.
- *Why VTracer.* It is MIT/Apache licensed (Potrace is GPL), ships an
  official WebAssembly build on npm (`@visioncortex/vtracer`) that runs in
  the browser and in Node, and its 1.0 `cutout` mode gives shapes shared,
  seam-free boundaries. Stacked mode leaves 25 to 183 px of seams; Potrace's
  per-layer traces leave up to 4,006.
- *Why fitting is worth it.* The AI geometry is within 2 px of true lines
  and 1.5 px of true arcs, so replacing traced curves with lines, arcs and
  circles stays inside the 2 px edge rule. It removes the points tracers
  waste: VTracer puts 8 to 81 on a single straight edge, Claude's hand
  drawing 0 to 4.
- *What phase 4 should fit.* Lines (bows up to 1.7 px over 536 px still
  count as straight), circular arcs (radius found by least squares; the
  knot's arcs agree within 0.5%), full circles, and smooth curves for the
  rest. Symmetry is phase 5's: the lotus is mirror-symmetric to 1.4 px; the
  knot is not square.

### Phase 2: splitting shapes from paint

Use the method above as the base. Fixtures for all three inputs are in
`fixtures/separation/`. Add:

1. **A matte for fades into the background.** Treat closeness to the
   background colour as transparency, not as a boundary, so the lotus flame
   fades out instead of ending on an arbitrary line.
2. **A glow layer.** Paint that runs smoothly across shape boundaries (the
   lotus's peach glow) belongs to a separate layer over several shapes, not
   to any one shape. Detect it as the part of the colour that a per-shape fit
   leaves behind and that is continuous across the boundary.
3. **A warning where shading decides the order.** When a shape's outline is
   a hard edge on one side and fades into the background next to another
   shape's hard edge (the knot's crossings), the split can't be trusted. Say
   so, as the umbrella's v1 does for complex effects.
4. **Merge and split by hand** for ambiguous junctions like the K's.
5. From quantization: drop colours that are only the anti-aliased blend
   along an edge, and slivers under about 3 px wide, or every edge grows an
   outline. Both clean-ups are in `scripts/quantize.mjs`.

### Phase 4b: repainting

- **Base paint per shape:** flat, or a linear or radial gradient with 2 to 3
  stops, fitted by least squares in gamma-encoded sRGB, the space SVG
  gradients interpolate in. That is enough for Kansei: mean ΔE 0.9 to 2.0,
  at the noise floor.
- **Overlay layers for glows and shadows:** radial gradients fading to
  transparent, allowed to stretch into ellipses (`gradientTransform`), laid
  over several shapes and clipped to their union. This is how the Claude
  redraw got the lotus to mean ΔE 3.1 to 3.7 on five of six shapes, where the
  best single gradient per shape leaves the wings at 7.1. The umbrella's
  "straight or circular" fades should include elliptical ones.
- **Metallic shading** (the knot) is out of reach for 2 to 3 stop gradients,
  as the umbrella expects: approximate it, and warn.
- **If a Claude redraw supplies its own gradients** (in a later phase), keep
  its structure (which shapes, which overlays, stop count) and refit the stop
  colours and positions to the original's pixels. Score it inside both the
  original's and the redraw's outlines, so outline errors aren't counted
  twice.

### A Claude redraw with the visitor's own key

**Not in v1.** No new phase issue is proposed. On its own it fails the
overlay targets everywhere, it needs a render-and-compare loop with several
calls per logo to get there (about 45 minutes for three logos at xhigh), and
it costs money each time. What it does better than the engine — reading the
over/under weave, drawing hidden parts, painting glows across shapes, naming
shapes — suits a later option: Claude proposes the structure and paint, and
the engine's phase 4 fitting snaps its outlines to the traced edges. That
fits the umbrella's *Later* list, next to built-in generation with your own
key.

## The targets, tested

These are proposals; the owner signs off on any change.

### Overlay targets on the thin-stroke input, concept-c-kansei

| Method | Edges within 2 px (target 99%) | Longest stretch beyond 4 px | Shapes at IoU ≥ 0.98 | Lowest IoU |
|--------|------|------|------|------|
| Potrace | 99.6% | 12 px | 9 / 10 | 0.958 |
| VTracer | 99.3% | 11 px | 8 / 10 | 0.967 |
| ImageTracerJS | 99.6% | 12 px | 6 / 10 | 0.965 |
| Sketch simplified | 99.2% | 21 px | 5 / 10 | 0.967 |
| Claude final | 78.5% | 335 px | 0 / 10 | 0.884 |

- **IoU ≥ 0.98 is too strict for thin shapes.** For a stroke *t* px thick
  whose outline is off by *d* px on each side, IoU is about *t* / (*t* + 2*d*).
  At Kansei's 40 px that allows 0.4 px on average, less than anti-aliasing
  moves an edge. Even the tracers' own input (the quantized raster) gets
  only 0.972 on the i's stem, while 99.7% of its edges are within 2 px. On
  the lotus's 130 to 300 px shapes the same 0.98 allows 1 to 3 px, in line
  with the edge rule.
  *Proposal:* judge IoU only for shapes at least 100 px thick (the largest
  circle that fits inside, at the 1024 scale). Judge thinner shapes by the
  edge rule alone. This defines the umbrella's "smaller or thinner than that".
- **"None more than 4 px off" fails on one junction.** Every tracer meets
  the 99% within 2 px on Kansei, then fails because 11 to 12 px of edge at the
  tip of the K mark's slit is further off (the quantizer closes the slit's
  last few pixels). A lost edge is a real failure (the lotus flame's 155 px);
  a pixel-wide junction is not.
  *Proposal:* at least 99% of edge length within 2 px **and 99.8% within
  4 px**. The tracers pass on Kansei (99.8%) and fail on the lotus (97.6 to
  97.7%), which is the right split.

### Colour targets on the Claude redraw's gradients

| Input | Shapes within mean 5 / p95 10 | Inside both outlines | Notes |
|-------|------|------|------|
| Lotus | 2 / 6 | 2 / 6 | Means 3.1 to 3.7 on five shapes, 6.2 on the centre; p95 8.9 to 12.8, three of them 10.0 to 10.5 |
| Knot | 7 / 8 | 7 / 8 | One of the large facets: 5.0 / 12.5 |
| Kansei | 10 / 11 | 11 / 11 | The leaf fails (p95 22.8) only because part of its outline is more than 4 px off, so background pixels fall inside the measured area. Inside both outlines: 0.9 / 1.9 |

- **Mean ΔE 5 is reachable** with hand-placed 2 to 5 stop gradients and
  overlays: 23 of 25 shape means meet it (the lotus's centre at 6.2, a knot facet at 5.03). **The p95 of 10 is the binding
  limit**, and it mixes two errors: paint, and outline error that puts the
  wrong colour inside the shape.
  *Proposal:* measure colour inside both the original's and the result's
  outline (each eroded by 2 px), so outline errors are judged once, by the
  edge rule.
- **"Simple fade" needs a definition.** The lotus's wings, centre and flame
  are shaded in more than one direction, and no 2 to 3 stop gradient fits
  them within p95 10 even in principle (best fits: 12.3 to 19.9).
  *Proposal:* a shape is solid or a simple fade when its best 2 to 3 stop
  linear, radial or elliptical fit to the original reaches p95 ≤ 10 (phase
  2's separation reports this). Other shapes are complex shading, covered by
  v1's warning. On that definition, the redraw meets the target on both of the
  lotus's simple shapes, 4 of the knot's 5, and, inside both outlines, all 11
  of Kansei's.
- **The colour target can't see banding.** VTracer's 6-colour knot passes
  it on every shape while 48% of its edge length is band edges the original
  doesn't have.
  *Proposal:* add a target: edges in the result more than 4 px from any edge
  of the original total no more than 5% of the original's edge length.
  Tracers on the quantized lotus and knot: 48 to 52%. Separated shapes: 0.1
  to 7.3%. Claude: 0.7% on the lotus, 9.0% on Kansei, 16.7% on the knot,
  where its butted pieces show seams.

### The point target

The umbrella asks for at least 60% fewer points than VTracer at its defaults
on the shape-label image. VTracer 1.0's own `cutout` and `simplify 1.5` on
the same image already use 76 to 88% fewer (115, 149 and 141 points, against
677, 1,275 and 587), keeping 94.8 to 99.2% of edges within 2 px, without any
geometry recognised. The hand redraw uses 87 to 90% fewer.
*Proposal:* keep the point target, and add what it was meant to show: every
straight run of 80 px or more is one segment, with no anchor points between
its ends, and every circle is one circle or four arcs. The phase 0 defect
analysis measures both (`scripts/defects.mjs`).

<!-- FIRST-RUN -->
