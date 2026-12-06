import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: 'evaluate',
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // Node 24's engine sometimes loses a value a loop has added to an array
    // when it moves the loop to faster code partway through (see
    // src/node-flags.ts). A test that loads a file such as
    // src/edge-features.ts directly skips src/index.ts, which turns the move
    // off, so it is turned off here, when Node starts.
    execArgv: ['--no-osr-from-maglev'],
  },
});
