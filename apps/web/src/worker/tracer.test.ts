import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { VTRACER_WASM } from '@logo-rewind/raster-node';
import { TracerLoadError, TracerLoader } from './tracer.ts';

const BASE = 'https://logo-rewind.example/app/?cap=2';
const wasm = readFileSync(VTRACER_WASM);

/** A fetch that answers with each response in turn, recording what it was asked for. */
function fakeFetch(...answers: (() => Response)[]) {
  const asked: string[] = [];
  const fetchWasm = async (url: string) => {
    asked.push(url);
    const answer = answers.shift();
    if (!answer) throw new Error('No more answers');
    return answer();
  };
  return { asked, fetchWasm };
}

const ok = () => new Response(wasm);
const offline = () => {
  throw new TypeError('Failed to fetch');
};

/** A 2 × 2 image, red on the left and blue on the right. */
const rgba = new Uint8Array([255, 0, 0, 255, 0, 0, 255, 255, 255, 0, 0, 255, 0, 0, 255, 255]);

describe('loading VTracer in the worker', () => {
  test('fetches the file from the page’s own site, once, and then traces', async () => {
    const { asked, fetchWasm } = fakeFetch(ok);
    const loader = new TracerLoader(fetchWasm);
    expect(() => loader.tracer.vectorizeRgba(rgba, 2, 2, {})).toThrow('VTracer has not loaded yet');
    await Promise.all([loader.load(BASE), loader.load(BASE)]);
    await loader.load(BASE);
    expect(asked).toHaveLength(1);
    const url = new URL(asked[0]!);
    expect(url.origin).toBe('https://logo-rewind.example');
    expect(url.pathname).toMatch(/vtracer_wasm_bg\.wasm$/);
    expect(url.search).toBe('');
    expect(loader.tracer.vectorizeRgba(rgba, 2, 2, {})).toContain('<svg');
  });

  test('says so when the file can’t be downloaded, and tries again next time', async () => {
    const { asked, fetchWasm } = fakeFetch(offline, () => new Response('Not found', { status: 404 }), ok);
    const loader = new TracerLoader(fetchWasm);
    const message = 'The tracer couldn’t be downloaded from this site. Check your connection, then try again.';
    await expect(loader.load(BASE)).rejects.toThrow(new TracerLoadError(message));
    await expect(loader.load(BASE)).rejects.toThrow(message);
    await loader.load(BASE);
    expect(asked).toHaveLength(3);
    expect(loader.tracer.vectorizeRgba(rgba, 2, 2, {})).toContain('<svg');
  });

  test('says so when the file won’t compile', async () => {
    const { fetchWasm } = fakeFetch(() => new Response('not WebAssembly'));
    await expect(new TracerLoader(fetchWasm).load(BASE)).rejects.toThrow('The tracer couldn’t start in this browser.');
  });
});
