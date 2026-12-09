# Test logos

The logos every phase is tested on. Each directory holds one logo:

- `source.png`: the image, as the owner supplied it.
- `manifest.json`: what the logo is made of, in the form below.

| Fixture | Size | Background | What it covers |
|---------|------|------------|----------------|
| `concept-a-lotus` | 1024×1024 | near-black | mirror symmetry, 3+ colours, fades, a glow over four shapes |
| `concept-b-knot` | 2048×2048 | near-black | arcs of one radius, shading that decides which band is on top |
| `concept-c-kansei` | 630×630 | off-white | lettering, a circle, fades; small, so measured enlarged |
| `concept-d-kansei-eye` | 1254×1254 | white | thin strokes, 3 flat colours, lettering, a circle, mirror symmetry |
| `concept-d-kansei-eye-transparent` | 1254×1254 | transparent | the eye with its background removed |
| `concept-e-kansei-orbit` | 1254×1254 | white | thin strokes, flat colours, lettering, a broken circle, an ellipse |

The first three are phase 0's inputs (the same files as
`experiments/phase-0/inputs/`). The eye and the orbit came from the owner on
2026-12-02. None of them is held out: every phase may look at all of them.

`concept-d-kansei-eye-transparent` is derived, not supplied: the only
transparent fixture, made because none of the owner's logos has a
transparent background. `packages/fixtures/scripts/derive.ts` makes it from
the eye (`npm run derive -w @logo-rewind/fixtures`), and a test checks that
the stored file still matches what the script makes.

The manifests were written and approved in the owner's place by phase 1's
peer reviewer on 2026-12-02. The owner may replace any of them.

## Licence

The repository's MIT License covers its code and documentation, not these
logo images, nor the images in `fixtures/exports` and `experiments/phase-0`.
The Kansei name and logos are not licensed.

## Manifest

The TypeScript type is `FixtureManifest` in `@logo-rewind/fixtures`
(`packages/fixtures/src/manifest.ts`). Node code reads a fixture with
`loadFixture(id)` from `@logo-rewind/fixtures/node`, which checks the
manifest and decodes the image.

| Field | What |
|-------|------|
| `id` | The directory's name. |
| `width`, `height` | `source.png`'s size in pixels. |
| `background` | The background colour as `#rrggbb`, or `null` when it is transparent. |
| `derivedFrom` | Only on a derived fixture: `{id, how}`, the fixture it was made from and how. |
| `shapes` | Each shape: `id`, `paint`, `description` and `points`, and a `paintNote` where its paint kind needs explaining. |
| `sharedGlows` | Each glow that runs across several shapes: `id`, `spans` (the shapes it lies over), `description` and `points`. |
| `hasLettering`, `lettering` | Whether the logo has lettering, and if so `{shapes, note}`: which shapes are letters. |
| `relationships` | What the design intends, in words: symmetry, circles, equal widths, alignments. |
| `traits` | What the logo covers, from a fixed list: `lettering`, `circles`, `mirror-symmetry`, `thin-strokes`, `3+-colours`, `fades`, `glow`, `complex-shading`, `solid-colours-only`, `transparent`. |
| `smallSizeProblems` | The problems a person sees in its VTracer version at 16 and 32 px (see [Small-size notes](#small-size-notes)), `{"sameAs": "<fixture id>"}` when it shares another fixture's, or `null` until someone writes them. Phase 7's check is tested against them. |

`paint` is `solid`, `simple-fade` or `complex-shading` (shading v1 is
expected to flag rather than rebuild), or `undetermined` when the image
can't tell which, with a `paintNote` saying why. The measuring tools judge
the colour of every shape but complex shading: `colorJudgedShapes(manifest)`
lists them. A repainted logo is judged as repainting reads its shapes (see
[MEASURING.md](../../docs/MEASURING.md), "Colour").

Over the knot's black background, a band darkening to black looks the same
as a band fading out, and for some bands the reading decides the paint kind.
Each band's `paintNote` gives its best 2–3 colour fit both ways (the
95th-percentile colour difference, which umbrella issue #1 uses to tell a
simple fade from complex shading). Five bands are `undetermined`: three are
a simple fade one way and solid the other, `hook-right` is complex shading
read as paint and a simple fade read as fading out, and one is within 0.1
of the line both ways. `arm-bottom` and `arm-left` are simple fades either
way.

### Shapes

A shape is one object of one colour, as the designer drew it. Pieces of one
object that another object cuts apart stay one shape: the outlined K in
`concept-d-kansei-eye`, cut in three by the eye, is one shape. Parts of one
colour that touch stay one shape. Where the image paints part of an object
in a colour the designer didn't intend, that part stays in the object's
shape: the dark blue-teal patch where the orbit in `concept-e-kansei-orbit`
crosses the K's stem is part of the orbit. Letters follow the same rule, one
shape per letter, except that a part of a letter in a colour of its own,
such as the i's dot in `concept-c-kansei`, is a shape of its own.

### Points

`points` are pixels of `source.png`, `[x, y]` with x from the left and y
from the top, counted from 0. Each lies at least 3 px inside its shape (or,
for a glow, where the glow is strongest), where the shape is most opaque.
Every visible piece of a shape has at least one point, and so does each
part of it painted in another colour: in `concept-e-kansei-orbit`, the K
has three, because the orbit cuts it in three, and the orbit has three, its
two teal pieces and the dark patch between them. A shape may have more
points than pieces, such as the wordmark K in `concept-c-kansei`, whose
arms meet its stem through a bridge only 1 to 2 px wide.

Points are for matching a separated region to a manifest shape: the region
that contains a shape's points is that shape. A test checks that every point
lies on the logo, with at least 3 px of it all round.

### Small-size notes

`smallSizeProblems` is `{svg, from, problems}`:

- `svg`: the repository path of the SVG the notes were made on, the logo's
  VTracer version in `experiments/phase-0/fixtures/vtracer/`.
- `from` (optional): the earlier notes they carry over, as
  `<path>#<heading>`. The lotus, the knot and Kansei carry over phase 0's.
- `problems`: one entry per problem, with
  - `sizes`: `16`, `32` or both;
  - `backgrounds`: `light` (`#ffffff`), `dark` (`#111111`) or both. These
    are phase 0's backgrounds. The app's dark background is `#42414d`, but
    the notes were made on `#111111` and the check is tested on it;
  - `origin`: `design` when the original shows it too, `tracing` when the
    trace caused it;
  - `warnings`: the warnings that describe it, from `thin`, `gap` and
    `contrast`. It is empty for a problem tracing caused (the check never
    sees the original) and for a straight edge that falls between pixel
    rows or columns, which the check doesn't warn about;
  - `shapes`, `points`: where it is, as shapes (their `points` count),
    pixels of `source.png`, or both;
  - `note`: what a person sees, in a sentence.

The notes come from the magnified real-pixel view at 16 and 32 px, with the
logo framed as issue #9 says: the box around everything drawn, made square
and centred, with no margin. Shapes in the background's colour are cut out.
They were written in the owner's place and accepted before the check
existed, and they don't change to fit it: if the check misses a problem,
the check changes. The transparent eye has
`{"sameAs": "concept-d-kansei-eye"}`. It is the eye without its background,
so it has the eye's problems.
