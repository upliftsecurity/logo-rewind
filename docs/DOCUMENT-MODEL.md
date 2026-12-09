# The document model

Every phase reads and writes one structure, the `LogoDocument`: the logo's
shapes, how each is painted, which shapes belong together, the raster layers
they were found in, and which version of the logo this is. The types are in
[`packages/engine/src/model/types.ts`](../packages/engine/src/model/types.ts).
This page explains them, the rules a valid document keeps, and how a document
is written to SVG and read back.

## Coordinates

Everything is in **logo coordinates**: pixels of the working image (the
opened image, scaled down if its longer side was over 2048 px), with x to the
right, y down, and the origin at the top left. The document's `width` and
`height` are the size of that space, and its SVG's viewBox is
`0 0 width height`.

Separation crops the document to its logo: from the `separate` step on, logo
coordinates are pixels of the separation frame, the logo with a 32 px margin
around it, scaled so the logo's longer side is 1024 px. The opened image
stays in the document as the `source` layer, placed by its bounds where it
falls in the frame, which records the crop.

Angles are in degrees. A positive rotation turns clockwise on screen, as SVG's
`rotate()` does.

## The document

| Field | What |
|-------|------|
| `version` | The id of this version on the timeline (any non-empty string; see Steps). |
| `width`, `height` | The size of the logo coordinate space. |
| `background` | The original's background colour, or `null` when the original is transparent or the background isn't known yet. |
| `layers` | Raster layers: the working image, shape-label maps, and what separation keeps beside them, such as paint samples and outlines. |
| `gradients` | Shared gradients, which several shapes can use. |
| `shapes` | The logo's shapes. |
| `regions` | Groups of shapes that carry flags, such as lettering. |
| `glows` | Glows drawn over the shapes (see "Glows"). A document with none may leave it out. |
| `accepted` | The suggestions accepted, in id order (see "Accepting suggestions"). A document with none may leave it out. |

Colours (`Color`) are sRGB with integer channels `r`, `g`, `b` from 0 to 255.
Opacity is always kept separately, from 0 (transparent) to 1 (opaque).

## Shapes

A `Shape` has:

- `id`: unique in the document (letters, digits, `_`, `.`, `-`; starting with a
  letter or `_`), so it can be an XML id.
- `order`: painting order, lower further back. Unique within the document;
  any finite number, so a shape can be slotted between two others.
- `geometry`: its outline (below).
- `paint`: how it is painted at full size (below).
- `flat`: a single solid colour used at small sizes.
- `fitted` (optional): the shape's own gradient while it is painted
  otherwise, in its box units as an own gradient's are: what switching the
  shape to its gradient paints it with (see "Painting by hand"). A shape
  painted with its own gradient has none.
- `labelId` (optional): the shape's ID in the shape-label map, linking it to
  the pixels it was found in.

### Geometry

A shape is either a **path** made of typed segments, or a **typed whole
shape**.

| Kind | Fields |
|------|--------|
| `path` | `contours` and a `fillRule` (`nonzero` or `evenodd`). |
| `circle` | `cx`, `cy`, `r`. |
| `ellipse` | `cx`, `cy`, `rx`, `ry`, `rotation` (about its centre). |
| `rect` | `x`, `y`, `width`, `height`, `rotation` (about its centre). |
| `roundedRect` | as `rect`, plus corner radii `rx`, `ry` (at most half the width and height). |

A **contour** is one subpath: a `start` point, a list of `segments`, and
`closed`. A closed contour returns to its start, with a straight line if its
last segment ends elsewhere. Segments are:

| Kind | Fields |
|------|--------|
| `line` | `to` |
| `cubic` | `c1`, `c2` (control points), `to`: a cubic Bézier |
| `arc` | `rx`, `ry`, `rotation`, `largeArc`, `sweep`, `to`: an elliptical arc, as SVG's `A` command |

Arcs keep SVG's endpoint form, so they are written and read back exactly.
`arcToCenter()` gives the centre form (centre, radii, start and sweep angles)
when a phase needs it. There are no quadratic segments: a quadratic read from
SVG becomes the cubic that draws exactly the same curve.

### Paint

`paint` is one of:

- **Solid**: `{ kind: 'solid', color, opacity }`.
- **The shape's own gradient**: `{ kind: 'gradient', gradient }`. Its
  coordinates are in the shape's **box units**: (0, 0) is the top left of the
  shape's bounding box and (1, 1) its bottom right. For a rotated typed shape
  this is the box before rotating, so the gradient turns with the shape. The
  gradient therefore moves and scales with its shape.
- **A shared gradient**: `{ kind: 'shared', gradientId }`, referring to one of
  the document's `gradients`. Shared gradients are placed in logo
  coordinates, so a glow that spans several shapes stays continuous across
  them.

A **gradient** is linear (`x1`, `y1` to `x2`, `y2`) or radial (centre `cx`,
`cy`, radius `r`), with **2 or 3 stops**. Each stop has an `offset` from 0 to
1, a `color` and an `opacity`, so a glow, or a shape, can fade to
transparent. Colour and opacity are each interpolated between the stops on
their own, as the Node rasterizer (Skia) draws SVG gradients. Offsets
never decrease. Beyond the first and last stops the colour holds (SVG's
`pad`).

Any gradient may have a `transform`, an affine matrix `[a, b, c, d, e, f]` as
in SVG's `matrix()`, applied to its coordinates. It is what lets a gradient be
stretched or turned. It also keeps a **circular fade circular on a shape that
isn't square**: box units stretch with the box, and the transform undoes
that. Fitting code finds a fade in logo coordinates (for example a circle of
radius 552.6 px). `ownGradientFromLogoSpace(geometry, gradient)` turns that
into the shape's own gradient: the coordinates stay as fitted and the
transform maps them into the shape's box. `ownGradientToLogoSpace()` goes the
other way.

`flat` is always a solid paint.

## Regions

A `Region` groups shapes and carries `flags`:

| Field | What |
|-------|------|
| `id` | Unique among regions. |
| `flags` | Words such as `lettering` (a line of text; see "Lettering"), `glow`, or `complex-shading` (shading no 2–3 stop gradient draws; see "Repainting"). Later phases may add their own. |
| `shapeIds` | The shapes in the region. |
| `labelIds` | The label IDs in the region, for work done on the label map before there are shapes. |
| `layerIds` | Optional: raster layers that belong to the region. A `glow` region names the glow's own image layer and groups the shapes the glow lies over. |

## Glows

A `Glow` is one colour laid over several shapes, drawn once, directly above
the topmost of them (the one latest in painting order), over their visible
parts as one outline, so it has no edge where two of them meet:

| Field | What |
|-------|------|
| `id` | Unique among shapes, their own gradients' SVG ids, shared gradients and glows: the SVG form gives it as an XML id. |
| `shapeIds` | The shapes it lies over: at least one, each named once. |
| `geometry` | Its outline: any geometry but a turned ellipse or rectangle, as its gradients are placed in logo coordinates. Repainting makes it its shapes' visible parts as one path (see "Repainting"). |
| `gradientIds` | The shared gradients that fill it, at least one. Its outline is drawn once for each, filled with it, in order, so they lie one over another. |

Glows above the same shape are drawn in the order the document lists them.
The flat version (`flatVersion()`) has none, nor any shape's `fitted`
gradient. A document with no glows may
leave `glows` out, and one read from SVG does; `withoutGlows()` gives a
document without its glows, to draw its shapes alone (as silhouettes, say).

## Raster layers

| Kind | Fields |
|------|--------|
| `image` | `image`: straight-alpha RGBA pixels. Optionally `role`, what it holds: `source` (the opened image), `paint` (the logo's own colours with the background taken out, alpha how see-through each shape is) or `glow` (one glow's colour, alpha its strength); later phases may add their own. The working image is the layer with id `source`, with or without a role. |
| `labels` | A shape-label map: `width` × `height` IDs (`Uint16Array`). `0` is background; every other ID is one shape, so IDs run from 1 to 65535. Optionally `paints`: what separation found about each label's shape, and `warnings`: what separation warns about (both below). |
| `edges` | How each shape's outline ends: `width` × `height` values (`Uint8Array`), `0` not on an outline, `1` a hard edge, `2` a fade into the background. Tracing and fitting use it so they don't treat a fade as an edge, and repainting so a shape's gradients fade out nearly to nothing where it fades into the background. |

Every layer has an `id` and `bounds`: the rectangle it covers, in logo
coordinates. A layer's pixels need not match the working image's. A label map
can be finer than the working image, or cover only the logo's area.

A label map that results are measured against must have at least 1000
pixels across the logo's longer side (the label contract in
[MEASURING.md](MEASURING.md)). The measuring tools shrink a map with 1024 or
more and enlarge a smaller one by at most 2.4%.

