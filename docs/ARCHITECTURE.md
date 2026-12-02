# Architecture

Logo Rewind turns an AI-generated logo image into a clean, editable SVG, all
in the visitor's browser. This page says how the code is laid out, what it is
built with, and the rules that keep it that way. The document model every
phase works on has its own page, [DOCUMENT-MODEL.md](DOCUMENT-MODEL.md).

## Layout

| Path | What |
|------|------|
| `packages/engine` | `@logo-rewind/engine`: the document model, SVG reading and writing, image input, and the measuring tools. No UI, no DOM, no Canvas: it takes RGBA pixel buffers and returns the document model or SVG. |
| `packages/raster-node` | `@logo-rewind/raster-node`: the engine's rasterizer for Node, used by tests and, later, command-line tools. |
| `scripts/` | Repository checks: the engine's import boundary and the license allowlist, with their own tests. |
| `docs/` | This page, the document model, and how results are measured. |
| `experiments/` | Experiments (phase 0). Each has its own `package.json` and CI workflow and is not part of the product's build. |

## Tools

| What | Choice | Why |
|------|--------|-----|
| Language | TypeScript 7, strict | Types catch model mistakes early. `tsc` only typechecks; Vite and Vitest run the TypeScript directly, so there is no separate compile step. Only syntax that can be erased is allowed (`erasableSyntaxOnly`), so Node 24 can also run the engine's files as they are. |
| Build tool | Vite 7 | Builds the browser app as static files. Vite 8 isn't used because it requires lightningcss, which is MPL-2.0 (see Licenses). |
| Test runner | Vitest 4 | Runs the engine's tests in Node with no DOM, as the engine must run. |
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
  points, plus a contrast ratio for small sizes. They draw through the same
  `Rasterizer`. [MEASURING.md](MEASURING.md) defines each measurement.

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

## Licenses

Every dependency, direct or indirect, dev or not, must carry a license that
is MIT or compatible with distributing this project under MIT. The allowed
licenses are listed in [`license-allowlist.json`](../license-allowlist.json):
MIT, MIT-0, ISC, BSD-2-Clause, BSD-3-Clause, 0BSD, Apache-2.0, Zlib, CC0-1.0,
Unlicense and BlueOak-1.0.0. Apache-2.0 is there for TypeScript (and, later,
Playwright).

`scripts/check-licenses.mjs` reads the license npm records for each package in
`package-lock.json`, so it also checks optional platform packages that aren't
installed on the machine running it. It understands SPDX expressions: `A OR B`
passes if either side is allowed, `A AND B` only if both are, and anything it
can't read fails. Per-package exceptions go in the allowlist's `packages`
field with a reason, and only with the owner's agreement; there are none.

Copyleft licenses such as GPL and MPL fail the check, including in build
tools. That is why the repository uses Vite 7 and not Vite 8, and why the Node
rasterizer uses `@napi-rs/canvas` (MIT) and not resvg-js (MPL-2.0).

## Commands

```sh
npm ci                  # install exactly what package-lock.json lists
npm test                # every test (Vitest)
npm run typecheck       # TypeScript, package by package
npm run build           # engine import check + typecheck + package builds
npm run check:licenses  # the license allowlist
npm run check           # all of the above, as CI runs it
```

## CI

`.github/workflows/ci.yml` runs on every pull request and on pushes to `main`:
`npm ci`, the license check, the engine import check, typechecking, the tests,
and the build.
