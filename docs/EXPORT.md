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
- **Glows.** Each glow is a group, `<g id="<glow id>">`, directly after the
  topmost shape it lies over (after the last shape before it, should
  rounding leave that one out), holding its outline, moved and rounded as
  the shapes' are, once for each of its gradients, each filled with one. Its
  gradients are shared gradients, written as above. In an editor the glow
  is one group above its shapes.
- **The flat version** has no gradients and no glows: each shape's `fill` and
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

## Favicons

`faviconSet(doc, rasterizer, options)` makes the favicon set: every file a
site needs for its tab icon and app icons, and the same files in one zip.

```ts
const set = await faviconSet(doc, rasterizer);
// set.files: [{ name, type, bytes }], set.zip, set.snippet, set.colors, set.tabPaints, set.tabIcons
```

| File | What it is |
|------|------------|
| `favicon.ico` | 16, 32 and 48 px images, each stored as a PNG. The flat version on the tab square, in the light-mode colours. For browsers that can't show the SVG favicon. |
| `favicon.svg` | The flat version on the tab square. It switches to its dark-mode colours in dark mode. Chrome and Firefox show it. |
| `apple-touch-icon.png` | 180 px, on the app square. |
| `icon-192.png`, `icon-512.png` | On the app square. The manifest's icons. |
| `site.webmanifest` | Names the 192 and 512 px icons, and the 512 px one again as maskable when the icons have a tile. |
| `head-snippet.html` | The four `<link>` tags to paste into a page's `<head>`. |

The snippet names the files at the site's root (`/favicon.ico`), where
browsers look for a `favicon.ico` by themselves. The manifest names its icons
relative to itself. The .ico's link says `sizes="32x32"`: with no size,
Chrome takes the .ico over the SVG, and with `sizes="any"` it downloads both.

- **Versions.** The tab icons are always the flat version: tabs show them at
  16 to 32 px. Each app icon is the gradient version unless
  `options.appVersions` picks the flat one for its size.
- **Tile.** The app icons sit on a solid tile of `options.tile`, by default
  the document's background colour. `null` leaves them transparent. A tile
  is drawn edge to edge, so with one the 512 px icon also serves as
  maskable: Android crops a maskable icon to a shape of its own, and the
  logo stays inside the central circle that every such shape keeps.
- **Drawing.** Each PNG and .ico image is drawn 16 times its size
  (`FAVICON.SUPERSAMPLE`), then scaled down by averaging (`drawIcon`). Where
  two shapes only touch, each edge is smoothed on its own and a faint line of
  background shows between them (phase 0's seams,
  `experiments/phase-0/FINDINGS.md`, *Watch the seams*). Drawn 16 times as
  large, that line is a 16th of an icon pixel wide, so it shows a 16th as
  strongly. Where
  four shapes meet at a point, two such lines cross in one pixel; drawn 8
  times as large, up to 5.5% of the background showed there. A drawing over
  2,048 px across (`FAVICON.MAX_TILE`) is made in tiles of whole icon pixels,
  so the 512 px icon never needs one 8,192 px canvas.

### Light and dark

