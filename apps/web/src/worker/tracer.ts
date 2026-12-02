// VTracer in the worker: its WebAssembly, served from the site itself like
// the page's scripts, fetched and compiled at the first trace.
import { createTracer, type Tracer } from '@logo-rewind/engine';
import VTRACER_WASM from '@visioncortex/vtracer/pkg/vtracer_wasm_bg.wasm?url';

/** Why VTracer couldn't be loaded, written for the visitor. */
export class TracerLoadError extends Error {}

export class TracerLoader {
  private loaded: Tracer | null = null;
  private loading: Promise<Tracer> | null = null;
  private readonly fetchWasm: (url: string) => Promise<Response>;

  /** `fetchWasm` fetches the file; tests give their own. */
  constructor(fetchWasm: (url: string) => Promise<Response> = (url) => fetch(url)) {
    this.fetchWasm = fetchWasm;
  }

  /** The tracer the trace step is given: VTracer, which `load` must have loaded before a trace runs. */
  readonly tracer: Tracer = {
    vectorizeRgba: (rgba, width, height, options) => {
      if (!this.loaded) throw new Error('VTracer has not loaded yet');
      return this.loaded.vectorizeRgba(rgba, width, height, options);
    },
  };

  /**
   * Fetches and compiles VTracer the first time it is asked; after a failed
   * load, the next call tries again. `base` is the page's address: the worker
   * runs from a blob: URL, which a path can't be resolved against.
   */
  load(base: string): Promise<void> {
    if (this.loaded) return Promise.resolve();
    this.loading ??= this.fetchAndCompile(base);
    const attempt = this.loading;
    attempt.catch(() => {
      if (this.loading === attempt) this.loading = null;
    });
    return attempt.then(() => undefined);
  }

  private async fetchAndCompile(base: string): Promise<Tracer> {
    let bytes: ArrayBuffer;
    try {
      const res = await this.fetchWasm(new URL(VTRACER_WASM, base).href);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      bytes = await res.arrayBuffer();
    } catch {
      throw new TracerLoadError('The tracer couldn’t be downloaded from this site. Check your connection, then try again.');
    }
    try {
      this.loaded = createTracer(await WebAssembly.compile(bytes));
    } catch {
      throw new TracerLoadError('The tracer couldn’t start in this browser.');
    }
    return this.loaded;
  }
}
