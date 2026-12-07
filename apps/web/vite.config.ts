import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

/**
 * The Content Security Policy every build carries, as a <meta> tag so it
 * holds wherever the site is hosted. The page may load and connect only to
 * its own origin, so nothing the app does can send an image anywhere else.
 * blob: images are the SVGs the app draws; the blob: worker is the engine's,
 * built into the page so this policy covers it (see src/engine-client.ts).
 * 'wasm-unsafe-eval' lets the worker compile WebAssembly, the tracer's
 * (src/worker/tracer.ts), which it fetches from the site like any script;
 * it allows nothing else, no eval of JavaScript and no other origin.
 * The dev server runs without it: its live reloading needs inline styles.
 */
export const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self'",
  "img-src 'self' blob: data:",
  "font-src 'self'",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

function contentSecurityPolicy(): Plugin {
  const marker = '<!-- content-security-policy -->';
  return {
    name: 'logo-rewind:content-security-policy',
    apply: 'build',
    transformIndexHtml(html) {
      if (!html.includes(marker)) throw new Error(`index.html must hold ${marker} where the policy goes`);
      return html.replace(marker, `<meta http-equiv="Content-Security-Policy" content="${CSP}" />`);
    },
  };
}

/**
 * `virtual:test-logos`: the test logos (src/fixtures.ts) in the dev server and
 * the fixtures build (`--mode fixtures`), which the browser tests use; an
 * empty list in production, so the owner's logos are not published with the
 * site.
 */
function testLogos(include: boolean): Plugin {
  const id = 'virtual:test-logos';
  const fixtures = fileURLToPath(new URL('./src/fixtures.ts', import.meta.url));
  return {
    name: 'logo-rewind:test-logos',
    resolveId: (source) => (source === id ? `\0${id}` : null),
    load: (resolved) =>
      resolved !== `\0${id}` ? null : include ? `export { TEST_LOGOS } from ${JSON.stringify(fixtures)};` : 'export const TEST_LOGOS = [];',
  };
}

/**
 * `virtual:test-steps`: the test steps (src/worker/test-steps.ts), which the
 * engine's worker registers, in the dev server and the fixtures build; an
 * empty list in production.
 */
function testSteps(include: boolean): Plugin {
  const id = 'virtual:test-steps';
  const steps = fileURLToPath(new URL('./src/worker/test-steps.ts', import.meta.url));
  return {
    name: 'logo-rewind:test-steps',
    resolveId: (source) => (source === id ? `\0${id}` : null),
    load: (resolved) =>
      resolved !== `\0${id}` ? null : include ? `export { TEST_STEPS } from ${JSON.stringify(steps)};` : 'export const TEST_STEPS = [];',
  };
}

/**
 * The path the site is served under, from LR_BASE, such as `/logo-rewind/`
 * for the GitHub Pages project site (.github/workflows/pages.yml sets it);
 * `/` when unset.
 */
function sitePath(): string {
  const base = process.env.LR_BASE || '/';
  if (!base.startsWith('/') || !base.endsWith('/')) throw new Error(`LR_BASE must start and end with /, as /logo-rewind/ does; it is ${base}`);
  return base;
}

export default defineConfig(({ command, mode }) => {
  const testTools = command === 'serve' || mode === 'fixtures';
  return {
    base: sitePath(),
    plugins: [contentSecurityPolicy(), testLogos(testTools), testSteps(testTools)],
    esbuild: { jsx: 'automatic', jsxImportSource: 'preact' },
    // The page's plugins reach the worker in the dev server only; a build needs them here.
    worker: { format: 'es', plugins: () => [testSteps(testTools)] },
    build: {
      // The fixtures build (for the browser tests) goes beside the production one.
      outDir: process.env.LR_OUT_DIR ?? 'dist',
      emptyOutDir: true,
    },
  };
});
