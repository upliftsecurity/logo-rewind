import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: 'evaluate',
    environment: 'node',
    include: ['test/**/*.test.ts'],
  },
});
