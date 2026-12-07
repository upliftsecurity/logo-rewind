# Scorecard

v1 on the six held-out logos, scored as [EVALUATION.md](EVALUATION.md)
sets out (upliftsecurity/logo-rewind#11): the result v1 makes with no help,
against every target in the umbrella issue's "How we know v1 works"
(upliftsecurity/logo-rewind#1), with Vectorizer.AI's results beside it. Made
with `packages/evaluate` at b8fb279, one logo per run; v1's numbers are the
same as at fcb3603 (#92).

These six logos are retired, as [EVALUATION.md](EVALUATION.md) says: the
fixes for the gaps below were made with them in view. #100 scores v1 on a
fresh held-out set. The brands in the held-out sets (Ridgeline Coffee,
Foxglove Games and the rest) are made up, and their logos were AI-generated
for testing. Any match with a real company is coincidental, and the images
aren't published.

Positions are the image's own pixels, (x, y) from its top left. Lengths,
widths and radii are px on the measuring frame, where the logo's longer side
is 1,024 px: 0.91 to 1.07 frame px to an image pixel on these logos, and
1.31 on Lift Off Labs.

## Each target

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

## Vectorizer.AI

Vectorizer.AI's results come from its free test mode, as the owner decided
(upliftsecurity/logo-rewind#11). That mode's watermark is rows of
"VECTORIZER.AI TEST IMAGE" across the whole image, 956 to 958 grey letters on
each logo, and they cross every logo. So on all six logos every target is
spoiled by the watermark. The tables below give each measure's numbers and
why, not a verdict:

- **Points**: 18,651 to 24,978, against a plain trace's 157 to 4,266. The
  letters alone draw 16,699 to 17,014 of them.
- **Real geometry**: the letters cross 116 of the 134 straight runs and all 5
  circles. None of the 18 runs clear of them passes the check. 7 of those are
  drawn by one straight line from end to end, with no anchor inside. They
  fail because Vectorizer.AI rounds each corner with a small arc, and the
  check counts the arc at a run's end among the segments drawing the run.
- **Shapes**: the letters cut holes in the logo's shapes and add 531 to 869
  shapes of their own.
- **Edges and false edges**: where a letter crosses the logo's outline, the
  letter's edge stands in for the logo's. The letters' outlines come to 266%
  to 642% of the original's edge length in false edges.
- **Colour**: the letters' grey on the logo's paint puts the worst mean at
  7.1 to 9.7.

A real comparison would need Vectorizer.AI's results without the watermark,
which only a paid plan gives. On 2026-12-05 the owner chose not to buy one,
so the real comparison wasn't run.

## Every logo at a glance

| Logo | Tool | Points | Real geometry | Shapes | Edges | False edges | Colour |
|------|------|--------|---------------|--------|-------|-------------|--------|
| daybreak-studio | v1 | met: 432 of 4266 (10%) | **not met**: 0 of 29 runs, 0 of 1 circles; of 5 found only on the original, 0 drawn right; no noted circles | met: 2 judged, lowest IoU 0.990; 0 joined or dropped over the bar | **not met**: 90.2% within 2 px, 93.5% within 4 px | **not met**: 20.6% | **not met**: 13 judged, worst mean 2.3, worst 95% 12.9 |
| daybreak-studio | vectorizer | spoiled by the test watermark: 22273 of 4266 (522%); its letters draw 16828 of them, and the rest include the notches they cut into the logo's shapes | spoiled by the test watermark: 27 of 34 runs crossed; of the 7 clear of it, 0 drawn as one segment; 1 of 1 circle crossed; none clear of it | spoiled by the test watermark: its letters cut holes in the logo's shapes (lowest IoU 0.866) and add 762 shapes the original lacks | spoiled by the test watermark: 94.8% within 2 px, 99.9% within 4 px; where a letter crosses the logo's outline, the letter's edge stands in for it | spoiled by the test watermark: 468.2%, its letters' outlines | spoiled by the test watermark: its letters' grey sits on the logo's paint (worst mean 8.0) |
| foxglove-games | v1 | **not met**: 264 of 382 (69%) | **not met**: 4 of 5 runs, 0 of 0 circles; of 1 found only on the original, 0 drawn right; no noted circles | met: 5 judged, lowest IoU 0.991; 0 joined or dropped over the bar | met: 99.6% within 2 px, 100.0% within 4 px | met: 0.0% | met: 8 judged, worst mean 0.4, worst 95% 1.1 |
| foxglove-games | vectorizer | spoiled by the test watermark: 24978 of 382 (6539%); its letters draw 16850 of them, and the rest include the notches they cut into the logo's shapes | spoiled by the test watermark: 6 of 6 runs crossed; none clear of it | spoiled by the test watermark: its letters cut holes in the logo's shapes (lowest IoU 0.972) and add 531 shapes the original lacks | spoiled by the test watermark: 96.4% within 2 px, 100.0% within 4 px; where a letter crosses the logo's outline, the letter's edge stands in for it | spoiled by the test watermark: 641.6%, its letters' outlines | spoiled by the test watermark: its letters' grey sits on the logo's paint (worst mean 7.1) |
| lift-off-labs | v1 | **not met**: 66 of 157 (42%) | met: 10 of 10 runs, 2 of 2 circles; none found only on the original; 2 of 2 noted circles found and drawn with arcs | met: 1 judged, lowest IoU 0.993; 0 joined or dropped over the bar | met: 99.9% within 2 px, 100.0% within 4 px | met: 0.0% | met: 3 judged, worst mean 0.6, worst 95% 1.5 |
| lift-off-labs | vectorizer | spoiled by the test watermark: 18785 of 157 (11965%); its letters draw 16819 of them, and the rest include the notches they cut into the logo's shapes | spoiled by the test watermark: 10 of 10 runs crossed; none clear of it; 2 of 2 circles crossed; none clear of it | spoiled by the test watermark: its letters cut holes in the logo's shapes (lowest IoU 0.975) and add 862 shapes the original lacks | spoiled by the test watermark: 93.9% within 2 px, 99.9% within 4 px; where a letter crosses the logo's outline, the letter's edge stands in for it | spoiled by the test watermark: 418.5%, its letters' outlines | spoiled by the test watermark: its letters' grey sits on the logo's paint (worst mean 8.4) |
| northgate-security | v1 | **not met**: 480 of 380 (126%) | **not met**: 22 of 27 runs, 0 of 0 circles; none found only on the original; 0 of 1 noted circles found and drawn with arcs | **not met**: 5 judged, lowest IoU 0.984; 2 joined or dropped over the bar | met: 99.7% within 2 px, 100.0% within 4 px | met: 0.0% | met: 7 judged, worst mean 0.4, worst 95% 1.3 |
| northgate-security | vectorizer | spoiled by the test watermark: 24358 of 380 (6410%); its letters draw 16852 of them, and the rest include the notches they cut into the logo's shapes | spoiled by the test watermark: 25 of 27 runs crossed; of the 2 clear of it, 0 drawn as one segment | spoiled by the test watermark: its letters cut holes in the logo's shapes (lowest IoU 0.973) and add 556 shapes the original lacks | spoiled by the test watermark: 96.9% within 2 px, 100.0% within 4 px; where a letter crosses the logo's outline, the letter's edge stands in for it | spoiled by the test watermark: 499.9%, its letters' outlines | spoiled by the test watermark: its letters' grey sits on the logo's paint (worst mean 7.2) |
| ridgeline-coffee | v1 | met: 215 of 975 (22%) | **not met**: 36 of 38 runs, 1 of 1 circles; of 3 found only on the original, 1 drawn right; 0 of 2 noted circles found and drawn with arcs | met: 2 judged, lowest IoU 0.985; 0 joined or dropped over the bar | **not met**: 98.9% within 2 px, 99.7% within 4 px | met: 0.0% | met: 18 judged, worst mean 0.9, worst 95% 2.3 |
| ridgeline-coffee | vectorizer | spoiled by the test watermark: 23964 of 975 (2458%); its letters draw 17014 of them, and the rest include the notches they cut into the logo's shapes | spoiled by the test watermark: 35 of 40 runs crossed; of the 5 clear of it, 0 drawn as one segment; 2 of 2 circles crossed; none clear of it | spoiled by the test watermark: its letters cut holes in the logo's shapes (lowest IoU 0.969) and add 621 shapes the original lacks | spoiled by the test watermark: 97.2% within 2 px, 100.0% within 4 px; where a letter crosses the logo's outline, the letter's edge stands in for it | spoiled by the test watermark: 266.3%, its letters' outlines | spoiled by the test watermark: its letters' grey sits on the logo's paint (worst mean 7.8) |
| tidal | v1 | met: 67 of 192 (35%) | **not met**: 16 of 16 runs, 0 of 0 circles; of 1 found only on the original, 0 drawn right; no noted circles | met: 1 judged, lowest IoU 0.992; 0 joined or dropped over the bar | **not met**: 98.9% within 2 px, 99.5% within 4 px | met: 0.0% | met: 6 judged, worst mean 0.7, worst 95% 1.9 |
| tidal | vectorizer | spoiled by the test watermark: 18651 of 192 (9714%); its letters draw 16699 of them, and the rest include the notches they cut into the logo's shapes | spoiled by the test watermark: 13 of 17 runs crossed; of the 4 clear of it, 0 drawn as one segment | spoiled by the test watermark: its letters cut holes in the logo's shapes (lowest IoU 0.970) and add 869 shapes the original lacks | spoiled by the test watermark: 96.6% within 2 px, 100.0% within 4 px; where a letter crosses the logo's outline, the letter's edge stands in for it | spoiled by the test watermark: 372.0%, its letters' outlines | spoiled by the test watermark: its letters' grey sits on the logo's paint (worst mean 9.7) |

## Each logo

### daybreak-studio (v1)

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

### daybreak-studio (vectorizer)

- **Test watermark**: 958 shapes painted #7f7f7f, its letters, across the whole image. Every target is spoiled by the test watermark, so none is scored; the numbers are given with why.
- **Points**: 22273 of 4266 (522%); its letters draw 16828 of them, and the rest include the notches they cut into the logo's shapes.
- **Real geometry**: 27 of 34 runs crossed; of the 7 clear of it, 0 drawn as one segment; 1 of 1 circle crossed; none clear of it. A run or circle is crossed when a letter comes within 4 px of it. Clear of it: a 154 px run from (750, 846) to (894, 855), on the separation, **not drawn as one segment**: 3 anchors inside, 55% drawn by one segment, drawn by cubic segments; a 139 px run from (719, 837) to (849, 844), on the separation, **not drawn as one segment**: 3 anchors inside, 74% drawn by one segment, drawn by arc and cubic and line segments; a 145 px run from (273, 862) to (408, 849), on the separation, **not drawn as one segment**: 6 anchors inside, 81% drawn by one segment, drawn by cubic segments; a 103 px run from (407, 846) to (503, 841), on the separation, **not drawn as one segment**: 0 anchors inside, 0% drawn by one segment, no segment along it; a 262 px run from (504, 843) to (749, 845), on the separation, **not drawn as one segment**: 2 anchors inside, 63% drawn by one segment, drawn by cubic segments; a 196 px run from (399, 842) to (582, 835), only along the original's edges, **not drawn as one segment**; a 275 px run from (399, 848) to (656, 842), only along the original's edges, **not drawn as one segment**.
- **Shapes**: its letters cut holes in the logo's shapes (lowest IoU 0.866) and add 762 shapes the original lacks.
- **Edges**: 94.8% within 2 px, 99.9% within 4 px; where a letter crosses the logo's outline, the letter's edge stands in for it.
- **False edges**: 468.2%, its letters' outlines.
- **Colour**: its letters' grey sits on the logo's paint (worst mean 8.0).

### foxglove-games (v1)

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

### foxglove-games (vectorizer)

- **Test watermark**: 958 shapes painted #7f7f7f, its letters, across the whole image. Every target is spoiled by the test watermark, so none is scored; the numbers are given with why.
- **Points**: 24978 of 382 (6539%); its letters draw 16850 of them, and the rest include the notches they cut into the logo's shapes.
- **Real geometry**: 6 of 6 runs crossed; none clear of it. A run or circle is crossed when a letter comes within 4 px of it.
- **Shapes**: its letters cut holes in the logo's shapes (lowest IoU 0.972) and add 531 shapes the original lacks.
- **Edges**: 96.4% within 2 px, 100.0% within 4 px; where a letter crosses the logo's outline, the letter's edge stands in for it.
- **False edges**: 641.6%, its letters' outlines.
- **Colour**: its letters' grey sits on the logo's paint (worst mean 7.1).

### lift-off-labs (v1)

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

### lift-off-labs (vectorizer)

- **Test watermark**: 958 shapes painted #7f7f7f, its letters, across the whole image. Every target is spoiled by the test watermark, so none is scored; the numbers are given with why.
- **Points**: 18785 of 157 (11965%); its letters draw 16819 of them, and the rest include the notches they cut into the logo's shapes.
- **Real geometry**: 10 of 10 runs crossed; none clear of it; 2 of 2 circles crossed; none clear of it. A run or circle is crossed when a letter comes within 4 px of it.
- **Shapes**: its letters cut holes in the logo's shapes (lowest IoU 0.975) and add 862 shapes the original lacks.
- **Edges**: 93.9% within 2 px, 99.9% within 4 px; where a letter crosses the logo's outline, the letter's edge stands in for it.
- **False edges**: 418.5%, its letters' outlines.
- **Colour**: its letters' grey sits on the logo's paint (worst mean 8.4).

### northgate-security (v1)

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

### northgate-security (vectorizer)

- **Test watermark**: 957 shapes painted #7f7f7f, its letters, across the whole image. Every target is spoiled by the test watermark, so none is scored; the numbers are given with why.
- **Points**: 24358 of 380 (6410%); its letters draw 16852 of them, and the rest include the notches they cut into the logo's shapes.
- **Real geometry**: 25 of 27 runs crossed; of the 2 clear of it, 0 drawn as one segment. A run or circle is crossed when a letter comes within 4 px of it. Clear of it: a 148 px run from (543, 547) to (705, 547), on the separation, **not drawn as one segment**: 0 anchors inside, 100% drawn by one segment, drawn by arc and line segments; a 88 px run from (579, 808) to (598, 713), on the separation, **not drawn as one segment**: 0 anchors inside, 100% drawn by one segment, drawn by arc and line segments.
- **Shapes**: its letters cut holes in the logo's shapes (lowest IoU 0.973) and add 556 shapes the original lacks.
- **Edges**: 96.9% within 2 px, 100.0% within 4 px; where a letter crosses the logo's outline, the letter's edge stands in for it.
- **False edges**: 499.9%, its letters' outlines.
- **Colour**: its letters' grey sits on the logo's paint (worst mean 7.2).

### ridgeline-coffee (v1)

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

### ridgeline-coffee (vectorizer)

- **Test watermark**: 956 shapes painted #7f7f7f, its letters, across the whole image. Every target is spoiled by the test watermark, so none is scored; the numbers are given with why.
- **Points**: 23964 of 975 (2458%); its letters draw 17014 of them, and the rest include the notches they cut into the logo's shapes.
- **Real geometry**: 35 of 40 runs crossed; of the 5 clear of it, 0 drawn as one segment; 2 of 2 circles crossed; none clear of it. A run or circle is crossed when a letter comes within 4 px of it. Clear of it: a 105 px run from (595, 675) to (706, 659), on the separation, **not drawn as one segment**: 6 anchors inside, 75% drawn by one segment, drawn by cubic segments; a 88 px run from (157, 664) to (251, 665), on the separation, **not drawn as one segment**: 0 anchors inside, 100% drawn by one segment, drawn by arc and cubic segments; a 91 px run from (605, 542) to (652, 458), on the separation, **not drawn as one segment**: 0 anchors inside, 100% drawn by one segment, drawn by arc and line segments; a 95 px run from (570, 874) to (570, 976), on the separation, **not drawn as one segment**: 0 anchors inside, 100% drawn by one segment, drawn by arc and line segments; a 116 px run from (795, 676) to (916, 650), only along the original's edges, **not drawn as one segment**.
- **Shapes**: its letters cut holes in the logo's shapes (lowest IoU 0.969) and add 621 shapes the original lacks.
- **Edges**: 97.2% within 2 px, 100.0% within 4 px; where a letter crosses the logo's outline, the letter's edge stands in for it.
- **False edges**: 266.3%, its letters' outlines.
- **Colour**: its letters' grey sits on the logo's paint (worst mean 7.8).

### tidal (v1)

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

### tidal (vectorizer)

- **Test watermark**: 958 shapes painted #7f7f7f, its letters, across the whole image. Every target is spoiled by the test watermark, so none is scored; the numbers are given with why.
- **Points**: 18651 of 192 (9714%); its letters draw 16699 of them, and the rest include the notches they cut into the logo's shapes.
- **Real geometry**: 13 of 17 runs crossed; of the 4 clear of it, 0 drawn as one segment. A run or circle is crossed when a letter comes within 4 px of it. Clear of it: a 226 px run from (187, 477) to (412, 477), on the separation, **not drawn as one segment**: 10 anchors inside, 54% drawn by one segment, drawn by cubic and line segments; a 124 px run from (548, 590) to (548, 714), on the separation, **not drawn as one segment**: 0 anchors inside, 100% drawn by one segment, drawn by arc and line segments; a 122 px run from (582, 714) to (582, 593), on the separation, **not drawn as one segment**: 0 anchors inside, 100% drawn by one segment, drawn by arc and line segments; a 108 px run from (1033, 714) to (1140, 714), on the separation, **not drawn as one segment**: 0 anchors inside, 100% drawn by one segment, drawn by arc and line segments.
- **Shapes**: its letters cut holes in the logo's shapes (lowest IoU 0.970) and add 869 shapes the original lacks.
- **Edges**: 96.6% within 2 px, 100.0% within 4 px; where a letter crosses the logo's outline, the letter's edge stands in for it.
- **False edges**: 372.0%, its letters' outlines.
- **Colour**: its letters' grey sits on the logo's paint (worst mean 9.7).
