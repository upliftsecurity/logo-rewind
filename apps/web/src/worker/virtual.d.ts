// Modules vite.config.ts makes up, as the worker sees them.
declare module 'virtual:test-steps' {
  /** The test steps (test-steps.ts); empty in the production build. */
  export const TEST_STEPS: import('@logo-rewind/engine').StepKind<never>[];
}

// A file Vite serves as it is, imported for its address (vite/client
// declares these for the page; the worker has no Vite types).
declare module '*.wasm?url' {
  const url: string;
  export default url;
}

// What Vite tells the worker's code about the build (vite/client declares more, for the page).
interface ImportMetaEnv {
  /** The build's mode: 'fixtures' for the browser tests' build. */
  readonly MODE: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
