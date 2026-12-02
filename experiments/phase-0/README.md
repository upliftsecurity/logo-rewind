# Phase 0: tracers vs. a Claude redraw

What goes wrong when an AI-generated logo is turned into SVG, measured on the
owner's concepts. The results and recommendations are in
[FINDINGS.md](FINDINGS.md); the side-by-side comparison is
[report/index.html](report/index.html) (open it straight from disk).

This folder is an experiment, not product code. It has its own
`package.json` and its own CI workflow (`.github/workflows/phase-0.yml`).

## Run it

Needs Node 22 or later. Potrace 1.16 is needed only to re-trace with Potrace
(`apt install potrace`, or set `POTRACE` to its path).

```sh
cd experiments/phase-0
npm ci
npm run all             # crop, quantize, separate, trace, measure, defects, summary, page
npm test                # unit tests for the measurements
npm run check-fixtures  # the checked-in fixtures reproduce from the inputs
```

Each step is also its own script (`npm run crop`, `quantize`, `separate`,
`trace`, `measure`, `defects`, `summary`, `page`) and reads the previous step's
files.
`npm run measure -- vtracer,claude` re-measures only those methods.

## What's where

| Path | What |
|------|------|
| `inputs/` | The owner's concepts, as they came out of the generator |
| `fixtures/prepared/` | Each input cropped to its logo, longer side 1024 px plus 32 px of background (the shared start); `.json` has the crop |
| `fixtures/quantized/` | The prepared image in its main colours (the tracers' input); `.json` has the palette and the error curve that picked its size |
| `fixtures/separation/` | Shapes split from their paint: `.labels.png` (one flat colour per shape), `.repaint.png` (each shape filled with its fitted paint), `.json` (each shape's area, outline, and paint fit) |
| `fixtures/vtracer/` | VTracer (defaults) on the quantized image (`<id>.svg`) and on the shape-label image (`<id>.labels.svg`, the umbrella's point-count baseline), and VTracer's `cutout` + `simplify 1.5` on the shape-label image (`<id>.labels-cutout-simplify.svg`) |
| `results/<method>/` | Each method's SVG: `potrace`, `vtracer`, `imagetracer`, `sketch` (separated shapes traced by VTracer and filled with their fitted gradients) and `sketch-simplified` (the same with `cutout` + `simplify 1.5`) |
| `claude-redraw/` | The Claude redraw: `PROMPT.md` (model, prompt and run record), first drafts (`<id>.draft.svg`), finals (`<id>.svg`), its own `NOTES.md`, and the helper scripts it wrote (`scratch/`) |
| `results/metrics.json` | Every measurement, per input, method and shape |
| `results/defects.json` | The defect analysis behind FINDINGS.md |
| `results/summary.md` | The tables FINDINGS.md cites, generated from the two files above |
| `report/` | The comparison page and its renders |
| `config.mjs` | Every setting the run uses |

Phases 3, 4 and 4b start from `fixtures/`: the quantized images, the
separation results and the VTracer SVGs.

### Logos added for phase 7

The eye and the orbit (`SMALL_SIZE_INPUTS` in `config.mjs`, from
`fixtures/logos/`) came after the phase 0 run. `npm run small-size` runs the
same crop, quantize and VTracer steps on them and writes their
`fixtures/prepared/`, `fixtures/quantized/` and `fixtures/vtracer/` files, so
phase 7's small-size notes and check have a VTracer version of every logo.
They aren't separated, measured or on the comparison page: `results/`,
`FINDINGS.md` and the page cover the first three logos only.
`npm run check-fixtures` reproduces their files too.

## How each step works

**Crop.** The background colour is the median of an 8 px border. Pixels more
than CIE76 12 from it are the logo, specks under 0.02% of the image left
out. The logo's box is scaled so its longer side is 1024 px, with 32 px of
background around it, using a Mitchell filter (little ringing, so hard
edges don't grow halos).

**Quantize.** k-means in CIELAB (k-means++ seeding, fixed seed) on every
third pixel. The palette size is the smallest k ≥ 3 for which one more colour
improves the mean CIEDE2000 over the logo's pixels by under 10%. Two clean-ups
follow, both recorded in the `.json`: a colour that is only the anti-aliased
blend between two others along an edge is dropped (Kansei's grey), and
slivers under about 3 px wide take a neighbouring colour (otherwise every
edge gets a thin outline of a mid colour). Pixels are assigned after a light
blur (sigma 0.8) and a 3x3 majority filter.

**Trace.** On the quantized image:

- Potrace 1.16, once per colour layer (it traces two-tone bitmaps only), at
  its defaults written out: `-t 2 -a 1 -O 0.2`, coordinates in 1/10 px.
- VTracer 1.0.0, the official WebAssembly build (`@visioncortex/vtracer`),
  at its defaults (and, on the shape-label image only, also with
  `hierarchical: cutout, simplify: 1.5`): colour clustering, stacked, spline, filter speckle 4,
  colour precision 6, layer difference 16, corner threshold 60, length
  threshold 4, splice threshold 45, path precision 2, optimize 1.
- ImageTracerJS 1.2.6 at its defaults, given the quantized image's own palette
  so it doesn't re-quantize the shared start.

**Claude redraw.** Claude Opus 5.5 at xhigh effort, in a session that saw only
the prepared originals, never the tracer results. The model, prompt and
render helper are in [claude-redraw/PROMPT.md](claude-redraw/PROMPT.md); its
notes on each drawing are in `claude-redraw/NOTES.md`.

**Separate shapes from paint.** A hard edge is a colour change that is about
twice as steep at a fine scale (Gaussian sigma 1) as at a coarse one (sigma
3) and at least CIE76 2.5 per px; a fade is equally steep at both. Pixels
within CIE76 6 of the background colour seed the background; pixels further
than 12 from it and off any hard edge form shape seeds, one per connected
area; everything else joins the neighbouring seed closest in colour. Each
shape's paint is then fitted in gamma-encoded sRGB (the space SVG gradients
interpolate in): flat, linear or radial, with 2 or 3 stops. A richer model
is kept only if it lowers the mean CIEDE2000 by at least 1 and by 15%.

**Measure.** Each result is rendered with resvg at the prepared size over the
original's background and compared with the prepared original:

- *Points*: anchor points in the logo's paths, background shapes left out
  (a circle or ellipse counts 4, a rectangle 4).
- *Edges*: the same hard-edge detector runs on both; every 1 px hard-edge
  pixel of the original (chains under 20 px are noise and left out) is
  measured to the nearest result edge. Edges that fade into the background
  aren't hard edges, so they are left out, as the umbrella's rule asks.
- *Shape IoU*: the separated shapes are the reference. A shape is compared
  with the result's logo pixels in the zone of pixels nearest that shape,
  so a result that groups two touching shapes differently is judged on its
  outline, not its grouping. Judged for shapes over 2% of the logo whose
  outline is at least 90% hard edge.
- *Merged shapes*: from each SVG's own elements, rendered with one flat colour
  per element; a shape is merged when one element holds at least 20% of it
  and 20% of another shape. See-through elements (glows) count as paint, not
  shapes.
- *Colour*: CIEDE2000 inside each shape, leaving out a 2 px band along its
  edge: mean and 95th percentile.
- *Small sizes*: the logo without its background, in a square around the logo
  box, at 16, 32, 64 and 512 px. Every row is made the same way: the logo
  without its background at full size, then scaled down. The original fades
  out with its colour distance from the background (clear below CIE76 4,
  solid above 24). Vector results are drawn at four times full size first.
  Traced SVGs drop their background shapes through a mask that hides
  background-coloured shapes, including holes a stacked tracer paints on
  top, and are drawn without anti-aliasing so the hidden shapes add no
  colour to the logo's edges; scaling down smooths the edges. The Claude
  redraw drops its `#background` rect.

**Defects.** `scripts/defects.mjs` traces each shape's outline and finds
straight runs (within 2 px of a line for at least 80 px, and bowing less than
a circle of radius 1,500 px would, so a stretch of a large arc doesn't count)
and circular arcs (within 1.5 px of a circle of radius under 1,500 px), then
reports, per run, how the original bows and wobbles and how many anchor
points each method spends on it; near-circles; lettering stem widths; the knot's band widths; mirror and quarter-turn
symmetry; background noise; specks and seams in each trace; and the gaps and
stroke widths that drop under a pixel at 16 and 32 px.
