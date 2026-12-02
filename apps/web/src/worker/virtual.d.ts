// Modules vite.config.ts makes up, as the worker sees them.
declare module 'virtual:test-steps' {
  /** The test steps (test-steps.ts); empty in the production build. */
  export const TEST_STEPS: import('@logo-rewind/engine').StepKind<never>[];
}
