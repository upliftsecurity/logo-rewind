# Exporting

Export turns a version of a document into files someone can use:
clean SVGs and a favicon set (upliftsecurity/logo-rewind#10). The code is in
`packages/engine/src/export`.

## Framing

Every exported file frames the logo on the same box, so the SVGs, the
favicons and phase 7's small-size preview (upliftsecurity/logo-rewind#9)
show the logo the same way.

- **The logo's box** (`logoBounds`) holds every shape's outline, each turned
  by its own rotation, rounded out to whole document units. It comes from the
  shapes alone, not from the document's size. A separated document is the
  logo plus a 32 px margin on each side, and that margin isn't part of the
  logo. A document with no shapes has no box, so it can't be exported until it
  is traced.
- **Tab icons** (the .ico's 16, 32 and 48 px images and the SVG favicon) are
  a square as wide as the box's longer side, centred on the box. The logo runs
  edge to edge along that side, because every pixel counts at 16 px.
- **App icons** (the 180 px Apple touch icon and the 192 and 512 px PNGs) are
  a square centred on the box, sized so the whole logo stays inside the
  central circle 80% of the icon across (`ICON_FRAME.APP_CIRCLE`). That
  circle is Android's safe zone for maskable icons, and iOS's rounded corners
  leave it uncut too. The rule follows the logo's outline, not its box. A
  round logo spans 80% of the icon; a square one spans about 57%, because its
  corners have to fit inside the circle.

`iconFrame(doc, size, kind)` gives the square of the document an icon shows
(`viewBox`, in document units) and its size in px. `kind` is `'tab'` or
`'app'`. To preview the logo at a size that isn't one of the icons, use the
kind of the icon it stands for.

```ts
const frame = iconFrame(doc, 32, 'tab');
// { viewBox: { x, y, width, height }, size: 32 }: draw the viewBox at 32 × 32 px
```

How far the logo reaches from the box's centre (`logoReach`) is found by
sampling curves at most half a document unit of outline apart
(`ICON_FRAME.REACH_STEP`). Half a step is then added, so the reach is never
short of the true one and is at most one step over it.

## Clean SVGs

`exportSvg(doc, { version })` writes one of the two SVGs: `'gradient'` (the
default) paints each shape with its paint, `'flat'` with its flat colour.
They are for editors (Figma, Illustrator, Inkscape), not for reading back into
Logo Rewind.

```ts
const gradientSvg = exportSvg(doc);
const flatSvg = exportSvg(doc, { version: 'flat' });
```

- **What's in them.** The shapes in painting order, each keeping its id,
  which editors show as the layer's name, and their gradients. None of the
  model's own data: no `lr:` attributes, metadata, raster layers or regions.
  The background is left out, so the logo sits on transparency. The only
  elements are `svg`, `defs`, `linearGradient`, `radialGradient`, `stop`,
  `path`, `circle`, `ellipse` and `rect`.
- **viewBox.** The logo's box (see Framing), moved to start at `0 0`, with
  `width` and `height` to match. Everything moves by the same whole number of
  units.
- **Shapes.** Circles, ellipses and rectangles stay `circle`, `ellipse` and
  `rect` (a rounded rectangle is a `rect` with `rx` and `ry`). Every other
  shape is a `path` with absolute `M`, `L`, `C`, `A` and `Z` commands. The
  only transform is a turned ellipse or rectangle's `rotate(angle cx cy)`
  about its own centre.
- **Rounding.** Coordinates and lengths to 0.01
  (`SVG_EXPORT.COORDINATE_PLACES`); stop offsets and opacities to 0.001
  (`SVG_EXPORT.FINE_PLACES`); angles to 0.0001° (`SVG_EXPORT.ANGLE_PLACES`):
  rounding one moves a corner 2,000 units from its centre at most 0.002. A
  rectangle's edges are rounded rather than its width and height, so shapes
  that share an edge still do. A path segment that rounding shrinks to
  nothing is dropped, and so is a shape left with nothing to draw. Export
  adds no points. Every outline is drawn within 0.015 of the model's
  (`SVG_EXPORT.OUTLINE_TOLERANCE`); an arc's end and radii keep more places
  where that takes them (below).
- **Arcs.** Rounding an arc's numbers isn't always enough to keep it in
  place, in two cases. When its radius just fits its ends, as in a half
  circle, moving an end or the radius by 0.005 moves its centre by about
  √(2·r·0.005): 0.7 at r = 50. And an arc's centre lies on the line square
  across the middle of its chord. When its ends are close, as in a ring with
  a small gap, rounding them turns that line and swings the centre about
  them, by tens of units for a 0.01 chord. So each arc is written to draw
  where the model's does:
  - Its end is first tried rounded. If no radii below keep the arc in place,
    the end keeps its offset from where the arc starts, exactly as in the
    model, with 3 places and then more, up to 12 (`186.1037 118.8499` on a
    ring whose gap is 0.05 across).
  - For each end, the radii tried in order are: radii a hair under fitting
    the ends, for an arc within reach of a half ellipse (SVG scales radii
    too small for their ends up until they fit, so every viewer draws the
    exact half, and a half circle of radius 87.2 is written with 87.19); the
    model's radii, rounded; and those of the ellipse through the ends whose
    centre is nearest the model's, with up to 8 places (`39.997`).
  - The first that draws within 0.015 is written. If none does, the model's
    arc itself is written, moved with its start, with every place its
    numbers have. Rounding moved the start at most 0.0071 (0.005 on each
    axis), so that always draws close enough.
- **Gradients.** Every gradient is in `userSpaceOnUse`, the file's own
  coordinates, with its 2–3 stops, each with its own opacity.
  - A shape's own gradient sits on the shape's box in the model; export
    places it in the file's coordinates instead. A straight fade never needs
    a transform. On a box that isn't square, a fade from corner to corner
    keeps its colour running along the other diagonal, as the model means it,
    so its end point moves off the far corner. It starts where the model's
    starts.
  - A circular fade is written as a circle. An oval one is a unit circle
    with `gradientTransform="translate(cx cy) rotate(angle) scale(rx ry)"`,
    the form Figma writes, leaving out `rotate` at 0°.
  - A shared gradient is written once and used by every shape that isn't
    turned, so a glow stays continuous across them. A turned ellipse or
    rectangle draws in coordinates its `rotate()` turns, and SVG places a
    `userSpaceOnUse` gradient in those. So it gets its own copy of the shared
    gradient, turned back by its rotation, named `<shape id>-paint` (or
    `-paint-2` and so on when that id is taken). A shared gradient that only
    turned shapes use is written only as their copies.
- **The flat version** has no gradients: each shape's `fill` and
  `fill-opacity` are its flat colour.

A document with no shapes, or none big enough to draw at 0.01 units, has
nothing to export: `exportSvg` throws an `ExportError`.

### How the SVGs are checked

`packages/engine/test/export-svg.test.ts` checks both SVGs of three model
fixtures (`export-documents.ts`): a hand-made document with every shape and
paint kind, and phase 0's Claude redraws of the lotus and Kansei read into
the model, their backdrop rectangle taken out. Besides the rules above, two
checks hold each SVG to the model:

- **Outlines, as drawn.** Read back, every exported outline is drawn within
  0.015 of the model's, moved to the box. Segment by segment, points at the
  same share of each are compared at 257 places along it. Comparing the
  numbers isn't enough: an arc can move a unit with every number within
  0.005.
- **The drawing, in pixels.** Drawn at the logo's size, each SVG is within 1%
  per colour channel at every pixel of the model's own SVG form, with every
  shape painted as the model means it. In that form every turned ellipse and
  rectangle is a path carrying its own gradient, so the check doesn't rest on
  how a viewer places gradients under `rotate()`. Both are drawn on the
  exported outlines. Skia draws curves as straight pieces up to a quarter of a
  pixel off, and how it splits a curve jumps with tiny changes to its
  numbers: moving the Kansei redraw by whole pixels changed one edge pixel of
  its "a" by 30%. On the same outlines both drawings get the same pieces, so
  the 1% checks the paint, and the outline check above checks the outlines.

The exported files are kept in `fixtures/exports/` for the owner to open in
Figma and Inkscape ([README](../fixtures/exports/README.md)). A test fails
when they no longer match what export makes; `npx vitest run -u` rewrites
them.
