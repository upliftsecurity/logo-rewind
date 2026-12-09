# Architecture

Logo Rewind turns an AI-generated logo image into a clean, editable SVG, all
in the visitor's browser. This page says how the code is laid out, what it is
built with, and the rules that keep it that way. The document model every
phase works on has its own page, [DOCUMENT-MODEL.md](DOCUMENT-MODEL.md).

## Layout

| Path | What |
|------|------|
| `packages/engine` | `@logo-rewind/engine`: the document model, SVG reading and writing, image input, the measuring tools, separation (splitting an image into shapes and their paint), tracing (the shapes as rough outlines), and the timeline of versions. No UI, no DOM, no Canvas: it takes RGBA pixel buffers and returns the document model or SVG. |
| `packages/raster-node` | `@logo-rewind/raster-node`: the engine's rasterizer and tracer for Node, used by tests and, later, command-line tools. |
| `packages/fixtures` | `@logo-rewind/fixtures`: the test logos' manifest format and its checks, the corrections each needs after separation, and a Node reader for them. |
| `packages/evaluate` | `@logo-rewind/evaluate`: phase 9's evaluation, which runs v1 on logos held out of development and scores each result against the umbrella's targets ([EVALUATION.md](EVALUATION.md)). |
| `apps/web` | `@logo-rewind/web`: the browser app, with its browser tests in `e2e/`. |
| `fixtures/logos/` | The test logos: each logo's image and manifest ([README](../fixtures/logos/README.md)). |
| `fixtures/exports/` | The clean SVGs and favicon sets exported from the model fixtures, for the owner's check in Figma, Inkscape and browser tabs ([README](../fixtures/exports/README.md)). |
| `scripts/` | Repository checks: the engine's import boundary and the license allowlist, with their own tests, and agent-basis's check of the shared AI rules (`check_agent_basis.py`), which agent-basis's sync replaces. |
| `docs/` | This page, the document model, how results are measured, exporting, the small-size check, and the evaluation and its scorecard. `agent-rules/` holds the AI agents' rules for this project, and `agent-memory/` their notes. |
| `experiments/` | Experiments (phase 0). Each has its own `package.json` and CI workflow and is not part of the product's build. |

## Tools

| What | Choice | Why |
|------|--------|-----|
| Language | TypeScript 7, strict | Types catch model mistakes early. `tsc` only typechecks; Vite and Vitest run the TypeScript directly, so there is no separate compile step. Only syntax that can be erased is allowed (`erasableSyntaxOnly`), so Node 24 can also run the engine's files as they are. |
| Build tool | Vite 7 | Builds the browser app as static files. Vite 8 isn't used because it requires lightningcss, which is MPL-2.0 (see Licenses). |
| Test runner | Vitest 4 | Runs the engine's tests in Node with no DOM, as the engine must run. |
| UI library | Preact 10 | Components and hooks like React's, at a tenth of the size. The app is small and mostly canvases. |
| Browser tests | Playwright | Drives a real Chromium against the built app: opening files, the test logos, and the privacy checks. |
| Package manager | npm workspaces | One lockfile for every package; the license check reads it. |
| Node | 22 or later (CI uses 24) | |

## The engine

The engine is the only place where logo processing happens, so every way in
(the website now, and later a command-line tool, a Figma plugin or an MCP
connector) gets the same results.

- **No DOM, no Canvas, no Node.** It works on plain RGBA buffers
  (`RgbaImage`: width, height, straight-alpha bytes). Its only runtime
  dependency is `fast-png` (pure JavaScript), for the raster layers stored in
  its SVG files.
- **Rasterizing sits behind an interface.** Turning SVG into pixels needs a
  renderer, which the engine doesn't have. Code that needs pixels takes a
  `Rasterizer` (`rasterize(svg, width, height)`). The browser app supplies
  one built on the browser's canvas. Tests use `@logo-rewind/raster-node`,
  built on `@napi-rs/canvas`. That is Skia, the library Chrome draws with, so
  the two give near-identical pixels.
- **Image input.** `prepareImage()` makes the working copy of an opened image:
  if its longer side is over 2048 px it is scaled down to 2048 by area
  averaging, in premultiplied alpha, so transparent areas stay transparent
  and don't darken the edges next to them. `createDocument()` then starts a
  document from it.
