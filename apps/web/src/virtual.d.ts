// Modules vite.config.ts makes up.
declare module 'virtual:test-logos' {
  /** The test logos; empty in the production build. */
  export const TEST_LOGOS: import('./fixtures.ts').TestLogo[];
}
