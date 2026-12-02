import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: 'raster-node',
    environment: 'node',
    include: ['test/**/*.test.ts'],
  },
});