- **Measuring tools.** `measureResult()` scores a result against the
  original and its shape-label map, to the umbrella issue's targets: shape
  overlap, edge distances, false edges, colour difference, real geometry and
  points (against VTracer's plain trace, given a tracer), plus a contrast
  ratio for small sizes. They draw through the same
  `Rasterizer`. [MEASURING.md](MEASURING.md) defines each measurement.
- **Separation.** The `separate` step (`separateStep`, code in
  `packages/engine/src/separate/`) crops the opened image to its logo at the
  measuring scale and splits it into shapes along its hard edges (on a
  small image enlarged more than twice, judged as if enlarged twice). A thin
  strip of the background's colour between two shapes, which the split gives
  to the shapes where it is too thin to hold a seed, goes back to the
  background whole. A shape of one solid colour grows only up to its own
  hard edges, so the pale middle of a glow behind it, too faint to seed a
  shape of its own, goes to the glow or the background, not to the shape in
  front that reaches it first; so does each blurred pixel along that edge
  whose colour is nearer the pale middle's than the shape's. Where the
  shapes span fewer than the label contract's 1,000 px, because the
  background took the faint outskirts the crop took in, such as a glow's
  far reach, it crops again to the box the shapes fill.
  It joins pieces of one shape that another shape cuts apart. A straight or
  cut join needs the pieces to line up across the shape that cuts them,
  which keeps apart two shapes that only pass on either side of a third, or
  a stripe and the next one over. An arc join, for a broken ring, needs an
  end whose run curves, which a circle fits clearly better than a line.
  Pieces that touch each other are never joined: an edge between them, not
  another shape, parts them. It finds how see-through each shape is
  and where its outline fades out, finds glows that run across several shapes, and fits each
  shape's paint under any glow. It writes a
  document cropped to the logo, holding the opened image, the paint samples
  (with that transparency), the shape-label map with each label's paint and
  its warnings (where shading decides which shape is on top; texture,
  photo-like detail or sparkles), the outlines marked hard or fade, and each
  glow as a layer of its own with a region naming the shapes it lies over.
  An image with transparency keeps its own. Two more steps correct a
  split (`correct.ts`): `merge-shapes` joins shapes, and `split-shape` cuts
  one apart along a line; each fits the paint of the shapes it makes again
  (see [DOCUMENT-MODEL.md](DOCUMENT-MODEL.md), "Corrections"). The test
  logos' manifests check separation, with the corrections each logo needs
  (`SEPARATION_CORRECTIONS` in `packages/fixtures/src/separation.ts`):
  `packages/fixtures/test/separation.test.ts`. The steps follow phase 0's
  separation (`experiments/phase-0`); the engine's tests check that it still
  gives phase 0's results on phase 0's fixtures, but for thin strips between
  shapes, which phase 0 left to the shapes.
- **Tracing.** The `trace` step (`traceStep`, code in
  `packages/engine/src/trace/`) traces a separated version's shape-label map
  with VTracer 1.0 into rough outlines: one path shape per label, keeping
  its label ID, painted with separation's fit for it (see
  [DOCUMENT-MODEL.md](DOCUMENT-MODEL.md), "Tracing"). VTracer is Rust
  compiled to WebAssembly. Its npm package, `@visioncortex/vtracer`, ships
  the `.wasm` file with a loader that reads it from disk, so that loader runs
  in Node only. The engine has its own loader for the same file
  (`trace/vtracer-wasm.ts`, adapted from the package's), which is handed the
  compiled module: `createTracer(module)`. So the engine still reads no
  files, and the browser and Node trace with the same code. In Node,
  `loadTracer()` from `@logo-rewind/raster-node` compiles the package's
  file. The loader checks that the module asks for exactly the imports it
  gives, so a VTracer whose generated code differs is refused rather than
  run; the package is pinned at 1.0.0. The step needs a tracer, so whoever
  registers it gives one: `traceStep(tracer)`; the app's worker fetches the
  site's own copy of the file at the first trace (see The app, "Shapes").
  The test logos are traced in Node (`packages/fixtures/test/trace.test.ts`)
  and in the browser (`apps/web/e2e/trace.spec.ts`), and measured against
  the original beside their shape-label maps drawn pixel for pixel
  (`packages/fixtures/src/trace.ts`).
- **Fitting.** The `fit` step (`fitStep`, code in `packages/engine/src/fit/`)
  puts exact geometry in place of the traced outlines, fitted to the
  shape-label map itself rather than to the trace (see
  [DOCUMENT-MODEL.md](DOCUMENT-MODEL.md), "Fitting"). It splits the map's
  outlines into boundaries, each a line of pixel edges between two regions,
  ending where three or more meet (`graph.ts`), and fits each boundary once,
  so two shapes that touch draw the same curve. On each boundary it first
  places the umbrella's straight runs and circles, found on the measuring
  frame exactly as the real-geometry check finds them (`features.ts`), so
  the fit draws what the check looks for, and then every other straight
  stretch that runs from a corner, which the check's search can pass over
  but a search along the original's edges can find, and every whole circle
  within 2.5 px rather than 2, which the map's pixel steps hide from the
  check, and every round part within 2.5 px where the original image's own
  edges along it lie within 2 px of one circle (`original.ts`). Then it
  finds the points where straight edges meet that the map
  splits into several junctions, and those where a shape's straight side
  touches another shape's circle, where the map gives the two a boundary
  along both, so the side is one line and the circle whole; the corners and
  the knots between pieces,
  makes each stretch between corners that fits a line or a circle one line
  or one arc, and puts each sharp
  corner's point where its sides meet, beyond the pixels that round it off
  or lose a narrow point's end (`knots.ts`); ends each line beside a rounded
  corner drawn as curves where one curve leaving it along it follows the
  corner to the other line, on an edge against the background or a boundary
  all round a shape (`corners.ts`); and fits the rest with the
  fewest cubic Béziers within tolerance, joined smoothly (`draw.ts`). A shape
  whose outline is one circle, ellipse, rectangle or rounded rectangle
  becomes that typed shape (`typed.ts`). The step needs no tracer of its
  own and runs on any traced version. The test logos are fitted in Node
  (`packages/fixtures/test/fit.test.ts`) and in the browser
  (`apps/web/e2e/fit.spec.ts`), and measured as traces are, against the
  targets in `packages/fixtures/src/fit.ts`.
- **Stacking.** The fit then stacks the shapes (`stack.ts`; see
  [DOCUMENT-MODEL.md](DOCUMENT-MODEL.md), "Stacking"): each shape below
  another carries on under it. For each shape it finds, on a window of the
  label map, where it may go (under shapes above it that hide it) and how
  far from what it may not go under, follows each run of boundaries it
  shares with shapes above it, and draws a continuation at the depth chosen
  for each shape above (`balance.ts`, which models the coverage at 16 and
  32 px over placements across a pixel), keeping straight runs one line and
  its anchor points off the runs the measuring tools read, and its own
  circle whole where a shape above touches it, the continuation there an
  outline of its own. Where it takes
  fewer points, it instead draws the shape as one region, everything it may
  cover, so a shape under several others has no hole for each. A shape that
  fades into the background either side of the shapes above it, such as a
  glow behind a candle, goes across under them in one segment where only
  they lie between, so its outline is its fade and that segment. The test
  logos are stacked and checked in Node (`packages/fixtures/test/stack.test.ts`)
  against the limits in `packages/fixtures/src/stack.ts`.
- **Lettering.** The fit also finds the lettering (`lettering.ts`; see
  [DOCUMENT-MODEL.md](DOCUMENT-MODEL.md), "Lettering"): rows of
  letter-sized shapes on one baseline, measured by their boxes on the label
  map, with small parts such as an i's dot. Each line of text becomes a
  region flagged `lettering`. Its letters are fitted like any other outline;
  the flag tells later phases to leave them alone. The `flag-lettering` and
  `unflag-lettering` steps change it by hand. The test logos' lettering is
  checked against their manifests in `packages/fixtures/test/fit.test.ts`
  and `apps/web/e2e/fit.spec.ts`.
- **Repainting.** The `repaint` step (`repaintStep`, code in
  `packages/engine/src/repaint/`) paints each fitted shape again with the
  paint it has in the original (see [DOCUMENT-MODEL.md](DOCUMENT-MODEL.md),
  "Repainting"). It finds where each shape shows from the fitted outlines
  (`cover.ts`: the pixel centres each outline covers, the shapes painted in
  order), and there fits the shape's flat colour and its straight, circular
  and oval gradients with separation's fitting (`separate/paint.ts`), each
  stop now carrying an opacity. It keeps the simplest fill that meets the
  colour target, or a fade a person can see. A shape a shading-order warning
  names stays opaque and darkens, a shape others carry on under stays
  opaque, and every other shape fades out where the original does. Where
  its outline fades into the background, its gradients' opacity is fitted
  toward none there and ends at a few percent, and it also gets gradients
  with a flat middle, as a glow's pale middle is, coloured to match the
  original over the background; a shape kept flat has one opacity out to
  its outline. Shading
  no 2–3 stop gradient draws is flagged `complex-shading`. Each glow
  separation found becomes a glow in the document (`glow.ts`), drawn once
  over its shapes' visible parts, an outline the fit draws from its shapes'
  own boundaries (`groupOutlines()` in `fit/fit.ts`). Its radial gradients
  are fitted to the colour the glow's layer shows over its shapes, one more
  while its shapes, fitted under it, can't meet the colour target. The test
  logos are repainted and checked in Node
  (`packages/fixtures/test/repaint.test.ts`) and in the browser
  (`apps/web/e2e/repaint.spec.ts`) against the limits in
  `packages/fixtures/src/repaint.ts`. A shape it paints solid keeps the
  gradient it would take otherwise. The `paint-solid`, `paint-gradient` and
  `set-flat-color` steps (`repaint/by-hand.ts`) switch a shape between solid,
  in its flat colour, and that gradient, and change its flat colour, by
  hand.
- **Suggestions.** Accepted suggestions are constraints the fitted outlines
  hold exactly, kept in the document (see
  [DOCUMENT-MODEL.md](DOCUMENT-MODEL.md), "Accepting suggestions"). The
  `accept-suggestion` and `revert-suggestion` steps (`suggest/accept.ts`)
  fit the label map again as the fit step does and solve the whole set at
  once (`fit/solve.ts`), so the result depends only on the set. Each piece a
  constraint names is found on the fit as made from the map alone, and lies
  on a line, circle or ellipse: pieces one constraint joins share one, as do
  all the pieces of one of the umbrella's runs or circles. Each is the one
  that best fits its pieces' samples while the constraints hold: lines in
  closed form, each set of tied directions from all their samples at once;
  circles and ellipses by least squares (Levenberg–Marquardt), tied radii
  and centres one value among them. The knots at their ends move onto them,
  to where two cross, or onto a line or arc the fit drew itself next to them
  (as far off as twice the curves moved from the knot, and a few pixels
  more), and the curves between are fitted again (`draw.ts`); two lines less
  than 20° apart don't move a knot to where they cross, but onto the solved
  one. Where the outline passes a moved knot smoothly, the curve beyond is
  carried with it first: moved and turned as the knot moved and turned,
  easing back onto its own pixels over 30 times as far as the knot moved, so
  it leaves the knot as it did on the fit. A width's side drawn as curves
  that runs on from the line or circle there is carried with its band
  instead: it and the sides a width pairs with it or with that line or
  circle move as the knot moved, less the further they lie from where it
  was, so the band's two sides move together and keep the width they had
  until the width holds them, as below.
  Widths (`fit/widths.ts`) hold two lines parallel and two circles
  concentric in the solve itself; a side drawn as curves keeps the width
  after it, its facing samples moved onto the other side carried out by the
  width (or both sides onto their middle line carried out by half of it) and
  drawn again through them closely. Where a middle line runs on from a
  stretch held to a line or circle, it starts on that one carried out by
  half the width, in place and direction, and eases back onto its own over
  twice the width or more, so a band's curves carry on from its straight
  sides without a step. A side held to an ellipse is held all
  along it, however far it lay from the width, and is drawn as curves where
  the fit drew a line or an arc that nothing else holds, so a band one of
  whose sides is made an ellipse keeps its width. Each stretch so held is
  reported, with its width and the constraint and pair holding it (`held` on
  `solveAndStack`'s result). A centre moved onto a line or curve is solved
  after the curves it moves onto. Rounded corners (`fit/corners.ts`) are
  made arcs after the rest of the solve, between the lines either side as
  drawn, a straight tail of the corner's own piece split off as a line
  where it runs on to a sharp corner. Missing gaps (`fit/gaps.ts`) are cut
  into the label map before anything is fitted, from its boundaries alone,
  and both gaps held one width as a width constraint holds them, the shape
  behind's edges following the front shape's. The map is fitted uncut too:
  a piece of the cut fit that the cut and the solve both leave as they were
  is drawn as the uncut fit draws it, and the stacking takes its depths
  from the uncut fit. Centring (`fit/centred.ts`) comes after everything:
  the shapes it moves are drawn as solved, shifted, with the stretches
  solving reports on them, and their pixels move on the label map the
  whole pixels nearest the shift. Along one line a shape is moved once, but
  where one centring lies inside another (its shapes and those it centres
  them on all move with the other's, as the eye's iris centred in the eye
  and the mark centred on the lettering), the inner one is done first.
  Symmetries (`fit/symmetry.ts`) come first: each one's line or centre is
  the one the boundaries it pairs best fit, shared where two lie close. The
  boundaries it pairs are walked as paths and cut where they cross from one
  part of the plane about it to another; each stretch in one part (the
  wedge) is averaged with its copies mapped into the wedge, each copy
  matched to it in order after turning it onto the stretch as well as it
  fits. Its corners, and the places where a line or arc gives way to a
  curve, lie where the copies' do on average, where every copy has one; and
  the averaged stretches are solved with the other constraints, their pieces
  tied across the wedge's lines. Every copy is then drawn as the wedge's
  drawing mapped (`fit/drawing.ts`), cut where another shape's line cuts it;
  where the other constraints moved the wedge's drawing, each boundary's
  samples move with it first, so a stretch's copy is found as the symmetry
  alone would find it.
  A junction outside the wedge where the same boundaries meet as at one
  inside it, within 24 label px, is that one's copy. A boundary with no
  partner keeps its own fit; where one has none anywhere along it, its
  junctions stay where the fit has them, and the boundaries meeting there
  keep their own fit from them until their copies agree with it. The solve
  says where it kept a boundary's own fit so (`own` on `solveAndStack`'s
  result): between a boundary's copies, on the wedge's drawing where no copy
  is drawn from it, and along a boundary with no copy anywhere. Solved
  outlines are drawn back into a label map at pixel centres (`fit/fill.ts`):
  a solve that would make two shapes touch that didn't stops, and the shapes
  are stacked on the fitted map with the pixels the solved outlines moved
  drawn afresh, as are, within 2 px of those or alone inside another shape,
  the pixels the fit's tolerance gave a shape neither drawing gives them.
  Each shape's own gradient moves with the box of its visible outline, a
  glow's gradients with the box of the glow's outline, which is drawn again
  from the solved boundaries. Mirrored paint (`suggest/paint.ts`) holds
  paint, not outlines: in the units of those same boxes, so that it holds
  whatever else is accepted, two shapes' paint is made mirror images, and a
  shape's or a glow's symmetric across its box's middle line; where the
  outlines are mirror images, that is their own line. A gradient is the
  average of the paint and its mirror image, sampled at points over the
  shapes on the label map and fitted again along the geometry of either, the
  closer fit, or its own made symmetric; a glow's gradients are paired with
  their images first. Two shapes take one flat colour. Accepting one keeps
  what its shapes or glow were painted with before, which solving paints from
  and reverting restores; painting a shape by hand drops the mirrored paint
  that holds it, and repainting drops them all. How closely outlines hold a
  symmetry is measured on the outlines alone (`measure/symmetry.ts`), the line or centre
  found from them, the stretches the solve kept as fitted left out when
  given. The test logos are solved with hand-written suggestions in Node
  (`packages/fixtures/test/solved.ts`, which the `solve*.test.ts` files
  next to it run, each on some of the logos), against the limits in
  `packages/fixtures/src/solve.ts` and, for symmetries, the places #7 says
  have no partner and how much the solve may keep as fitted
  (`packages/fixtures/src/symmetry.ts`); widths, corners, centres moved
  onto a line or curve, centring and missing gaps are measured on the cut
  outlines (`packages/fixtures/src/placement.ts`), a width along curves on
  the stretches the solve says it holds, but where a symmetry keeps the fit;
  mirrored paint in the boxes of the visible outlines
  (`packages/fixtures/src/paint.ts`).
- **Finding suggestions.** `findSuggestions()` (`suggest/find.ts`) finds
  the fixes a designer would make on the fit as made from the label map
  alone, the one solving starts from, so what it finds stays as it is when a
  suggestion is accepted, and each suggestion's id is the same every time.
  Lettering, stretches that are mostly fades, and boundaries the fit draws
  as a point, are left out; a line of
  lettering is only something a mark is centred on. Each suggestion names
  the shapes it changes, how far off they are and what accepting does, and
  holds constraints that name their pieces as solving does. Symmetries
  (`suggest/symmetry.ts`) are measured on the fit's boundary samples, each
  point mapped against the outline it maps onto, about the line or centre
  they best fit: two shapes as mirror images or under a half turn, whichever
  holds better; shapes a half turn maps onto each other about one centre, a
  shape onto two that touch included, as one suggestion; and a shape
  symmetric with itself, every mirror and turn it has, as one. A shape drawn
  wholly as circles of one centre is symmetric about any line through it: it
  is centred in the shape round it instead. Mirrored paint
  (`suggest/paint.ts`) is found from the symmetries, those that hold as
  drawn too: two mirror images both painted solid or both with gradients of
  their own, a shape symmetric with itself painted with one, and a glow over
  shapes that are, across one line, mirror images or symmetric; each where
  its paint, as it was before any mirrored paint accepted, differs from its
  mirror image by half a percent of full colour or opacity or more.
  Lines (`suggest/lines.ts`) nearly horizontal, vertical or at 45° are one
  suggestion for each, the ones nearly in line made one line in it.
  Circles (`suggest/round.ts`): arcs of nearly one radius, circles of
  nearly one centre, curves a circle fits closely, and stretches of one
  boundary that lie on one ellipse, found by trying each side of its bands.
  Where curves made a circle are one side of a band, those on the other
  side are made a circle of the same centre, the band keeping its width;
  where the other side isn't one circle, they aren't offered. An ellipse
  keeps every band it makes a side of one width: as the group of bands made
  one width that holds them does, where one does, so the two can be
  accepted together, the rest (a missing gap's edge among them) each at its
  own width. Rings on its band are centred on it, and a broken circle
  centred near it is centred on it, made circles as above. A whole edge (a
  closed loop of an outline, whatever pieces draw it) that the fit draws by
  pieces other than one circle, and that lies within #1's 2 px of a circle
  and half a pixel more for the map's pixel steps, or within its 2 px of an
  ellipse less than 1.15 times as long as wide, is offered as one exact
  circle; a ring's two such edges, or one such edge and one the fit draws
  as one circle, as two circles of one centre. Made-up designed near-round edges of radius
  100 to 300 px (rounded squares, superellipses, discs with a flat or a
  notch) lie further off any ellipse and aren't offered; a small one just
  past the 2 px line can be: a disc of radius 35 or 40 px with a flat 8% of
  its radius deep is. No other circle suggestion names that edge's pieces.
  Each such suggestion names the circles it makes (`circles`), which the
  evaluation matches with the circles a logo's notes list
  ([EVALUATION.md](EVALUATION.md)). Accepted, a closed boundary solved onto
  one circle is drawn as a whole circle, two half arcs. Sizes (`suggest/sizes.ts`): rounded corners, measured as
  `fit/corners.ts` would make them arcs; bands and gaps, found by going
  straight across from each piece on the label map, on through what is
  painted over it, to the outline opposite, at a steady width for at least
  twice it. Placement (`suggest/placement.ts`): a mark centred on its line of
  lettering, on a round shape's or circle's centre where one is near the
  line; a round shape centred in the shape round it; and a missing gap, where
  one shape crosses another with a gap on one side and touches it on the
  other, and has gaps on both sides where it crosses elsewhere. The edges a
  missing gap parts are left out of every other suggestion, and the two it
  names out of every band and gap. Two suggestions conflict where solving
  them together stops before it fits anything (`SolveInput`'s `checkOnly`,
  in `suggest/conflicts.ts`, the symmetries read with the rest where there
  are both), where two symmetries take one shape with different shapes,
  where two centrings move a shape two ways along one line, or where two
  mirrored paints paint one shape or one glow; a mirrored paint conflicts with
  nothing else. A suggestion that stops on its own isn't offered. On the
  test logos (`packages/fixtures/test/find.test.ts`) the suggestions cover every
  relationship the manifests list, by kind and shapes, in the table in
  `packages/fixtures/src/suggestions.ts`, with at most 3 others a logo; each
  holds on its own and with the rest; the lotus's mirrored paints keep every
  shape the colour target judges within it; and finding takes no longer than
  separating.
- **Export.** `packages/engine/src/export/` frames the logo for the clean
  SVGs and the favicon set, and writes them: the gradient version and the
  flat version, for editors, and the favicon set, with its light and dark
  colours and its zip. [EXPORT.md](EXPORT.md) gives the rules.
- **Small sizes.** `checkSmallSizes()` (code in `packages/engine/src/small/`)
  draws the logo without its background at icon sizes, densities,
  backgrounds and versions, and warns about thin parts, gaps that close and
  low contrast there; `SmallSizeChecker` gives the same views one at a time,
  for the app's "Small sizes" panel. [SMALL-SIZES.md](SMALL-SIZES.md) gives
  the rules and their numbers.
- **The timeline.** `Timeline` (code in `packages/engine/src/timeline/`)
  keeps every version of a logo as a tree of steps, each version stored
  whole, with the pixel arrays versions share stored once. Where it stores
  them sits behind an interface, `TimelineStore`: the engine has one in
  memory, and the app keeps history in IndexedDB. The rules every step kind
  follows so the timeline can keep its versions are in
  [DOCUMENT-MODEL.md](DOCUMENT-MODEL.md), "Steps and versions".

### How the boundary is enforced

`npm run build` fails if the engine reaches outside itself, checked two ways:

1. `scripts/check-engine-imports.mjs` reads every import in
   `packages/engine/src`. It fails on a path that leaves the engine (such as
   app code), Node's modules, any package not in the engine's
   `dependencies`, `require()`, a dynamic import of a computed path, and
   `/// <reference>` directives.
2. The engine's `tsconfig.json` has `rootDir: src` (an import from outside
   fails with TS6059), no DOM library and no Node types. Using `document`,
   `HTMLCanvasElement` or `Buffer` fails typechecking.

The engine's tests run in Vitest's Node environment, and one test checks that
no DOM or canvas globals exist while the engine works.

## The app

`apps/web` is a static site: `npm run build` writes it to `apps/web/dist`.

- **The engine runs in a Web Worker.** The page reads the file's bytes and
  hands them to the worker, which decodes them, makes the working copy with
  `prepareImage()` and starts the logo's timeline; the page gets the current
  version's picture back to show. Steps run in the same worker, which
  answers requests one at a time, in the order they came. The small-size
  check runs there too, beside that queue rather than in it: a request
  waits only while the check works between two drawings, up to a few
  seconds as it sets up a version, not for the minutes a check can take at
  the largest sizes (docs/SMALL-SIZES.md, "In the app"). The export itself
  also runs beside the queue (see Exporting). The step kinds it
  runs are registered in `apps/web/src/worker/steps.ts`. The worker is built
  into the page's script and started from a `blob:` URL so that the page's
  Content Security Policy covers it (see Privacy).
- **Opening images.** Drag and drop, the file picker, or paste. The format is
  read from the file's first bytes, not its name: PNG, JPEG and WebP open,
  anything else gets a message saying so. PNGs are decoded by the engine
  (`decodePng`), which keeps the colours of transparent pixels exactly; JPEG
  and WebP by the browser (`createImageBitmap`, in the worker). Images over
  50 million pixels are refused rather than risk running out of memory.
- **Rasterizing.** `CanvasRasterizer` draws SVG through an `<img>` and a
  canvas. It sizes the SVG with the engine's `sizeSvg()`, as the Node
  rasterizer does, so both draw vectors at the target size; a browser test
  checks that the two give near-identical pixels. A worker can't draw SVG,
  so engine work in the worker that draws takes a `PageRasterizer`
  (`apps/web/src/raster-bridge.ts`): it sends the SVG and size to the page
  with an id, the page draws it with `CanvasRasterizer` and sends the pixels
  back, moving their buffer, or the error, under the same id. The worker
  takes these answers as they arrive, outside its queue, since the request
  that asked for them is the one being answered.
- **History.** The worker keeps the open logo's `Timeline`, stored in
  IndexedDB (`apps/web/src/worker/idb-store.ts`) so it survives a reload: on
  start, the worker reopens the logo used last, at the version that was
  current. The database has three object stores: `timelines`, `versions`
  (keyed by timeline and version) and `pixels` (keyed by timeline and pixel
  id), with each pixel array gzip-compressed (`CompressionStream`) and kept
  with its type and length. Each save is one transaction. Saves happen
  behind the steps, so a version shows as soon as its step has run, and
  compressing gives way to the next request between chunks. If IndexedDB
  won't open, the timeline is kept in memory (`MemoryStore`); if the browser
  refuses a save (out of room, or any other error), the timeline stops
  saving, as the engine describes. Either way the history panel says history
  won't survive a reload, and why. The engine's store tests run against the
  IndexedDB store too, through `fake-indexeddb`.
- **The size cap.** Stored history is kept under 250 MB, counted as the
  store counts it (pixel arrays compressed, the rest as JSON). The engine's
  `CappedStore` wraps the IndexedDB store: before each save, it adds the
  most the save can add (its record as JSON and its new pixel arrays
  uncompressed) to the total. If the logo would go over the cap by itself,
  the save is refused and the logo stops saving, as for any refusal. If the
  total would go over, whole logos are removed, the least recently used
  first, until there is room, and the page names them until the visitor
  dismisses the note. A logo open in any tab is never removed: each tab's
  worker holds a shared Web Lock (`logo-rewind:timeline:<id>`) on the logo
  it has open, and on one it has just left until that logo's saves are
  done, and a tab takes that lock before it loads a logo. The cap claims
  each logo it removes with an exclusive lock on the same name, granted
  only if no tab holds or is waiting for one, and holds every claim until
  its logo is gone, so no tab opens a logo while it is being removed; a
  logo it can't claim is skipped. If only removing open logos would make
  room, nothing is removed and the save is refused. Tabs check the cap
  separately, so two saving at the same moment can go over it by as much
  as they add.
- **Your logos.** The page lists every logo whose history is kept, most
  recently used first, to reopen (at the version that was current) or
  delete. Deleting asks first, waits for the logo's saves to land, then
  removes its records under an exclusive Web Lock, so a logo open in
  another tab can't be deleted; deleting the open logo closes it.
  The page doesn't ask the browser for persistent storage: Firefox would ask
  the visitor on a first visit, and it would keep their images on disk for
  longer than they may expect. The list says instead that the browser may
  clear history on its own.
- **The history panel** lists each version by its step's label, with
  branches indented under the version they start from and the current
  version marked; choosing one goes to it. Back and Forward are buttons and
  keys: ⌘Z and ⇧⌘Z on a Mac, Ctrl+Z and Ctrl+Shift+Z (or Ctrl+Y) elsewhere.
  The platform is read from `navigator.userAgentData.platform`, else
  `navigator.platform`, and the buttons' titles name its keys. A text field
  with focus keeps the keys for its own undo. The main view shows the
  current version's picture (`versionPicture()`): its shapes, else its
  shape-label map, else the opened image.
- **Shapes.** The panel beside the picture offers to separate a version
  that shows the opened image into shapes. On a shape map, the picture
  outlines every shape (dark on light shapes, light on dark ones, so two of
  one colour that touch can be told apart), and boxes the places separation
  warns about, with a line for each kind of warning. Clicking a shape
  selects it, and Shift-clicking selects more; Escape clears the selection.
  Merge joins the shapes selected; Split, with one selected, waits for a line
  dragged across it and cuts it there. Once the shapes are right, Trace
  outlines traces them. Each runs as a step, so it is a version in the
  history like any other, and a step's error is shown as it is. A traced
  version shows its shapes and how many there are; merges and splits are
  made on the shape map, back in the history, and traced again. The first
  trace in a worker downloads VTracer's `.wasm` file from the site itself
  and compiles it (`apps/web/src/worker/tracer.ts`); Vite gives the file's
  path, which the worker resolves against the page's address, since its
  own is a `blob:` URL. A download that fails says so and is tried again at
  the next trace.
  A traced version offers Fit outlines (the `fit` step). On a fitted
  version (made by a fit, or from a version a fit made), the picture boxes
  each line of lettering, and the panel names its shapes and says that they
  are matched to no font. Clicking a shape selects it there too: the frontmost
  shape whose outline holds the point (the picture's `shapes`, see
  `versionPicture()`). The panel flags the shapes selected as lettering or
  unflags them, each a step.
  A fitted version offers Repaint (the `repaint` step). On a repainted
  version (made by a repaint, or from a version a repaint made), the picture
  boxes each shape flagged as complex shading and the panel names them. The
  panel switches the picture between the logo with its gradients and its
  flat version (the picture's `flatSvg`); a switch to another logo shows it
  with its gradients again. The shapes selected can be painted solid, in
  their flat colours, or with their gradients, and given a new flat colour,
  each a step (`paint-solid`, `paint-gradient`, `set-flat-color`). Each is
  offered only when it would change something; painting with gradients
  waits until every shape selected has one, and the panel names those
  without one.
- **Suggestions.** On a repainted version, the Suggestions panel, below
  the Shapes panel, offers to find suggestions (`findSuggestions()`, see
  Finding suggestions), then lists them by kind, numbered in the order
  found, each open or accepted, with the numbers of those it conflicts with.
  What is found doesn't depend on what is accepted, so the numbers stay as
  they are when one is accepted or reverted. Once asked, the panel finds
  them for each repainted version of the logo it shows. The worker finds
  them in turn with the other requests, so a move through history waits
  for a find under way: that is why it waits to be asked. It keeps them,
  and each preview, with the version's document
  (`apps/web/src/worker/suggestions.ts`), so going back to a version doesn't
  find them again. Choosing an open suggestion previews it in the main
  view: the worker solves the version with it accepted too
  (`solveAndStack()`), and the page draws the shapes
  it changes as they are now beside as accepting it would make them, each
  over the original image on the opened image's frame, as comparing
  versions draws it: the logo within their visible outlines, at an
  adjustable opacity, and the outlines. Where accepting it would stop, the
  preview says why. Accept and Revert run the `accept-suggestion` and
  `revert-suggestion` steps, so each makes a version; Accept is offered
  only while no suggestion it conflicts with is accepted. The browser tests
  (`apps/web/e2e/suggestions.spec.ts`) check on every test logo that the
  panel lists what Node finds on the same version, that the preview draws
  the outlines Node's solve gives over the original image's pixels, that
  accepting and then reverting each make a version drawn as Node's steps
  draw it, the reverted one the version before accepting and drawn as it,
  and that finding, accepting and reverting each take no longer than
  separating.
- **Comparing versions.** Marking two versions in the history panel shows
  them side by side, or one over the other at an adjustable opacity or as
  differences only. Both are drawn on the opened image's frame: each
  version's picture is placed through its `source` layer (`placement`, see
  `versionPicture()`) and clipped to its logo, so a version that cropped and
  scaled the logo sits where it came from. The frame is scaled so the finer
  version keeps the detail it has on its own, at most 2048 px on the longer
  side.
- **Comparing with an SVG.** The current version's picture can show any SVG
  drawn over it, at an adjustable opacity or as a difference, for checking a
  result by eye.
- **Exporting.** The export panel, below the history panel, works on the
  current version once it has shapes: it downloads the gradient and the flat
  SVG and the favicon set (as a zip), with the choices
  [EXPORT.md](EXPORT.md) describes, and shows the icons at their real size
  in the main view, on a light and a dark tab. Making a favicon set takes
  seconds, so the worker reads the version's document in turn with the
  other requests but makes the export beside them, one export at a time;
  moves through history don't wait for it. A favicon set asked for while
  another is being made stops the older one at its next drawing. The panel
  is made afresh, with the default choices, for each version.
- **Test logos and test steps.** The dev server (`npm run dev -w
  @logo-rewind/web`) and the fixtures build (`vite build --mode fixtures`,
  used by the browser tests) offer the logos in `fixtures/logos` from a
  menu, and three steps for trying the timeline
  (`apps/web/src/worker/test-steps.ts`): `test-shapes` puts an SVG's shapes
  into the version, `test-crop` crops and scales the logo's coordinates as
  separation does, and `test-labels` makes a shape-label map from the
  image's colours. The production build leaves all of them out, so the
  owner's logos are not published with the site. In the fixtures build
  only, for the browser tests, `?storage=off` makes opening IndexedDB fail
  and `?cap=` sets a lower size cap, in megabytes. In that build only, the
  worker also gives the open version whole, layers and all, as SVG
  (`testDocumentSvg`), so the tests can measure a trace made in the
  browser, and says when the open logo's saves so far are done
  (`testSaved`), so a test can reload the page without losing a step it
  has just made.

## Privacy

Images never leave the visitor's computer. A logo's history, the opened
image's pixels included, is kept in the browser's IndexedDB for this site, on
the visitor's computer, until the visitor deletes it, the size cap removes
it, or the browser clears it (as it may when the disk runs low, or Safari
after a week of use without a visit). The page says so beside the list of
logos. Two things make sure nothing is sent anywhere:

1. **A Content Security Policy** in a `<meta>` tag in every build, so it
   holds wherever the site is hosted:
   `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'`.
   The page can load from and connect to its own origin only.
   `'wasm-unsafe-eval'` lets the engine's worker compile WebAssembly: the
   tracer, VTracer, which it fetches from the site's own origin like any
   script. It allows nothing else: no `eval` of JavaScript, and nothing from
   another origin. A worker
   loaded from its own URL would follow only a policy sent in its HTTP
   headers, which a `<meta>` tag can't set, so it could reach any site; the
   engine's worker is started from a `blob:` URL, which inherits the page's
   policy. The dev server runs without the policy (its live reloading needs
   inline styles).
2. **Browser tests** (`apps/web/e2e/privacy.spec.ts`) record every request
   while the app opens images in each format, by each route, every test
   logo, separates and traces one (fetching the tracer once, from the site),
   and draws an SVG that tries to load from elsewhere; and while the
   production build, served under the path GitHub Pages gives the site,
   takes a test logo through every step to its exports. Each request must be
   a `GET` to the site's own origin, with no body and no query. A trap server on
   another origin then checks that `fetch`, `XMLHttpRequest`, images and
   WebSockets from the page, and `fetch` from the engine's worker, are all
   refused, and that the trap receives nothing.

## Licenses

Every dependency, direct or indirect, dev or not, must carry a license that
is MIT or compatible with distributing this project under MIT. The allowed
licenses are listed in [`license-allowlist.json`](../license-allowlist.json):
MIT, MIT-0, ISC, BSD-2-Clause, BSD-3-Clause, 0BSD, Apache-2.0, Zlib, CC0-1.0,
Unlicense and BlueOak-1.0.0. Apache-2.0 is there for TypeScript,
Playwright and fake-indexeddb.

`scripts/check-licenses.mjs` reads the license npm records for each package in
`package-lock.json`, so it also checks optional platform packages that aren't
installed on the machine running it. It understands SPDX expressions: `A OR B`
passes if either side is allowed, `A AND B` only if both are, and anything it
can't read fails. Per-package exceptions go in the allowlist's `packages`
field with a reason, and only with the owner's agreement; there are none.

VTracer (`@visioncortex/vtracer`) is MIT OR Apache-2.0. The engine's
loader for it is adapted from the package's own, and says so, with its
license, at its top.

The site serves third-party code: npm packages' code inside its scripts,
and VTracer's `.wasm` file as it is, which holds VTracer's own Rust code,
the Rust crates it is built with and the Rust standard library. Their
licenses ask for their notices to go with every copy, so the site serves
them too, in `third-party-notices.txt` beside its pages
(`apps/web/public/third-party-notices.txt`), each with its license text.
VTracer's package carries no license file, so its notice is the MIT
license from its repository, as at the top of the engine's loader.

The crates in VTracer's file are those of VTracer's `vtracer-wasm` crate at
1.0.0 for `wasm32-unknown-unknown`, as `cargo metadata` resolves them,
without dev dependencies, build dependencies and procedural macros, which
run while it is built rather than going into it; the repository keeps no
lockfile for that crate, so each crate whose sources the file names is
pinned to the version it names. Where a crate offers a choice, the notice
uses MIT, else BSD, else Zlib, else Apache-2.0. A crate whose license file
has no copyright line gets one naming its authors from its manifest. The
standard library brings `dlmalloc` and `hashbrown`, which the file names;
the rest of it is the Rust project's own code. Updating VTracer means
listing its crates again this way.

The license check fails when an npm package the site's code can come from
(the app's dependencies and theirs, through the engine's, read from the
lockfile) has no notice with its license text, or when a crate whose
sources VTracer's installed file names (`<crate>-<version>/src/` paths,
which Rust keeps for panic messages) has no notice for that version. Not
every crate leaves such a path, so the crate check is a floor: it catches a
new VTracer that brings crates the notices don't name.

