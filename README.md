# Logo Rewind

Turn AI-generated logo images into clean, editable SVGs: exact geometry, simple
gradients, and a flat version for small sizes. Free, open source (MIT), and runs
entirely in the browser.

The plan, phases and progress are tracked in the umbrella issue,
[#1](https://github.com/upliftsecurity/logo-rewind/issues/1).

`experiments/phase-0/inputs/` holds the AI-generated logo concepts that phase 0
starts from.

## Develop

Needs Node 22 or later.

```sh
npm ci          # install
npm test        # run every test
npm run check   # licenses, engine boundary, types, tests and build, as CI does
```

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how the code is laid out, the
  tools it uses, and the checks that keep it in shape.
- [docs/DOCUMENT-MODEL.md](docs/DOCUMENT-MODEL.md): the document model every
  phase reads and writes, and its SVG form.
- [docs/MEASURING.md](docs/MEASURING.md): how a result is scored against the
  original, to v1's targets.
