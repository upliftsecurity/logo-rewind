import { describe, expect, test } from 'vitest';
import {
  CappedStore,
  HistoryCapError,
  MemoryStore,
  StepRegistry,
  Timeline,
  createDocument,
  createImage,
  saveSizeBound,
  type ImageLayer,
  type StepKind,
  type StoredPixels,
  type TimelineRecord,
  type TimelineSummary,
  type VersionRecord,
} from '../src/index.ts';
import { describeStore } from './timeline-store-suite.ts';

describeStore('CappedStore', () => new CappedStore(new MemoryStore(), { cap: 1e9, open: () => new Set() }));

const record = (id: string, used: number, current = `${id}-v0`): TimelineRecord => ({ id, name: `${id}.png`, created: 1, used, current, forward: {} });

/** A version of timeline `id` with one new pixel array of `size` bytes. */
function version(id: string, n: number, size: number): { version: VersionRecord; pixels: StoredPixels[] } {
  const v = `${id}-v${n}`;
  const p = `${id}-p${n}`;
  return {
    version: {
      entry: { version: v, step: { kind: n ? 'test' : 'open', params: {}, input: n ? `${id}-v${n - 1}` : null, output: v }, label: v, made: 1 },
      document: { pixels: { $pixels: p } },
      pixelIds: [p],
    },
    pixels: [{ id: p, data: new Uint8Array(size) }],
  };
}

/** A store holding timelines a, b and c, used in the order a, c, b, each with one version of 1000 bytes of pixels. */
async function three() {
  const inner = new MemoryStore();
  for (const [id, used] of [['a', 1], ['b', 3], ['c', 2]] as const) {
    const { version: v, pixels } = version(id, 0, 1000);
    await inner.saveVersion(record(id, used), v, pixels);
  }
  const sizes = Object.fromEntries((await inner.list()).map((t) => [t.id, t.bytes]));
  return { inner, sizes: sizes as Record<'a' | 'b' | 'c', number> };
}

function capped(inner: MemoryStore, cap: number, open: string[] = []) {
  const removed: string[][] = [];
  const store = new CappedStore(inner, { cap, open: async () => new Set(open), onRemoved: (r: TimelineSummary[]) => removed.push(r.map((t) => t.name)) });
  return { store, removed };
}

const ids = async (store: { list(): Promise<TimelineSummary[]> }) => (await store.list()).map((t) => t.id).sort();

describe('the size cap', () => {
  test('counts a save as its record as JSON and its new pixel arrays whole, each array once', () => {
    const { version: v, pixels } = version('d', 0, 500);
    const twice = [...pixels, ...pixels];
    expect(saveSizeBound(v, twice)).toBe(JSON.stringify(v).length + 500);
    // As MemoryStore counts it, so the bound is exact there.
  });

  test('under the cap, a save removes nothing', async () => {
    const { inner, sizes } = await three();
    const next = version('d', 0, 1000);
    const { store, removed } = capped(inner, sizes.a + sizes.b + sizes.c + saveSizeBound(next.version, next.pixels));
    await store.saveVersion(record('d', 4), next.version, next.pixels);
    expect(await ids(store)).toEqual(['a', 'b', 'c', 'd']);
    expect(removed).toEqual([]);
  });

  test('over the cap, whole timelines go, the least recently used first, until it is under', async () => {
    let { inner, sizes } = await three();
    const next = version('d', 0, 1000);
    const bound = saveSizeBound(next.version, next.pixels);
    let { store, removed } = capped(inner, sizes.a + sizes.b + sizes.c + bound - 1);
    await store.saveVersion(record('d', 4), next.version, next.pixels);
    expect(await ids(store)).toEqual(['b', 'c', 'd']);
    expect(removed).toEqual([['a.png']]);
    expect(await inner.loadTimeline('a')).toBeNull();

    ({ inner, sizes } = await three());
    ({ store, removed } = capped(inner, sizes.b + bound));
    await store.saveVersion(record('d', 4), next.version, next.pixels);
    expect(await ids(store)).toEqual(['b', 'd']);
    expect(removed).toEqual([['a.png', 'c.png']]);
  });

  test('never removes an open timeline, or the one saving', async () => {
    const { inner, sizes } = await three();
    // Room for nothing more.
    const { store, removed } = capped(inner, sizes.a + sizes.b + sizes.c, ['a']);
    const next = version('b', 1, 100);
    await store.saveVersion(record('b', 4, 'b-v1'), next.version, next.pixels);
    // c went: a is open and b is the one saving, though both were used less recently.
    expect(await ids(store)).toEqual(['a', 'b']);
    expect(removed).toEqual([['c.png']]);
    expect((await inner.loadTimeline('b'))!.entries.map((e) => e.version)).toEqual(['b-v0', 'b-v1']);
  });

  test('refuses a save that would put its timeline over the cap by itself, and removes nothing', async () => {
    const { inner, sizes } = await three();
    const next = version('a', 1, 100);
    const { store, removed } = capped(inner, sizes.a + saveSizeBound(next.version, next.pixels) - 1);
    const refused = await store.saveVersion(record('a', 4, 'a-v1'), next.version, next.pixels).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(HistoryCapError);
    expect(refused).toMatchObject({ name: 'HistoryCapError', reason: 'alone', cap: sizes.a + saveSizeBound(next.version, next.pixels) - 1 });
    expect(await ids(inner)).toEqual(['a', 'b', 'c']);
    expect(removed).toEqual([]);
  });

  test('refuses a save when only open timelines could make room, and removes nothing', async () => {
    const { inner, sizes } = await three();
    const next = version('d', 0, 1000);
    const bound = saveSizeBound(next.version, next.pixels);
    // Removing c alone wouldn't make room; a and b are open.
    const { store, removed } = capped(inner, sizes.a + sizes.b + bound - 1, ['a', 'b']);
    await expect(store.saveVersion(record('d', 4), next.version, next.pixels)).rejects.toMatchObject({ name: 'HistoryCapError', reason: 'open' });
    expect(await ids(inner)).toEqual(['a', 'b', 'c']);
    expect(removed).toEqual([]);
  });
});