Copyleft licenses such as GPL and MPL fail the check, including in build
tools. That is why the repository uses Vite 7 and not Vite 8, and why the Node
rasterizer uses `@napi-rs/canvas` (MIT) and not resvg-js (MPL-2.0).

## Commands

```sh
npm ci                  # install exactly what package-lock.json lists
npm test                # every test (Vitest)
npm run typecheck       # TypeScript, package by package
npm run build           # engine import check + typecheck + package builds
npm run check:licenses  # the license allowlist, and the notices the site serves
npm run check           # all of the above, which CI splits over four jobs
npm run test:e2e        # the browser tests, as CI's browser job runs them (first: npx playwright install chromium firefox)
npm run dev -w @logo-rewind/web   # the app, with the test logos, at http://localhost:5173
```

## CI

`.github/workflows/ci.yml` runs on every pull request and on pushes to `main`.
The tests are split four ways with Vitest's `--shard`, each part a job of its
own (`tests 1/4` to `tests 4/4`): on GitHub's 2-core runners, where CI ran
until #72, Vitest ran one test file at a time, and the whole suite took over
an hour in one job. `--shard` gives each part an equal number of test files,
picked by a hash of their paths rather than by how long they take, so no one
file should take much longer than the others: the fixtures' solve tests are
three files, each on some of the test logos (`SOLVE_FILES` in
`packages/fixtures/test/solved.ts`). The first part also runs the license
check, the engine import check, typechecking and the build. A last job,
`check`, passes only when all four parts passed, so one check stands for them
all. The `browser` job installs Chromium and Firefox and runs the browser
tests, with half as many browsers at once as the CPUs Node says it may use.
The `agent-rules` job runs `python3 scripts/check_agent_basis.py`, which fails
when the shared AI rules in `AGENTS.md` or `CLAUDE.md` were edited by hand.

