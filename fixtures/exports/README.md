# Exported SVGs and favicon sets

The clean SVGs export writes (upliftsecurity/logo-rewind#10), made from the
model fixtures in `packages/engine/test/export-documents.ts`. They are here
for the owner's check: each should open cleanly in Figma and Inkscape and stay
editable, gradients included. The rules they follow are in
[EXPORT.md](../../docs/EXPORT.md), "Clean SVGs".

| Files | Made from |
|-------|-----------|
| `every-kind.svg`, `every-kind-flat.svg` | A hand-made document with every shape and paint kind: ellipses and rectangles, turned and not, a rounded rectangle, paths with lines, arcs and curves under both fill rules, the shapes' own gradients and shared ones (also on turned shapes), straight, circular and oval fades, fades to transparent, and arcs about a half circle and nearly all the way round. |
| `concept-a-lotus.svg`, `concept-a-lotus-flat.svg` | Phase 0's Claude redraw of the lotus, read into the model, its backdrop rectangle taken out. |
| `concept-c-kansei.svg`, `concept-c-kansei-flat.svg` | Phase 0's Claude redraw of Kansei, the same way. |

Each `-flat` file is the flat version: every shape in its one flat colour.
The background isn't exported, so each logo sits on transparency.

What to look for in an editor:

- Each layer is named after its shape (`petal-lower-left`, `letter-k`,
  `turned-card`), and the circles, ellipses and rectangles are those, not
  paths.
- Gradients open in the gradient editor with their stops, and the fades
  to transparent stay transparent.
- In `every-kind.svg`, the turned shapes keep their fades in place: the
  turned card is a slice of the same sheen as the wave, the turned pill of
  the same glow as the disc, and the turned shadow of the same oval shade as
  the square one.

After a change to export, `npx vitest run packages/engine/test/export-svg.test.ts -u`
rewrites these files.

## Favicon sets

`favicon/<fixture>/` holds each fixture's favicon set, made with the default
options: the flat version's colours with the suggested light and dark
variants, the gradient version for the app icons, and the document's
background as their tile. The rules are in
[EXPORT.md](../../docs/EXPORT.md), "Favicons". Each folder also has an
`index.html`, a page using the set's HTML snippet that shows every icon at
its size on the tab background of the current mode.

To check a set in a browser tab, serve its folder as a site's root and open
it in Chrome and in Firefox, for example:

```sh
cd fixtures/exports/favicon/concept-c-kansei
python3 -m http.server 8000
# open http://localhost:8000/
```

What to look for, in light and in dark mode (switch the system's setting;
the tab icon and the page follow it):

- The tab shows the logo edge to edge along its longer side, sharp at tab
  size, with no faint lines between shapes that touch.
- In dark mode the tab icon switches to its dark-mode colours, and each
  colour stands out from the tab. In `concept-c-kansei` the black letters
  turn grey and the blue leaf lightens.
- The page's app icons sit inside their tile with room to spare at every
  edge.

After a change to export, `npx vitest run packages/engine/test/favicon.test.ts -u`
rewrites the text files, and `LR_UPDATE_SAMPLES=1` in front of it rewrites
the images too.