A separated document holds four layers, and one more per glow, all but
`source` on the frame:

- `source`: the opened image, placed by its bounds.
- `paint-samples` (role `paint`): each shape's own colours with the
  background taken out, and how see-through it is as alpha; background
  pixels are transparent. A shape keeps partial transparency only where it
  fades out into the background (from an opaque image, read from how close
  its colours come to the background's), and its label region runs out there
  to opacity 0.1. An image with transparency keeps its own alpha.
- `shapes`: the shape-label map, with each label's paint and separation's
  warnings.
- `outlines`: an `edges` layer marking each shape's outline pixels hard (within
  2 px of a hard edge) or fade.
- `glow-1`, `glow-2`, ... (role `glow`): one per glow, paint that runs
  smoothly across several shapes. Each pixel is the glow's one colour, and
  its alpha is how strongly the glow lies over the shapes there; pixels off
  those shapes are transparent. The layer covers the box around them. A
  `glow` region with the same id names the layer in `layerIds` and the
  shapes' labels in `labelIds`.

A glow is one colour laid over its shapes at an opacity that varies
smoothly across them: one field over all of them, so it runs on across their
shared edges. The field is one or more elliptical Gaussians laid over one
another. Separation looks for a glow between every two shapes that lie within
3 px of each other, fitting one Gaussian over both with each shape's own paint
under it a plane. The two share a glow when that takes out at least a fifth
of what the planes alone leave, and at least 40% of what a Gaussian over each
shape apart takes out (two shapes with a highlight each are not one glow);
and when it meets the rules every glow meets. Those are: it lies over both
shapes; its colour is far from the background's and from the colours each
shape shows on its own, where the glow is faint and, with the glow taken
out, everywhere, so a shape's own fade toward a lighter colour, or a
see-through shape over another, is not taken for one; and it is a bump, at
most 95% opaque at its strongest, not a stripe longer than its shapes. The
pair that shares a glow most clearly sets its colour, and the glow spreads
to each neighbouring shape that shares it with that colour held. Its layer
is then fitted over all of its shapes, one Gaussian per pair, with every
shape's own colour under it kept a colour a screen can show; the best fit
that meets the same rules is kept, and without one there is no glow.

An image with transparency gives a document with no `background`.

### Label paints

A label map from separation carries one `LabelPaint` per label, describing
the shape the label marks before the shape has an outline:

| Field | What |
|-------|------|
| `labelId` | The label it describes. |
| `flat` | The one flat colour used at small sizes: the median colour of the shape's inside where it is at least 90% opaque (all of its inside when no part is). Under a glow it is the shape's own colour, with the glow taken out, from where the glow is at most 50% opaque. |
| `kind` | `solid` (one colour), `fade` (a 2- or 3-colour straight, circular or oval gradient matches it) or `complex` (none does). |
| `fit` | The kept fit, in logo coordinates: the flat colour for a solid shape, otherwise the gradient that matches best. An oval fade is a radial gradient with a `transform`. |
| `fitMean`, `fitP95` | The CIEDE2000 colour difference between the fit and the original inside the shape, 2 px in from its edge: its mean and 95th percentile. The fit is drawn at the shape's opacity over the background first, so a shape that fades out is judged as it looks. Under a glow, the fit is the shape's own paint and is judged with the glow laid back over it. |

### Separation warnings

A label map from separation carries `warnings`, a list that is empty when
there is nothing to warn about. Each one has a `kind` and `places`: boxes in
logo coordinates that show where.

| Kind | Fields | What |
|------|--------|------|
| `shading-order` | `labelIds`: two labels | Shading decides which shape is on top: the first shape darkens to the background colour toward the second's hard edge, so its own outline vanishes there and the split can't be trusted. `places` are the stretches of its outline where that happens. |
| `texture` | `share`: 0–1 | Texture or photo-like detail over that share of the shapes' insides (more than 4 px in from any outline). `places` is one box around it. |
| `sparkles` | `count` | Small bright points too small to be shapes, around the logo or over it. `places` holds one box per sparkle; those around the logo may lie outside the frame. |

`texture` and `sparkles` are effects v1 doesn't rebuild.

### Corrections

Where separation splits a shape it shouldn't, or joins two that should stay
apart, two steps correct it:

- `merge-shapes`, with params `{ shapes: number[] }`: the shapes become one,
  numbered with the lowest of their numbers.
- `split-shape`, with params `{ shape: number, cut: [x, y][] }`: the shape is
  cut along a line through two or more points, in logo coordinates. The cut
  must divide a connected part of the shape into pieces at least as large as
  the smallest shape separation keeps. The largest piece keeps the shape's
  number, and the others take new ones, after the highest in the map. Pixels
  on the cut, and slivers it cuts off, join the piece next to them closest in
  colour. Parts of the shape the cut doesn't divide (a shape may be in
  several parts, cut apart by another shape) join the nearest piece, so a cut
  can't separate parts that don't touch.

Every other shape keeps its number, so a corrected map may skip some. A
correction changes only the shape-label map and what follows from it. The
shapes it makes get their flat colour, paint kind and fit again, found as
separation finds them: from the opened image cropped as the `source` layer's
bounds record, each pixel at the opacity the paint samples give it, under any
glow at its layer's opacity. In the outlines, the edge between merged shapes
is no longer an outline, and a cut is a hard edge. A shading-order warning
between merged shapes goes, others name the merged shape, and two that come
to name the same shapes in the same order become one. A warning naming a
split shape names, for each of its places, the piece with the most pixels
there. A glow over a merged or split shape lies over what it becomes. The
paint samples, the glow layers and every other shape's paint stay as they
are.

### Tracing

The `trace` step, with params `{}`, turns a separated version's shapes into
rough outlines (phase 3). VTracer 1.0 traces the shape-label map with each
label in a colour of its own, in its `cutout` mode, so two shapes that touch
share one boundary. Each label becomes one shape:

- `id` is `shape-<label>`, `order` the label's number, and `labelId` the
  label.
- `geometry` is a path whose contours are all of the label's pieces,
  including pieces another shape cuts apart, and its holes, filled
  `nonzero`. The map's pixels are placed in logo coordinates by its bounds.
- `paint` is the label's kept fit, a gradient becoming the shape's own
  (`ownGradientFromLogoSpace`), and `flat` its flat colour. Glows stay in
  their layers for repainting to paint back (see "Repainting"), and any
  glows the version had are left out.

Nothing is kept for the background. The shapes replace any the version had,
and its shared gradients; its layers stay as they are, and each region names
the shapes of its labels in `shapeIds`. The step traces separation's label
map, or the first label map when there is none. It stops, saying why, when
there is no label map or no shape in it, when there are more than 32,767
shapes (the colours VTracer keeps apart run out), when tracing loses a shape
(VTracer leaves out specks, patches of about 16 px of the map or less), or
when VTracer draws a colour no shape has, which means it joined shapes.

Shapes that share a boundary show a hairline seam where they meet when
drawn, as each edge is anti-aliased on its own. Phase 4 removes the seams
by stacking.

### Fitting

