// Node 24's JavaScript engine (V8 13.6) sometimes loses a value a loop has
// already added to an array, when it moves the running loop from its first
// optimized code (Maglev) to its second (TurboFan). In the edge features it
// dropped one of a ring's two circles now and then, on the same pixels every
// time; Node 22 and 26 didn't when run the same way. With that move turned
// off, a hot loop runs on in Maglev's code until its function is next called.
// The evaluation's tests turn it off on Node's command line
// (vitest.config.ts); this turns it off for anything else that loads the
// package, such as scripts/evaluate.ts, before any of the package's loops run.
import { setFlagsFromString } from 'node:v8';

setFlagsFromString('--no-osr-from-maglev');
