# Evaluation

The evaluation scores v1 on logos it never saw while it was built, against
every target in the umbrella issue's "How we know v1 works"
(upliftsecurity/logo-rewind#1). Phase 9 (upliftsecurity/logo-rewind#11)
built it and scored a first set of held-out logos; the final check
(upliftsecurity/logo-rewind#100) scored a fresh set after phase 9's fixes,
and final check 2 (upliftsecurity/logo-rewind#143) a second fresh set after
the final check's fixes. The code is `packages/evaluate`; the scores are in
[SCORECARD.md](SCORECARD.md).

## The held-out logos

Three sets of images from the owner's external AI, all PNG on a white
background: two sets of six logos, 1254 × 1254, and a third of five logos
that size and two 1536 × 1024 sheets of five marks each. Each image has
notes on its shapes, paint and lettering,
which the evaluation reads as a manifest in the form `fixtures/logos` uses
(see its [README](../fixtures/logos/README.md)), with one more field,
`circles`: each circle the notes list, by its centre and radius in the
image's pixels. The images, their notes and manifests, and everything made
from them stay outside the repository and are not published. No engine
code or setting changed with a set in view before it was scored, and each
gap a scoring found became an issue of its own, or was added to an open
issue that already covered it.

**The second fresh set**, made for final check 2 and seen by no one building
or fixing v1 before it was scored. Its manifests' points and circles were
placed on the images by final check 2, each circle fitted to the image's
edges, and the owner confirmed its notes.

| Image | What it covers |
|-------|----------------|
| NexaLoop | a ribbon crossing over and under itself, folded petals, a flame with a star cut out of it, a glow, a hairline stem, lettering with two letters linked |
| ThreadMind | a teardrop with a hairline slit, a ring band passing behind it and in front, a glowing star, lettering in two colours |
| SignalForge | folded straight-edged panels, a tall star with a glowing core, a thin orbit that fades out, long straight edges |
| CortexFlow | a flame ribbon with a fold, a ball, a glow, curling wings, lettering with a fade across one word |
| VectorPilot | a tall star of folded faces, an orbit in two arcs, straight-edged chevron wings, a strip that fades into the background |
| The grey sheet | five marks in greys, each a fade from charcoal to light grey, some fading almost to white: interlocking blades, stacked layers, a circle |
| The violet sheet | five marks in navy, blue and violet: flat colours and simple fades, straight edges, a see-through overlap, a circle |

Its gaps are #152 to #161, and more cases of #85, #135 and #136, which
were open already; #159 is a gap in the evaluation's own measure. It is
retired too: the owner chose to fix its gaps with its images in view
(#143).

**The fresh set**, made on 2026-12-05 for the final check and seen by no
one building or fixing v1 before it was scored. Its manifests' points and
circles were placed on the images by the final check: each circle's centre
and radius fitted to the image's edges.

| Logo | What it covers |
|------|----------------|
| Brightwell Bakery | a ring, a thin circle, lettering set on a curve, leaves with sharp points, two solid colours |
| Emberline Candles | a glow, fades, mirror symmetry, straight sides beside the glow |
| Paper Crane Studio | straight edges only, sharp narrow points, four solid colours |
| Kestrel Transit | lettering, a letter over parallel stripes of equal width, long straight edges |
| Greenhouse Labs | an outline of even thickness, a small circle with a cross, many enclosed white panels |
| Tilewise | rounded squares on a larger one, a diagonal fade |

Its gaps are #132 to #138. It is retired, as the first set below is: fixes
for its gaps were made with its logos in view.

**The first set**, made on 2026-12-05 and scored by phase 9:

| Logo | What it covers |
|------|----------------|
| Ridgeline Coffee | lettering, a ring, three colours, white shapes on a white background |
| Daybreak Studio | fades, a glow, mirror symmetry |
| Foxglove Games | mirror symmetry, three solid colours |
| Tidal | lettering, a diagonal fade, white shapes on it |
| Northgate Security | parallel stripes of equal width, a white padlock on a white background |
| Lift Off Labs | an outline of even thickness, a ring, a fade |

Its gaps are #81 to #91. That set is retired: the fixes for its gaps were
made with its logos in view, so it can no longer show how v1 does on logos
it was never shaped by.

The brands in the held-out sets (Ridgeline Coffee, Brightwell Bakery and
the rest) are made up, and their logos were AI-generated for testing. Any
match with a real company is coincidental, and the images aren't published.

## Running it

```sh
node packages/evaluate/scripts/evaluate.ts <held-out folder> <out folder> [--only id,id] [--no-material]
```

The held-out folder holds each `<id>.png` and its manifest in
`manifests/<id>.json`. For each logo the script runs v1, scores the result
and writes the owner's material under `<out>/<id>/`. The scorecard goes to
`<out>/scorecard.md`, and every number to `<out>/<id>/score-v1.json`. Both
folders must be outside the repository; the script refuses otherwise.

## What is scored

**The result** is what v1 makes with no help: the image opened as the app
opens it, then Separate, Trace, Fit and Repaint, each the step the app runs
(`runV1`), with no corrections and no suggestions accepted.

**The measures** are the measuring tools' ([MEASURING.md](MEASURING.md)),
called once per result through `measureResult`: points against the plain
trace, real geometry, shape IoU, the edge rule, false edges and colour. Each
target's verdict:

| Target | Met when |
|--------|----------|
| Points | at most 40% of the plain trace's |
| Real geometry | every straight run and circle real geometry finds on the separation is drawn with real geometry; so is every one found along the original's own edges that the separation lacks; and every circle the notes list is found and drawn with arcs, or, drawn out of round, offered as one exact circle |
| Shapes | every shape judged by IoU reaches 0.98, and no shape the notes list is joined to another or dropped into the background over the IoU bar |
| Edges | 99% of hard-edge length within 2 px, 99.5% within 4 px |
| False edges | at most 5% of the original's edge length |
| Colour | every judged shape's mean ΔE2000 is 5 or less and its 95th percentile 10 or less |

**Rules changed since.** After the first set's scoring, the owner changed
two of #1's real-geometry rules: a straight run that
visibly bows may be drawn as one curve (#91), and a part meant as a circle
that the image draws slightly out of round counts when v1 offers to make it
one exact circle (#84). Those two issues record the decisions. The
evaluation scores both: the first as it uses real geometry's own check, the
second as "The circles the notes list" below sets out. Real geometry also
finds a circle's round part that runs on into another part, such as a
keyhole's round end, and checks it as a circle (#84).

Two measures work from v1's own separation: shapes are judged against its
shape-label map, and real geometry finds its straight runs and circles on
the map's outlines. So that v1 isn't graded only against itself, the
evaluation adds three checks.

- **Separation against the notes** (`checkSeparation`). Each shape the notes
  list should come out as a label of its own: the label under each of its
  points. A shape whose label another noted shape shares is joined; a point
  on background, where the shape isn't the background's colour, is dropped.
  Either fails the shape target when the shape is over the IoU bar (over 2%
  of the logo and at least 100 px thick), measured on the original: its
  pixels grown from its points up to the original's hard edges and the
  background's colour (`shapeOnOriginal`). A shape whose growth runs into the
  image's border or over half of it has no size to tell, and counts as over
  the bar. A smaller shape, or one split in pieces, is reported; the edge
  measures see it. Labels no noted shape lies in are listed.
- **The original's own straight runs and circles** (`edgeFeatures`). The
  hard-edge detector's centre lines on the original, at its own pixels, are
  chained into lines; where lines meet, one that carries straight on into
  another (within 20°) is joined to it, so an edge with another standing on
  it is one line, as the map's outline along it is. Runs, circles and
  circles' round parts are found on these lines by real geometry's own rules
  (`straightRuns`, `outlineCircle`, `roundParts`), circles and round parts
  on lines that close. Each is matched with those real geometry found on the
  map: a run when the two lie within 2 px and 2° of each other and overlap by
  more than half the shorter, a circle or round part when centres and radii
  are within 2 px. Each one the map lacks is checked on the result directly, with real
  geometry's own checks (`checkFeatures`), and fails the target only if the
  result doesn't draw it with real geometry. The map's outlines step from
  pixel to pixel, so a run or circle close to the 2 px line on the original
  can miss it on the map; checking it on the result keeps that from counting
  against v1 when v1 draws it right.
- **The circles the notes list.** Each is matched with the circle found
  nearest it, on the map or along the original's edges, and passes when the
  result draws it with arcs. A found circle may be a noted one when its
  centre and its radius each lie within a sixth of the noted radius and 4 px
  of the noted ones; the nearest pairs, by centre and radius together, are
  matched first, and no found circle stands for two noted ones, so a thin
  ring's two edges each get their own (#138). A circle found on both the map
  and the original counts once, as the map's. A circle whose outline runs on
  into another part, such as a keyhole's round end into its slot, is found
  as a round part. A circle other parts cut into arcs, such as a round
  window's inner edge that its cross cuts into four openings, is found from
  those arcs (`cutCircles`): arcs on two to four outlines, one on each, that
  lie within 2 px of one circle, leaving out 6 px at each end where the
  outline runs on into the part that cuts it, no two overlapping, together
  going more than half way round it. It passes when the result draws them
  with arcs of that circle, judged on the arcs' stretches of it as a round
  part is, at most four arcs to a shape over the whole circle. One arc
  alone, such as a C's outer edge at its gap, is not found this way: real
  geometry counts a circle cut like that as no circle. Nor are more than four
  arcs, which can't be drawn as one circle or four arcs, as #1 asks. Where
  none of these finds it, no outline there lies
  within 2 px of the whole circle, of more than half of it running on into
  another part, or of two to four arcs of it, as when the image draws it out
  of round. It is then met where v1 offers to make its edge one exact circle
  (#84): one of the suggestions v1 offers on its result (`findSuggestions`)
  makes a whole edge, or a ring's two edges, exact circles, and one of those
  circles, not one a matched found circle already is, matches the noted one
  as above, nearest first. Its edges are judged as v1 draws them, the
  suggestion not accepted. The scorecard names each circle met so, with the
  suggestion and how far the edge lies off its circle, and each found cut
  into arcs, with how many. Any other is reported as not found, and is a
  gap; where a circle found there stands for another noted circle, nearer
  it, the scorecard names that one.

**A shape in the background's colour** (under 2 ΔE2000 from it, such as a
white padlock on a white background) counts as background, as the measuring
tools count it: v1 leaves it as an opening in the shapes around it, which
looks the same over the background. Its outline is still a hard edge of the
original that the edge rule checks.

**The shapes the colour target judges** (`colourJudgedLabels`): every
label but those of shapes the notes call complex shading. Whether a shape is
complex shading is never decided by v1's own fit, since that fit is what the
colour target scores: a shape the notes leave undetermined is judged, and so
is a label no noted shape lies in. The scorecard names each of these, and
each label left out, with why.

**A map under the label contract.** The measuring tools need the
shape-label map to have at least 1,000 pixels across the logo
([MEASURING.md](MEASURING.md), "The frame"). Where v1's separation makes a
coarser one, it is measured enlarged pixel for pixel (`measuringLabels`),
each label pixel a block, so its outlines stay where they were but are
placed no more finely than its own pixels. The scorecard says where.
Separation now crops again where its shapes would span fewer (#89), so its
maps meet the contract; the enlargement stays for any map that doesn't.

## What the owner does

#1's small-size target: the small-size check raises no warning the owner
judges real, and the owner finds the logo readable at 16 and 32 px. The
material, `<out>/<id>/small-sizes/index.html`, shows every view the check
makes at 16 and 32 px (1x and 2x, the light and dark tab backgrounds, the
gradient and flat versions), each at its real size, magnified, and magnified
with its warnings outlined, and lists every warning. For each logo the owner
says whether it reads at 16 px and at 32 px, and names any outlined spot
that really looks broken; a warning not named counts as judged not real.
For the final check, the owner judged from a page that opened with each
logo's original, cut to the same square and averaged down to 16 and 32 px,
beside v1's result on the light tab, at real size and enlarged. It asked
whether the owner could tell what the logo is at each size as a picture, the
way a site is recognised from its browser tab, since lettering this small
can't be read in any logo. Below that,
it showed each logo on the light and dark tabs and linked to every view
above. The owner judged the six logos as a whole rather than one by one.

**A sheet of marks**, one image holding several separate marks rather than
one logo, is scored whole, as one image, on every target but small sizes.
There each mark is judged as its own tab icon, on both halves of the
target: the small-size check runs on that mark by itself, and the owner
judges it at 16 and 32 px, cut from v1's result beside the same cut of the
original, and names any outlined spot on it that really looks broken. The
owner decided this on 2026-12-08 (#143).
