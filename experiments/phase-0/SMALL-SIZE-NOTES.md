# Small-size notes (for phase 7)

> Now kept in the fixtures' manifests (`smallSizeProblems` in
> `fixtures/logos/<id>/manifest.json`), with additions, as the current
> record. This file stays as phase 0 wrote it.

The problems a person sees in each logo's **VTracer** version at 16 and 32 px,
on a light (`#ffffff`) and a dark (`#111111`) background. Phase 7's
small-size check is tested against this list.

Written in the owner's place by phase 0's peer reviewer (Claude Opus 5.5) on
2026-12-02, as agreed for this unit. The owner may replace or extend them.

How they were made: the VTracer SVG (`fixtures/vtracer/<input>.svg`, the same
file as the comparison page's VTracer row) without its background, drawn at
full size and scaled down, the same way as the page's row for the original,
and compared with that row. Each note says whether the original shows the
same problem (*also in the original*: the design's own, so any faithful
rebuild keeps it) or tracing caused it (*from tracing*).

## concept-a-lotus

- **16 px, light.** It still reads as a symmetric flower. The pink glow at
  the bottom of the flame is gone, so the centre is flat violet where the
  original has its brightest spot *(from tracing)*. A dark navy bar runs
  across the middle, where the flame's upper part and the sides of the stem
  turn into solid dark fills; in the original that area is lighter and soft
  *(from tracing)*. The flame's top merges with the two upright petals
  *(also in the original)*.
- **16 px, dark.** The flame's dark upper half and the shadows beside the
  stem sink into the background, so the petals look detached from the rest
  *(also in the original)*. The glow is gone *(from tracing)*. The wings are
  two flat lavender triangles.
- **32 px, light.** Petals, flame, wings and stem are separate and readable.
  Every fade has turned into bands with hard steps: each upright petal is
  lavender above and violet below, each wing has a lavender outer band and a
  mauve inner band, and the stem is flat mauve *(from tracing)*. The flame
  is flat violet, with no pink glow and no highlight at its tip *(from
  tracing)*. A dark crescent across the flame's upper part and dark wedges
  on both sides of the stem show as hard-edged blotches on white, where the
  original fades *(from tracing)*.
- **32 px, dark.** The same bands and the same missing glow *(from
  tracing)*. The dark fills merge with the background, so the flame's top
  reads as a dark hole between the petals and the stem's sides look cut
  away, not shaded *(mostly also in the original; harder-edged in the
  trace)*.

## concept-b-knot

- **16 px, light.** The pale silver bands nearly vanish on white. What is
  left is scattered grey marks at the crossings and band edges, not a
  continuous loop, and the centre star can't be seen *(also in the
  original)*.
- **16 px, dark.** The loop reads as a pale ring. The crossings are blobs,
  over/under can't be told, and the star is a single grey block *(also in
  the original)*.
- **32 px, light.** The outer arcs wash out against white and the loop shows
  gaps; the star is barely visible *(also in the original)*. The shading at
  each crossing and band end is a hard-edged dark grey block where the
  original's is soft, so it stands out more *(from tracing)*. The faint
  lavender sheen on the two long diagonal bands has turned grey *(from
  tracing)*.
- **32 px, dark.** The loop, the crossings and the star all read, and
  over/under is still clear. The metallic shading has become two or three
  flat grey steps along each band, with visible hard steps *(from tracing)*.
  The diagonal bands' lavender sheen is gone *(from tracing)*.

## concept-c-kansei

- **16 px, light.** The mark reads as a dark K with a blue leaf. The narrow
  gaps between its three pieces close, so it becomes one dark shape with only
  a light notch where the pieces meet *(also in the original)*. The
  lettering is an unreadable grey smear, and the i's dot is one faint violet
  pixel off to the side *(also in the original)*.
- **16 px, dark.** The charcoal mark and the lettering almost disappear
  against near-black; only the leaf and the i's dot are visible *(also in
  the original)*.
- **32 px, light.** The mark reads; the gaps between its pieces show only as
  faint light lines *(also in the original)*. "Kansei" is readable with
  effort: the letters are heavy, the a's and e's openings nearly close, and
  the n and s run together *(also in the original)*. The leaf's smooth
  blue-to-violet fade has become two flat tones with a visible step across
  its middle *(from tracing)*.
- **32 px, dark.** The mark and the lettering are close to invisible; the
  leaf and the i's dot float on their own *(also in the original)*. The
  leaf's step shows here too *(from tracing)*.

## For phase 7

On these three logos a small-size check needs to catch:

- gaps between shapes that fall under about a pixel and close (the pieces of
  Kansei's mark, nearly closed at 32 px and closed at 16 px)
- strokes under about a pixel and a half, which turn lettering into a smear
  (Kansei's lettering at 16 px, and at 32 px with effort)
- low contrast against the background, in both directions: dark marks on a
  dark background (Kansei) and pale marks on a light one (the knot)
- shading that turns into solid dark fills on a light background (the
  lotus, the knot's crossings)
- fades and glows that turn into visible bands or disappear (all three at
  32 px)
