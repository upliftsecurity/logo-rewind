import { defineProject } from 'vitest/config';

// Unit tests for the app's plain functions. The browser tests (e2e/) run
// under Playwright: `npm run test:e2e`.
export default defineProject({
  test: {
    name: 'web',
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
