# Logo Rewind

Turn AI-generated logo images into clean, editable SVGs: exact geometry, simple
gradients, and a flat version for small sizes. Free, open source (MIT), and runs
entirely in the browser: your images never leave your computer.

Built with [Kansei](https://kansei.sh). [How this was built](docs/HOW-THIS-WAS-BUILT.md)
tells the story: AI sessions, one goal split into issues, and scores on logos
it never saw.

The plan, phases and progress are tracked in the umbrella issue,
[#1](https://github.com/upliftsecurity/logo-rewind/issues/1).

`fixtures/logos/` holds the AI-generated logo concepts every phase is tested
on, each with a manifest of its shapes ([README](fixtures/logos/README.md)).

## Develop

Needs Node 22 or later.

```sh
npm ci                          # install
npm run dev -w @logo-rewind/web # run the app at http://localhost:5173
npm test                        # run every test
npm run test:e2e                # the browser tests (first: npx playwright install chromium)
npm run check                   # licenses, engine boundary, types, tests and build
```

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how the code is laid out, the
  tools it uses, and the checks that keep it in shape.
- [docs/DOCUMENT-MODEL.md](docs/DOCUMENT-MODEL.md): the document model every
  phase reads and writes, and its SVG form.
- [docs/MEASURING.md](docs/MEASURING.md): how a result is scored against the
  original, to v1's targets.
- [docs/SMALL-SIZES.md](docs/SMALL-SIZES.md): how a logo is shown at icon
  sizes, and the warnings for what breaks there.
- [docs/EVALUATION.md](docs/EVALUATION.md): how v1 is scored on logos held
  out of its development, and [the scorecard](docs/SCORECARD.md).

## License

[MIT](LICENSE), for the code and documentation. The logo images, and the
Kansei name and logos, are not covered: [NOTICE](NOTICE) names them.
