// Node 24's JavaScript engine (V8 13.6) sometimes gives an object it built
// earlier the numbers of one it builds later, when it moves a running loop
// from its first optimized code (Maglev) to its second (TurboFan). In the edge
// features, the ring's outer circle, already in the list of circles, took the
// inner circle's centre and radius while the inner one was fitted; the inner
// one then looked like a repeat and was left out. That happened now and then,
// on the same pixels every time; Node 22 and 26 didn't when run the same way.
// With that move turned off, a hot loop runs on in Maglev's code until its
// function is next called. The evaluation's tests turn it off on Node's
// command line (vitest.config.ts); this turns it off for anything else that
// loads the package, such as scripts/evaluate.ts, before any of the package's
// loops run.
import { setFlagsFromString } from 'node:v8';

setFlagsFromString('--no-osr-from-maglev');
