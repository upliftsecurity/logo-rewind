// What every TimelineStore must do, as a test suite any store can run: the
// engine runs it on MemoryStore, and the app on its IndexedDB store.
import { describe, expect, test } from 'vitest';
import type { PixelArray, StoredDocument, StoredPixels, TimelineRecord, TimelineStore, VersionRecord } from '../src/index.ts';

function timeline(id: string, current: string, used = 1000): TimelineRecord {
  return { id, name: `${id}.png`, created: 500, used, current, forward: {} };
}

function version(v: string, input: string | null, pixelIds: string[], extra: StoredDocument = {}): VersionRecord {
  return {
    entry: { version: v, step: { kind: input === null ? 'open' : 'test', params: { n: 1 }, input, output: v }, label: `Made ${v}`, made: 2000 },
    document: { version: v, width: 4, height: 2, layers: pixelIds.map((id) => ({ id, data: { $pixels: id } })), ...extra },
    pixelIds,
  };
}

const px = (id: string, data: PixelArray): StoredPixels => ({ id, data });

/** Runs the store contract on stores from `make`, each test with a fresh one. */
export function describeStore(name: string, make: () => Promise<TimelineStore> | TimelineStore): void {
  describe(`${name}: the timeline store contract`, () => {
    /** A store holding timeline t with v0 (pixels p0, p1) and v1 from v0 (p1, p2). */
    async function filled() {
      const store = await make();
      await store.saveVersion(timeline('t', 'v0'), version('v0', null, ['p0', 'p1']), [
        px('p0', new Uint8ClampedArray([1, 2, 3, 4])),
        px('p1', new Uint16Array([0, 1, 65535])),
      ]);
      await store.saveVersion(timeline('t', 'v1'), version('v1', 'v0', ['p1', 'p2']), [px('p2', new Float64Array([-0, 1.5]))]);
      return store;
    }

    test('saves versions and lists the timeline', async () => {
      const store = await filled();
      const [summary, ...rest] = await store.list();
      expect(rest).toEqual([]);
      expect(summary).toMatchObject({ id: 't', name: 't.png', created: 500, current: 'v1', versions: 2 });
      expect(summary!.bytes).toBeGreaterThan(4 + 6 + 16);
    });

    test('loads the timeline, its entries in order, and each version as saved', async () => {
      const store = await filled();
      const loaded = await store.loadTimeline('t');
      expect(loaded?.timeline).toEqual(timeline('t', 'v1'));
      expect(loaded?.entries).toEqual([version('v0', null, []).entry, version('v1', 'v0', []).entry]);
      expect(await store.loadVersion('t', 'v1')).toEqual(version('v1', 'v0', ['p1', 'p2']));
      expect(await store.loadTimeline('nope')).toBeNull();
    });

    test('keeps pixel arrays with their type and values, -0 included', async () => {
      const store = await filled();
      const pixels = await store.loadPixels('t', ['p0', 'p1', 'p2']);
      expect(pixels.get('p0')).toEqual(new Uint8ClampedArray([1, 2, 3, 4]));
      expect(pixels.get('p1')).toEqual(new Uint16Array([0, 1, 65535]));
      expect(pixels.get('p2')).toBeInstanceOf(Float64Array);
      expect(Object.is(pixels.get('p2')![0], -0)).toBe(true);
    });

    test('keeps plain data exactly: -0, undefined, nested arrays', async () => {
      const store = await make();
      const extra = { rotation: -0, labelId: undefined, nested: [[1, { a: null }], 'x', true] };
      await store.saveVersion(timeline('t', 'v0'), version('v0', null, [], extra), []);
      const doc = (await store.loadVersion('t', 'v0')).document;
      expect(Object.is(doc['rotation'], -0)).toBe(true);
      expect('labelId' in doc).toBe(true);
      expect(doc['nested']).toEqual([[1, { a: null }], 'x', true]);
    });

    test("what it holds can't be changed through the objects it was given or gave back", async () => {
      const store = await make();
      const t = timeline('t', 'v0');
      const v = version('v0', null, []);
      await store.saveVersion(t, v, []);
      t.name = 'changed';
      v.entry.label = 'changed';
      (await store.loadVersion('t', 'v0')).entry.label = 'changed again';
      expect((await store.loadTimeline('t'))?.timeline.name).toBe('t.png');
      expect((await store.loadVersion('t', 'v0')).entry.label).toBe('Made v0');
    });

    test('refuses what would leave a version without its parent or pixels, and stores nothing of it', async () => {
      const store = await filled();
      const before = await store.list();
      const refused = [
        // a first version for a timeline that exists
        () => store.saveVersion(timeline('t', 'x'), version('x', null, []), []),
        // a later version for a timeline that doesn't
        () => store.saveVersion(timeline('u', 'x'), version('x', 'v0', []), []),
        // a version already stored
        () => store.saveVersion(timeline('t', 'v1'), version('v1', 'v0', []), []),
        // a parent it doesn't hold
        () => store.saveVersion(timeline('t', 'x'), version('x', 'gone', []), []),
        // a pixel id neither stored nor given, alongside one that is given
        () => store.saveVersion(timeline('t', 'x'), version('x', 'v1', ['p9', 'p8']), [px('p8', new Uint8Array(3))]),
        // a current version it doesn't hold
        () => store.saveVersion(timeline('t', 'gone'), version('x', 'v1', []), []),
      ];
      for (const save of refused) await expect(save()).rejects.toThrow();
      expect(await store.list()).toEqual(before);
      await expect(store.loadVersion('t', 'x')).rejects.toThrow();
      await expect(store.loadPixels('t', ['p8'])).rejects.toThrow();
      expect(await store.loadTimeline('u')).toBeNull();
    });

    test("saves the timeline's record, and refuses an unknown timeline or current version", async () => {
      const store = await filled();
      await store.saveTimeline({ ...timeline('t', 'v0', 3000), forward: { v0: 'v1' } });
      expect((await store.loadTimeline('t'))?.timeline).toEqual({ ...timeline('t', 'v0', 3000), forward: { v0: 'v1' } });
      await expect(store.saveTimeline(timeline('t', 'gone'))).rejects.toThrow();
      await expect(store.saveTimeline(timeline('u', 'v0'))).rejects.toThrow();
      expect((await store.loadTimeline('t'))?.timeline.current).toBe('v0');
      expect(await store.loadTimeline('u')).toBeNull();
    });

    test('lists timelines most recently used first', async () => {
      const store = await make();
      await store.saveVersion(timeline('old', 'a', 100), version('a', null, []), []);
      await store.saveVersion(timeline('new', 'b', 300), version('b', null, []), []);
      await store.saveVersion(timeline('mid', 'c', 200), version('c', null, []), []);
      expect((await store.list()).map((t) => t.id)).toEqual(['new', 'mid', 'old']);
      await store.saveTimeline(timeline('old', 'a', 400));
      expect((await store.list()).map((t) => t.id)).toEqual(['old', 'new', 'mid']);
    });

    test('keeps timelines apart: the same version and pixel ids in two', async () => {
      const store = await make();
      await store.saveVersion(timeline('a', 'v0'), version('v0', null, ['p0']), [px('p0', new Uint8Array([1]))]);
      await store.saveVersion(timeline('b', 'v0'), version('v0', null, ['p0']), [px('p0', new Uint8Array([2]))]);
      expect((await store.loadPixels('a', ['p0'])).get('p0')).toEqual(new Uint8Array([1]));
      expect((await store.loadPixels('b', ['p0'])).get('p0')).toEqual(new Uint8Array([2]));
      await expect(store.saveVersion(timeline('b', 'v1'), version('v1', 'v0', ['p1']), [])).rejects.toThrow();
    });

    test('deletes a timeline with its versions and pixels, and only that one', async () => {
      const store = await filled();
      await store.saveVersion(timeline('other', 'v0'), version('v0', null, ['p0']), [px('p0', new Uint8Array([7]))]);
      await store.deleteTimeline('t');
      await store.deleteTimeline('never-there');
      expect((await store.list()).map((t) => t.id)).toEqual(['other']);
      expect(await store.loadTimeline('t')).toBeNull();
      await expect(store.loadVersion('t', 'v0')).rejects.toThrow();
      await expect(store.loadPixels('t', ['p0'])).rejects.toThrow();
      expect((await store.loadPixels('other', ['p0'])).get('p0')).toEqual(new Uint8Array([7]));
      // A deleted timeline can start again from scratch, and only from its first version.
      await expect(store.saveVersion(timeline('t', 'v2'), version('v2', 'v1', []), [])).rejects.toThrow();
      await store.saveVersion(timeline('t', 'v0'), version('v0', null, []), []);
    });
  });
}
