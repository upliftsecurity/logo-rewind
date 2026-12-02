import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: 'engine',
    // Node, with no DOM: the engine must run without a browser.
    environment: 'node',
    include: ['test/**/*.test.ts'],
  },
});
