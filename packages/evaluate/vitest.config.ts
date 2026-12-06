import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: 'evaluate',
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // Node 24's engine sometimes gives an object it built earlier the
    // numbers of a later one when it moves a loop to faster code partway
    // through (see src/node-flags.ts). A test that loads a file such as
    // src/edge-features.ts directly skips src/index.ts, which turns the move
    // off, so it is turned off here, when Node starts.
    execArgv: ['--no-osr-from-maglev'],
  },
});
