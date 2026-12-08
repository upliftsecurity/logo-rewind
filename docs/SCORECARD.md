# Scorecard

v1 scored as [EVALUATION.md](EVALUATION.md) sets out: the result v1 makes
with no help, against every target in the umbrella issue's "How we know v1
works" (upliftsecurity/logo-rewind#1), on two sets of held-out logos. The
final check's fresh set (upliftsecurity/logo-rewind#100) shows how v1 does
on logos it was never shaped by. Phase 9's first set
(upliftsecurity/logo-rewind#11) follows it, retired. The brands in the
held-out sets (Brightwell Bakery, Ridgeline Coffee and the rest) are made
up, and their logos were AI-generated for testing. Any match with a real
company is coincidental, and the images aren't published.

Both sets' points were scored with the plain trace's count as it stood
before #137, which left out every shape the plain trace paints in the
background's colour: the backdrop behind the logo, and also the openings it
paints over a shape. The count now takes in the openings
([MEASURING.md](MEASURING.md), "Points"). The held-out images are no longer
available, so neither set can be scored again with it.

## Final check: the fresh set

v1 on the fresh held-out logos (upliftsecurity/logo-rewind#100), scored as
[EVALUATION.md](EVALUATION.md) sets out, against #1's targets as they stand
after phase 9: a straight run that visibly bows may be one curve (#91), and
a part meant as a circle that the image draws slightly out of round counts
when v1 offers to make it one exact circle (#84, #120). Made with
`packages/evaluate` on `main` at 8027141, with all of phase 9's fixes, all
six logos in one run; the numbers are the same at 2562d0c and at a5a62f0.

Positions are the image's own pixels, (x, y) from its top left. Lengths,
widths and radii are px on the measuring frame, where the logo's longer side
is 1,024 px: 0.88 to 1.31 frame px to an image pixel on these logos.

### Each target

| Target | Met on | Not met on |
|--------|--------|------------|
| Points: at most 40% of a plain trace's | Brightwell Bakery, Kestrel Transit, Paper Crane Studio, Tilewise | Emberline Candles (128%): #132. Greenhouse Labs (544%; 13% of every shape the plain trace paints): #137 |
| Real geometry: every straight run one segment, every circle one circle or up to four arcs | Emberline Candles, Tilewise | Brightwell Bakery: #135 and #136. Kestrel Transit: #135. Paper Crane Studio: #136. Greenhouse Labs: #138 |
| Shapes: IoU 0.98, and no noted shape joined or dropped | all six | |
| Edges: 99% within 2 px, 99.5% within 4 px | Brightwell Bakery, Greenhouse Labs, Kestrel Transit, Paper Crane Studio | Emberline Candles (90.2% within 2 px, 91.0% within 4 px): #133. Tilewise (98.8% within 2 px): #134 |
| False edges: at most 5% | all but Emberline Candles | Emberline Candles (13.2%): #133 |
| Colour: mean 5 or less, 95% within 10 | all six | |
| 16 and 32 px: no warning the owner judges real, and readable at both sizes | all six, by the owner's judgement: each can be told at 16 and 32 px as a picture, lettering aside, and no warning is judged real | |

Two of these misses are the evaluation's, not v1's drawing:

- **Greenhouse Labs' points** (#137): the count they were scored with left
  out the white panels and window openings the plain trace paints over the
  green outline, so it counted 16 points. Counting every shape the plain
  trace paints, it takes 662, and v1's 87 would be 13% of that.
- **Greenhouse Labs' real geometry** (#138): its one miss is the round
  window's inner edge, which v1 draws as four arcs of one circle between the
  cross's arms. The evaluation finds no circle cut into quarters.

Brightwell Bakery and Greenhouse Labs have no shape over the IoU bar (2% of
the logo and 100 px thick), so their shapes are judged by the edge rule
alone.

The owner judged the 16 and 32 px target from a side-by-side view, v1's
result beside each original at 16 and 32 px, and judged the six logos as a
whole rather than one by one. Readable meant telling what the logo is as a
picture, the way a site is recognised from its browser tab: lettering this
small isn't expected to read, in v1's result or in the original. The owner
named no spot as broken, so no warning the small-size check raised counts
as real.

### Every logo at a glance

| Logo | Points | Real geometry | Shapes | Edges | False edges | Colour |
|------|--------|---------------|--------|-------|-------------|--------|
| brightwell-bakery | met: 270 of 1125 (24%) | **not met**: 24 of 24 runs, 5 of 5 circles; of 5 found only on the original, 0 drawn right; 1 of 4 noted circles found and drawn with arcs, judged edge by edge (the evaluation counts 2: #138) | met: 0 judged, lowest IoU n/a; 0 joined or dropped over the bar | met: 99.9% within 2 px, 100.0% within 4 px | met: 0.0% | met: 21 judged, worst mean 0.7, worst 95% 1.8 |
| emberline-candles | **not met**: 313 of 245 (128%) | met: 10 of 10 runs, 0 of 0 circles; none found only on the original; no noted circles | met: 3 judged, lowest IoU 0.989; 0 joined or dropped over the bar | **not met**: 90.2% within 2 px, 91.0% within 4 px | **not met**: 13.2% | met: 5 judged, worst mean 2.4, worst 95% 4.1 |
| greenhouse-labs | **not met**: 87 of 16 (544%); 13% of 662 counting every shape the plain trace paints (#137) | **not met**: 35 of 35 runs, 1 of 1 circles; of 1 found only on the original, 1 drawn right; 1 of 2 noted circles found and drawn with arcs, the other drawn as four arcs of one circle (#138) | met: 0 judged, lowest IoU n/a; 0 joined or dropped over the bar | met: 99.8% within 2 px, 100.0% within 4 px | met: 0.0% | met: 2 judged, worst mean 1.1, worst 95% 2.9 |
| kestrel-transit | met: 217 of 787 (28%) | **not met**: 26 of 26 runs, 1 of 1 circles; of 1 found only on the original, 0 drawn right; no noted circles | met: 1 judged, lowest IoU 0.997; 0 joined or dropped over the bar | met: 99.9% within 2 px, 100.0% within 4 px | met: 0.0% | met: 19 judged, worst mean 0.8, worst 95% 2.4 |
| paper-crane-studio | met: 254 of 665 (38%) | **not met**: 12 of 17 runs, 0 of 0 circles; of 1 found only on the original, 0 drawn right; no noted circles | met: 6 judged, lowest IoU 0.991; 0 joined or dropped over the bar | met: 100.0% within 2 px, 100.0% within 4 px | met: 0.0% | met: 7 judged, worst mean 0.5, worst 95% 1.0 |
| tilewise | met: 50 of 277 (18%) | met: 20 of 20 runs, 0 of 0 circles; none found only on the original; no noted circles | met: 5 judged, lowest IoU 0.997; 0 joined or dropped over the bar | **not met**: 98.8% within 2 px, 100.0% within 4 px | met: 0.0% | met: 5 judged, worst mean 1.0, worst 95% 1.7 |

### Each logo

#### brightwell-bakery

- **Points**: 270, against a plain trace's 1125: 24.0% (target at most 40%).
- **Straight runs** on the separation: 24, 0 not drawn as one segment.
- **Circles** on the separation: 5, 0 not drawn with arcs (r 13 px: arcs; r 270 px: arcs; r 11 px: arcs; r 13 px: arcs; r 13 px: arcs).
- **Along the original's edges**: 25 runs and 4 circles; 5 not found on the separation: a 90 px run from (500, 697) to (582, 739), **not drawn as one segment**; a 85 px run from (662, 518) to (734, 470), **not drawn as one segment**; a circle of r 463 px at (626, 624), **not drawn with arcs**; a circle of r 290 px at (625, 622), **not drawn with arcs**; a circle of r 11 px at (356, 876), **not drawn with arcs**.
- **Circles the notes list**, edge by edge: ring-inner is the r 463 px circle along the original's edges, **not drawn with arcs**; ring-outer, which the image draws out of round (up to about 6 px off its best circle), is found as no circle, and v1 offers no exact circle for it; inner-circle-inner is the r 270 px circle on the separation, drawn with arcs; inner-circle-outer is the r 290 px circle along the original's edges, **not drawn with arcs**. The evaluation matched both ring edges with the r 463 px circle and both golden edges with the r 270 px one, so it counts inner-circle-outer as met (#138).
- **Edges**: 99.90% within 2 px, 100.00% within 4 px (targets 99% and 99.5%); 99% within 1.18 px; furthest 2.6 px; longest stretch beyond 4 px 0 px.
- **False edges**: 0.02% of the original's edge length (target at most 5%).

| Label | Area | Thickness | IoU | Colour mean | Colour 95% |
|------:|-----:|----------:|----:|------------:|-----------:|
| 1 | 35.6% | 43 px | 0.985 (not judged) | 0.5 | 1.0 |
| 2 | 16.9% | 84 px | 0.976 (not judged) | 0.4 | 0.9 |
| 3 | 5.1% | 45 px | 0.982 (not judged) | 0.7 | 1.6 |
| 4 | 4.5% | 38 px | 0.979 (not judged) | 0.7 | 1.7 |
| 5 | 3.1% | 46 px | 0.979 (not judged) | 0.6 | 1.5 |
| 6 | 2.9% | 80 px | 0.984 (not judged) | 0.4 | 0.9 |
| 7 | 2.9% | 79 px | 0.980 (not judged) | 0.3 | 0.6 |
| 8 | 2.9% | 40 px | 0.981 (not judged) | 0.7 | 1.7 |
| 9 | 2.6% | 40 px | 0.983 (not judged) | 0.7 | 1.7 |
| 10 | 2.6% | 76 px | 0.985 (not judged) | 0.4 | 0.9 |
| 11 | 2.5% | 75 px | 0.983 (not judged) | 0.3 | 0.8 |
| 12 | 2.5% | 36 px | 0.980 (not judged) | 0.7 | 1.7 |
| 13 | 2.4% | 77 px | 0.988 (not judged) | 0.4 | 0.8 |
| 14 | 2.3% | 40 px | 0.981 (not judged) | 0.7 | 1.6 |
| 15 | 2.3% | 34 px | 0.973 (not judged) | 0.7 | 1.8 |
| 16 | 1.9% | 38 px | 0.983 (not judged) | 0.7 | 1.8 |
| 17 | 1.7% | 41 px | 0.976 (not judged) | 0.7 | 1.6 |
| 18 | 1.4% | 38 px | 0.976 (not judged) | 0.6 | 1.4 |
| 19 | 1.4% | 38 px | 0.978 (not judged) | 0.7 | 1.5 |
| 20 | 1.4% | 37 px | 0.981 (not judged) | 0.7 | 1.6 |
| 21 | 1.0% | 33 px | 0.992 (not judged) | 0.6 | 1.4 |

**Colour** is judged on every label but those of shapes the notes call complex shading; none is left out.

**Separation against the notes**:

- ring: label 1.
- brightwell-B1: label 12.
- brightwell-R1: label 4; joined with brightwell-H; 2.3% of the logo, 37 px thick.
- brightwell-I: label 21.
- brightwell-G: label 15.
- brightwell-H: label 4; joined with brightwell-R1; 2.2% of the logo, 38 px thick.
- brightwell-T: label 18.
- brightwell-W: label 5.
- brightwell-E1: label 16.
- brightwell-L1: label 20.
- brightwell-L2: label 19.
- bakery-B2: label 8.
- bakery-A: label 3; joined with bakery-K; 2.5% of the logo, 41 px thick.
- bakery-K: label 3; joined with bakery-A; 2.6% of the logo, 41 px thick.
- bakery-E2: label 14.
- bakery-R2: label 9.
- bakery-Y: label 17.
- inner-circle: label 2.
- leaf-top: label 13.
- leaf-left-1: label 10.
- leaf-right-1: label 11.
- leaf-left-2: label 6.
- leaf-right-2: label 7.

#### emberline-candles

- **Points**: 313, against a plain trace's 245: 127.8% (target at most 40%).
- **Straight runs** on the separation: 10, 0 not drawn as one segment.
- **Circles** on the separation: 0, 0 not drawn with arcs.
- **Along the original's edges**: 5 runs and 0 circles; 0 not found on the separation.
- **Edges**: 90.23% within 2 px, 90.99% within 4 px (targets 99% and 99.5%); 99% within 11.20 px; furthest 19.0 px; longest stretch beyond 4 px 157 px.
- **False edges**: 13.18% of the original's edge length (target at most 5%).

| Label | Area | Thickness | IoU | Colour mean | Colour 95% |
|------:|-----:|----------:|----:|------------:|-----------:|
| 1 | 47.6% | 198 px | 0.993 | 2.4 | 4.1 |
| 2 | 40.1% | 274 px | 0.998 | 0.5 | 0.7 |
| 3 | 8.2% | 87 px | 0.986 (not judged) | 0.4 | 1.1 |
| 4 | 3.6% | 102 px | 0.989 | 0.4 | 0.7 |
| 5 | 0.5% | 24 px | 0.951 (not judged) | 1.5 | 2.6 |

**Colour** is judged on every label but those of shapes the notes call complex shading; none is left out. Judged though the notes leave their paint undetermined: labels 1, 3.

**Separation against the notes**:

- body: label 2.
- wick: label 5.
- flame-outer: label 3.
- flame-inner: label 4.
- glow: label 1.

#### greenhouse-labs

- **Points**: 87, against a plain trace's 16: 543.8% (target at most 40%). The count they were scored with left out the white panels and window openings the plain trace paints over the green outline; counting every shape it paints, it takes 662, and v1's 87 would be 13% of that (#137).
- **Straight runs** on the separation: 35, 0 not drawn as one segment.
- **Circles** on the separation: 1, 0 not drawn with arcs (r 99 px: arcs).
- **Along the original's edges**: 36 runs and 1 circles; 1 not found on the separation: a 111 px run from (677, 393) to (742, 448), drawn as one segment.
- **Circles the notes list**: window-outer found on the separation, drawn with arcs; window-inner **not found**: no outline there lies within 2 px of a circle, whole or as a round part, and v1 offers no exact circle for it. v1 draws it as four arcs of one circle, between the cross's arms; the evaluation finds no circle cut into quarters (#138).
- **Edges**: 99.81% within 2 px, 100.00% within 4 px (targets 99% and 99.5%); 99% within 1.32 px; furthest 2.6 px; longest stretch beyond 4 px 0 px.
- **False edges**: 0.00% of the original's edge length (target at most 5%).

| Label | Area | Thickness | IoU | Colour mean | Colour 95% |
|------:|-----:|----------:|----:|------------:|-----------:|
| 1 | 91.1% | 58 px | 0.989 (not judged) | 0.7 | 1.8 |
| 2 | 8.9% | 41 px | 0.990 (not judged) | 1.1 | 2.9 |

**Colour** is judged on every label but those of shapes the notes call complex shading; none is left out.

**Separation against the notes**:

- frame: label 1.
- window: label 2.

#### kestrel-transit

- **Points**: 217, against a plain trace's 787: 27.6% (target at most 40%).
- **Straight runs** on the separation: 26, 0 not drawn as one segment.
- **Circles** on the separation: 1, 0 not drawn with arcs (r 13 px: arcs).
- **Along the original's edges**: 18 runs and 2 circles; 1 not found on the separation: a circle of r 20 px at (823, 980), **not drawn with arcs**.
- **Edges**: 99.91% within 2 px, 100.00% within 4 px (targets 99% and 99.5%); 99% within 1.16 px; furthest 3.0 px; longest stretch beyond 4 px 0 px.
- **False edges**: 0.05% of the original's edge length (target at most 5%).

| Label | Area | Thickness | IoU | Colour mean | Colour 95% |
|------:|-----:|----------:|----:|------------:|-----------:|
| 1 | 53.4% | 181 px | 0.997 | 0.3 | 0.6 |
| 2 | 11.9% | 64 px | 0.999 (not judged) | 0.3 | 0.8 |
| 3 | 11.0% | 62 px | 0.998 (not judged) | 0.3 | 0.6 |
| 4 | 9.2% | 60 px | 0.998 (not judged) | 0.3 | 0.5 |
| 5 | 2.0% | 34 px | 0.987 (not judged) | 0.7 | 1.8 |
| 6 | 1.2% | 25 px | 0.972 (not judged) | 0.8 | 2.2 |
| 7 | 1.2% | 26 px | 0.976 (not judged) | 0.8 | 2.4 |
| 8 | 1.2% | 26 px | 0.970 (not judged) | 0.8 | 2.3 |
| 9 | 1.2% | 27 px | 0.962 (not judged) | 0.7 | 2.1 |
| 10 | 1.1% | 29 px | 0.986 (not judged) | 0.7 | 2.0 |
| 11 | 1.0% | 25 px | 0.960 (not judged) | 0.8 | 2.2 |
| 12 | 1.0% | 26 px | 0.965 (not judged) | 0.8 | 2.3 |
| 13 | 0.9% | 28 px | 0.976 (not judged) | 0.8 | 2.3 |
| 14 | 0.9% | 28 px | 0.986 (not judged) | 0.8 | 2.4 |
| 15 | 0.7% | 23 px | 0.994 (not judged) | 0.7 | 1.8 |
| 16 | 0.7% | 27 px | 0.973 (not judged) | 0.8 | 2.1 |
| 17 | 0.7% | 27 px | 0.972 (not judged) | 0.8 | 2.1 |
| 18 | 0.5% | 23 px | 0.982 (not judged) | 0.8 | 2.1 |
| 19 | 0.2% | 23 px | 0.872 (not judged) | 0.8 | 1.9 |

**Colour** is judged on every label but those of shapes the notes call complex shading; none is left out.

**Separation against the notes**:

- k-mark: label 1.
- stripe-1: label 3.
- stripe-2: label 2.
- stripe-3: label 4.
- letter-K: label 5.
- letter-e1: label 8.
- letter-s1: label 12.
- letter-t1: label 13.
- letter-r1: label 17.
- letter-e2: label 7.
- letter-l: label 15.
- letter-T: label 10.
- letter-r2: label 16.
- letter-a: label 6.
- letter-n: label 9.
- letter-s2: label 11.
- letter-i: labels 18, 19.
- letter-t2: label 14.

#### paper-crane-studio

- **Points**: 254, against a plain trace's 665: 38.2% (target at most 40%).
- **Straight runs** on the separation: 17, 5 not drawn as one segment: 86 px from (769, 670) to (789, 753), 0 anchors inside, 100% drawn by one segment; 571 px from (837, 914) to (983, 367), 2 anchors inside, 87% drawn by one segment; 198 px from (987, 364) to (1135, 494), 0 anchors inside, 100% drawn by one segment; 356 px from (703, 410) to (790, 752), 0 anchors inside, 100% drawn by one segment; 292 px from (501, 711) to (788, 754), 3 anchors inside, 100% drawn by one segment. The 86, 198, 356 and 292 px runs are each drawn by one line along them with a short curve at a corner they end in, which the check counts among the segments drawing the run; the 571 px run is drawn by lines, with 2 anchors along it (#136).
- **Circles** on the separation: 0, 0 not drawn with arcs.
- **Along the original's edges**: 8 runs and 0 circles; 1 not found on the separation: a 82 px run from (909, 399) to (982, 364), **not drawn as one segment**.
- **Edges**: 99.96% within 2 px, 100.00% within 4 px (targets 99% and 99.5%); 99% within 1.53 px; furthest 2.8 px; longest stretch beyond 4 px 0 px.
- **False edges**: 0.00% of the original's edge length (target at most 5%).

| Label | Area | Thickness | IoU | Colour mean | Colour 95% |
|------:|-----:|----------:|----:|------------:|-----------:|
| 1 | 30.7% | 232 px | 0.992 | 0.4 | 0.7 |
| 2 | 17.1% | 193 px | 0.993 | 0.3 | 0.6 |
| 3 | 16.2% | 149 px | 0.991 | 0.4 | 0.7 |
| 4 | 15.7% | 124 px | 0.991 | 0.4 | 0.8 |
| 5 | 10.9% | 134 px | 0.994 | 0.5 | 1.0 |
| 6 | 6.7% | 110 px | 0.991 | 0.4 | 0.8 |
| 7 | 2.7% | 66 px | 0.982 (not judged) | 0.4 | 0.9 |

**Colour** is judged on every label but those of shapes the notes call complex shading; none is left out.

**Separation against the notes**:

- back-wing: label 3.
- front-wing: label 2.
- body: label 1.
- lower-teal: label 5.
- lower-navy: label 6.
- neck: label 4.
- beak: label 7.

#### tilewise

- **Points**: 50, against a plain trace's 277: 18.1% (target at most 40%).
- **Straight runs** on the separation: 20, 0 not drawn as one segment.
- **Circles** on the separation: 0, 0 not drawn with arcs.
- **Along the original's edges**: 20 runs and 0 circles; 0 not found on the separation.
- **Edges**: 98.76% within 2 px, 100.00% within 4 px (targets 99% and 99.5%); 99% within 2.05 px; furthest 2.5 px; longest stretch beyond 4 px 0 px.
- **False edges**: 0.00% of the original's edge length (target at most 5%).

| Label | Area | Thickness | IoU | Colour mean | Colour 95% |
|------:|-----:|----------:|----:|------------:|-----------:|
| 1 | 52.9% | 166 px | 0.997 | 0.3 | 0.8 |
| 2 | 11.8% | 348 px | 0.998 | 0.3 | 0.5 |
| 3 | 11.8% | 348 px | 0.997 | 0.3 | 0.7 |
| 4 | 11.8% | 348 px | 0.998 | 0.3 | 0.6 |
| 5 | 11.8% | 348 px | 0.998 | 1.0 | 1.7 |

**Colour** is judged on every label but those of shapes the notes call complex shading; none is left out.

**Separation against the notes**:

- base: label 1.
- tile-yellow: label 2.
- tile-fade: label 5.
- tile-cyan: label 3.
- tile-green: label 4.

## Phase 9: the first set

v1 on the six held-out logos, scored as [EVALUATION.md](EVALUATION.md)
sets out (upliftsecurity/logo-rewind#11): the result v1 makes with no help,
against every target in the umbrella issue's "How we know v1 works"
(upliftsecurity/logo-rewind#1). Made with `packages/evaluate` at b8fb279,
one logo per run; v1's numbers are the same as at fcb3603 (#92).

These six logos are retired, as [EVALUATION.md](EVALUATION.md) says: the
fixes for the gaps below were made with them in view.

Positions are the image's own pixels, (x, y) from its top left. Lengths,
widths and radii are px on the measuring frame, where the logo's longer side
is 1,024 px: 0.91 to 1.07 frame px to an image pixel on these logos, and
1.31 on Lift Off Labs.

### Each target

| Target | Met on | Not met on |
|--------|--------|------------|
| Points: at most 40% of a plain trace's | Daybreak Studio, Ridgeline Coffee, Tidal | Foxglove Games (69%) and Lift Off Labs (42%): #81. Northgate Security (126%): #82 |
| Real geometry: every straight run one segment, every circle one circle or up to four arcs | Lift Off Labs | Foxglove Games, Northgate Security, Ridgeline Coffee, Tidal: #83. Ridgeline Coffee's ring and Northgate Security's keyhole: #84. Daybreak Studio: #86 and #91 |
| Shapes: IoU 0.98, and no noted shape joined or dropped | all but Northgate Security | Northgate Security: #85 |
| Edges: 99% within 2 px, 99.5% within 4 px | Foxglove Games, Lift Off Labs, Northgate Security | Ridgeline Coffee and Tidal: #88. Daybreak Studio: #87 and #88 |
| False edges: at most 5% | all but Daybreak Studio | Daybreak Studio (20.6%): #86 |
| Colour: mean 5 or less, 95% within 10 | all but Daybreak Studio | Daybreak Studio (one ray, 95% within 12.9): #90 |
| 16 and 32 px: no warning the owner judges real, and readable at both sizes | all six, by the owner's judgement on 2026-12-05: each reads at 16 and 32 px, and no warning is judged real | |

Daybreak Studio's shape map is coarser than the measuring tools need; it was
measured enlarged, as its section says: #89.

Two of #1's real-geometry rules changed after this scoring, with the owner's
OK: a straight run that visibly bows may be drawn as one curve, and a part
meant as a circle that the image draws slightly out of round counts when v1
offers to make it one exact circle. The real-geometry verdicts here follow
the rules as they stood; #91 and #84 record the decisions.

### Every logo at a glance

| Logo | Points | Real geometry | Shapes | Edges | False edges | Colour |
|------|--------|---------------|--------|-------|-------------|--------|
| daybreak-studio | met: 432 of 4266 (10%) | **not met**: 0 of 29 runs, 0 of 1 circles; of 5 found only on the original, 0 drawn right; no noted circles | met: 2 judged, lowest IoU 0.990; 0 joined or dropped over the bar | **not met**: 90.2% within 2 px, 93.5% within 4 px | **not met**: 20.6% | **not met**: 13 judged, worst mean 2.3, worst 95% 12.9 |
| foxglove-games | **not met**: 264 of 382 (69%) | **not met**: 4 of 5 runs, 0 of 0 circles; of 1 found only on the original, 0 drawn right; no noted circles | met: 5 judged, lowest IoU 0.991; 0 joined or dropped over the bar | met: 99.6% within 2 px, 100.0% within 4 px | met: 0.0% | met: 8 judged, worst mean 0.4, worst 95% 1.1 |
| lift-off-labs | **not met**: 66 of 157 (42%) | met: 10 of 10 runs, 2 of 2 circles; none found only on the original; 2 of 2 noted circles found and drawn with arcs | met: 1 judged, lowest IoU 0.993; 0 joined or dropped over the bar | met: 99.9% within 2 px, 100.0% within 4 px | met: 0.0% | met: 3 judged, worst mean 0.6, worst 95% 1.5 |
| northgate-security | **not met**: 480 of 380 (126%) | **not met**: 22 of 27 runs, 0 of 0 circles; none found only on the original; 0 of 1 noted circles found and drawn with arcs | **not met**: 5 judged, lowest IoU 0.984; 2 joined or dropped over the bar | met: 99.7% within 2 px, 100.0% within 4 px | met: 0.0% | met: 7 judged, worst mean 0.4, worst 95% 1.3 |
| ridgeline-coffee | met: 215 of 975 (22%) | **not met**: 36 of 38 runs, 1 of 1 circles; of 3 found only on the original, 1 drawn right; 0 of 2 noted circles found and drawn with arcs | met: 2 judged, lowest IoU 0.985; 0 joined or dropped over the bar | **not met**: 98.9% within 2 px, 99.7% within 4 px | met: 0.0% | met: 18 judged, worst mean 0.9, worst 95% 2.3 |
| tidal | met: 67 of 192 (35%) | **not met**: 16 of 16 runs, 0 of 0 circles; of 1 found only on the original, 0 drawn right; no noted circles | met: 1 judged, lowest IoU 0.992; 0 joined or dropped over the bar | **not met**: 98.9% within 2 px, 99.5% within 4 px | met: 0.0% | met: 6 judged, worst mean 0.7, worst 95% 1.9 |

### Each logo

#### daybreak-studio

- **Measured on an enlarged map**: v1's separation made its shape-label map 972 px across the logo, under the 1,000 the measuring tools need. It was measured enlarged 2 times, pixel for pixel, so its outlines stay where they were but are placed only to 1.05 frame px.
- **Points**: 432, against a plain trace's 4266: 10.1% (target at most 40%).
- **Straight runs** on the separation: 29, 29 not drawn as one segment: 178 px from (210, 745) to (366, 805), 6 anchors inside, 100% drawn by one segment; 189 px from (200, 736) to (375, 762), 18 anchors inside, 100% drawn by one segment; 173 px from (874, 764) to (1033, 741), 17 anchors inside, 100% drawn by one segment; 163 px from (883, 807) to (1025, 752), 9 anchors inside, 100% drawn by one segment; 219 px from (795, 847) to (999, 868), 0 anchors inside, 99% drawn by one segment; 154 px from (750, 846) to (894, 855), 0 anchors inside, 99% drawn by one segment; 139 px from (719, 837) to (849, 844), 1 anchor inside, 62% drawn by one segment; 145 px from (273, 862) to (408, 849), 3 anchors inside, 46% drawn by one segment; 217 px from (603, 575) to (625, 373), 4 anchors inside, 78% drawn by one segment; 216 px from (629, 373) to (650, 574), 4 anchors inside, 54% drawn by one segment; 189 px from (471, 427) to (521, 597), 4 anchors inside, 47% drawn by one segment; 191 px from (475, 425) to (562, 581), 4 anchors inside, 74% drawn by one segment; 190 px from (691, 582) to (777, 427), 2 anchors inside, 89% drawn by one segment; 190 px from (732, 598) to (782, 428), 2 anchors inside, 51% drawn by one segment; 190 px from (348, 499) to (447, 647), 2 anchors inside, 69% drawn by one segment; 192 px from (350, 497) to (482, 619), 6 anchors inside, 69% drawn by one segment; 190 px from (770, 621) to (899, 499), 6 anchors inside, 71% drawn by one segment; 187 px from (805, 647) to (903, 502), 2 anchors inside, 83% drawn by one segment; 193 px from (253, 609) to (394, 722), 2 anchors inside, 81% drawn by one segment; 189 px from (255, 605) to (415, 683), 2 anchors inside, 88% drawn by one segment; 195 px from (834, 685) to (998, 606), 2 anchors inside, 77% drawn by one segment; 191 px from (858, 722) to (998, 611), 2 anchors inside, 85% drawn by one segment; 103 px from (407, 846) to (503, 841), 0 anchors inside, 100% drawn by one segment; 262 px from (504, 843) to (749, 845), 14 anchors inside, 78% drawn by one segment; 87 px from (158, 885) to (238, 867), 2 anchors inside, 53% drawn by one segment; 309 px from (811, 870) to (1100, 892), 3 anchors inside, 44% drawn by one segment; 372 px from (462, 868) to (810, 870), 2 anchors inside, 51% drawn by one segment; 242 px from (235, 883) to (461, 869), 2 anchors inside, 54% drawn by one segment; 96 px from (145, 894) to (234, 884), 2 anchors inside, 32% drawn by one segment.
- **Circles** on the separation: 1, 1 not drawn with arcs (r 1541 px: drawn by path/cubic, path/line).
- **Along the original's edges**: 28 runs and 0 circles; 5 not found on the separation: a 196 px run from (399, 842) to (582, 835), **not drawn as one segment**; a 275 px run from (399, 848) to (656, 842), **not drawn as one segment**; a 195 px run from (908, 856) to (1088, 884), **not drawn as one segment**; a 178 px run from (964, 880) to (1130, 898), **not drawn as one segment**; a 316 px run from (667, 867) to (963, 879), **not drawn as one segment**.
- **Edges**: 90.17% within 2 px, 93.46% within 4 px (targets 99% and 99.5%); 99% within 15.74 px; furthest 30.1 px; longest stretch beyond 4 px 73 px.
- **False edges**: 20.55% of the original's edge length (target at most 5%).

| Label | Area | Thickness | IoU | Colour mean | Colour 95% |
|------:|-----:|----------:|----:|------------:|-----------:|
| 1 | 62.0% | 149 px | 0.990 | 2.3 | 3.9 |
| 2 | 21.7% | 245 px | 0.996 | 1.3 | 2.7 |
| 3 | 5.2% | 30 px | 0.959 (not judged) | 1.9 | 1.5 |
| 4 | 1.4% | 45 px | 0.973 (not judged) | 0.3 | 0.7 |
| 5 | 1.3% | 42 px | 0.979 (not judged) | 1.8 **fails** | 12.9 |
| 6 | 1.3% | 42 px | 0.982 (not judged) | 1.6 | 7.6 |
| 7 | 1.1% | 42 px | 0.979 (not judged) | 1.0 | 2.2 |
| 8 | 1.2% | 42 px | 0.973 (not judged) | 1.3 | 2.7 |
| 9 | 1.1% | 42 px | 0.978 (not judged) | 1.1 | 2.3 |
| 10 | 1.1% | 42 px | 0.973 (not judged) | 1.0 | 2.2 |
| 11 | 1.1% | 42 px | 0.964 (not judged) | 1.3 | 2.5 |
| 12 | 1.1% | 42 px | 0.975 (not judged) | 0.9 | 2.2 |
| 13 | 0.4% | 10 px | 0.919 (not judged) | 0.9 | 2.1 |

**Colour** is judged on every label but those of shapes the notes call complex shading; none is left out. Judged though the notes leave their paint undetermined: labels 1, 4, 5, 6, 7, 8, 9, 10, 11, 12. Judged though no noted shape lies in them: label 13.

**Separation against the notes**:

- sun: label 2.
- ray-top: label 4.
- ray-right-1: label 7.
- ray-left-1: label 8.
- ray-left-2: label 9.
- ray-right-2: label 12.
- ray-left-3: label 11.
- ray-right-3: label 10.
- ray-left-4: label 6.
- ray-right-4: label 5.
- horizon: label 3.
- glow: label 1.
- Labels no noted shape lies in: 13 (0.37%).

#### foxglove-games

- **Points**: 264, against a plain trace's 382: 69.1% (target at most 40%).
- **Straight runs** on the separation: 5, 1 not drawn as one segment: 117 px from (844, 739) to (930, 655), 2 anchors inside, 98% drawn by one segment.
- **Circles** on the separation: 0, 0 not drawn with arcs.
- **Along the original's edges**: 4 runs and 0 circles; 1 not found on the separation: a 118 px run from (323, 655) to (409, 740), **not drawn as one segment**.
- **Edges**: 99.62% within 2 px, 100.00% within 4 px (targets 99% and 99.5%); 99% within 1.51 px; furthest 2.9 px; longest stretch beyond 4 px 0 px.
- **False edges**: 0.00% of the original's edge length (target at most 5%).

| Label | Area | Thickness | IoU | Colour mean | Colour 95% |
|------:|-----:|----------:|----:|------------:|-----------:|
| 1 | 59.8% | 342 px | 0.994 | 0.3 | 0.6 |
| 2 | 20.3% | 158 px | 0.992 | 0.4 | 1.0 |
| 3 | 5.4% | 163 px | 0.994 | 0.3 | 0.7 |
| 4 | 5.4% | 162 px | 0.993 | 0.4 | 0.7 |
| 5 | 4.2% | 81 px | 0.983 (not judged) | 0.4 | 1.0 |
| 6 | 2.2% | 110 px | 0.991 | 0.4 | 1.1 |
| 7 | 1.4% | 78 px | 0.989 (not judged) | 0.4 | 0.9 |
| 8 | 1.4% | 76 px | 0.991 (not judged) | 0.4 | 1.1 |

**Colour** is judged on every label but those of shapes the notes call complex shading; none is left out.

**Separation against the notes**:

- head: labels 1, 7, 8.
- inner-ear-left: label 3.
- inner-ear-right: label 4.
- eye-left: label 5; joined with eye-right; 2.1% of the logo, 82 px thick.
- eye-right: label 5; joined with eye-left; 2.1% of the logo, 82 px thick.
- nose: label 6.
- cheeks: label 2.

#### lift-off-labs

- **Points**: 66, against a plain trace's 157: 42.0% (target at most 40%).
- **Straight runs** on the separation: 10, 0 not drawn as one segment.
- **Circles** on the separation: 2, 0 not drawn with arcs (r 112 px: arcs; r 62 px: arcs).
- **Along the original's edges**: 9 runs and 2 circles; 0 not found on the separation.
- **Circles the notes list**: porthole-outer found on the separation, drawn with arcs; porthole-inner found on the separation, drawn with arcs.
- **Edges**: 99.86% within 2 px, 100.00% within 4 px (targets 99% and 99.5%); 99% within 1.33 px; furthest 2.4 px; longest stretch beyond 4 px 0 px.
- **False edges**: 0.00% of the original's edge length (target at most 5%).

| Label | Area | Thickness | IoU | Colour mean | Colour 95% |
|------:|-----:|----------:|----:|------------:|-----------:|
| 1 | 72.5% | 76 px | 0.989 (not judged) | 0.5 | 1.3 |
| 2 | 16.7% | 154 px | 0.993 | 0.3 | 0.8 |
| 3 | 10.8% | 51 px | 0.975 (not judged) | 0.6 | 1.5 |

**Colour** is judged on every label but those of shapes the notes call complex shading; none is left out.

**Separation against the notes**:

- rocket: label 1.
- porthole: label 3.
- flame: label 2.

#### northgate-security

- **Points**: 480, against a plain trace's 380: 126.3% (target at most 40%).
- **Straight runs** on the separation: 27, 5 not drawn as one segment: 83 px from (389, 264) to (473, 230), 0 anchors inside, 79% drawn by one segment; 207 px from (226, 398) to (404, 256), 2 anchors inside, 94% drawn by one segment; 299 px from (773, 530) to (1028, 322), 2 anchors inside, 100% drawn by one segment; 159 px from (531, 873) to (705, 873), 1 anchor inside, 50% drawn by one segment; 134 px from (1030, 469) to (1030, 323), 2 anchors inside, 100% drawn by one segment.
- **Circles** on the separation: 0, 0 not drawn with arcs.
- **Along the original's edges**: 20 runs and 0 circles; 0 not found on the separation.
- **Circles the notes list**: keyhole-round **not found**: no whole outline there lies within 2 px of a circle.
- **Edges**: 99.72% within 2 px, 100.00% within 4 px (targets 99% and 99.5%); 99% within 1.16 px; furthest 2.9 px; longest stretch beyond 4 px 0 px.
- **False edges**: 0.00% of the original's edge length (target at most 5%).

| Label | Area | Thickness | IoU | Colour mean | Colour 95% |
|------:|-----:|----------:|----:|------------:|-----------:|
| 1 | 60.9% | 119 px | 0.993 | 0.3 | 0.7 |
| 2 | 17.6% | 104 px | 0.994 | 0.3 | 0.9 |
| 3 | 8.1% | 103 px | 0.989 | 0.3 | 0.7 |
| 4 | 4.5% | 102 px | 0.992 | 0.3 | 0.8 |
| 5 | 3.3% | 98 px | 0.992 (not judged) | 0.3 | 0.9 |
| 6 | 3.0% | 120 px | 0.984 | 0.3 | 0.8 |
| 7 | 2.6% | 96 px | 0.991 (not judged) | 0.4 | 1.3 |

**Colour** is judged on every label but those of shapes the notes call complex shading; none is left out.

**Separation against the notes**:

- shield: labels 1, 6.
- stripe-1: label 3.
- stripe-2: labels 4, 5.
- stripe-3: label 2; joined with stripe-4; 7.5% of the logo, 104 px thick: **fails the shape target**.
- stripe-4: label 2; joined with stripe-3; 10.1% of the logo, 104 px thick: **fails the shape target**.
- padlock: the background's colour, so counted as background.
- keyhole: label 7.

#### ridgeline-coffee

- **Points**: 215, against a plain trace's 975: 22.1% (target at most 40%).
- **Straight runs** on the separation: 38, 2 not drawn as one segment: 88 px from (157, 664) to (251, 665), 0 anchors inside, 86% drawn by one segment; 175 px from (771, 630) to (888, 484), 0 anchors inside, 0% drawn by one segment.
- **Circles** on the separation: 1, 0 not drawn with arcs (r 48 px: arcs).
- **Along the original's edges**: 37 runs and 2 circles; 3 not found on the separation: a 116 px run from (795, 676) to (916, 650), **not drawn as one segment**; a 85 px run from (815, 507) to (887, 452), **not drawn as one segment**; a circle of r 23 px at (491, 925), drawn with arcs.
- **Circles the notes list**: ring-outer **not found**: no whole outline there lies within 2 px of a circle; ring-inner **not found**: no whole outline there lies within 2 px of a circle.
- **Edges**: 98.90% within 2 px, 99.66% within 4 px (targets 99% and 99.5%); 99% within 2.07 px; furthest 14.7 px; longest stretch beyond 4 px 26 px.
- **False edges**: 0.00% of the original's edge length (target at most 5%).

| Label | Area | Thickness | IoU | Colour mean | Colour 95% |
|------:|-----:|----------:|----:|------------:|-----------:|
| 1 | 34.0% | 214 px | 0.996 | 0.3 | 0.8 |
| 2 | 23.4% | 40 px | 0.986 (not judged) | 0.4 | 0.9 |
| 3 | 22.3% | 158 px | 0.985 | 0.6 | 1.3 |
| 4 | 2.2% | 55 px | 0.989 (not judged) | 0.7 | 1.5 |
| 5 | 2.0% | 40 px | 0.989 (not judged) | 0.6 | 1.6 |
| 6 | 2.0% | 38 px | 0.988 (not judged) | 0.6 | 1.5 |
| 7 | 1.8% | 35 px | 0.988 (not judged) | 0.7 | 1.8 |
| 8 | 1.7% | 40 px | 0.992 (not judged) | 0.6 | 1.7 |
| 9 | 1.6% | 40 px | 0.993 (not judged) | 0.6 | 1.4 |
| 10 | 1.2% | 28 px | 0.985 (not judged) | 0.8 | 2.0 |
| 11 | 1.2% | 38 px | 0.989 (not judged) | 0.6 | 1.2 |
| 12 | 1.0% | 32 px | 0.981 (not judged) | 0.7 | 1.9 |
| 13 | 1.0% | 32 px | 0.982 (not judged) | 0.8 | 1.9 |
| 14 | 1.0% | 30 px | 0.969 (not judged) | 0.9 | 2.3 |
| 15 | 0.9% | 34 px | 0.981 (not judged) | 0.6 | 1.7 |
| 16 | 0.9% | 34 px | 0.986 (not judged) | 0.6 | 1.6 |
| 17 | 0.8% | 33 px | 0.986 (not judged) | 0.9 | 2.1 |
| 18 | 0.8% | 32 px | 0.987 (not judged) | 0.7 | 1.7 |

**Colour** is judged on every label but those of shapes the notes call complex shading; none is left out.

**Separation against the notes**:

- ring: label 2.
- dome: label 1.
- outline-band: the background's colour, so counted as background.
- mountains: label 3.
- snow-cap-left: the background's colour, so counted as background.
- snow-cap-middle: the background's colour, so counted as background.
- snow-cap-right: the background's colour, so counted as background.
- ridgeline-R: label 5.
- ridgeline-I1: label 15.
- ridgeline-D: label 6.
- ridgeline-G: label 7.
- ridgeline-E1: label 8.
- ridgeline-L: label 11.
- ridgeline-I2: label 16.
- ridgeline-N: label 4.
- ridgeline-E2: label 9.
- coffee-C: label 14.
- coffee-O: label 10.
- coffee-F1: label 18.
- coffee-F2: label 17.
- coffee-E1: label 13.
- coffee-E2: label 12.

#### tidal

- **Points**: 67, against a plain trace's 192: 34.9% (target at most 40%).
- **Straight runs** on the separation: 16, 0 not drawn as one segment.
- **Circles** on the separation: 0, 0 not drawn with arcs.
- **Along the original's edges**: 17 runs and 0 circles; 1 not found on the separation: a 100 px run from (127, 706) to (185, 626), **not drawn as one segment**.
- **Edges**: 98.85% within 2 px, 99.51% within 4 px (targets 99% and 99.5%); 99% within 2.20 px; furthest 11.6 px; longest stretch beyond 4 px 10 px.
- **False edges**: 0.00% of the original's edge length (target at most 5%).

| Label | Area | Thickness | IoU | Colour mean | Colour 95% |
|------:|-----:|----------:|----:|------------:|-----------:|
| 1 | 63.6% | 113 px | 0.992 | 0.7 | 1.9 |
| 2 | 10.8% | 40 px | 0.989 (not judged) | 0.6 | 1.8 |
| 3 | 9.1% | 44 px | 0.997 (not judged) | 0.5 | 1.5 |
| 4 | 6.4% | 40 px | 0.999 (not judged) | 0.5 | 1.5 |
| 5 | 6.0% | 40 px | 1.000 (not judged) | 0.5 | 1.4 |
| 6 | 4.1% | 34 px | 1.000 (not judged) | 0.4 | 0.9 |

**Colour** is judged on every label but those of shapes the notes call complex shading; none is left out.

**Separation against the notes**:

- square: label 1.
- wave-crest: the background's colour, so counted as background.
- wave-band: the background's colour, so counted as background.
- letter-T: label 4.
- letter-I: label 6.
- letter-D: label 2.
- letter-A: label 3.
- letter-L: label 5.