`tabColors(doc, rasterizer)` checks each flat colour against the two tab
backgrounds: `TAB_BACKGROUND_LIGHT` (`#ffffff`) and `TAB_BACKGROUND_DARK`
(`#42414d`, Firefox's dark tab). A colour needs a contrast ratio of at least
3:1 (`MIN_GRAPHIC_CONTRAST`, WCAG's minimum for graphics), drawn at its
opacity over the background. Phase 7's low-contrast warning uses the same
backgrounds and minimum (upliftsecurity/logo-rewind#9).

- **Which colours count.** Only colours that border the tab background: a
  shape painted in the colour shows an edge against it. On the tab square
  drawn 1,024 px across (`TAB_COLORS.FRAME`), a shape borders the background
  where it is the topmost shape covering at least half of a pixel next to one
  the shapes together cover less than half of, or next to the square's edge.
  Where two shapes only touch, neither covers half of some pixels along the
  line between them, but together they do, so that line isn't background. A
  colour drawn only inside other shapes, such as a white mark on a navy disc,
  never meets the tab.
- **Variants.** A colour that borders the background and falls short on the
  light tab gets a light-mode variant; on the dark tab, a dark-mode variant.
  Colours that pass, and colours that don't border the background, keep their
  colour in both modes (`needsVariant`).
- **Suggestions.** `suggestVariant` keeps the colour's hue and makes it
  darker or lighter in CIELAB, by as little as reaches 3:1, keeping its
  chroma where sRGB holds it there. A see-through colour that no lightness
  lifts enough at its opacity is made more opaque instead, by as little as
  passes. If even fully opaque it falls short, it is made opaque, then darker
  or lighter.
- **Picking.** `options.light` and `options.dark` give the variant for each
  colour that needs one, by its key (`TabColor.key`, such as `#ffd166/1`):
  the suggestion, another colour of the logo, any colour, or the colour as it
  is. A colour left out gets its suggestion. Naming a colour that doesn't need
  a variant is a `RangeError`. `set.tabPaints` lists what the tab icons draw
  each colour in.
- **The SVG favicon** draws the light-mode colours as its fills. Each colour
  with a different dark-mode one gets a class (`dark-1`, `dark-2`, ...), and a
  `<style>` holds one `prefers-color-scheme: dark` media query that paints
  each class in its dark-mode colour. `style` is the only element it adds to
  those the clean SVGs use.
- **The .ico** can't switch, so it draws the light-mode colours.
- **For previews**, `set.tabIcons.light` and `set.tabIcons.dark` are the tab
  icon as each mode shows it: the SVG favicon in that mode's colours, with no
  `<style>`.

### How the favicon set is checked

`packages/engine/test/favicon.test.ts`, on the three model fixtures and two
of its own (`favicon-documents.ts`):

- The set holds the files above, at their sizes and formats; the .ico holds
  16, 32 and 48 px images. The manifest and the snippet together name exactly
  the files in the set, the snippet aside. The zip holds every file,
  stored, with its CRC-32.
- Tab icons run edge to edge along the logo's longer side. Every pixel an app
  icon draws lies inside its central circle, give or take that pixel.
- **Seams.** Shapes that only touch, with nothing under them: a square cut
  along its diagonals, a disc cut in three, a disc in a ring's hole, a square
  cut along a curve. In each .ico image and PNG, at every pixel the shapes'
  outlines cover whole, at most 5% of the background shows. Drawn once at the
  icon's size instead, more than 10% shows at some pixel.
- **Light and dark.** Every suggestion reaches 3:1 on its own background; one
  that keeps its opacity passes with under 5% to spare, in the same hue to
  within 3°. Only colours that border the
  background and fall short get one, and a white mark inside a navy disc, or
  a pale disc that only touches the ring around it, gets none. The SVG
  favicon's fills and `<style>` hold exactly the light and dark colours
  picked, and every solid colour inside the .ico's shapes is a light one,
  including a failing colour kept as it is. `set.tabIcons` is the SVG
  favicon without its `<style>` and classes, in light mode, and the same
  with each shape filled in its dark-mode colour, in dark mode.

`apps/web/e2e/favicon.spec.ts` serves each sample set as a site's root, in
Chromium and Firefox. A page with only the snippet in its head loads every
file the snippet and the manifest name, and each image decodes at its size.
Firefox, which loads a page's tab icon by itself, picks `favicon.svg`. Shown
in light mode, the SVG favicon draws exactly what the same file without its
`<style>` does; in dark mode, exactly what it does with each class's colour
written in. Headless Chromium loads no tab icon, so which file Chrome shows
in a tab is part of the owner's check.

The sample sets are in `fixtures/exports/favicon/`, each with a page for the
owner's check in Chrome and Firefox tabs
([README](../fixtures/exports/README.md)).

## In the app

The export panel (`apps/web/src/export-panel.tsx`), below the history panel,
works on the current version once it has shapes. A version with none says
there is nothing to export yet.

- **SVGs.** *Gradient SVG* and *Flat SVG* download `exportSvg`'s two
  versions, named after the opened image: `logo-gradient.svg` and
  `logo-flat.svg` for `logo.png`.
- **App icons.** Each size, 180, 192 and 512 px, is drawn in the gradient
  version or the flat one. *Tile behind the logo* starts as the logo's
  background colour, off when it has none, and takes any colour. Turned off
  and on again, it comes back in the colour it had: the one picked, or else
  the logo's background.
- **Tab icons.** Each flat colour is listed in painting order with its
  contrast on the light and the dark tab. Where it needs a variant, the
  visitor picks what the tab icons draw it in: the suggestion (the default),
  the colour as it is, another colour of the logo, or any colour at the
  colour's own opacity. The pick's contrast shows beside it, in red when it
  falls short.
- **The set.** The worker makes the set again each time a choice changes,
  a quarter of a second after the last change, so a colour dragged across
  the picker makes it once. *Favicon set (.zip)* downloads the set made for
  the current choices (`logo-favicon.zip`), and waits while one is being made.
- **At real size.** *See the icons at real size* shows, in the main view, the
  icons on a light tab and on a dark tab, each at its own size in CSS pixels:
  the tab icon at 16, 32 and 48 px as Chrome and Firefox show the SVG favicon
  in that mode (`set.tabIcons`), the .ico's three images, and the three app
  icons. The view follows the current version, and shows the logo again for a
  version with no shapes. The logo's view is hidden meanwhile, not closed, so
  an SVG opened to compare and its small-size check are still there after.

The worker draws through the page (the raster bridge, see
[ARCHITECTURE.md](ARCHITECTURE.md), Rasterizing) and makes each export beside
its queue of other requests, so moving through history doesn't wait for a
favicon set.

### How the panel is checked

`apps/web/e2e/export.spec.ts`, in Chromium, on the test logo given four
shapes: a grey band in a fade, a yellow disc too pale for a light tab, a navy
block too dark for a dark one, and a white dot inside the block. What the app
downloads is checked against what the engine makes in Node from the same
document.

- Both SVGs download under the image's name, exactly as `exportSvg` writes
  them.
- The panel lists the four colours in painting order: the band kept in both
  modes, the yellow and the navy each needing one variant, the dot inside.
  The zip holds the set's files in order, with the SVG favicon, the manifest
  and the snippet exactly as the engine makes them by default and for the
  colours picked: the yellow kept as it is, the navy in the yellow, then in
  any colour. The 512 px icon in the flat version on a tile shows the tile at
  its corner and the band's flat grey at its left end, while the 192 px icon
  shows the fade's dark end there; with the tile off, the corner is clear and
  the manifest offers nothing maskable.
- On the same shapes over a teal background, the tile starts on, in the teal,
  and the 512 px icon's corner shows it. Turned off, the corner is clear;
  turned on again, the tile is teal again. A colour picked instead comes back
  the same way.
- The icons show at their sizes on each tab, and the 48 px tab icon draws the
  yellow and the navy in each mode's colour.
- Back to the opened image shows the logo again; Forward brings the icons
  back once they are made.
- A version whose shapes are too small to draw says so, for the SVGs and the
  set.
- With 40 shapes, Back while a set is being made takes under half the time
  the set takes to make.

`apps/web/src/raster-bridge.test.ts` checks that the bridge answers each
request with its own pixels, moving their buffer, and passes on the page's
error. `apps/web/src/export-choices.test.ts` checks what the choices send the
worker, and the panel's contrast figures and file names.
