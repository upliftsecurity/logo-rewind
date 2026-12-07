# Evaluation

Phase 9 (upliftsecurity/logo-rewind#11) scores v1 on logos it never saw
while it was built, against every target in the umbrella issue's "How we
know v1 works" (upliftsecurity/logo-rewind#1). The code is
`packages/evaluate`; the scores are in [SCORECARD.md](SCORECARD.md).

## The held-out logos

Six logos from the owner's external AI, made on 2026-12-05 and never used
during development before they were scored:

| Logo | What it covers |
|------|----------------|
| Ridgeline Coffee | lettering, a ring, three colours, white shapes on a white background |
| Daybreak Studio | fades, a glow, mirror symmetry |
| Foxglove Games | mirror symmetry, three solid colours |
| Tidal | lettering, a diagonal fade, white shapes on it |
| Northgate Security | parallel stripes of equal width, a white padlock on a white background |
| Lift Off Labs | an outline of even thickness, a ring, a fade |

All are 1254 × 1254 PNG on a white background. Each has notes on its
shapes, paint and lettering, which the evaluation reads as a manifest in the
form `fixtures/logos` uses (see its [README](../fixtures/logos/README.md)),
with one more field, `circles`: each circle the notes list, by its centre
and radius in the image's pixels. The images, their notes and manifests, and
everything made from them stay outside the repository and are not
published. The engine was not tuned on them before they were scored: each
gap the scoring found became an issue of its own (#81 to #91).

That set is now retired. The fixes for its gaps were made with its logos in
view, so it can no longer show how v1 does on logos it was never shaped by.
The final check, #100, scores v1 on a fresh set of six held-out logos, kept
outside the repository and not published either.

The brands in the held-out sets (Ridgeline Coffee, Foxglove Games and the
rest) are made up, and their logos were AI-generated for testing. Any match
with a real company is coincidental, and the images aren't published.

## Running it

```sh
node packages/evaluate/scripts/evaluate.ts <held-out folder> <out folder> [--only id,id] [--other name=folder] [--watermark name=#rrggbb] [--no-material]
```

The held-out folder holds each `<id>.png` and its manifest in
`manifests/<id>.json`. For each logo the script runs v1, scores the result,
writes the owner's material under `<out>/<id>/`, and scores each other
tool's `<folder>/<id>.svg` where there is one. `--watermark` names the
colour of the letters in a tool's test watermark. That tool's measures are
then reported as spoiled, as "Compared with Vectorizer.AI" below sets
out. The scorecard goes to
`<out>/scorecard.md`, and every number to `<out>/<id>/score-<tool>.json`.
Both folders must be outside the repository; the script refuses otherwise.
Scoring another tool's result of thousands of shapes takes a lot of memory,
so the scorecard with Vectorizer.AI was made one logo per run, with `--only`.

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

**Rules changed since.** After the scoring in [SCORECARD.md](SCORECARD.md),
the owner changed two of #1's real-geometry rules: a straight run that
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
- **The circles the notes list.** Each is matched, within a sixth of its
  radius and 4 px, with a circle found on the map, or failing that along the
  original's edges, and passes when the result draws it with arcs. A circle
  whose outline runs on into another part, such as a keyhole's round end
  into its slot, is found as a round part. Where neither finds it, no
  outline there lies within 2 px of the whole circle, or of more than half
  of it running on into another part, as when the image draws it out of
  round. It is then met where v1 offers to make its edge one exact circle
  (#84): one of the suggestions v1 offers on its result (`findSuggestions`)
  makes a whole edge, or a ring's two edges, exact circles, and one of those
  circles matches the noted one as above. Its edges are judged as v1 draws
  them, the suggestion not accepted. The scorecard names each circle met
  so, with the suggestion and how far the edge lies off its circle. Any
  other is reported as not found, and is a gap. Only v1's result is scored
  with v1's offers: another tool's offers none, so on its result such a
  circle is a gap.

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

## Compared with Vectorizer.AI

The owner decided (#11) to score Vectorizer.AI's results beside v1's, from
its free test mode only, whose results carry a watermark. Its SVG for each
logo is placed over the original (`placeResult`) and scored with the same
tools against the same reference: v1's separation and the same plain trace.
A noted circle it draws out of round can't be met by an offer, as v1's can
("The circles the notes list" above). Like the plain trace, its point count leaves out shapes painted within
5 ΔE2000 of the background, such as a backdrop.

The test mode's watermark is rows of "VECTORIZER.AI TEST IMAGE" across the
whole image: on each of the six logos, 956 to 958 letters, all painted
#7f7f7f. They cross every logo, so they spoil every measure:

- **Points**: the letters' own points count, and so do the notches the
  letters cut into the logo's shapes.
- **Real geometry**: a letter crossing a straight run or circle breaks it.
- **Shapes**: the letters cut holes in the logo's shapes and add shapes the
  original lacks.
- **Edges**: where a letter crosses the logo's outline, the letter's edge
  stands in for it.
- **False edges**: the letters' outlines are edges the original lacks.
- **Colour**: the letters' grey sits on the logo's paint.

So the scorecard gives every Vectorizer.AI measure as spoiled, with its
numbers and why, instead of a verdict. The script's `--watermark
vectorizer=#7f7f7f` names the letters' colour. Real geometry is judged
only on the straight runs and circles that no letter comes within 4 px of
(`watermarkEffect`).

A real comparison would need Vectorizer.AI results without the watermark,
which only a paid plan gives. On 2026-12-05 the owner chose not to buy one,
so the real comparison wasn't run.
