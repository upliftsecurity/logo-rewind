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
