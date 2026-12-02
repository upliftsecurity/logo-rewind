import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: 'engine',
    // Node, with no DOM: the engine must run without a browser.
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // Lets a test collect garbage itself (globalThis.gc). The favicon tests
    // draw at 16 times icon size, and Skia's pixels lie outside the
    // JavaScript heap, where they don't prompt a collection.
    execArgv: ['--expose-gc'],
  },
});