`.github/workflows/pages.yml` publishes the app to GitHub Pages. It starts
each time CI finishes a run on `main`. Its `latest` job checks that Pages is
on with GitHub Actions as its source, then looks at `main` itself: it goes on
with the commit `main` holds, once a CI run for a push of that commit has
passed. It does not trust the CI run that started it to name the commit:
CI's runs can finish in either order, be re-run or fail, and only one Pages
run can wait while another is in progress, so a newer one replaces the one
waiting. As every run publishes what `main` holds, the newer one does that
work too, and the site never goes back to an older commit. It never turns
Pages on or changes its source. Its `build` job builds the production site
from that commit, under the path Pages serves it from (`LR_BASE`, such as
`/logo-rewind/`). Its `deploy` job, the only one allowed to publish, deploys
that build with the run's own short-lived token. One run goes at a time,
start to finish.

Every job runs on our own runners. Where is set by variables in GitHub's
settings, each a JSON list of runner labels such as `["self-hosted","forge"]`:

| Variable | Set on | Read by |
|---|---|---|
| `ORG_LINUX_CI_RUNNER` | the organization (upliftsecurity/kansei-internal#6796) | every job, when the variables below are unset |
| `TESTS_CI_RUNNER` | this repository | `tests 1/4` to `tests 4/4` |
| `BROWSER_CI_RUNNER` | this repository | `browser` |

The test parts and the browser job have their own because of what #72
measured. Each test part holds 2 to 4 GiB at its peak, and the laptop's
runners share about 10 GB: all four parts and the browser job at once ran
them out of memory. The browser job's fit tests time two steps against each
other, and on forge's shared CPUs one missed by 5 ms in 3.8 s. npm's download
cache is used only on GitHub's own runners: on ours, restoring it took
minutes and could hang.
