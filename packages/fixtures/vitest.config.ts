import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: 'fixtures',
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // Lets a test collect garbage itself (globalThis.gc). The solve tests
    // draw thousands of small views, and Skia's pixels lie outside the
    // JavaScript heap, where they don't prompt a collection.
    execArgv: ['--expose-gc'],
  },
});
