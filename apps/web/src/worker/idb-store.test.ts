// The IndexedDB store, through fake-indexeddb in Node. The browser tests run
// it in Chromium too (e2e/history.spec.ts).
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, test } from 'vitest';
import type { TimelineRecord, VersionRecord } from '@logo-rewind/engine';
import { describeStore } from '../../../../packages/engine/test/timeline-store-suite.ts';
import { DATABASE_NAME, IdbStore } from './idb-store.ts';

describeStore('IdbStore', () => IdbStore.open(new IDBFactory()));

const record = (current: string): TimelineRecord => ({ id: 't', name: 't.png', created: 1, used: 2, current, forward: {} });
const version = (v: string, input: string | null, pixelIds: string[]): VersionRecord => ({
  entry: { version: v, step: { kind: input ? 'test' : 'open', params: {}, input, output: v }, label: v, made: 3 },
  document: { version: v, layers: pixelIds.map((id) => ({ $pixels: id })) },
  pixelIds,
});

/** Every row of one object store, as IndexedDB holds it. */
function rows(factory: IDBFactory, store: string): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const open = factory.open(DATABASE_NAME);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const r = open.result.transaction(store).objectStore(store).getAll();
      r.onsuccess = () => {
        open.result.close();
        resolve(r.result);
      };
    };
  });
}

describe('IdbStore', () => {
  test('a store opened again on the same database has everything, as after a reload', async () => {
    const factory = new IDBFactory();
    const first = await IdbStore.open(factory);
    await first.saveVersion(record('v0'), version('v0', null, ['p0']), [{ id: 'p0', data: new Uint16Array([1, 2, 3]) }]);
    await first.saveVersion(record('v1'), version('v1', 'v0', ['p0']), []);
    first.close();

    const again = await IdbStore.open(factory);
    expect((await again.loadTimeline('t'))?.entries.map((e) => e.version)).toEqual(['v0', 'v1']);
    expect((await again.loadPixels('t', ['p0'])).get('p0')).toEqual(new Uint16Array([1, 2, 3]));
    expect(await again.list()).toMatchObject([{ id: 't', current: 'v1', versions: 2 }]);
  });

  test('stores pixel arrays compressed, with their type and length', async () => {
    const factory = new IDBFactory();
    const store = await IdbStore.open(factory);
    const flat = new Uint8ClampedArray(512 * 512 * 4).fill(200);
    await store.saveVersion(record('v0'), version('v0', null, ['p0']), [{ id: 'p0', data: flat }]);
    const [row] = (await rows(factory, 'pixels')) as { type: string; length: number; gzip: ArrayBuffer }[];
    expect(row).toMatchObject({ type: 'Uint8ClampedArray', length: flat.length });
    expect(row!.gzip.byteLength).toBeLessThan(flat.length / 100);
    const [summary] = await store.list();
    expect(summary!.bytes).toBeLessThan(flat.length / 100);
    const back = (await store.loadPixels('t', ['p0'])).get('p0')!;
    // Compared in a loop: a deep comparison of a million elements is slow.
    expect(back).toBeInstanceOf(Uint8ClampedArray);
    expect(back.length === flat.length && back.every((v, i) => v === flat[i])).toBe(true);
  });

  test('stores only the part of a buffer an array covers', async () => {
    const store = await IdbStore.open(new IDBFactory());
    const view = new Int16Array(new Int16Array([9, -1, 2, -3, 9]).buffer, 2, 3);
    await store.saveVersion(record('v0'), version('v0', null, ['p0']), [{ id: 'p0', data: view }]);
    expect((await store.loadPixels('t', ['p0'])).get('p0')).toEqual(new Int16Array([-1, 2, -3]));
  });
});
