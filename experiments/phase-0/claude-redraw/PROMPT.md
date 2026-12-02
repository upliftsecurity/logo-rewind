# Claude redraw: model and prompt

- **Model:** Claude Opus 5.5 (`claude-opus-5-5`), effort `xhigh`, in a fresh
  Claude Code session with no other context.
- **Working folder:** a folder outside the repository holding only the three
  cropped originals (`fixtures/prepared/*.png`, copied to `originals/`), the
  render helper below, and nothing from the tracers.
- **Render helper:** [`render-helper.mjs`](render-helper.mjs), run as
  `node render.mjs <id> <svg>`; it renders with resvg 2.6.2 and writes the
  original, the render and their difference side by side.
- **Prompt:** the text below, sent unchanged as the session's first message.

---

You are drawing logos by hand as SVG for an experiment. The experiment
compares ways of turning AI-generated logo images into clean, editable SVG;
your drawings are one of the ways. Work only with the files in your working
folder, /home/kansei/LogoRewind-redraw. Do not open, list or search anything
outside it.

## The images

`originals/` holds three logos, each already cropped and scaled so the logo's
longer side is 1024 px with 32 px of background around it:

| id | size (px) | background |
|----|-----------|------------|
| concept-a-lotus | 1074 x 1088 | #010612 |
| concept-b-knot | 1088 x 1031 | #020302 |
| concept-c-kansei | 1088 x 875 | #faf8f9 |

## What to draw

For each image, look at it and write an SVG by hand that redraws the logo:
the shapes the designer meant, with clean geometry (true lines, arcs, circles
and smooth curves, symmetry where the logo is symmetric), painted the way the
original is painted. Where the original has fades, glows or shading, use
gradient fills (linear or radial, ideally 2 to 3 stops each, with stop-opacity
where a fade goes to nothing).

Rules for every SVG:

1. The root element is exactly
   `<svg xmlns="http://www.w3.org/2000/svg" width="W" height="H" viewBox="0 0 W H">`
   with W and H from the table, so your drawing lines up pixel for pixel with
   the original. Don't use transforms on the root or on groups that rescale
   the whole drawing.
2. The first child is `<rect id="background" x="0" y="0" width="W" height="H" fill="..."/>`
   with the background colour from the table. Everything after it is the logo.
3. The logo must still be right with the background rect removed, on any
   background: where the logo fades into the background, fade to transparent
   rather than to the background colour, and make holes real holes (with
   `fill-rule="evenodd"` or by drawing the outline around them) rather than
   painting background colour on top.
4. Use only `path`, `circle`, `ellipse`, `rect`, `polygon`, `g`,
   `linearGradient`, `radialGradient`, `stop`, `clipPath` and opacity. No
   filters, blur, masks, embedded images, patterns or `<text>`: draw lettering
   as outlines.
5. Give each shape its own element with an `id` that says what it is
   (for example `id="petal-left"`), so a person can edit it.

## How to work

For each image, in this order:

1. Look at the original and write `<id>.draft.svg` from looking alone, before
   rendering anything.
2. Then check it: `node render.mjs <id> <id>.draft.svg` writes
   `renders/<id>.draft.compare.png` (original, your render, and their
   difference). Look at it, improve the drawing, and save the result as
   `<id>.svg`. You may render and revise `<id>.svg` up to two more times;
   stop earlier if it is right.

Your drawings will be measured: how closely each shape overlays the original
(overlap and edge distance at this 1024 px scale), how closely the colours
match inside each shape (CIEDE2000), how many points the paths use, and how
the logo reads at 16, 32, 64 and 512 px on light and dark backgrounds.

When all three are done, write `NOTES.md`: for each logo, a few lines on what
you drew as what, where you had to guess (for example, hidden parts of shapes
that cross), what you could not reproduce with these rules, and how many
revision rounds you used. Then reply with a short summary.

---

Session plumbing, appended to the message after the prompt above and not part
of the task: "When you have replied, also send that summary to the session
that started you, id 36a3cdc3-a414-43c2-ac93-c87501a15d43, with Kansei's send
tool."