The `fit` step, with params `{}`, puts exact geometry in place of a traced
version's outlines (phase 4). It fits the label map tracing traced
(separation's, or else the first), not the traced outlines: in the map, a
boundary two shapes share is one line of pixel edges, where tracing smooths
each side of it apart. Sizes here are in the map's pixels.

- **Boundaries.** The map's outlines are split into boundaries, each between
  two regions (two shapes, or a shape and the background), ending where
  three or more regions meet. Each boundary is fitted once, so two shapes
  that touch draw the same curve, and boundaries that meet at a point end
  exactly there. Pieces of a shape, and holes in one, of 16 px or less are
  left out, as tracing leaves them out; a shape's largest piece always stays.
- **Lines and circles.** Every straight run and every whole circle the
  real-geometry check finds ([MEASURING.md](MEASURING.md), "Real geometry")
  is drawn as one line, or as arcs of one circle. So is a whole outline the
  check finds no round part on that lies within 2.5 px of a circle: the
  map's outline steps from pixel to pixel, half a
  pixel either side of the edge, so an edge within the check's 2 px of a
  circle can lie that much further off it on the map, where the check finds
  no circle but a search along the original's own edges does. On such an
  outline that is no circle, a round part within 2.5 px of its circle is
  drawn as arcs of it too where the original image's own hard edges along
  it lie within 2 px of one circle and fill 90% of its way round: without
  them, a stretch of curve meant as no circle, such as a letter stroke's
  slanted end with a rounded corner, can lie that near some circle (#135).
  Where the shapes either
  side of an edge find it as runs of different lengths, the longer is
  placed first and the shorter joins it, as the check lists that run once,
  as the longer. So is every other stretch of an outline that runs from a
  corner and that the check's rule calls straight: the check's search goes
  on from where its last try ended, so it passes over such a stretch where
  a try from the corner runs on into a bend and is then too bowed, and a
  search along the original's own edges can find it there. Each side of a
  corner is read from a few pixels out, past the pixels that round it off,
  and both sides of one corner count. A stretch with
  no corner at either end, such as the middle of a wave's slope between a
  crest and a trough, stays part of its curve. A straight run that passes
  where another shape's corner meets it, or where another shape's point
  touches it, is drawn on each boundary it runs along, and its pieces join
  into one line in its own shape's outline where every junction between
  them lies on that line. So the lines that end at a junction are taken in
  order: a line passing through it first, then a line drawn on several
  boundaries, then the rest. The junction lies where the first of them
  meets the next that crosses it, passing over any within about a degree of
  in line with the first; where none crosses it, or they cross too far from
  the junction for a corner to move there, it lies on the first alone. A
  line drawn on several boundaries can still end off a junction, and keep
  an anchor there, where a line ranked before it meets another line first,
  or crosses it too far away. Where a run
  carries on a few pixels past the corner at which three regions meet, as
  it can past a corner that turns little, those pixels are the next side's,
  so the corner stays sharp. A stretch between
  two corners that a line fits, or a circle fits as closely as the check's
  circles must, is one line or one arc, and a shape's arcs round one of its
  whole circles share that circle's centre (a ring's outer edge round its
  hole). A straight run holds every pixel edge within 2 px of its line, so
  past a rounded corner's end it takes in the corner's pixels until they
  leave it by that much. Where a rounded corner between two lines is drawn
  as curves, each line ends instead where one curve, leaving it along it,
  follows the corner to the other line: where the arc that best fits the
  corner (touching both lines, its pixel edges and those the lines took in)
  touches it, or, on a corner squarer than a circle's, where that curve
  follows the corner closest. Each line is cut back to there, or carried on
  to there where it ends short, so the corner's one curve leaves each line
  along it from a point on the outline: where every pixel edge near the
  corner lies within its tolerance of the lines up to there and of the
  curve between, on an edge against the background or on a boundary all
  round one of the two shapes it parts.
  Elsewhere between two shapes, the shape below carries on under the one
  above from where the boundary's lines end (see Stacking), and from a line
  cut back short of where the measuring tools end its run it would turn off
  the run where they read an anchor point.
- **Curves.** The rest is drawn with the fewest cubic Béziers that stay
  within 1 px of the midpoints of the pixel edges, each leaving where the
  last arrived and in its direction, so they join smoothly. A curve also
  keeps within that and half a pixel of the outline all the way between
  them, and where its end is free to turn it never arrives turned back on
  the outline, so it can't loop past its end. Corners are sharp only where
  the outline turns one. A boundary with no corners that an
  ellipse fits is two elliptical arcs.
- **Points.** The map's pixels round a sharp corner off, and where a point
  narrows below a few pixels they lose its end. So a corner of 170° or less
  goes where its two sides meet, when that lies more than 3 px from it,
  whether the point lies on the background or on another shape. A side
  drawn as a line or an arc is that line or circle; one drawn as curves is
  the longest stretch of its pixel edges, from a few out from the corner,
  that lies within 1 px of one line. A corner under 90° moves only where
  its pixel edges follow both sides until the point is 7 px across or less:
  an end the map keeps, rounded or cut off square wider than that, stays
  where the map ends it, and so does a corner whose curved sides bend into
  it. The corner moves out at most as far as its sides take to part 7 px,
  and 3 px more, up to 60 px and no further than either side was read
  along; and the curves either side leave out the pixel edges that round it
  off. Two corners a few pixel edges apart, where the map cuts a narrow
  point off square, are one point. The way out from the map's end of the
  point to where its sides meet must lie in the region round it, a pixel
  either side, so a corner whose sides meet back along the outline stays
  where its pixels put it. Beside an arc only a corner under 90° moves. A
  wider corner moves only between sides drawn as lines or arcs, when where
  they meet lies within that reach of its outline, not of the pixel where
  it turns most: rounded off, a wide corner turns most some way along from
  where its sides meet. Where its outline passes within 1 px of where they
  meet, and its pixel edges past there follow the other side, it goes there
  whatever the way out: past a corner that turns little, the next side
  stays within a straight run's 2 px of the first side's line for some way,
  and the run along the first side takes those pixels in. Where the map
  loses the narrow points of several shapes meeting at one point, it
  splits that point into junctions a few pixel edges apart: where three or
  more boundaries run into them along lines that pass within 1 px of where
  they meet, no further from each junction than a narrow point between two
  of them can lose, the junctions are that point, each line runs to it,
  and the boundaries between them draw nothing. Where a shape's straight
  side touches another shape's circle, the map gives the two a boundary
  along the stretch where they lie within a pixel or two of each other.
  Where that boundary and its junctions lie within a straight run's 2 px of
  both the side's line and the circle, the side runs on along its line past
  both junctions, and the line touches the circle within 1 px, the
  junctions are the point where they touch, the line moved across onto it,
  and the boundary draws nothing: the side is one line, and the circle is
  drawn whole (#149).
- **Fades.** Where the `outlines` layer marks a fade, the outline may lie
  2 px off, and turns no sharp corner, except where two straight runs meet:
  a curve between them would lie along each for over half its length, which
  the check counts as a curve drawing the run.
- **Whole shapes.** A shape whose one outline is arcs of one circle or one
  ellipse all the way round becomes a `circle` or an `ellipse`. One that
  touches no other shape, and whose outline lies within a straight run's
  2 px of a rectangle or a rounded rectangle, with its sides drawn as four
  lines at right angles, becomes a `rect` or `roundedRect`.

Every shape keeps its `id`, `order`, `labelId`, `flat` colour, `paint` and
any `fitted` gradient; an own or fitted gradient is re-expressed in the new
outline's box (`ownGradientFromLogoSpace` of where it drew), so it draws
where it drew. A
shape with no label, or whose label the map has lost, keeps its geometry.
The lettering is found afresh (see "Lettering"); layers, shared gradients
and other regions stay as they are. The step stops, saying why, when there
is no label map or no traced shape. Its tolerances are `FIT` in
`packages/engine/src/fit/params.ts`.

### Stacking

Fitted shapes are stacked (#6): where two share a boundary, the upper one,
later in painting order, draws it, and the lower one carries on underneath,
as a designer draws it, so no line of background shows between them. The
lower shape's path, nonzero, keeps its fitted outline along straight runs,
with each continuation there an outline of its own, and leaves the shared
boundary elsewhere.

- **Across in one segment, where it fades out either side.** Where every
  stretch of the lower shape's outline that runs under shapes above it
  leaves and meets the background in a fade (boundaries with at least half
  their pixel edges marked a fade), as a glow's behind a candle does, it
  goes across under them in one segment between the two places its fade
  meets them: a curve that carries the fade on smoothly from both ends, a
  third of the way between them, as a designer draws a glow behind a shape,
  or else a straight line. It takes the first whose pixels between it and
  the shared boundary are all shapes above that hide it, and which keeps
  1.5 px from anything else, so it runs along neither the shared boundary
  nor their edges with anything else. Its paint has faded out where it starts
  and ends, so within 2.5 px of them it keeps no margin, and it reaches as
  far as it needs, past 64 px. A hole those shapes fill whole is covered.
  Its outline is then its fade, as fitted, and those segments (#132). Where
  any stretch can't be drawn so, it is stacked as below.
- **Along a straight run** its outline keeps the run's line whole, and each
  continuation is a closed outline of its own: from 3 px inside the shape,
  straight across the run, along the shapes above at its depth, and back.
  Its anchor points lie more than the measuring tools' 2 px from the run,
  except within 6 px of the run's ends, where they read no anchor point.
- **Along its own circle**, where a boundary it shares with a shape above
  is an arc of a circle its outline draws arcs of elsewhere, as where a
  square's short side touches a disc and the map gives the two a boundary
  all along that side, its outline keeps the arc, so the circle stays whole,
  and each continuation is a closed outline of its own, as along a straight
  run but from 5 px inside the shape and only where it reaches 5 px under
  the shapes above, all along: the measuring tools read a circle as drawn
  by any segment with half its length within their 2 px of it, ends and
  all, so its ways in and out cross that band with less than half of theirs
  in it. Such a shape is stacked boundary by boundary, never as one region,
  whose outline would leave the circle under the shapes above (#149).
- **Elsewhere** its outline leaves the shared boundary and runs under the
  shapes above at the continuation's depth, crossing a straight run's line
  straight where one ends there.
- **As one region**, where that takes fewer points, the lower shape is drawn
  as everything it may cover: its own pixels and wherever it may reach under
  the shapes above. So a shape under several others keeps no hole repeating
  their outlines and no specks between them (#82). A hole in it that holds
  only shapes above that hide it is covered whole; a hole where the
  background or a shape it may not go under shows stays, carried on under
  the shapes above round it. Its outline follows its own fitted outline
  where that bounds the region, and under the shapes above runs within 3 px
  inside where it may reach, in curves or in lines, whichever takes fewer
  points, with no anchor point on a straight run, no curve along one and no
  segment along a circle the measuring tools read. Where its outline runs
  past its pixels to a point where lines meet, a corner of those pixels on
  a boundary drawn as that point lies at the nearest place along its
  outline. Where how far it may
  reach steps from pixel to pixel along a curve, lines inside it follow
  every step it bends away from them, and curves follow few. Where it would
  leave or meet its own outline partway along a straight run's line it
  shares with a shape above, with its outline between there and where that
  line ends running only along the line, it leaves or meets it where the
  line ends instead, in one line to the first point off the run, where that
  line stays hidden under the shapes above and puts no anchor point on a
  straight run; otherwise where it would have. Whether it can be drawn as
  one region is judged on its edges where they are drawn, after that move,
  not where they would have left or met the line, which can turn on a
  fraction of a pixel (#115). Two shapes that only touch show the
  background between them, as the renderer smooths each edge on its own.
  It leaves and meets its own outline at an anchor point where it would
  otherwise leave a piece of that outline under a pixel, and two new
  edges that would meet it less than a pixel apart meet each other where
  the second leaves it. Where it can't be drawn so, the shape is carried on
  boundary by boundary as above.
- **How far.** A share of the way across the shapes above toward their edges
  with anything it may not go under (the background, shapes below it, shapes
  whose paint doesn't hide it), chosen for each pair of shapes from 0.35 to
  1 to balance background against the lower shape's colour at 16 and 32 px;
  no further than 64 px at the 1024 scale, a pixel of a 16 px icon; and
  clear of those edges by a pixel's diagonal at 16, 32, 512 and 2048 px,
  wherever it lies more than a pixel at that size from a shared boundary.
  The depth steps from pixel to pixel, and curves held within half a pixel
  of it follow each step, in many more points. So where the share sets the
  depth, with room for a pixel more before the 64 px or the margin would
  stop it, its curves run in a band 2 px wide at the 1024 scale centred on
  that depth, reaching no shallower than 2 px, a pixel at 512 px, or than
  the depth where that is less, so no seam opens inside the logo at that
  size. Where the 64 px or the margin sets the depth, they keep within half
  a pixel of it: a band under it shows more background at 16 px, and one
  past it shows the continuation at 2048 px. Where curves in the band would
  leave the shapes above, they keep within half a pixel of the depth before
  any of it is given up. The share is balanced with the continuation where
  its curves aim, the middle of the band. It carries on
  only under shapes painted above it whose paint is opaque, and where there
  is no room, as where a shape above narrows to a point, there is none. It
  stays wholly under the shapes above, but between those sizes a
  continuation reaching more than about two fifths of the way across a thin
  shape above can tint that shape's far edge pixel with its colour, as a
  designer's own stacked drawing does (#6 decided this on 2026-12-03: the
  depth that keeps tab sizes clear comes first). The test logos' tint stays
  within 40 of 255.
- **Never a hole.** A continuation's outline never crosses itself or turns
  straight back on itself, which in the shape's path would cut a hole in it,
  so each stacked shape covers exactly its cut shape and its continuations.

`fitShapes` and the `fit` step give the stacked shapes. `fitAndStack` also
gives the same shapes cut at their shared boundaries, and the cut shapes
with each shape's continuations drawn as a shape of their own just above it
(`<id>-continuations`), which the stacking checks compare. Its constants are
`STACK` in `packages/engine/src/fit/stack.ts`.

### Lettering

The `fit` step also finds the logo's lettering (#6). v1 fits letters like any
other outline and matches them to no font; the flag tells later phases to
leave them alone, and the app to show that no font was matched. Each shape is
measured by its box: its label's pixels in the map the fit fits, specks left
out, or its outline's bounds when it has no label there.

- **Lines of text.** A line is at least 3 shapes on one baseline: each
  bottom lies within 5% of the line's tallest letter's height of that
  letter's bottom, and that letter is at most twice as tall as the shortest
  (a capital beside an x-height). Taken left to right, each overlaps the one
  before it across at most 30% of the narrower one's width, as kerning does,
  and lies no further from it than the tallest letter's height, a word
  space. Each shape is tried as a line's tallest letter, tallest first.
- **Small parts.** A shape no wider and no taller than half the line's
  tallest letter is part of the line, such as an i's dot, when its centre
  lies within that distance of the line's letters across, and it reaches no
  further than that above their top and ends no more than 5% of that height
  below their lowest bottom.
- **Regions.** Each line becomes a region flagged `lettering` and nothing
  else, `lettering-<n>` with the lowest n no region has, top line first: its
  `shapeIds` in reading order, left to right, and its `labelIds` their
  labels. The fit's lettering replaces the version's: a region flagged
  `lettering` alone goes, and one flagged with other words too keeps them
  without it.

Two steps change the lettering by hand, each with params
`{ shapes: string[] }`, the shapes' ids:

- `flag-lettering` puts each shape in the line it sits on: of the regions
  flagged `lettering` alone that share at least half its height, the one
  whose lowest bottom lies closest to its own. Otherwise it starts a region
  of its own, which shapes after it in the same step may join. A shape
  already flagged stays where it is. A region flagged with other words too
  takes no shapes, as those words would then cover them. Its label reads
  "Flagged shapes 3 and 4 as lettering".
- `unflag-lettering` takes each shape, and its label, out of every region
  flagged `lettering`. A region flagged `lettering` alone that is left with
  no shapes goes. One flagged with other words too keeps them for all its
  shapes, and its other shapes stay lettering in a region of their own. Its
  label reads "Flagged shape 7 as not lettering".

The labels name shapes by their numbers in the shape-label map, or by id
when they have none. Each step stops, saying why, when it is given no
shapes or one the version doesn't have, when every shape it flags is already
lettering, or when none it unflags is. Fitting finds the lettering afresh, so
flagging by hand comes after fitting. The constants are `LETTERING` in
`packages/engine/src/fit/lettering.ts`.

### Repainting

The `repaint` step, with params `{}`, paints each shape again with the paint
it has in the original (#13), and draws each glow separation found over the
shapes it lies over. It runs on a separated, traced version, normally a
fitted one, and changes only the shapes' `paint`, the region flagged
`complex-shading`, and the glows with the shared gradients only they use,
and drops the accepted suggestions' `paint` constraints (see "Accepting
suggestions"), dropping a suggestion left with none. Outlines, order, flat
colours, layers, other gradients, other regions and the other constraints
stay as they are.

- **Where a shape is fitted.** Where it shows: the pixels of its own label
  in separation's map whose centres its outline covers, with no shape
  painted above it there, 2 px in from their edges. A pixel centre on an
  outline counts on one side of it only, so two shapes that share a boundary
  don't both cover it. The original there is the frame separation split,
  rebuilt as corrections rebuild it, and how see-through each pixel is comes
  from the paint samples.
- **Fading out, or shading.** Over an opaque background, a shape whose
  colour runs to the background's may be fading out or darkening in its
  shading, and the original looks the same either way. A shape a
  shading-order warning names is read as shading: it stays opaque, and its
  paint is fitted to the original as it looks, so its colour darkens. A
  shape whose pixel centres a shape painted below it covers too (where that
  shape carries on under it) stays opaque in the same way, so the other
  stays hidden. Every other shape is fitted to its own colour, with the
  background taken out, and to the paint samples' opacity: each stop carries
  an opacity, kept to the nearest 0.01, so the shape fades out over any
  background where it fades out in the original. Where its outline is
  marked a fade beside the background, its gradients run out to the
  outline and their opacity is fitted to none there as well. It ends at a
  few percent, not exactly none, so the shape leaves no hard edge where the
  original fades away. A shape kept to a flat fill has one opacity out to
  its outline. In an image with
  transparency no shape is read as shading: its own alpha says how
  see-through each shape is.
- **The fills tried** are separation's (see "Label paints"): the flat
  colour, and straight, circular and oval gradients with 2 and 3 stops,
  each judged by its CIEDE2000 mean and 95th percentile against the
  original, drawn at its own opacity over the background. A shape whose
  outline fades into the background, with no glow over it, also gets each
  of those gradients with a flat middle: its first stop's colour and
  opacity reach in to the middle, as a glow's pale middle does, before it
  runs straight to the next. Their opacity is fitted to the paint samples',
  and then their colours so that, drawn at that opacity over the
  background, they match the original as it shows. A shape a glow
  lies over is fitted to its own colour with the glow drawn over it (below)
  taken out first, then the background, and judged with the glow drawn back
  over it.
- **The fill kept.** The flat colour, drawn at the shape's mean opacity,
  when it meets the colour target (a mean of 5 or less and a 95th
  percentile of 10 or less) and no gradient lowers the mean from it by 1 or
  more, separation's test for a fade a person can see. Otherwise the
  simplest gradient that meets the target, 2 stops before 3, the lowest
  95th percentile among those as simple; and when none meets it, the
  closest fill, by 95th percentile and then mean. A gradient becomes the
  shape's own (`ownGradientFromLogoSpace`). A shape painted solid keeps, as
  its `fitted` gradient, the gradient it would take were the flat colour
  left out: the simplest that meets the target, or else the closest
  (`chooseGradient()`), so it can be switched to by hand. A shape painted
  with a gradient keeps none.
- **Complex shading.** A shape whose closest fill misses the 95th
  percentile cap keeps that fill and is flagged. Repainting replaces any
  region flagged `complex-shading` with one, `complex-shading`, holding
  every such shape and its label, or with none.

**Glows.** Each region flagged `glow` whose layer separation keeps (see
"Raster layers") becomes a glow over the region's shapes, when any of them
shows on 50 pixels or more.

- **Its outline** is its shapes' visible parts as one: the boundaries the fit
  draws between one of its shapes and anything else (another shape or the
  background), each fitted as for the shapes' own outlines
  (`groupOutlines()`), so it runs exactly along them, with no edge where two
  of them meet. On a version whose outlines aren't the fit's, such as one
  traced and not fitted, it follows the fit's.
- **Its gradients** are circular or oval radial gradients in the glow's
  colour (its layer's), each with three stops: an opacity at the centre, one
  at a middle stop, and 0 at the edge, each kept to the nearest 0.01. They
  are fitted to the colour the glow's layer shows over its shapes, not to the
  layer's opacity alone. Over each shape in its fill from separation (found
  under the layer), the colour with the gradients over it is held to the
  colour with the layer over it, each difference weighed as CIEDE2000 weighs
  it near that colour and the larger ones most, every shape counting alike:
  a little glow on a dark shape shows far more than on a light one. A shape
  that fades out is weighed over white as well, drawn at the paint samples'
  opacity: the gradients don't fade where the shape does, so they must lie
  faint over its faint parts, as the layer does. The first gradient starts
  fitted to the layer's opacity; each further one starts where the layer
  lies furthest above those before it, and is fitted alone, then with them.
- **How many.** One gradient, and one more while its shapes, each fitted
  under the glow as above, can't all meet the colour target, up to three. A
  shape that fades out must meet it over white too, against the original
  lifted off its background (the paint samples drawn over white). The glow
  whose shapes come closest is kept: the fewest missing, then the nearest.
- **Its ids.** The glow takes its region's id, and its shared gradients
  `<glow id>-paint`, `<glow id>-paint-2` and so on, or the first ids after
  them that no shape or gradient has. Repainting replaces the version's
  glows, and the shared gradients only they used.

Its label reads "Repainted 8 shapes", counting the shapes with labels. It
stops, saying why, when the version has no separation or no shapes with
labels, or when separation's layers don't line up with the logo. A shape
that shows on fewer than 50 pixels keeps its paint, too few to fit a
gradient to. The constants are `REPAINT` in
`packages/engine/src/repaint/repaint.ts`, `GLOW_PAINT` in
`packages/engine/src/repaint/glow.ts` and `PAINT` in
`packages/engine/src/separate/paint.ts`.

### Painting by hand

Three steps change a shape's paint by hand, each with the shapes it changes
by id in `shapes`, and drop the accepted `paint` constraints that paint a
shape they change (see "Accepting suggestions"), dropping a suggestion left
with none. They change nothing else: outlines, glows, regions (the
`complex-shading` flag stays), separation's label paints and the other
constraints stay as they are.

| Step | Params | What it does | Its label |
|------|--------|--------------|-----------|
| `paint-solid` | `{ shapes }` | Paints each shape solid in its flat colour, at the flat colour's opacity. A shape painted with its own gradient keeps it as its `fitted` gradient; one painted otherwise keeps any it had. | "Painted shape 3 solid" |
| `paint-gradient` | `{ shapes }` | Paints each shape with its `fitted` gradient, as its own gradient, which leaves it no `fitted` one. | "Painted shapes 3 and 4 with their gradients" |
| `set-flat-color` | `{ shapes, color }`, the colour as `#rrggbb` | Changes each shape's flat colour, keeping its opacity. A shape painted solid is painted in its flat colour, so it takes the new colour too, at its own opacity; a shape painted with a gradient keeps it. | "Set the flat colour of shape 3 to #1a2b3c" |

So switching a shape solid and back gives back the shape it was. Shapes
already as a step would make them are left as they are. A step stops,
saying why, when it names no shape or one the version doesn't have, when
every shape it names is already as it would make it, when a shape it would
switch to its gradient has none (a shape repainting left alone, say), or
when its colour isn't `#rrggbb`. The code is
`packages/engine/src/repaint/by-hand.ts`.

### Accepting suggestions

A suggestion accepted is kept in the document's `accepted` list, in id
order, as the constraints it holds the fitted outlines, or their paint, to:

```ts
{ id: string, label: string, constraints: Constraint[] }
```

`label` says what accepting it did, such as "Made 2 lines vertical". Each
constraint names the pieces of the fit it holds, each by the two regions of
the shape-label map either side of it (their labels, the lower first; 0 is
the background) and a point on it in logo coordinates:
`{ labels: [a, b], at: { x, y } }`. A piece runs between two of the fit's
knots (its corners, the ends of its lines and arcs, and where three regions
meet); a boundary with no knots is one piece. It names the piece of a
boundary between those regions that passes nearest the point, within 3 label
pixels, on the fit as made from the map alone.

| Kind | What it holds |
|------|---------------|
| `direction` | The lines run at `angle`: 0 (horizontal), 45 (down to the right), 90 (vertical) or 135 (down to the left), in degrees, y down. |
| `parallel` | The lines run in one direction. |
| `perpendicular` | The two lines meet at a right angle. |
| `line` | The pieces are one straight line; lines of it that meet are drawn as one. |
| `circle` | The pieces are arcs of one circle; a curve named alone becomes an arc. |
| `ellipse` | The pieces are arcs of one ellipse. |
| `radius` | The arcs and circles have one radius. |
| `centre` | The arcs, circles and ellipses have one centre. |
| `width` | The pieces, in pairs, are the two sides of bands or gaps (the background between two sides, of one shape or two), every pair one width apart. |
| `corner` | Each piece is a rounded corner, made an arc that meets the outline either side without a bend, all of one radius. |
| `on` | The arcs, circles and ellipses have one centre, and it lies on the line, arc or ellipse its one `onto` piece names, or halfway between the two `onto` pieces, the sides of a band or a gap another constraint holds one width apart. |
| `centred` | The `shapes` (labels) move together, as they are, across its `axis` until their centre lies on the centre line of the `onto` shapes' outlines' box: `vertical`, sideways onto a vertical line; `horizontal`, up or down onto a horizontal one. Their centre is the middle of their outlines' box, or, given `pieces`, the one centre of those arcs and circles. |
| `missing-gap` | Shape `front` passes in front of shape `behind` with a gap on one side, the gap its two `pieces` name (its edge on `behind`, then on `front`), and none on the other: a gap is cut on the other side as wide. |
| `mirror` | A symmetry across one `axis`, `vertical` or `horizontal`: its `shapes` (below) mirror each other. |
| `turn` | A symmetry under a half or a quarter turn about one point, `angle` 180 or 90 (clockwise on screen): its `shapes` turn onto each other. |
| `paint` | Paint mirrored (below): the two `shapes` (labels) painted as mirror images across one of `axes`, `vertical` or `horizontal`, or the one painted symmetric across its `axes`, one or both; with `glow: true`, the glow over exactly the `shapes` painted symmetric across one. `was`, kept on accepting: what they were painted with before. |

A width holds every pair at the width the pairs measure on the fit, where
their sides face each other, averaged over all of them, each as long as its
stretch. Two lines are held parallel and two circles concentric that far
apart, exactly. Where a side is drawn as curves, the samples of its stretch
that faces the other side move onto the other side's line, circle or
ellipse carried out by the width, or, where both are curves, onto the line
halfway between them carried out by half the width either way, and the curves
are drawn again through them within 0.02 label pixels: the two sides keep
the width within a tenth of a pixel. A side faces the other where it lies
within a fifth of the width of it (or a pixel) and runs within 30° of its way, and,
right beside a knot at its end, where its way can't be read, wherever it
lies that near. Samples beyond a stretch's ends move as far as its last one
did, less the further they are, over at least five times that distance; the
knots at its ends slide along the boundary that meets it there, or along
the symmetry's line they lie on. A line and a circle, or an ellipse and
anything, can't be one width apart all along, unless one side is drawn as
curves. A side held to an ellipse that is drawn as a line or an arc, and
that no constraint makes one, is drawn as curves from then on and follows
the ellipse. A side held to an ellipse is held all along: wherever it runs
within 30° of the ellipse's way, however far from the width it lay, on the
side of the ellipse most of it lies on, past the end of the stretch it is
paired with where the ellipse runs on (a stretch it faces before one it
faces past its end); and its knots slide up to twice the width.

A rounded corner lies between two straight stretches: the line the outline
passes smoothly into at each end, or, where the corner's own piece runs on
straight to a sharp corner (Kansei's stem, whose top-left curve runs on
along its top), that straight tail, split off as a line of its own. The
lines stay as they are drawn, each through its far end, and the arc's ends
slide along them to where it touches them. The radius is the one that best
fits every corner's samples at once.

An `on` constraint's centre is solved after the line or curve it moves onto:
the arcs and circles sharing it are fitted again with it held on that line
or curve, or on the curve halfway between a band's two sides, half the width
from the side that is a line, an arc or an ellipse.

Centring comes last, once everything else is solved: the shapes move, each
boundary of theirs drawn where solving drew it, shifted, so the rest still
holds. On the shape-label map their pixels move the whole pixels nearest the
move, and what is left of it, within a pixel, follows their outlines as any
solved outline does. Shapes that touch move together, and a centring may
centre shapes on lettering, which stays where it is. Two centrings along one
line can't move the same shape, or one move what the other centres on.

A missing gap is cut into the shape-label map before the boundaries are
fitted, so the two shapes it parts are fitted and stacked as any others.
Where the gap's two sides face each other is the crossing. Across it, the
shape in front is carried on at its own width, measured beside the crossing
from its edge along the gap: the pixels of the shape behind within that
width become the front shape's. Past them, a gap as wide as the one there is
becomes background, and whatever of the front shape is cut off beyond it
goes to the shape behind. The two gaps are then held one width, the shape
behind's edges following the front shape's, so the front shape stays as the
rest of the set leaves it: the orbit's edges stay an ellipse when the set
makes them one. The two shapes then touch only where they did elsewhere.
Away from the gap the logo stays as fitted: a stretch of outline drawn as
curves between the same corners and points over the same pixels as before
the cut is drawn as it was (cutting can join boundaries into one that runs
the other way round, and a curve is fitted from one end), unless the rest of
the set moves it, and the shapes carry on under one another as deep as
they did. Widths, the gap's own included, are measured and held on such a
stretch as it is drawn.

A symmetry names shapes, not pieces: `shapes` lists orbits, each a list of
groups of shape labels, and the symmetry maps each group onto the next in its
orbit, the last onto the first. A mirror's orbit has one group (shapes
symmetric with themselves) or two (mirror images), a half turn's one or two,
a quarter turn's one, two or four. A group of several shapes is what
together is one shape's image: the knot's loop-bottom-left and arm-left,
hook-right's image under its half turn, are one group, `[[[1], [4, 7]]]`.
The line or point is the one the shapes' boundaries best fit, and symmetries
about lines or points within 2 label pixels of each other share one, so the
lotus's four mirrors turn about one vertical line.

The outlines are the fit solved with every constraint at once (the code is
`packages/engine/src/fit/solve.ts`): each constrained line, arc or ellipse
is the one that best fits its pieces' pixels while the constraints hold, all
the pieces of one straight run or circle the real-geometry check finds move
together, and the curves are fitted again between the knots that moved.
Where the outline passes a moved knot smoothly, the curve beyond moves and
turns with the knot there, easing back onto its own pixels over 30 times as
far as the knot moved, so it leaves the knot as it did on the fit, without
a kink. A band's two sides drawn as curves move together there, with the
line or circle they run on from, and then keep their width from each other,
carrying on from the band's straight sides without a step.
Where two solved pieces meet but don't cross (two arcs either side of a
cusp's point, or the two sides of a band at its tip), the knot lies halfway
between them and a straight step joins each to it, so each keeps to its own
line, circle or ellipse exactly. The boundaries a symmetry pairs are drawn
once, in one part of the plane about its line or point, from all their
copies' pixels averaged, and every copy is that drawing mapped: mirror
images point for point. A boundary with no partner keeps its own fit, its
ends joined to the outlines that moved: one between two shapes of a group
(the crease), one along another shape's straight run, the edge of a shape
outside the symmetry painted over one in it, and a stretch whose copy lies
further than 24 label pixels away or meets other shapes, as where the knot's
bands' ends darken into the background and were separated differently on
each half. Where a copy is cut off by another shape's line, as the eye's end
on the K's, the drawing is cut there too, and its point on the mirror's line
slides along it as far as the cut needs. The other constraints hold on the
drawing, so on every copy. So the outlines depend only on the set:
accepting A, B and C and then reverting B gives what accepting A and C
gives. With none accepted they are the fit's own. A whole shape solving
moved stays a `rect` or `roundedRect` only where its solved outline lies on
one; otherwise it becomes a path, so every constraint still holds. The
lettering doesn't change: its outlines, stacked and cut, stay exactly as
they are. Whether the set would change them is judged on the outlines
solving draws with the document's own set and with the set, so a version
fitted by another JavaScript engine, whose outlines differ from this one's
in their last digits, takes suggestions as one fitted here does (#75). A
letter's stacked outline differs from its cut one only under the shapes it
carries on under, out of sight, and how far it carries on scales with the
logo's size, so a set that moves the logo's outer edge, even on a shape
nowhere near the letter or on a far edge of the shape it carries on under,
draws that part again. The part the document has is kept while the
letter's cut outline stays as it is and every pixel of the label map, as
the solved outlines draw it, within 2 px of that part is as it was or lies
under a shape above the letter that hides it: the part stays hidden (#80).
A set that would show it is refused. The
shapes are stacked
again, on the label map as the solved outlines draw it: the fitted map, with
the pixels whose centres the solved outlines give to another shape than the
fitted outlines do drawn afresh, each the solved outlines' shape. So is a
pixel the fit's tolerance gave a shape that neither the fitted nor the
solved outlines give its centre, where it lies within 2 label pixels of one
drawn afresh, or where no pixel beside it (left, right, above or below) has
its shape in the solved drawing: left as it was, it would stay behind as a
notch or a sliver inside the other shape. A shape still hides what lies
under it where the paint tracing gave it did, as when it was fitted.

Paint follows the outlines and changes no other way but by a `paint`
constraint. A shape's own gradient, and the gradient it keeps while painted
solid, move and stretch with the box of its visible outline (its cut outline,
before stacking); a shared gradient with the box of the visible outlines of
the shapes and glows it paints. A glow's outline is its shapes' visible parts
again, drawn from the solved boundaries. The painting order, regions and
layers stay as they are, and the flat colours but a `paint` constraint's.

A `paint` constraint holds paint, not outlines, so it is solved with no
other and conflicts with none but another `paint` constraint on one of its
shapes or its glow. It mirrors paint in the units of the boxes paint follows
(0,0 a box's top left, 1,1 its bottom right): a mirror there is the mirror
across a box's middle line, mapping one shape's box onto the other's, so
paint stays mirrored whatever else is accepted, and where the outlines are
mirror images it is mirrored across their own line. A gradient is averaged
with its mirror image: at points over the shapes, every second pixel of
theirs on the shape-label map, the colour and opacity of the two are
averaged, and a gradient with as many stops as the two have at most is
fitted to the averages along the geometry of either, the closer fit
(separation's stop fit, its middle stop also tried where theirs lie, and its
ends where theirs are, padded beyond). Made symmetric, a shape's own gradient
is fitted along its own geometry made symmetric: a radial one centred on the
line and squashed only along it, a linear one run along it. Two shapes
painted solid take the average of their colours, each channel to the
nearest whole value; two shapes take one flat colour, the average of
theirs, and a shape on its own keeps its own. A glow's gradients are paired
with their mirror images, each with the one whose image's middle lies
nearest its own or with itself, and each pair is averaged as two shapes'
gradients are. Accepting a `paint` constraint keeps in `was` what its shapes
or glow were painted with before, in the same units: each shape's paint
(solid, or its own gradient) and flat colour, in `shapes`' order, or the
glow's gradients, in its order. Solving paints from `was`, so the result
depends only on the set, and reverting restores it. Two shapes are painted
as mirror images only when both are painted solid or with gradients of their
own, never with a gradient other shapes share. Painting a shape by hand drops
the `paint` constraints that paint it, and repainting drops them all: they no
longer hold the paint, which stays as it is. A suggestion left with no
constraints goes too.

| Step | Params | What it does | Its label |
|------|--------|--------------|-----------|
| `accept-suggestion` | `{ suggestion }`, an accepted suggestion as above; a `paint` constraint's `was` is left out, or ignored | Solves the outlines with the accepted set and it. | Its `label`: "Made 2 lines vertical" |
| `revert-suggestion` | `{ id, label }`, the suggestion's id and label | Solves the outlines with the accepted set without it. | "Reverted “Made 2 lines vertical”" |

A step stops, saying why, when the version has no fitted shapes, when the
suggestion is accepted already or, to revert, isn't; when a piece a
constraint names isn't on the fit; when it names a shape flagged
`lettering`, or solving would change one, as where a solved line ends at a
letter's corner; when the constraints can't hold together (a line held to two
directions, lines both parallel and at a right angle, a stretch both a
line and an arc, a radius for a line, or a stretch drawn as curves held to
anything but being a line, an arc or an ellipse); when a width's sides
don't face each other, or can't be one width apart all along; when a
rounded corner is a whole closed outline, is held to anything else, has
no straight stretch at an end, or lies between stretches that don't turn or
are too short for one radius;
when a centre moves onto a band's middle that no width holds with a side
that is a line, an arc or an ellipse; when a centring moves lettering, or a
shape without one it touches, or names arcs with no one centre; when a
missing gap's shapes don't cross as it says, or the front shape has no
width of its own beside the crossing; when symmetries take a
shape to two places, or with different shapes, or leave behind a shape
touching one they take, or would take a shape's end off the line it ends
on; when two `paint` constraints paint one shape or one glow, or one paints
a shape the version doesn't have, a shape painted with a shared gradient, or
a glow the version doesn't have over exactly its shapes; when solving would
move one end of an arc past its other end round the
circle or ellipse it keeps to, as holding the orbit's outer edge to one
ellipse right round into its upper-right ring would; and when solving would
make two shapes touch that didn't: drawn into a label map at pixel centres,
a pixel of one beside one of the other, or inside both. Fitting or tracing
again drops the accepted set. The code is
`packages/engine/src/suggest/accept.ts`.

## Steps and versions

Every document is one **version**, named by its `version` id. A **step**
records how one version was made from another:

```ts
{ kind: string, params: JSON, input: VersionId | null, output: VersionId }
```

`params` must be plain JSON, so a timeline can be saved and loaded. A step
whose `input` is `null` starts a timeline: its kind is `open`, the opening of
an image, which nothing runs again. A `StepRegistry` holds the code for each
step kind:

- `apply(kind, params, input, outputVersion)` runs a step and returns the
  step and the new document.
- `label(kind, params, output)` gives the line the timeline shows for a step
  that has run (below).
- `replay(step, input)` runs a recorded step again on its input version.

### What a step kind must do

Every phase's steps follow these rules, so the timeline can keep every
version:

- **Leave its input alone.** `run(input, params)` returns a new document and
  changes nothing in `input`. It is synchronous.
- **Reuse the pixels it keeps.** A layer whose pixels the step doesn't change
  keeps the same typed array (it may still get new bounds, as `source` does
  in separation). Pixels it changes go in a new array; an array is never
  edited once a version holds it. The timeline tells arrays apart by
  identity, so one kept array is stored once for every version that keeps
  it, and a copied one is stored again.
- **Keep the `source` layer.** Every version keeps the opened image as the
  `source` layer, and its bounds place that image in the version's logo
  coordinates. That is how versions whose coordinates differ, such as before
  and after separation crops the logo, are lined up to compare.
- **Hold plain data.** Apart from typed arrays, a document holds only plain
  objects, arrays, strings, numbers, booleans, `null` and `undefined`.
- **Optionally, label itself.** A kind's `label(params, output)` gives a
  short line such as "Merged shapes 3 and 4" or "Separated into 11 shapes",
  made once the step has run so it can use the version made. A kind without
  one is shown by its name: `merge-shapes` as "Merge shapes".

The timeline gives each version its id, and a step's own `version` is
replaced. A step that throws, or makes a document `validateDocument()`
rejects or that holds more than plain data, adds no version: its error's
message is shown to the user as it is.

### The timeline

A `Timeline` keeps every version of one opened image as a tree. Opening the
image makes the first version; `apply(kind, params)` runs a step on the
current version and makes the result current. Running a step on a version
that already has later ones starts a branch, and the later ones stay on
theirs. `goTo(version)` makes any version current; `back()` goes to the
version the current one was made from, and `forward()` to the child last
current under it (or its newest).

Every version is **stored whole**: going back loads it, and never runs a
step again, so a step doesn't have to give the same result twice. A version
is stored as its plain data, with each typed array replaced by a reference
(`{ $pixels: id }`), and the arrays are stored apart, once per timeline. A
`TimelineStore` keeps them: `MemoryStore` in memory, or the app's IndexedDB
store. A store saves a version, the arrays it adds and the timeline's record
all at once, and refuses a version whose parent or arrays it doesn't hold.

Saving happens behind the steps: a step's version is current, and can be
shown, as soon as the step has run, and the saves follow one at a time in
the order they were asked for. `saved()` resolves once every save asked for
so far is done.

If the store refuses a save (the disk is full, say), the step still
succeeds, and the timeline stops saving: that version and every later one
stay in memory only, and `notSaving` holds the store's error. What was saved
before stays, so a reload comes back at the last version saved:
`savedCurrent` names it, and is null when the store refused the first
version, so nothing of the timeline was kept.

A `CappedStore` wraps a store with a size cap. Before each save it counts the
most the save can add; over the cap, it removes whole timelines, the least
recently used first. It claims each one first through its caller, which
refuses the claim for a timeline that is open and keeps anyone from opening
one while it is claimed, and holds the claims until the timelines are gone.
It refuses the save with a `HistoryCapError`, removing nothing, if the
timeline would be over the cap by itself or only open ones could make room. `touch()` saves a timeline's
record with the time now, so a reopened timeline counts as just used.

`versionPicture(document)` says what a version shows: its shapes if it has
any, as SVG, its flat version as SVG too (`flatVersion()`), and how many,
with each shape's outline (path data in logo coordinates, its rotation
applied, its fill rule and box), back to front, so a viewer can tell which
shape is under a point; with each shape's flat colour, how it is painted
(solid in its flat colour, with a gradient of its own, or otherwise) and
whether it has a gradient of its own to be painted with by hand; and the
shapes of each region flagged `lettering`, and those of the regions flagged
`complex-shading`; otherwise its shape-label map, each label in its flat colour and the
background in the document's background colour, with the map's numbers and
warnings so a viewer can tell the shapes apart and show where it warns;
otherwise the opened image.
`sourcePlacement(document)` is the matrix from the version's logo
coordinates to the opened image's pixels.

## Validity

`validateDocument()` lists every broken rule, and `documentToSvg()` refuses a
document that has any:

- `version` non-empty; `width`, `height` positive; colours with integer
  channels 0–255; opacities 0–1; every number finite.
- Shape ids, shared gradient ids and glow ids unique together, and each
  shape's own gradient's SVG id (`<shape id>-paint`) unique too. Shape orders
  unique.
  Region and layer ids unique among themselves.
- Positive radii and sizes; corner radii at most half the width and height;
  arc radii positive; an arc ends away from its start point (SVG draws
  nothing for one that doesn't); a path has at least one contour.
- Gradients with 2 or 3 stops, offsets 0–1 and never decreasing, a positive
  radial radius, and a transform that can be inverted.
- A shape with its own gradient has a bounding box of positive width and
  height; a shared paint names an existing shared gradient.
- A shape's `fitted` gradient is valid, as above, on a shape not painted
  with its own gradient, whose bounding box has positive width and height;
  it claims `<shape id>-paint`, as an own gradient does.
- A glow lies over at least one shape, each existing and named once; is
  filled with at least one shared gradient, each existing; and has a valid
  outline that isn't a turned ellipse or rectangle.
- Label IDs from 1 to 65535; regions name existing shapes and layers; raster
  data has the length its size says; edges values are 0, 1 or 2; an image
  role is one word.
- Separation warnings: a known `kind`; a shading-order warning names two
  different labels; a texture share is 0–1; a sparkle count is a positive
  integer; every place has a finite position and positive size.
- Accepted suggestions: in id order, each id once and matching the id
  pattern; a non-empty `label`; at least one constraint, each of a known
  kind with at least one piece (a `perpendicular` exactly two, a `width` an
  even number), and only a `direction` with an `angle`, one of 0, 45, 90 or
  135; each piece's labels two integers 0–65535, the lower first, and its
  point finite. An `on` constraint has one or two `onto` pieces, and no other
  kind has `onto` but a centring. A `centred` constraint has an `axis`,
  `vertical` or `horizontal`, at least one label 1–65535 in `shapes` and in
  `onto`, no label twice, and its `pieces`, if any, as above. A `missing-gap`
  names two different shapes, `front` and `behind`, and two pieces: an edge
  between the background and `behind`, then one between the background and
  `front`. A symmetry
  has no pieces: a `mirror` an `axis`, `vertical` or `horizontal`, a `turn`
  an `angle`, 90 or 180, and at least one orbit, each of as many groups as
  it allows, each group at least one label 1–65535, no label twice. A
  `paint` constraint has no pieces: one or two `axes`, each `vertical` or
  `horizontal` once; at least one label 1–65535 in `shapes`, no label twice,
  at most two but a glow's; one axis for two shapes or a glow; `glow` true or
  left out; and a `was`, if any, of a valid gradient for each of a glow's,
  or of a valid flat colour and a solid paint or own gradient for each shape.
- Label paints: one per label at most, a `flat` and a solid or gradient `fit`
  that are valid paints, a known `kind`, a solid shape's `fit` the same as its
  `flat`, and fit differences that are finite and not negative.

## SVG form

`documentToSvg()` writes a document as SVG, and `svgToDocument()` reads it
back. For a document written this way, model → SVG → model gives back exactly
the same document (shapes come back sorted by `order`). Numbers are written
with every digit they need to read back as the same number; rounding for
export is phase 8's job.

The file is ordinary SVG that any viewer draws:

| Model | SVG |
|-------|-----|
| Document | `<svg viewBox="0 0 width height" width height>` |
| Path | `<path d fill-rule>`, with absolute `M`, `L`, `C`, `A`, `Z` commands |
| Circle, ellipse | `<circle>`, `<ellipse>` |
| Rectangle, rounded rectangle | `<rect>`, with `rx` and `ry` when rounded |
| Rotation | `transform="rotate(angle cx cy)"` about the shape's centre |
| Solid paint | `fill="#rrggbb"`, plus `fill-opacity` when not 1 |
| Own gradient | `fill="url(#<shape id>-paint)"`, a gradient in `<defs>` with `gradientUnits="objectBoundingBox"` |
| Fitted gradient | The gradient the shape's own would be, `<shape id>-paint` in `<defs>`, which the shape's fill doesn't use |
| Shared gradient | `fill="url(#<gradient id>)"`, a gradient in `<defs>` with `gradientUnits="userSpaceOnUse"` |
| Shared gradient on a turned ellipse or rectangle | `fill="url(#<shape id>-paint)"`: a copy of the shared gradient, turned back by the shape's rotation (below) |
| Gradient transform | `gradientTransform="matrix(a b c d e f)"` |
| Stop | `<stop offset stop-color stop-opacity>` |
| Glow | `<g id>` directly after the topmost shape it lies over, holding its outline once for each of its gradients, in order, each with `fill="url(#<gradient id>)"` |

Shapes are written in painting order. What only Logo Rewind needs is in the
namespace `urn:logo-rewind:document:1` (prefix `lr:`), which viewers ignore:

| Where | What |
|-------|------|
| `<svg>` | `lr:format` (the SVG form's version, `1`), `lr:version`, `lr:background` |
| Each shape | `lr:order`, `lr:flat` (+ `lr:flat-opacity` when not 1), `lr:label` |
| Each glow's `<g>` | `lr:glow`: the shapes it lies over, space-separated |
| Own and fitted gradients | `lr:owner`: the shape it belongs to |
| Copies of shared gradients | `lr:owner`: the turned shape it belongs to; `lr:shared`: the shared gradient it copies |
| `<metadata>` → `<lr:layers>` | One `<lr:layer>` per raster layer: `lr:id`, `kind`, bounds (`x`, `y`, `width`, `height`), `pixel-width`, `pixel-height`, an image's `role` when it has one, and the pixels as a PNG data URL in `href`. Images are 8-bit RGBA PNGs, label maps 16-bit greyscale PNGs, edges maps 8-bit greyscale PNGs. |
| `<lr:layer>` → `<lr:paints>` | A label map's paints, one `<lr:paint>` each: `label`, `kind`, `flat` (+ `flat-opacity` when not 1), `fit-mean`, `fit-p95`, and the fit: `fit` (+ `fit-opacity`) for a solid colour, or a `<linearGradient>` or `<radialGradient>` inside it with `gradientUnits="userSpaceOnUse"` and no id, so nothing can refer to it. |
| `<lr:layer>` → `<lr:warnings>` | A label map's warnings, one `<lr:warning>` each: `kind`; `labels` (shading order), `share` (texture) or `count` (sparkles); and `places`, four numbers per box (`x y width height`). |
| `<metadata>` → `<lr:regions>` | One `<lr:region>` per region: `lr:id`, and space-separated `flags`, `shapes`, `labels`, and `layers` when the region has `layerIds` |
| `<metadata>` → `<lr:accepted>` | One `<lr:suggestion>` per accepted suggestion: `lr:id`, `label`, and one `<lr:constraint>` per constraint: `kind`, a direction's `angle`, and `pieces`, four numbers a piece (`a b x y`: the labels either side and the point), pieces separated by commas; an `on` constraint's `onto` the same way; a centring's `axis`, `shapes` and `onto`, labels separated by spaces, and its `pieces`, if any; a missing gap's `front` and `behind`; a symmetry's `axis` or `angle`, and `shapes`, orbits separated by commas, an orbit's groups by bars and a group's labels by spaces (`shapes="5 | 4, 1 | 2, 3"`); a mirrored paint's `axes` and `shapes`, separated by spaces, `glow="true"` for a glow's, and its `was` inside it: an `<lr:was>` for each shape, its `flat` and `flat-opacity`, and its paint, a `paint` colour and `paint-opacity` or a gradient element inside it, or the glow's gradient elements, each without an id, in box units. Read back in id order; a suggestion that is incomplete or of an unknown kind is left out with a warning. |

SVG places a `userSpaceOnUse` gradient in the coordinates of the element
that uses it, and a turned shape's `rotate()` turns those. Written directly
on a turned shape, a shared gradient would turn with it and no longer line up
with the shapes around it. So each turned ellipse or rectangle on a shared
gradient gets its own copy, whose `gradientTransform` first undoes the
shape's rotation (`gradientInShapeSpace()`). Its id is `<shape id>-paint`, or
`<shape id>-paint-2`, `-3` and so on if another id already has that name.
Reading it back gives the shape its shared paint again. A copy that no longer
matches the original turned back, as after an editor changed one of them, is
read as it draws, with a warning.

A glow's group is read back as a glow: its outline from the first element in
it, its gradients from each element's fill, and its shapes from `lr:glow`,
each once. Each of these is left out with a warning: a group moved or turned
(by its own `transform`, an element's or a group's around it); an element in
it not filled with one of the document's shared gradients; a shape it names
that the file doesn't have; and a glow left with no id, outline, gradient or
shape.

Layers and regions carry `lr:id` rather than `id`: browsers treat any `id`
attribute as an element ID, even inside `<metadata>`, so a layer named like a
gradient could capture that gradient's `url(#...)`.

### Reading other SVG

`svgToDocument()` also reads SVG that Logo Rewind didn't write, such as a
tracer's output or an editor's export, as far as the model allows. It returns
the document and a list of warnings for whatever it left out or changed:

- **Read:** `path`, `circle`, `ellipse`, `rect`, `polygon` and `polyline` with
  their fills; fill, fill-opacity, fill-rule and opacity, as attributes or in
  `style`, inherited through groups; linear and radial gradients, following
  `href` chains; transforms on elements and groups; a viewBox that doesn't
  start at 0, 0.
- **Transforms are baked in.** A shape keeps its type where it can: a circle
  under a non-uniform scale becomes an ellipse, and a skewed rectangle
  becomes a path. Box-unit gradients are re-expressed against the new
  bounding box, and user-space gradients take the element's transform,
  including a rotation that a turned ellipse or rectangle keeps.
- **Gradients** with more than 3 stops keep their first, middle and last.
  A gradient with one stop is a solid colour. Focal points move to the centre
  and other spread methods become `pad`. Element opacity is folded into the
  stops.
- **Left out, with a warning:** strokes, `line`, text, images, `use`, CSS in
  `<style>`, clip paths, masks and filters.
- Shapes without an `lr:flat` colour get one: their solid colour, or the
  average of their gradient's stop colours.
