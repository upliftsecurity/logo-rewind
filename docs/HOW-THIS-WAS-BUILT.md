# How Logo Rewind was built

Logo Rewind went from an empty repository to a working, tested web app in
eight days. AI sessions did the building, coordinated by
[Kansei](https://kansei.sh). The owner set the goal and made the decisions.

## The problem

AI image generators make good logo ideas, but they draw them like a quick
sketch: circles that are almost round, lines that are almost straight, and
fades and glows painted over everything. Tracing tools copy every one of
those flaws into the SVG: hundreds of anchor points, wobbly curves, and
gradients chopped into bands. Logo Rewind works out what each shape was
meant to be, and rebuilds it with exact lines, arcs and circles and simple
gradients. It runs entirely in your browser, so your image never leaves
your computer.

## Day one: measure first

The work started on 2 December with one umbrella issue,
[#1](https://github.com/upliftsecurity/logo-rewind/issues/1). It set out
the problem, the steps, and how to tell whether v1 works, as targets
measured on logos the builders never see. Before any app code, a phase 0
experiment ran three open-source tracers and an AI redraw over three logo
concepts and measured where each went wrong. The finding shaped the design.
The AI drawings' geometry was already nearly right, and most of the damage
came from the paint and from tracing it. So the plan became: split the
image into shapes, trace each one with VTracer, fit real geometry to the
outlines, and paint the fades back on as simple gradients.

By the end of that first day, phases 1, 2, 3, 6 and 7 were closed: the
engine, the browser app, splitting into shapes, tracing, the version
history, and the small-size check. Recognizing shapes, repainting and
export followed the next day, and fix suggestions on 5 December.

## How the work was organized

- **One goal, broken into issues.** #1 was split into phases, each an issue
  of its own, and every gap found later became an issue too. Nearly every
  issue opens by saying, in plain words, what is wrong today, what is true
  once it's done, and why that matters.
- **Builder and reviewer.** Each piece of work went to one AI session that
  built it. The project's rules require a second session, one that didn't
  write the change, to review it before it lands.
- **Merging without a person in the loop.** By 9 December, Kansei's Autoland
  had merged 81 of the 82 pull requests, each once its checks passed and
  review was done.
- **Where the tests ran.** The tests ran on GitHub's hosted runners at
  first, on the owner's own machines from 5 December, and on GitHub's
  hosted runners again from launch.
- **The owner decides.** The license (MIT), hosting on GitHub Pages, making
  the code public, and the targets themselves were the owner's decisions,
  and the issues record them.
- **Posted under the owner's account.** The AI sessions post their issues,
  pull requests, comments and commits from the owner's GitHub account, so
  something posted from that account may have been written by an AI rather
  than the owner.
- **Shared rules.** The AI sessions follow written rules, the same rules
  used across projects. Some examples: say only what you checked, tests
  wait on events rather than sleeping, and stop and report after two failed
  fixes to one problem. Some issues show a session doing exactly that.

## Measured on logos it never saw

#1 says v1 works when it meets its targets on AI-generated logos that played
no part in its development. So three sets of held-out logos were scored:
phase 9's, then the final check's, then final check 2's. Every gap a
scoring found became an issue of its own,
with the numbers. Once fixes had been made with a set's images in view, that
set was retired and a fresh one was used, so the scores keep measuring logos
v1 was never shaped by. The brands in those sets are made up, and their
images are not published. The scores are, in [the scorecard](SCORECARD.md).

On the latest set of seven images, v1 met these targets: no false edges on
all seven; readable at 16 and 32 px on every logo and mark; points on five
of seven; shapes on six of seven; colour on four of seven. Edge accuracy
and exact geometry are not met yet on any of the seven. Each gap has an
issue of its own, and fixes are still landing.

## Private by design

Your image is processed in your browser and goes nowhere. This isn't only a
promise. The page carries a security policy that lets it talk only to its
own site. A browser test takes a logo through every step and checks that no
request leaves the site, and that none carries image data. It runs on the
production build too, served the way GitHub Pages serves it.

## In numbers

Up to 9 December 2026:

- 8 days, 2 to 9 December 2026
- 82 pull requests merged, 81 of them by Autoland
- 268 commits on the main branch
- 60 issues
- 94 test files, and about 37,000 lines of engine code
- 3 rounds of scoring on held-out logos

## Try it

Logo Rewind is free and open source (MIT). Use it at
[upliftsecurity.github.io/logo-rewind](https://upliftsecurity.github.io/logo-rewind/),
and read the code, the issues and every pull request at
[github.com/upliftsecurity/logo-rewind](https://github.com/upliftsecurity/logo-rewind).
