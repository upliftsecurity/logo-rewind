# Small sizes

The small-size check (upliftsecurity/logo-rewind#9) shows how a logo looks at
icon sizes and warns about what breaks there: parts too thin to draw, gaps
that close, and colours too faint against the background. The code is in
`packages/engine/src/small`. Like the rest of the engine it uses no DOM; it
draws through the `Rasterizer` it is given.

```ts
const report = await checkSmallSizes(doc, { rasterizer });
// report.views: one per size, density, background and version, each with
// its preview (RGBA, side × side) and its warnings
```

By default it runs at every size in `SMALL_SIZES` (16, 20, 24, 32, 48, 64,
128, 256 and 512 px), at standard and 2x density, on the light and dark tab
backgrounds, for both versions of the logo. Options narrow any of these, and
`backgrounds` takes any colours. Sizes and densities with the same number of
device px (32@1x and 16@2x) share their analysis. Every limit below is in
**target px**: device px, so at 2x a target px is half a px of the size.

An app that shows views as they are ready uses `SmallSizeChecker`, which
gives the same views one at a time and keeps what it works out: each
version's set-up, each side's analysis, and the drawing without the
background. `preview()` waits only for that drawing; `view()` adds the
warnings. A view on another background draws nothing more, and asks may
overlap. `checkSmallSizes()` is a loop over it.

```ts
const checker = new SmallSizeChecker(doc, rasterizer);
const preview = await checker.preview(32, 1, 'gradient', background);
const view = await checker.view(32, 1, 'gradient', background);
```

## What it draws

- **Framing.** The preview frames the logo like phase 8's tab icons
  ([EXPORT.md](EXPORT.md), "Framing"): `iconFrame(doc, size, 'tab')` on the
  document without the shapes that draw only background. No margin.
- **The background colour** is the document's. Failing that, it is the colour
  of a bottom shape that covers the whole drawing, painted solid and opaque
  (a tracer's backdrop). `backgroundColor(doc)` gives it.
- **The logo without its background.** A colour under 2 ΔE2000 from the
  background colour (the measuring tools' rule, `BACKGROUND_DELTA_E`) is
  background-like. It is judged per flat colour and per gradient stop. The
  logo is drawn twice through the `Rasterizer`, with the same geometry,
  opacities and gradients, changing only colours. The content render paints
  every background-like colour exactly as the background. The mask render,
  over white, paints background-like colours white and every other colour
  black. Over a backdrop X, a pixel of the original is K + M·X, where M is
  how much backdrop and background-like paint shows through. The mask render
  is exactly M, so the logo is premultiplied `content − (ca − a)·background`
  with alpha `a = 1 − M`, `ca` being the content render's alpha. This holds
  for shapes under full opacity and for gradients fading to transparent or to
  the background colour, in both versions, because blending is linear in
  colour once the alphas are fixed. A logo with no background-like colour
  needs only the content render.
- **Previews**: the logo without its background, drawn at size × density px
  and composited over each background.
- **Versions**: the gradient version draws each shape's paint and any glows;
  the flat version (`flatVersion(doc)`) draws each shape's flat colour and no
  glows. A part of the frame drawn alone keeps each glow that reaches it,
  with all its shapes, so the glow lies where it does in the whole logo.
- **Backgrounds**: `TAB_BACKGROUND_LIGHT` (#ffffff) and `TAB_BACKGROUND_DARK`
  (#42414d, Firefox's dark-theme tab, the lightest of the common dark tabs),
  shared with phase 8's favicons, as is `MIN_GRAPHIC_CONTRAST` (3).

## Warnings

Each warning is at one size and density, on one background, for one version.
It has a kind, a place (the preview's pixels it covers), its numbers and a
sentence.

### Thin details and gaps that close

The logo is everything drawn whose alpha is at least 0.5, of any colour, as
one area; the background is the rest. A pixel of the logo is **thin** when no
circle 1 target px across, inside the logo, covers it: its local thickness,
from a Euclidean distance transform, is under the limit. A pixel of the
background is **narrow** in the same way, measured on the background;
outside the frame counts as background. One warning is one 8-connected thin
part, or one narrow part.

Widths are measured at no fewer than 32 analysis px per target px
(`SMALL_SIZE.MIN_ANALYSIS`), so they are known to about 1/32 px, well inside
the 0.9 to 1 px band. A part's width in its sentence is the widest circle
inside it.

What keeps a part, or part of one, from warning. The limits were set while
the check was built, against the owner's notes on the five test logos (see
"Results"); each holds over the range given, and the value used sits inside
it.

| Rule | Limit | Holds on the notes from |
|---|---|---|
| **Specks.** A part whose thin (narrow) pixels cover under this area doesn't count, nor does one with under this much left once faint pixels drop out (below). | `SPECK_AREA` 0.1 px² | |
| **Small spots join the thin parts round them.** A thick spot of the logo smaller than this, met by thin parts and by nothing larger, belongs to them: where thin strokes cross, or the middle of a small star whose points are under a pixel. A wide spot of background the same way: a small counter behind a narrow opening. | `ISLAND` 3 px² | 2.5 to 3.5 |
| **Short tapering tips.** A thin part meeting thick logo in one place, reaching no further than this from it along itself, is a tip when it tapers (two rows down): a sharp corner. A narrow part meeting wide background in one place is a wedge, by the same numbers. | `TIP_SHORT` 1 px | 0.8 to 1.2 |
| **Longer tips of big parts.** A tip reaching up to `TIP_REACH` is also a tip when, within `TIP_LOOK` of where it meets the logo, the logo is at least `TIP_BODY` thick: it ends a part big enough to show. A tip of a smaller part is most of it, so it counts: the lotus's petal tops thin out at 16 px, not at 32. | `TIP_REACH` 2 px, `TIP_LOOK` 3 px, `TIP_BODY` 2.3 px | `TIP_BODY` 2.2 to 2.4 |
| **Tapering.** A tip or wedge tapers when its area is no more than this share of its reach times its width (the widest circle in it). A wedge fills about 0.6 of that; a stub or notch as wide at its end as where it starts fills all of it, so a thin stub off a shape, or a narrow slot cut into one, counts however short it is, unless it is a bump or a dent (next row). | `TAPER` 0.8 | 0.7 and up; a stub or notch fills 0.95 or more |
| **Short narrowings, bumps and dents.** A thin (narrow) part meeting thick logo (wide background) in two or more places, shorter along its length than this (its area over its width), falls within a pixel or two: a stroke narrowing for a moment, or a nick where two lines pass close. A part as short meeting it in one place, within a tip's reach, is a bump on the logo's edge (a dent in it) whatever its shape, and doesn't count either. | `NARROWING` 0.7 px | 0.65 to 0.75 |
| **Too faint to be seen to thin.** A thin pixel drawn under 2:1 against the background doesn't warn, and nor does a narrow pixel within 1 target px of one whose nearest logo is drawn under 2:1. A pixel's colour is that of the most opaque logo pixel within 2 analysis px, at its alpha. Such parts warn as low contrast instead. | `FAINT` 2 | |
| **Borderline.** A part whose narrowest width is from 0.9 to 1 px is borderline. It warns like any other; the Done-when test never counts it as false. Its pixels under 0.9 px count only in a piece at least a speck in area, so the square corners of a bar 0.95 px wide don't make it more than borderline. | 0.9 px | |

### Low contrast

Contrast is phase 1's ratio (WCAG 2.x), against `MIN_GRAPHIC_CONTRAST`, 3:1.
In the flat version each flat colour is judged, drawn over the background at
its opacity. In the gradient version each gradient stop with an opacity of
0.5 or more is judged, at its opacity, and so is each solid colour of 0.5 or
more; a glow fading to transparent doesn't warn. Background-like colours are
cut out, so they never count. Only colours of shapes that touch the
background count: on the element raster (each pixel's topmost shape covering
half of it), a pixel of the shape next to the frame's edge or to a pixel that
shows less than half logo. That is judged with every shape drawn opaque in
its order, the logo's in black and those that draw only background in white,
so shapes that only meet cover the line between them together, though
neither may cover half of a pixel on it. A colour drawn over less than a speck at
that size doesn't count. One warning is one colour; its place is every pixel
where a shape of that colour is the topmost.

## How widths are measured

The measuring frame is the framing's square at 1024 px (`SMALL_SIZE.FRAME`).

- **Where the frame is fine enough**: 32 device px or fewer (16, 20, 24 and
  32@1x, 16@2x), the frame gives 32 to 64 analysis px per target px. It is
  drawn once, with a margin, and decided whole.
- **Refinement**, everywhere else: the frame marks candidates, and each is
  drawn again as a viewBox crop at 32 analysis px per target px, in tiles of
  at most 1024² px, and decided there. Thin pixels are joined into parts
  across tiles before the rules above. A tile's core is decided with 4 target
  px of padding round it, enough for the opening (1 px), for a tip's reach
  and for the 3 px a tip's part is looked at.

### Candidate marking

Two markings pick the candidates; a frame pixel either marks is one. Below, d
is the limit plus 2 analysis px (the raster's own error).

- **From the outlines**: everything outlines bound, whatever lies beside it,
  without reading the frame. Every shape's outline, background-like shapes
  too, is placed on the frame and flattened to within 1/128 target px, then
  taken at points no more than d/4 apart. A pair is two such points under d
  apart (plus that spacing), on different shapes or subpaths, or on one
  subpath when the outline between them, the shorter way, is over 1.15 times
  their distance. Each corner turning more than 5°, each point on a bend of
  radius under d/2, and each paired point marks every frame pixel within d
  of it, so every pixel within d of both points of a pair. A steep fade marks
  every frame pixel within d of where its shape's cut-out alpha changes: a
  gradient whose stops differ in opacity, or where one is background-like and
  the other not, less than d or 3 frame px apart, whichever is more. Other
  fades are gentle. Outline more than 2 analysis px inside an opaque shape
  drawn above it bounds nothing drawn and is skipped.
- **From the frame, for fades** (only for a version that has gradients): the
  grayscale top-hat. An opening of the frame's alpha, by an octagon holding
  the disc of the limit plus 3 frame px across, removes every part thinner
  than that, at whatever level it stands out; a pixel the opening lowers by
  one alpha level (1/255) or more is a candidate. Gaps the same, by a
  closing, with outside the frame at alpha 0.

Why the outlines mark every pixel they make thin or narrow: take such a pixel
p and C, the widest circle holding p inside the logo (for a gap, the
background), under d across. C touches the edge at two or more points, or a
slightly larger circle holding C would fit, unless the edge bends there as
tightly as C: a bend under d/2, marked. Two touch points on different shapes
or subpaths are a pair, and p is within d of both. If p is inside C, the touch
points don't all lie in an open half of C, or C could move away from them,
keep p and grow; so two are at least 120° apart round C, the outline between
them can't cross C, and it is at least 1.209 times their distance: a pair. If
no two touch points are a pair, p is on C's rim and the touch points are on
one stretch of outline running within 1.15 times the straight line between
any two of them. If that stretch has no corner over 5° and no bend under d/2,
a circle d across, touching it where C does, holds C and so p, and fits: that
stretch can't curve into it, so only other outline can block it, and a
blocking point is within d of the touch point and of p, and with the touch
point is a pair. So p isn't thin. A corner turning 5° or less tapers over
under 1/50 analysis px, so its tip holds no pixel. A part or gap whose edge
runs along a steep fade is marked by the fade's own rule.

**What marking can miss, exactly**: a thin or narrow pixel whose widest circle
touches a gentle fade, not only outlines and steep fades, when at that pixel
and every frame pixel within one target px of it some placement of the
octagon holding the pixel has nothing a full alpha level lower (for a gap,
higher). A part made only of such pixels isn't warned; a part with some is
judged without them. In plain words, a sliver of a soft fade standing less
than 1/255 above or below what is round it. It can happen at any refined
size, in the gradient version only: the flat version has no fades, so there
marking misses nothing.

The engine's tests check this. In `small-size-marking.test.ts`, at 48@1x
and 64@2x, for hand-made cases and the five test logos, deciding everything
gives the same warnings as deciding the candidates. In
`small-size-windows.test.ts`, at 256, 512 and 1024 device px, so does
deciding whole windows round each of the hand-made cases and 200 random ones
per size. The hand-made cases sit at every eighth of a frame px from a
shape's edge. That full run takes about 25 minutes, so it runs with
`LR_SMALL_SIZE_FULL=1`. A plain `npm test` checks every size with fewer
cases: the hand-made cases at every other eighth (at 1024 device px, the two
pairs of widths take turns at them), 10 random cases per size, and the test
logos at 48@1x only.

### Cost

The cost follows the marked area, not the size. Time for one version of the
test logos' VTracer drawings at one size, including drawing each shape once
on the frame for the version's set-up, in Node with `@logo-rewind/raster-node`
on a shared 12-core machine:

| Device px | Marked share of the frame | Drawn analysis px | Time |
|---|---|---|---|
| 16 to 32 | (whole frame) | 1.6 to 2.4 M | 1.7 to 5.3 s |
| 40 (20@2x) | 32 to 57% | 3.2 M | 2.6 to 4.0 s |
| 48 | 23 to 49% | 4.5 to 5.0 M | 3.2 to 5.0 s |
| 64 | 15 to 37% | 8 M | 4.0 to 6.0 s |
| 96 (48@2x) | 9 to 23% | 14 to 17 M | 7 to 10 s |
| 128 | 6 to 16% | 22 to 30 M | 9 to 19 s |
| 256 | 2.4 to 7.6% | 51 to 100 M | 18 to 42 s |
| 512 | 1.1 to 4.0% | 91 to 231 M | 30 to 71 s |
| 1024 (512@2x) | 0.5 to 2.0% | 151 to 420 M | 45 to 120 s |

Most drawn pixels at the largest sizes are tile padding round thin bands of
candidates along the outlines.

## Results on the test logos

#9's Done when (`packages/engine/test/small-size-fixtures.test.ts`) runs the
check on each test logo's VTracer drawing at 16 and 32 px, standard density,
on #ffffff and #111111, the backgrounds the owner's notes were made on. Every
noted problem with warnings must be flagged: each of its points covered by a
warning of one of its kinds (a point is covered when it falls in a pixel of
the warning's place or one of the 8 round it). At most 2 warnings per logo may
be false: covering no point of a noted problem of their kind, and not
borderline.

| Logo | Missed | False warnings |
|---|---|---|
| Lotus | 0 | 0 |
| Knot | 0 | 2: at 32 px on white, the two palest silver colours (1.12:1 and 1.38:1), drawn where the notes' points aren't |
| Kansei | 0 | 1: at 32 px on white, a gap between two letters 0.74 px across |
| The eye | 0 | 1: at 32 px on white, a counter in the wordmark 0.56 px across |
| The orbit | 0 | 1: at 32 px on white, the A's counter, 0.53 px across |

The flat version of a VTracer drawing is the drawing itself, so both versions
give these results.

## In the app

The "Small sizes" panel sits under the image. It checks an SVG as soon as
it is opened to compare. When the current version is drawn as shapes, the
panel offers to check it, and checks it only when asked: a version can hold
many shapes, and moving through history changes it. Every size's preview shows at actual size, one CSS
px per px, so at 2x a high-resolution screen shows its device px. The
choices are the density (1x or 2x), the background (light #ffffff, dark
#42414d or any colour) and the version (gradients or flat colours).
Choosing a size checks it. Up to 64 px the chosen size is magnified, each
device px a square of whole CSS px with a grid between them, and its
warnings are outlined on it; above 64 px its warnings are tinted on it at
actual size. Choosing a warning in the list shows it alone, filled. When the
SVG holds what the document model doesn't (strokes, text, images), the panel
lists what the check left out.

The check runs in the engine's worker, beside its queue of other requests
rather than in it, so a request such as Back doesn't wait for the whole
check. It waits only while the check works between two drawings. In Node,
on the Kansei and knot VTracer drawings, that was 1 to 2.5 s while the check
set up a version, the first time the version was checked, and up to about
a second at other times. A worker can't draw SVG, so the check draws through the
page's `CanvasRasterizer`, by way of the worker's `PageRasterizer`
([ARCHITECTURE.md](ARCHITECTURE.md), "Rasterizing"). Opening another SVG
stops the check at its next drawing. Every size's preview comes first, then
the chosen size's warnings.

Times in Chromium for the Kansei and knot VTracer drawings, on the machine
the cost table above was measured on:

| What | Time |
|---|---|
| Every size's preview | under 0.7 s |
| 16 px, with the version's set-up | 3.0 to 3.4 s |
| 48 px | 3.5 to 4.0 s |
| 128 px | 10 to 17 s |
| 512 px | 32 to 87 s |
| 512 px at 2x | 56 to 127 s |
| 20 px, asked for while 256 px is being checked | about 2 s |

The panel says when a size can take up to a minute (128 to 511 device px)
or a minute or two (512 device px and up: 512 px, and 256 px at 2x).

