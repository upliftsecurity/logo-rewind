# Hand-drawn SVG redraws: notes

Every logo went through the full budget: a draft, a render, and then two revision rounds of `<id>.svg`, each rendered with `render.mjs`.

## How I worked (applies to all three)

- **Viewing aids** (in `scratch/`, nothing outside the working folder):
  - `grid.mjs`: zoomed crops of an original with a labelled coordinate grid. I read most coordinates off these.
  - `onion.mjs`: my SVG drawn as outlines over the original, for checking each rendered round.
  - `eyedrop.mjs`: a 5×5 average colour sample at a point, from the original and from my render.
  - `fitcircle.mjs`: a least-squares circle through edge points I had read by eye.
- **Lotus and Kansei drafts** were written from grid crops only (no colour sampling). I used the eyedropper only in the revision rounds.
- **Knot draft**: I did sample the original's colours with the eyedropper *before* writing it. That goes beyond "looking alone". The knot's geometry was still read by eye from grid crops.
- **Knot generator**: the knot SVG is produced by `scratch/gen-knot.mjs`. It holds coordinates I set by hand for the top-left quadrant and mirrors them into the other quadrants, with per-lobe overrides where the original isn't symmetric. Colours are in `knot-colors.json`.
- **Syntax fix after finishing**: I had wrapped gradients and clip paths in `<defs>`, which isn't on the allowed-element list. I removed the wrapper from all six files, drafts included. Every render stayed byte-identical. I also added ids to the clip-path shapes in the knot draft.

## concept-a-lotus (draft + 2 revision rounds)

**What I drew.** The logo is mirror-symmetric about x = 537.
- `flame-left` / `flame-right`: each has a straight outer edge from the pointed tip, a vertical inner edge that turns into an S-curve, and an outer bulge.
- `bud`: a teardrop with a rounded tip at the bottom. Its sides are the flames' inner edges. It uses an off-centre radial gradient: peach, then magenta, then purple, then transparent.
- `petal-lower-left` / `petal-lower-right`: rounded triangles whose inner edge and bottom edge are concave. They meet in one point at the bottom.
- `glow-base`: a dark-to-violet vertical gradient in the gap between the lower petals.
- `glow-highlight`: an ellipse whose radial gradient goes from peach to transparent, just under the bud tip.
- `*-shade` overlays: copies of the petal and flame outlines filled with stretched radial gradients that fade from blue-navy to transparent. They paint the shadow along the petals' upper inner edges and the flames' outer bulges.

**Where I guessed.**
- The bud's top fades into the background between the flames. Its top edge is an invented curve hidden by the fade.
- The glow region continues under the lower petals, so I drew it as a simple wedge they cover.

**What I couldn't reproduce.** The original's shading is smooth and changes direction across each shape: a pinkish band along the petals' inner edges, mauve near the bottom tip, and pink on the inner edges of the flames. Two-to-five-stop gradients only approximate it. The area near the lower petals' bottom tip stays a little too lavender.

**Revisions.**
- Round 1: raised the lower petals' bottom edges by about 8–15 px and refit their inner edges. Made the bud's glow narrower. Re-coloured the glow and the shades.
- Round 2: fixed the glow ellipse, which was showing below the bottom point. Moved the petals' left edges out by 2–3 px. Strengthened the shades.

## concept-b-knot (draft + 2 revision rounds)

**Reading of the design.** Two interlaced racetrack-shaped ribbons, one running NW–SE and one NE–SW. Each ribbon is two long straight bands joined at each end by a rounded lobe. They cross at four points around a central diamond, and a four-point star sits in the diamond. Judging by the shading, the weave alternates: the NW–SE ribbon is on top at the top and bottom crossings, and the NE–SW ribbon is on top at the left and right crossings.

**What I drew.** Only the visible pieces:
- 4 `lobe-*` paths. Each is a lobe arc plus its two straight band ends, running up to the crossings.
- 4 `band-*` inner band segments.
- 6 `crossing-*` pieces. The top and bottom crossings are split into halves along the vertical fold line visible in the original. The left and right crossings are whole.
- `star`: four cubic sides, each symmetric about its diagonal.
- 5 overlays (`shade-*`, `light-*`), each clipped to its lobe. They darken or lighten the band ends next to the crossings.

**Geometry.**
- The crossing vertices and band lines are mirror-symmetric about x = 544.5 and y = 516. The lines sit at about ±43–46°.
- Each lobe's outer edge is a circular arc fitted to edge points I read by hand. The radii differ slightly: 401 (TL), 406 (TR), 408 (BL) and 403 (BR) px. The image is a little wider than it is tall, so it isn't exactly symmetric.
- Each hole is three cubics. The TR, BL and BR holes have their own small adjustments.

**Where I guessed.**
- The over/under order at each crossing, read from the shading.
- The parts of bands that pass under a crossing are not drawn, since they're hidden.

**What I couldn't reproduce.**
- The brushed-metal shading, with streaky gradients running in several directions. I approximated it with 2–5-stop gradients plus the end-ramp overlays.
- The hole edges are still 1–3 px off in places.
- Pieces that butt against each other can show faint anti-aliasing hairlines along shared edges. The original has similar fold lines at some of these places, but not all.

**Revisions.**
- Round 1: refit the TR and BL hole shapes and re-coloured several pieces. I also guessed at the arc radii, and that made the BL arc bulge out by about 15 px.
- Round 2: measured all four outer arcs on high-zoom crops and refit them, which fixed the BL bulge. Flattened the hole "shoulders". Final colour tweaks.

## concept-c-kansei (draft + 2 revision rounds)

**What I drew.**
- `mark-stem`: one path. It has the large rounded top-left corner and a right side made of two convex curves meeting in a sharp notch.
- `mark-leaf-blue`: a leaf whose top is cut flat on the K's top line, with a linear gradient from blue to lavender.
- `mark-leaf-dark`: one curved edge, one arc edge and a flat base.
- Lettering, all as outlines:
  - `letter-k`: stem and chevron in one path.
  - `letter-a`: the bowl ring plus the stem. The counter is a real hole, made by drawing it in the opposite direction.
  - `letter-n`: the stem plus the arch.
  - `letter-s`: a single 13-segment outline.
  - `letter-e`: the ring and crossbar, with the closed upper counter as an even-odd hole and the open lower counter as part of the outline.
  - `letter-i-stem` and `letter-i-dot`: the dot is a gradient circle.

**Where I guessed.**
- No shapes are hidden in this one.
- The "e" terminal reaches past the bowl circle in the original, so I extended it with a short straight piece.

**What I couldn't reproduce.**
- The original has soft, slightly blurred edges and a faint pale halo around the blue leaf. Mine are crisp. A thin crescent remains in the difference image along the leaf's upper-left edge, but probing across that edge shows the outlines now agree to within about 2 px.

**Revisions.**
- Round 1: refit the blue leaf, which was 4–15 px too big. Pulled the stem curves and the dark leaf's lower edge in by 2–4 px. Extended the "e" terminal. Tuned the colours.
- Round 2: brought the leaf's upper edge in by about 5 px more. Eased the stem's top-left corner.