describe('a timeline under the cap', () => {
  const grow: StepKind<{ n: number }> = {
    kind: 'grow',
    run: (input, { n }) => {
      const source = input.layers[0] as ImageLayer;
      return { ...input, layers: [...input.layers, { ...source, id: `copy-${n}`, image: createImage(40, 40, [n, 0, 0, 255]) }] };
    },
  };
  let clock = 1000;
  let n = 0;
  const options = (store: CappedStore) => ({ store, registry: new StepRegistry().register(grow), newId: () => `id${n++}`, now: () => clock++ });
  const open = (store: CappedStore, name: string) =>
    Timeline.start(options(store), { name, document: createDocument(createImage(40, 40, [9, 9, 9, 255]), 'ignored') });

  test('stops saving once it would go over by itself, with the cap’s error, and goes on in memory', async () => {
    const store = new CappedStore(new MemoryStore(), { cap: 20_000, open: () => new Set() });
    const t = await open(store, 'big.png');
    const kept = (await t.apply('grow', { n: 1 })).version;
    await t.saved();
    expect(t.notSaving).toBeNull();
    // Each version adds a 40 × 40 image, 6400 bytes: the third is too many.
    const more = (await t.apply('grow', { n: 2 })).version;
    await t.saved();
    expect(t.notSaving).toBeInstanceOf(HistoryCapError);
    expect(t.savedCurrent).toBe(kept);
    expect((await t.document(more)).layers).toHaveLength(3);
    expect(await t.back()).toBe(kept);
  });

  test('touch marks a timeline as just used, so another goes first', async () => {
    const inner = new MemoryStore();
    const removed: string[] = [];
    const cap = { cap: 1e9, open: () => new Set<string>(), onRemoved: (r: TimelineSummary[]) => removed.push(...r.map((t) => t.name)) };
    const store = new CappedStore(inner, cap);
    const first = await open(store, 'first.png');
    await first.saved();
    const second = await open(store, 'second.png');
    await second.saved();
    await first.touch();
    await first.saved();
    expect((await store.list()).map((t) => t.name)).toEqual(['first.png', 'second.png']);

    // Room for one more opened image only if one of the two goes: the one used longer ago.
    const sizes = (await inner.list()).map((t) => t.bytes);
    cap.cap = sizes[0]! + sizes[1]! + sizes[1]! / 2;
    const third = await open(store, 'third.png');
    await third.saved();
    expect(third.notSaving).toBeNull();
    expect(removed).toEqual(['second.png']);
    expect((await store.list()).map((t) => t.name)).toEqual(['third.png', 'first.png']);
  });
});
