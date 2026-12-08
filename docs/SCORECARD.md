# Scorecard

v1 scored as [EVALUATION.md](EVALUATION.md) sets out: the result v1 makes
with no help, against every target in the umbrella issue's "How we know v1
works" (upliftsecurity/logo-rewind#1), on three sets of held-out images.
Final check 2's set (upliftsecurity/logo-rewind#143) shows how v1 did on
images it was never shaped by, at the commit it was scored on; it is
retired now too, as the owner chose to fix its gaps with its images in
view. The final check's fresh set (upliftsecurity/logo-rewind#100) and
phase 9's first set (upliftsecurity/logo-rewind#11) follow it, both
retired. The brands in the
held-out sets (Brightwell Bakery, Ridgeline Coffee and the rest) are made
up, and their logos were AI-generated for testing. Any match with a real
company is coincidental, and the images aren't published.

The two retired sets' points were scored with the plain trace's count as it
stood before #137, which left out every shape the plain trace paints in the
background's colour: the backdrop behind the logo, and also the openings it
paints over a shape. The count now takes in the openings
([MEASURING.md](MEASURING.md), "Points"). Their images are no longer
available, so neither set can be scored again with it. Final check 2's set
was scored with the count as it is now.

## Final check 2: the second fresh set

v1 on the second fresh held-out set (upliftsecurity/logo-rewind#143),
scored as [EVALUATION.md](EVALUATION.md) sets out, against #1's targets as
they stand after the final check: the point target's plain trace counts the
openings it paints over a shape (#137), and the evaluation finds a noted
circle that other parts cut into arcs, and matches each circle it finds with
one noted circle at most (#138). Made with `packages/evaluate` on `main` at
ba5269b, all seven images in one run. That commit holds the six fix merges
since the final check, #144, #145, #146, #148, #150 and #151. Of the final
check's gaps, #133, #137 and #138 were closed by then, and #132, #134, #135
and #136 still open. Five are logos. Two are sheets of five separate marks
each, scored whole on every target but 16 and 32 px, where each mark is
judged as its own tab icon ([EVALUATION.md](EVALUATION.md), "What the owner
does").

Positions are the image's own pixels, (x, y) from its top left. Lengths,
widths and radii are px on the measuring frame, where the logo's longer side
is 1,024 px: 1.05 to 1.14 frame px to an image pixel on the five logos, and
0.78 and 0.79 on the two sheets.

### Each target

| Target | Met on | Not met on |
|--------|--------|------------|
| Points: at most 40% of a plain trace's | cortexflow, mono-marks, signalforge, threadmind, vectorpilot | nexaloop (41.1%) and violet-marks (42.2%): #153 |
| Real geometry: every straight run one segment, every circle one circle or up to four arcs | none | cortexflow: #136, #156 and #158. mono-marks, vectorpilot and violet-marks: #136. nexaloop: #135, #136 and #152. signalforge: #135 and #136. threadmind: #136 and #152 |
| Shapes: IoU 0.98, and no noted shape joined or dropped | all but signalforge | signalforge, by the evaluation's size measure, which spreads past the side panels' dark faces (#159); their joined lower pieces (#85) are under the bar measured on their own (below) |
| Edges: 99% within 2 px, 99.5% within 4 px | none | cortexflow (95.0% within 2 px, 97.9% within 4 px), mono-marks (98.5%, 99.8%), nexaloop (95.6%, 97.1%), signalforge (95.5%, 96.8%), threadmind (96.3%, 97.3%), vectorpilot (95.5%, 95.9%), violet-marks (97.5%, 98.0%): #152 on all seven, with #155 on nexaloop, #156 on cortexflow and #157 on violet-marks, and #161 for what is left on each |
| False edges: at most 5% | all seven | |
| Colour: mean 5 or less, 95% within 10 | mono-marks, threadmind, vectorpilot, violet-marks | cortexflow (worst mean 5.4), nexaloop (worst mean 7.4) and signalforge (worst 95% 10.3): #154, with #155 on nexaloop and #160 on nexaloop and signalforge |
| 16 and 32 px: no warning the owner judges real, and readable at both sizes | all 15: the five logos and the ten marks, by the owner's judgement (below) | |

Most of the edge missed is in parts only a few pixels wide that the shape
map loses: long tapering tips, a thin stem, thin light lines inside a shape
and slits of background (#152). They hold 30% to 95% of the edge each image
misses, and most of it on five of the seven. Drawn within 2 px, they would
bring signalforge, threadmind and vectorpilot to between 99.23% and 99.77%
within 2 px, and cortexflow to 98.99%. What is left beyond the parts the
issues name is short stretches, most of them 2 to 4 px off (#161). With
everything else fixed, they alone would keep mono-marks at 98.96% and
nexaloop at 98.99% within 2 px.

The two points misses are 12 and 11 points over the most the target
allows: nexaloop takes 415 against 403, and violet-marks 207 against 196.
On both, continuations under other shapes, drawn as outlines of their own,
take many of the points, 27% on nexaloop and 19% on violet-marks (#153).
Without them, nexaloop takes 30.0% of a plain trace's points and
violet-marks 34.0%.

Signalforge's shape miss comes from the evaluation's measure, not from v1's
drawing (#159). Separation joins the lower pieces of the side panels' dark
faces into one label, 86 px thick (#85). The evaluation sizes a joined
shape by growing it on the original from the notes' points. On these faces
the growth crosses the crease into the panel above and runs on past the
bottom point, so it measures 34.8% of the logo and 100 px thick. Measured
as the faces' own labels are, 86 to 90 px thick, the join is under the
100 px bar, as vectorpilot's two chevrons are.

The owner judged the 16 and 32 px target on 2026-12-08, from a page showing
v1's result beside each original at both sizes, the five logos whole and
each of the ten marks on its own. The owner found nothing broken, found
small sizes hard to judge by eye, and left the small-size call to the AI.
The owner named no spot as broken, so no warning the small-size check
raised counts as real, and all 15 count as readable.

The AI then looked over the 2,508 warnings the check raised on the 15
items, across each one's 16 views (16 and 32 px, 1x and 2x, the light and
dark tabs, gradient and flat), and judged none of them really broken. Each
marks a colour that is faint against a tab, and that the original has too,
or a part or gap under 1 px wide that the original, averaged down to the
same size, shows the same way. Beyond the warnings, it found three spots,
one on each of three logos, that do look broken on a dark tab: cortexflow's
ball, signalforge's star centre and the base of nexaloop's glow are light
spots that v1 leaves as holes, so the dark tab shows through where the logo
is brightest (#156). At 32 px the cortexflow and signalforge spots are plain
to see, and the nexaloop one is about a pixel. nexaloop's white star
shows dark there too, but the notes call it an opening cut out of the
flame, so it is drawn right. None of this changes the verdict.

### Every image at a glance

| Logo | Points | Real geometry | Shapes | Edges | False edges | Colour |
|------|--------|---------------|--------|-------|-------------|--------|
| cortexflow | met: 270 of 728 (37%) | **not met**: 11 of 11 runs, 6 of 7 circles; of 5 found only on the original, 0 drawn right; 0 of 1 noted circles found and drawn with arcs | met: 1 judged, lowest IoU 0.991; 0 joined or dropped over the bar | **not met**: 95.0% within 2 px, 97.9% within 4 px | met: 1.2% | **not met**: 16 judged, worst mean 5.4, worst 95% 10.5 |
| mono-marks | met: 139 of 457 (30%) | **not met**: 11 of 11 runs, 1 of 1 circles; of 1 found only on the original, 0 drawn right; 1 of 1 noted circles found and drawn with arcs | met: 1 judged, lowest IoU 0.996; 0 joined or dropped over the bar | **not met**: 98.5% within 2 px, 99.8% within 4 px | met: 0.6% | met: 17 judged, worst mean 4.1, worst 95% 8.6 |
| nexaloop | **not met**: 415 of 1009 (41%) | **not met**: 16 of 18 runs, 7 of 7 circles; of 5 found only on the original, 0 drawn right; no noted circles | met: 0 judged, lowest IoU n/a; 0 joined or dropped over the bar | **not met**: 95.6% within 2 px, 97.1% within 4 px | met: 0.2% | **not met**: 17 judged, worst mean 7.4, worst 95% 13.1 |
| signalforge | met: 398 of 1048 (38%) | **not met**: 20 of 21 runs, 6 of 6 circles; of 4 found only on the original, 1 drawn right; no noted circles | **not met**: 2 judged, lowest IoU 0.992; 2 joined or dropped over the bar | **not met**: 95.5% within 2 px, 96.8% within 4 px | met: 1.1% | **not met**: 21 judged, worst mean 4.3, worst 95% 10.3 |
| threadmind | met: 402 of 1215 (33%) | **not met**: 22 of 22 runs, 7 of 7 circles; of 4 found only on the original, 0 drawn right; no noted circles | met: 2 judged, lowest IoU 0.985; 0 joined or dropped over the bar | **not met**: 96.3% within 2 px, 97.3% within 4 px | met: 0.9% | met: 23 judged, worst mean 4.5, worst 95% 8.2 |
| vectorpilot | met: 276 of 791 (35%) | **not met**: 26 of 28 runs, 5 of 5 circles; of 2 found only on the original, 2 drawn right; 1 of 1 noted circles found and drawn with arcs | met: 0 judged, lowest IoU n/a; 0 joined or dropped over the bar | **not met**: 95.5% within 2 px, 95.9% within 4 px | met: 0.0% | met: 21 judged, worst mean 3.5, worst 95% 6.3 |
| violet-marks | **not met**: 207 of 491 (42%) | **not met**: 15 of 15 runs, 1 of 1 circles; of 2 found only on the original, 0 drawn right; 1 of 1 noted circles found and drawn with arcs | met: 1 judged, lowest IoU 0.993; 0 joined or dropped over the bar | **not met**: 97.5% within 2 px, 98.0% within 4 px | met: 0.1% | met: 15 judged, worst mean 2.6, worst 95% 6.0 |

### Each image

#### cortexflow

- **Points**: 270, against a plain trace's 728: 37.1% (target at most 40%).
- **Straight runs** on the separation: 11, 0 not drawn as one segment.
- **Circles** on the separation: 7, 1 not drawn with arcs (r 18 px: arcs; r 74 px: drawn by path/arc, path/cubic; r 50 px: arcs; r 55 px: arcs; r 32 px: arcs; r 55 px: arcs; r 32 px: arcs).
- **Along the original's edges**: 15 runs and 6 circles; 5 not found on the separation: a 117 px run from (529, 577) to (607, 649), **not drawn as one segment**; a 106 px run from (705, 653) to (791, 610), **not drawn as one segment**; a 115 px run from (680, 402) to (771, 454), **not drawn as one segment**; a 141 px run from (401, 620) to (527, 647), **not drawn as one segment**; a 134 px run from (728, 647) to (848, 621), **not drawn as one segment**.
- **Circles the notes list**: ball-edge **not found**: no outline there lies within 2 px of a circle, whole, as a round part or cut into two to four arcs, and v1 offers no exact circle for it.
- **Edges**: 95.03% within 2 px, 97.86% within 4 px (targets 99% and 99.5%); 99% within 7.38 px; furthest 25.2 px; longest stretch beyond 4 px 55 px.
- **False edges**: 1.17% of the original's edge length (target at most 5%).

| Label | Area | Thickness | IoU | Colour mean | Colour 95% |
|------:|-----:|----------:|----:|------------:|-----------:|
| 1 | 20.2% | 69 px | 0.984 (not judged) | 5.4 **fails** | 10.5 |
| 2 | 16.3% | 81 px | 0.987 (not judged) | 3.0 | 7.7 |
| 3 | 14.3% | 92 px | 0.990 (not judged) | 2.9 | 5.0 |
| 4 | 9.3% | 127 px | 0.991 | 2.7 | 5.4 |
| 5 | 8.3% | 77 px | 0.990 (not judged) | 3.6 | 7.5 |
| 6 | 4.2% | 37 px | 0.990 (not judged) | 0.6 | 1.3 |
| 7 | 3.9% | 63 px | 0.969 (not judged) | 1.1 | 2.5 |
| 8 | 3.9% | 30 px | 0.960 (not judged) | 0.6 | 1.6 |
| 9 | 3.0% | 33 px | 0.984 (not judged) | 1.5 | 3.3 |
| 10 | 3.0% | 24 px | 0.966 (not judged) | 0.6 | 1.4 |
| 11 | 3.0% | 24 px | 0.968 (not judged) | 0.7 | 1.8 |
| 12 | 3.0% | 28 px | 0.979 (not judged) | 0.7 | 1.7 |
| 13 | 2.5% | 32 px | 0.981 (not judged) | 0.8 | 1.9 |
| 14 | 2.0% | 30 px | 0.994 (not judged) | 0.6 | 1.6 |
| 15 | 1.6% | 26 px | 0.980 (not judged) | 0.4 | 0.9 |
| 16 | 1.6% | 32 px | 0.991 (not judged) | 0.7 | 1.7 |

**Colour** is judged on every label but those of shapes the notes call complex shading; none is left out.

**Separation against the notes**:

- flame-tip: label 7.
- flame-ribbon: label 3.
- flame-strand: label 5.
- eye: label 2.
- ball: label 4.
- base: label 1.
- C: label 8.
- o: label 11.
- r: label 16.
- t: label 14.
- e: label 12.
- x: label 13.
- F: label 9.
- l: label 15.
- o2: label 10.
- w: label 6.

#### mono-marks

- **Points**: 139, against a plain trace's 457: 30.4% (target at most 40%).
- **Straight runs** on the separation: 11, 0 not drawn as one segment.
- **Circles** on the separation: 1, 0 not drawn with arcs (r 29 px: arcs).
- **Along the original's edges**: 12 runs and 1 circles; 1 not found on the separation: a 118 px run from (1271, 396) to (1406, 332), **not drawn as one segment**.
- **Circles the notes list**: a-dot-edge found on the separation, drawn with arcs.
- **Edges**: 98.52% within 2 px, 99.77% within 4 px (targets 99% and 99.5%); 99% within 2.13 px; furthest 9.5 px; longest stretch beyond 4 px 6 px.
- **False edges**: 0.62% of the original's edge length (target at most 5%).

| Label | Area | Thickness | IoU | Colour mean | Colour 95% |
|------:|-----:|----------:|----:|------------:|-----------:|
| 1 | 18.2% | 84 px | 0.992 (not judged) | 4.1 | 8.6 |
| 2 | 10.7% | 122 px | 0.996 | 1.5 | 2.9 |
| 3 | 7.9% | 75 px | 0.987 (not judged) | 2.2 | 5.0 |
| 4 | 7.9% | 80 px | 0.984 (not judged) | 1.1 | 2.3 |
| 5 | 6.5% | 50 px | 0.984 (not judged) | 1.1 | 4.3 |
| 6 | 6.4% | 49 px | 0.983 (not judged) | 1.4 | 3.1 |
| 7 | 6.4% | 67 px | 0.985 (not judged) | 1.1 | 2.1 |
| 8 | 4.8% | 68 px | 0.986 (not judged) | 0.8 | 1.6 |
| 9 | 4.7% | 68 px | 0.985 (not judged) | 2.4 | 4.9 |
| 10 | 4.7% | 64 px | 0.978 (not judged) | 2.9 | 5.5 |
| 11 | 4.7% | 68 px | 0.984 (not judged) | 2.2 | 4.8 |
| 12 | 4.6% | 65 px | 0.979 (not judged) | 1.0 | 2.0 |
| 13 | 2.7% | 38 px | 0.964 (not judged) | 1.0 | 2.0 |
| 14 | 2.7% | 37 px | 0.970 (not judged) | 0.8 | 1.8 |
| 15 | 2.7% | 38 px | 0.965 (not judged) | 0.8 | 1.6 |
| 16 | 2.6% | 37 px | 0.968 (not judged) | 0.9 | 1.7 |
| 17 | 1.6% | 58 px | 0.980 (not judged) | 1.0 | 1.9 |

**Colour** is judged on every label but those of shapes the notes call complex shading; none is left out.

**Separation against the notes**:

- knot-top: label 7.
- knot-left: label 3.
- knot-right: label 4.
- star-upper-left: label 13.
- star-upper-right: label 16.
- star-lower-left: label 14.
- star-lower-right: label 15.
- stack-top: label 2.
- stack-middle: label 6.
- stack-bottom: label 5.
- pin-top: label 11.
- pin-right: label 9.
- pin-lower-right: label 12.
- pin-lower-left: label 8.
- pin-left: label 10.
- a: label 1.
- a-dot: label 17.

#### nexaloop

- **Points**: 415, against a plain trace's 1009: 41.1% (target at most 40%).
- **Straight runs** on the separation: 18, 2 not drawn as one segment: 82 px from (571, 642) to (627, 687), 2 anchors inside, 61% drawn by one segment; 166 px from (514, 802) to (616, 697), 1 anchor inside, 100% drawn by one segment.
- **Circles** on the separation: 7, 0 not drawn with arcs (r 34 px: arcs; r 17 px: arcs; r 60 px: arcs; r 36 px: arcs; r 36 px: arcs; r 59 px: arcs; r 36 px: arcs).
- **Along the original's edges**: 18 runs and 6 circles; 5 not found on the separation: a 96 px run from (625, 218) to (626, 302), **not drawn as one segment**; a 95 px run from (628, 301) to (629, 218), **not drawn as one segment**; a 150 px run from (530, 474) to (593, 358), **not drawn as one segment**; a 147 px run from (661, 358) to (723, 471), **not drawn as one segment**; a circle of r 12 px at (559, 949), **not drawn with arcs**.
- **Edges**: 95.62% within 2 px, 97.10% within 4 px (targets 99% and 99.5%); 99% within 15.01 px; furthest 36.6 px; longest stretch beyond 4 px 85 px.
- **False edges**: 0.22% of the original's edge length (target at most 5%).

| Label | Area | Thickness | IoU | Colour mean | Colour 95% |
|------:|-----:|----------:|----:|------------:|-----------:|
| 1 | 19.0% | 94 px | 0.983 (not judged) | 7.4 **fails** | 13.1 |
| 2 | 14.6% | 86 px | 0.988 (not judged) | 3.3 | 6.8 |
| 3 | 10.2% | 86 px | 0.986 (not judged) | 5.5 **fails** | 11.5 |
| 4 | 8.1% | 90 px | 0.986 (not judged) | 4.2 | 9.5 |
| 5 | 7.3% | 90 px | 0.986 (not judged) | 2.5 | 4.2 |
| 6 | 5.3% | 68 px | 0.981 (not judged) | 1.3 | 2.8 |
| 7 | 5.2% | 68 px | 0.981 (not judged) | 1.4 | 3.0 |
| 8 | 5.1% | 44 px | 0.975 (not judged) | 1.7 | 2.9 |
| 9 | 4.2% | 44 px | 0.995 (not judged) | 0.7 | 2.2 |
| 10 | 4.0% | 73 px | 0.976 (not judged) | 1.9 | 4.0 |
| 11 | 3.6% | 69 px | 0.983 (not judged) | 1.5 | 2.7 |
| 12 | 3.4% | 36 px | 0.976 (not judged) | 0.9 | 2.5 |
| 13 | 2.7% | 32 px | 0.972 (not judged) | 0.9 | 2.4 |
| 14 | 2.6% | 32 px | 0.968 (not judged) | 0.9 | 2.2 |
| 15 | 2.2% | 36 px | 0.980 (not judged) | 1.0 | 2.7 |
| 16 | 2.1% | 32 px | 0.991 (not judged) | 0.5 | 1.3 |
| 17 | 0.4% | 33 px | 0.931 (not judged) | 0.7 | 1.7 |

**Colour** is judged on every label but those of shapes the notes call complex shading; none is left out.

**Separation against the notes**:

- flame: labels 17, 1; joined with petal-left-front; 15.2% of the logo, 87 px thick.
- petal-left-back: label 6.
- petal-left-front: label 1; joined with flame; 9.1% of the logo, 76 px thick.
- petal-right-back: label 7.
- petal-right-front: label 10.
- ribbon-under: labels 3, 11.
- ribbon-lower-left: label 4.
- ribbon-over: label 2.
- ribbon-lower-right: label 5.
- N: label 9.
- e: label 13.
- x: label 15.
- a: label 14.
- L: label 16.
- oo: label 8.
- p: label 12.

#### signalforge

- **Points**: 398, against a plain trace's 1048: 38.0% (target at most 40%).
- **Straight runs** on the separation: 21, 1 not drawn as one segment: 89 px from (453, 638) to (537, 643), 1 anchor inside, 100% drawn by one segment.
- **Circles** on the separation: 6, 0 not drawn with arcs (r 13 px: arcs; r 29 px: arcs; r 12 px: arcs; r 29 px: arcs; r 47 px: arcs; r 46 px: arcs).
- **Along the original's edges**: 19 runs and 9 circles; 4 not found on the separation: a 81 px run from (369, 507) to (369, 429), drawn as one segment; a circle of r 11 px at (531, 948), **not drawn with arcs**; a circle of r 27 px at (349, 979), **not drawn with arcs**; a circle of r 27 px at (959, 979), **not drawn with arcs**.
- **Edges**: 95.53% within 2 px, 96.81% within 4 px (targets 99% and 99.5%); 99% within 21.12 px; furthest 38.4 px; longest stretch beyond 4 px 94 px.
- **False edges**: 1.07% of the original's edge length (target at most 5%).

| Label | Area | Thickness | IoU | Colour mean | Colour 95% |
|------:|-----:|----------:|----:|------------:|-----------:|
| 1 | 10.4% | 101 px | 0.992 | 1.8 | 3.9 |
| 2 | 10.4% | 101 px | 0.992 | 1.8 | 3.8 |
| 3 | 10.0% | 86 px | 0.987 (not judged) | 1.2 | 3.1 |
| 4 | 9.8% | 90 px | 0.989 (not judged) | 1.8 | 3.8 |
| 5 | 9.8% | 90 px | 0.985 (not judged) | 1.8 | 3.8 |
| 6 | 9.1% | 63 px | 0.980 (not judged) | 3.8 | 9.6 |
| 7 | 8.0% | 54 px | 0.973 (not judged) | 4.3 | 8.6 |
| 8 | 4.8% | 39 px | 0.972 (not judged) | 4.2 **fails** | 10.3 |
| 9 | 3.4% | 26 px | 0.974 (not judged) | 0.8 | 2.1 |
| 10 | 3.3% | 30 px | 0.968 (not judged) | 0.5 | 1.3 |
| 11 | 3.3% | 30 px | 0.968 (not judged) | 0.8 | 2.0 |
| 12 | 2.5% | 30 px | 0.949 (not judged) | 3.4 | 7.0 |
| 13 | 2.4% | 28 px | 0.961 (not judged) | 0.6 | 1.5 |
| 14 | 2.5% | 30 px | 0.998 (not judged) | 0.6 | 1.7 |
| 15 | 2.3% | 27 px | 0.970 (not judged) | 0.9 | 2.1 |
| 16 | 2.3% | 24 px | 0.960 (not judged) | 0.5 | 1.3 |
| 17 | 2.1% | 27 px | 0.968 (not judged) | 0.7 | 1.9 |
| 18 | 1.2% | 24 px | 0.998 (not judged) | 0.5 | 1.3 |
| 19 | 1.2% | 26 px | 0.961 (not judged) | 0.5 | 1.3 |
| 20 | 0.9% | 24 px | 0.995 (not judged) | 0.6 | 2.1 |
| 21 | 0.2% | 26 px | 0.982 (not judged) | 1.0 | 2.4 |

**Colour** is judged on every label but those of shapes the notes call complex shading; none is left out.

**Separation against the notes**:

- star-upper: label 6.
- star-lower: label 8.
- star-core: label 12.
- panel-upper-left: label 1.
- panel-upper-right: label 2.
- side-left: labels 3, 5; joined with side-right; 34.8% of the logo, 100 px thick: **fails the shape target**.
- side-right: labels 3, 4; joined with side-left; 34.8% of the logo, 100 px thick: **fails the shape target**.
- orbit: label 7.
- S: label 9.
- i: labels 21, 20.
- g: label 11.
- n: label 17.
- a: label 15.
- l: label 18.
- F: label 14.
- o: label 16.
- r: label 19.
- g2: label 10.
- e: label 13.

#### threadmind

- **Points**: 402, against a plain trace's 1215: 33.1% (target at most 40%).
- **Straight runs** on the separation: 22, 0 not drawn as one segment.
- **Circles** on the separation: 7, 0 not drawn with arcs (r 15 px: arcs; r 49 px: arcs; r 29 px: arcs; r 49 px: arcs; r 28 px: arcs; r 30 px: arcs; r 14 px: arcs).
- **Along the original's edges**: 23 runs and 6 circles; 4 not found on the separation: a 174 px run from (504, 370) to (599, 245), **not drawn as one segment**; a 124 px run from (519, 455) to (598, 375), **not drawn as one segment**; a 83 px run from (628, 886) to (631, 811), **not drawn as one segment**; a 193 px run from (620, 619) to (626, 793), **not drawn as one segment**.
- **Edges**: 96.27% within 2 px, 97.31% within 4 px (targets 99% and 99.5%); 99% within 11.36 px; furthest 25.3 px; longest stretch beyond 4 px 73 px.
- **False edges**: 0.88% of the original's edge length (target at most 5%).

| Label | Area | Thickness | IoU | Colour mean | Colour 95% |
|------:|-----:|----------:|----:|------------:|-----------:|
| 1 | 15.2% | 86 px | 0.985 (not judged) | 4.5 | 8.2 |
| 2 | 10.3% | 88 px | 0.989 (not judged) | 2.1 | 3.3 |
| 3 | 10.3% | 88 px | 0.985 (not judged) | 2.2 | 4.8 |
| 4 | 6.1% | 105 px | 0.988 | 1.9 | 3.9 |
| 5 | 6.1% | 104 px | 0.985 | 2.6 | 5.1 |
| 6 | 5.7% | 71 px | 0.988 (not judged) | 1.5 | 2.6 |
| 7 | 5.6% | 71 px | 0.991 (not judged) | 1.3 | 2.6 |
| 8 | 4.6% | 72 px | 0.980 (not judged) | 2.6 | 5.9 |
| 9 | 4.6% | 72 px | 0.985 (not judged) | 2.8 | 6.5 |
| 10 | 3.8% | 79 px | 0.975 (not judged) | 4.2 | 7.3 |
| 11 | 3.7% | 40 px | 0.983 (not judged) | 1.1 | 2.4 |
| 12 | 3.4% | 69 px | 0.980 (not judged) | 0.9 | 2.1 |
| 13 | 3.4% | 69 px | 0.981 (not judged) | 0.7 | 1.6 |
| 14 | 2.5% | 31 px | 0.977 (not judged) | 0.8 | 1.6 |
| 15 | 2.5% | 31 px | 0.979 (not judged) | 1.0 | 3.0 |
| 16 | 2.2% | 30 px | 0.974 (not judged) | 1.0 | 3.0 |
| 17 | 2.1% | 28 px | 0.978 (not judged) | 1.2 | 3.0 |
| 18 | 2.1% | 28 px | 0.960 (not judged) | 1.3 | 3.3 |
| 19 | 1.8% | 30 px | 0.984 (not judged) | 0.7 | 1.6 |
| 20 | 1.8% | 30 px | 0.996 (not judged) | 0.9 | 3.2 |
| 21 | 1.1% | 30 px | 0.992 (not judged) | 1.1 | 3.6 |
| 22 | 0.8% | 24 px | 0.981 (not judged) | 0.7 | 1.6 |
| 23 | 0.2% | 29 px | 0.979 (not judged) | 0.6 | 1.5 |

**Colour** is judged on every label but those of shapes the notes call complex shading; none is left out.

**Separation against the notes**:

- outer-drop: label 1.
- inner-left: label 5.
- inner-right: label 4.
- ring-back-left: label 13.
- ring-back-right: label 12.
- ring-front-left: label 2.
- ring-front-right: label 3.
- wing-left: label 9.
- wing-right: label 8.
- lower-left: label 7.
- lower-right: label 6.
- centre-star: label 10.
- T: label 20.
- h: label 16.
- r: label 21.
- e: label 17.
- a: label 18.
- d: label 15.
- M: label 11.
- i: labels 23, 22.
- n: label 19.
- d2: label 14.

#### vectorpilot

- **Points**: 276, against a plain trace's 791: 34.9% (target at most 40%).
- **Straight runs** on the separation: 28, 2 not drawn as one segment: 101 px from (897, 1027) to (897, 932), 0 anchors inside, 100% drawn by one segment; 137 px from (924, 1063) to (924, 935), 0 anchors inside, 100% drawn by one segment.
- **Circles** on the separation: 5, 0 not drawn with arcs (r 19 px: arcs; r 22 px: arcs; r 27 px: arcs; r 27 px: arcs; r 27 px: arcs).
- **Along the original's edges**: 24 runs and 7 circles; 2 not found on the separation: a circle of r 54 px at (601, 1016), drawn with arcs; a circle of r 54 px at (986, 1016), drawn with arcs.
- **Circles the notes list**: i-dot-edge found on the separation, drawn with arcs.
- **Edges**: 95.49% within 2 px, 95.89% within 4 px (targets 99% and 99.5%); 99% within 43.03 px; furthest 59.0 px; longest stretch beyond 4 px 207 px.
- **False edges**: 0.03% of the original's edge length (target at most 5%).

| Label | Area | Thickness | IoU | Colour mean | Colour 95% |
|------:|-----:|----------:|----:|------------:|-----------:|
| 1 | 23.5% | 91 px | 0.995 (not judged) | 2.8 | 6.2 |
| 2 | 9.1% | 78 px | 0.981 (not judged) | 3.5 | 6.3 |
| 3 | 8.8% | 73 px | 0.980 (not judged) | 2.5 | 3.8 |
| 4 | 8.8% | 73 px | 0.981 (not judged) | 2.2 | 3.4 |
| 5 | 7.4% | 98 px | 0.978 (not judged) | 2.3 | 4.7 |
| 6 | 7.4% | 98 px | 0.979 (not judged) | 2.9 | 4.7 |
| 7 | 3.8% | 35 px | 0.984 (not judged) | 0.8 | 2.3 |
| 8 | 3.7% | 42 px | 0.994 (not judged) | 0.9 | 2.6 |
| 9 | 3.1% | 34 px | 0.983 (not judged) | 1.1 | 2.9 |
| 10 | 3.1% | 30 px | 0.976 (not judged) | 0.9 | 2.7 |
| 11 | 3.1% | 30 px | 0.947 (not judged) | 1.0 | 2.5 |
| 12 | 2.4% | 30 px | 0.963 (not judged) | 1.0 | 2.7 |
| 13 | 2.3% | 41 px | 0.969 (not judged) | 1.0 | 2.4 |
| 14 | 2.3% | 40 px | 0.962 (not judged) | 1.3 | 2.8 |
| 15 | 2.2% | 38 px | 0.994 (not judged) | 0.9 | 2.4 |
| 16 | 2.2% | 38 px | 0.982 (not judged) | 0.9 | 2.6 |
| 17 | 1.8% | 30 px | 0.998 (not judged) | 1.0 | 4.1 |
| 18 | 1.7% | 37 px | 0.971 (not judged) | 0.9 | 2.9 |
| 19 | 1.5% | 51 px | 0.903 (not judged) | 0.8 | 1.6 |
| 20 | 1.3% | 28 px | 0.998 (not judged) | 0.8 | 3.1 |
| 21 | 0.5% | 36 px | 0.974 (not judged) | 0.7 | 1.3 |

**Colour** is judged on every label but those of shapes the notes call complex shading; none is left out.

**Separation against the notes**:

- star: label 19.
- orbit: labels 14, 13.
- spire-left-face: label 4.
- spire-right-face: label 3.
- spire-left-core: label 6.
- spire-right-core: label 5.
- centre-strip: label 2.
- chevron-left: label 1; joined with chevron-right; 11.6% of the logo, 91 px thick.
- chevron-right: label 1; joined with chevron-left; 11.6% of the logo, 91 px thick.
- V: label 8.
- e: label 9.
- c: label 12.
- t: label 16.
- o: label 10.
- r: label 18.
- P: label 7.
- i: label 20.
- l: label 17.
- o2: label 11.
- t2: label 15.
- i-dot: label 21.

#### violet-marks

- **Points**: 207, against a plain trace's 491: 42.2% (target at most 40%).
- **Straight runs** on the separation: 15, 0 not drawn as one segment.
- **Circles** on the separation: 1, 0 not drawn with arcs (r 35 px: arcs).
- **Along the original's edges**: 10 runs and 1 circles; 2 not found on the separation: a 86 px run from (967, 870) to (1029, 778), **not drawn as one segment**; a 107 px run from (785, 164) to (903, 233), **not drawn as one segment**.
- **Circles the notes list**: swirl-dot-edge found on the separation, drawn with arcs.
- **Edges**: 97.47% within 2 px, 98.04% within 4 px (targets 99% and 99.5%); 99% within 21.52 px; furthest 47.9 px; longest stretch beyond 4 px 88 px.
- **False edges**: 0.14% of the original's edge length (target at most 5%).

| Label | Area | Thickness | IoU | Colour mean | Colour 95% |
|------:|-----:|----------:|----:|------------:|-----------:|
| 1 | 19.8% | 116 px | 0.993 | 2.6 | 6.0 |
| 2 | 10.4% | 86 px | 0.988 (not judged) | 1.8 | 3.1 |
| 3 | 9.5% | 68 px | 0.993 (not judged) | 0.4 | 0.9 |
| 4 | 9.0% | 77 px | 0.986 (not judged) | 1.4 | 2.5 |
| 5 | 7.4% | 84 px | 0.986 (not judged) | 1.0 | 1.8 |
| 6 | 7.4% | 57 px | 0.974 (not judged) | 0.4 | 0.8 |
| 7 | 7.1% | 60 px | 0.981 (not judged) | 0.6 | 1.0 |
| 8 | 5.2% | 58 px | 0.985 (not judged) | 0.3 | 0.6 |
| 9 | 4.7% | 47 px | 0.977 (not judged) | 0.6 | 1.3 |
| 10 | 3.6% | 45 px | 0.958 (not judged) | 0.3 | 0.8 |
| 11 | 3.6% | 45 px | 0.977 (not judged) | 0.5 | 1.3 |
| 12 | 3.5% | 45 px | 0.985 (not judged) | 0.5 | 1.2 |
| 13 | 3.5% | 44 px | 0.975 (not judged) | 0.3 | 0.6 |
| 14 | 2.9% | 44 px | 0.982 (not judged) | 0.7 | 1.4 |
| 15 | 2.5% | 70 px | 0.991 (not judged) | 0.5 | 1.3 |

**Colour** is judged on every label but those of shapes the notes call complex shading; none is left out.

**Separation against the notes**:

- star-upper-left: label 13.
- star-upper-right: label 11.
- star-lower-left: label 12.
- star-lower-right: label 10.
- tri-top: label 2.
- tri-left: label 5.
- tri-bottom: label 4.
- band-top: label 3.
- band-overlap: label 14.
- band-middle: label 7.
- band-bottom: label 8.
- swirl-upper: label 9.
- swirl-lower: label 6.
- swirl-dot: label 15.
- a: label 1.

## Final check: the fresh set

v1 on the fresh held-out logos (upliftsecurity/logo-rewind#100), scored as
[EVALUATION.md](EVALUATION.md) sets out, against #1's targets as they stand
after phase 9: a straight run that visibly bows may be one curve (#91), and
a part meant as a circle that the image draws slightly out of round counts
when v1 offers to make it one exact circle (#84, #120). Made with
`packages/evaluate` on `main` at 8027141, with all of phase 9's fixes, all
six logos in one run; the numbers are the same at 2562d0c and at a5a62f0.

These six logos are retired, as [EVALUATION.md](EVALUATION.md) says: fixes
for the gaps below were made with them in view.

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
