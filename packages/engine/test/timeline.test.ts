import { describe, expect, test, vi } from 'vitest';
import {
  InvalidDocumentError,
  MemoryStore,
  OPEN_STEP,
  StepRegistry,
  Timeline,
  createDocument,
  createImage,
  type LabelLayer,
  type LogoDocument,
  type StepKind,
  type StoredPixels,
  type TimelineOptions,
  type TimelineRecord,
  type TimelineStore,
  type VersionRecord,
} from '../src/index.ts';
import { describeStore } from './timeline-store-suite.ts';

describeStore('MemoryStore', () => new MemoryStore());

// Test step kinds.

/** Changes only plain data: every pixel array is kept. */
const setBackground: StepKind<{ grey: number }> = {
  kind: 'set-background',
  run: (input, { grey }) => ({ ...input, background: { r: grey, g: grey, b: grey } }),
  label: ({ grey }) => `Background ${grey}`,
};

/** Adds (or replaces) a label map: a new pixel array. */
const label: StepKind<{ value: number }> = {
  kind: 'label-all',
  run: (input, { value }) => {
    const map: LabelLayer = {
      kind: 'labels',
      id: 'shapes',
      bounds: { x: 0, y: 0, width: input.width, height: input.height },
      width: input.width,
      height: input.height,
      data: new Uint16Array(input.width * input.height).fill(value),
    };
    return { ...input, layers: [...input.layers.filter((l) => l.id !== 'shapes'), map] };
  },
  // Uses the version it made, as separation's label does.
  label: (_, output) => `Labelled ${output.layers.length} layers`,
};

const fail: StepKind<null> = {
  kind: 'fail',
  run: () => {
    throw new Error('This step always fails');
  },
};

const invalid: StepKind<null> = { kind: 'invalid', run: (input) => ({ ...input, width: 0 }) };
const unlabelled: StepKind<null> = { kind: 'no-label-here', run: (input) => ({ ...input }) };
const badLabel: StepKind<null> = {
  kind: 'bad-label',
  run: (input) => ({ ...input }),
  label: () => {
    throw new Error('no label');
  },
};

/** A label map made once, which `unstorable` puts beside a value no store can hold and `reuse` puts in alone. */
let shared = new Uint16Array(0);
const sharedLayer = (input: LogoDocument): LabelLayer => ({
  kind: 'labels',
  id: 'shared',
  bounds: { x: 0, y: 0, width: input.width, height: input.height },
  width: input.width,
  height: input.height,
  data: shared,
});
const unstorable: StepKind<null> = {
  kind: 'unstorable',
  run: (input) => {
    shared = new Uint16Array(input.width * input.height).fill(3);
    return { ...input, layers: [...input.layers, sharedLayer(input)], extra: new Map() } as unknown as LogoDocument;
  },
};
const reuse: StepKind<null> = { kind: 'reuse', run: (input) => ({ ...input, layers: [...input.layers, sharedLayer(input)] }) };
/** The same new array in two layers. */
const twice: StepKind<null> = {
  kind: 'twice',
  run: (input) => {
    shared = new Uint16Array(input.width * input.height).fill(4);
    return { ...input, layers: [...input.layers, sharedLayer(input), { ...sharedLayer(input), id: 'again' }] };
  },
};

const registry = () =>
  new StepRegistry()
    .register(setBackground)
    .register(label)
    .register(fail)
    .register(invalid)
    .register(unlabelled)
    .register(badLabel)
    .register(unstorable)
    .register(reuse)
    .register(twice);

function counter(prefix = 'id'): () => string {
  let n = 0;
  return () => `${prefix}${n++}`;
}

/**
 * A store that counts the pixel arrays it is given, can be told to refuse
 * saves, and gives back copies of pixel arrays, as a real store does.
 */
class WatchedStore implements TimelineStore {
  readonly inner = new MemoryStore();
  arraysSaved = 0;
  refuse: Error | null = null;
  list = () => this.inner.list();
  loadTimeline = (id: string) => this.inner.loadTimeline(id);
  loadVersion = (id: string, v: string) => this.inner.loadVersion(id, v);
  loadsPixels = 0;
  whileLoadingPixels: (() => void) | null = null;
  async loadPixels(id: string, ids: readonly string[]) {
    this.loadsPixels += ids.length;
    const loaded = await this.inner.loadPixels(id, ids);
    this.whileLoadingPixels?.();
    return new Map([...loaded].map(([k, a]) => [k, a.slice()] as const));
  }
  deleteTimeline = (id: string) => this.inner.deleteTimeline(id);
  async saveVersion(t: TimelineRecord, v: VersionRecord, pixels: readonly StoredPixels[]) {
    if (this.refuse) throw this.refuse;
    await this.inner.saveVersion(t, v, pixels);
    this.arraysSaved += pixels.length;
  }
  async saveTimeline(t: TimelineRecord) {
    if (this.refuse) throw this.refuse;
    await this.inner.saveTimeline(t);
  }
}

/**
 * Stands in for WeakRef so a test can choose when the collector runs:
 * `collect` lets go of every target held so far, as a collection may of
 * targets nothing else holds.
 */
class TestWeakRef<T extends object> {
  private static held = new Set<TestWeakRef<object>>();
  private target: T | undefined;
  constructor(target: T) {
    this.target = target;
    TestWeakRef.held.add(this);
  }
  deref(): T | undefined {
    return this.target;
  }
  static collect(): void {
    for (const ref of this.held) ref.target = undefined;
    this.held.clear();
  }
}

function quotaError(): Error {
  const e = new Error('The quota has been exceeded.');
  e.name = 'QuotaExceededError';
  return e;
}

function setup(store: TimelineStore = new WatchedStore(), extra: Partial<TimelineOptions> = {}): TimelineOptions {
  let clock = 1000;
  return { store, registry: registry(), newId: counter(), now: () => clock++, ...extra };
}

const opened = (): LogoDocument => createDocument(createImage(6, 4, [10, 20, 30, 255]), 'ignored');

async function start(options = setup()) {
  const t = await Timeline.start(options, { name: 'logo.png', document: opened(), params: { format: 'png' } });
  return { t, options, store: options.store as WatchedStore };
}

describe('the timeline', () => {
  test('starts with the opened image as its first version', async () => {
    const { t, store } = await start();
    const [root, ...rest] = t.entries();
    expect(rest).toEqual([]);
    expect(root).toEqual({
      version: t.current,
      step: { kind: OPEN_STEP, params: { name: 'logo.png', format: 'png' }, input: null, output: t.current },
      label: 'Opened logo.png',
      made: root!.made,
    });
    expect(await t.document()).toEqual({ ...opened(), version: t.current });
    expect(t.backTarget).toBeNull();
    expect(t.forwardTarget).toBeNull();
    await t.saved();
    expect(t.notSaving).toBeNull();
    expect(t.savedCurrent).toBe(t.current);
    expect((await store.list()).map((s) => [s.id, s.name, s.versions])).toEqual([[t.id, 'logo.png', 1]]);
  });

  test('a step makes a new current version from the current one', async () => {
    const { t } = await start();
    const root = t.current;
    const entry = await t.apply('set-background', { grey: 200 });
    expect(entry.step).toEqual({ kind: 'set-background', params: { grey: 200 }, input: root, output: entry.version });
    expect(entry.label).toBe('Background 200');
    expect(t.current).toBe(entry.version);
    expect((await t.document()).background).toEqual({ r: 200, g: 200, b: 200 });
    expect((await t.document(root)).background).toBeNull();
  });

  test('labels: the kind’s own, one from the kind’s name, and that one when the kind’s own fails', async () => {
    const { t } = await start();
    expect((await t.apply('label-all', { value: 1 })).label).toBe('Labelled 2 layers');
    expect((await t.apply('no-label-here', null)).label).toBe('No label here');
    expect((await t.apply('bad-label', null)).label).toBe('Bad label');
  });

  test('a step from an earlier version starts a branch, and the later versions stay', async () => {
    const { t, options } = await start();
    const root = t.current;
    const a1 = (await t.apply('set-background', { grey: 1 })).version;
    const a2 = (await t.apply('set-background', { grey: 2 })).version;
    await t.goTo(a1);
    const b2 = (await t.apply('set-background', { grey: 3 })).version;
    await t.goTo(root);
    const c1 = (await t.apply('label-all', { value: 4 })).version;

    expect(t.children(root).map((e) => e.version)).toEqual([a1, c1]);
    expect(t.children(a1).map((e) => e.version)).toEqual([a2, b2]);
    expect(t.entries().map((e) => e.version)).toEqual([root, a1, a2, b2, c1]);
    const grey = async (v: string) => (await t.document(v)).background?.r;
    expect([await grey(a1), await grey(a2), await grey(b2), await grey(c1)]).toEqual([1, 2, 3, undefined]);

    // And all of it comes back from the store.
    await t.saved();
    const again = (await Timeline.load(options, t.id))!;
    expect(again.entries()).toEqual(t.entries());
    expect(again.children(a1).map((e) => e.version)).toEqual([a2, b2]);
    expect(again.current).toBe(c1);
  });

  test('every version comes back from the store exactly as its step made it, pixels included', async () => {
    const { t, options } = await start();
    const made = new Map<string, LogoDocument>([[t.current, await t.document()]]);
    for (const [kind, params] of [
      ['set-background', { grey: 9 }],
      ['label-all', { value: 7 }],
      ['label-all', { value: 8 }],
    ] as const) {
      const { version } = await t.apply(kind, params);
      made.set(version, await t.document());
    }
    await t.saved();
    const again = (await Timeline.load({ ...options, cacheSize: 1 }, t.id))!;
    for (const [version, document] of made) {
      const loaded = await again.document(version);
      expect(loaded).toEqual(document);
      expect(loaded).not.toBe(document);
    }
    const labels = (await again.document()).layers.find((l) => l.kind === 'labels') as LabelLayer;
    expect(labels.data).toBeInstanceOf(Uint16Array);
    expect([...new Set(labels.data)]).toEqual([8]);
  });

  test('pixels a step leaves unchanged are stored once, and still after a reload', async () => {
    const { t, store, options } = await start();
    const saved = async (timeline = t) => {
      await timeline.saved();
      return store.arraysSaved;
    };
    expect(await saved()).toBe(1); // the opened image
    for (let grey = 0; grey < 5; grey++) await t.apply('set-background', { grey });
    expect(await saved()).toBe(1);
    await t.apply('label-all', { value: 1 });
    expect(await saved()).toBe(2); // + the label map
    await t.apply('set-background', { grey: 9 });
    expect(await saved()).toBe(2);
    await t.apply('label-all', { value: 2 });
    expect(await saved()).toBe(3); // + the new label map only

    const again = (await Timeline.load(options, t.id))!;
    await again.apply('set-background', { grey: 10 });
    expect(await saved(again)).toBe(3);

    // Two versions loaded from the store share the arrays they have in common.
    const fresh = (await Timeline.load({ ...options, cacheSize: 0 }, t.id))!;
    const [first, last] = [fresh.entries()[0]!.version, fresh.current];
    const loads = store.loadsPixels;
    const [x, y] = [await fresh.document(first), await fresh.document(last)];
    const source = (d: LogoDocument) => (d.layers[0] as { image: { data: Uint8ClampedArray } }).image.data;
    expect(x).not.toBe(y);
    expect(source(x)).toBe(source(y));
    expect(store.loadsPixels - loads).toBe(2); // the opened image once, and the last label map
  });

  test('a version loads when arrays it shares are collected while its other arrays load', async () => {
    vi.stubGlobal('WeakRef', TestWeakRef);
    try {
      const { t, store, options } = await start();
      const last = (await t.apply('label-all', { value: 1 })).version;
      const made = await t.document(last);
      await t.saved();
      const fresh = (await Timeline.load({ ...options, cacheSize: 0 }, t.id))!;
      await fresh.document(fresh.entries()[0]!.version); // the opened image is now held only weakly
      store.whileLoadingPixels = () => TestWeakRef.collect(); // while the label map loads
      expect(await fresh.document(last)).toEqual(made);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test('Back and Forward retrace the way taken, across branches and after a reload', async () => {
    const { t, options } = await start();
    const root = t.current;
    const a1 = (await t.apply('set-background', { grey: 1 })).version;
    const a2 = (await t.apply('set-background', { grey: 2 })).version;
    expect(await t.back()).toBe(a1);
    expect(await t.back()).toBe(root);
    expect(await t.back()).toBeNull();
    expect(t.current).toBe(root);
    expect(await t.forward()).toBe(a1);
    expect(await t.forward()).toBe(a2);
    expect(await t.forward()).toBeNull();

    await t.goTo(a1);
    const b2 = (await t.apply('set-background', { grey: 3 })).version;
    await t.goTo(root);
    expect(await t.forward()).toBe(a1);
    expect(t.forwardTarget).toBe(b2); // the branch last taken
    await t.goTo(a2);
    await t.goTo(root);
    expect(await t.forward()).toBe(a1);
    expect(t.forwardTarget).toBe(a2);

    await t.saved();
    const again = (await Timeline.load(options, t.id))!;
    expect(again.current).toBe(a1);
    expect(await again.forward()).toBe(a2);
    expect(await again.back()).toBe(a1);
    expect(await again.back()).toBe(root);
  });

  test('a step that fails, or makes a broken document, adds nothing', async () => {
    const { t, store } = await start();
    const v1 = (await t.apply('set-background', { grey: 1 })).version;
    await t.saved();
    const before = await store.list();
    await expect(t.apply('fail', null)).rejects.toThrow('This step always fails');
    await expect(t.apply('invalid', null)).rejects.toBeInstanceOf(InvalidDocumentError);
    await expect(t.apply('nope', null)).rejects.toThrow(/Unknown step kind/);
    await expect(t.apply(OPEN_STEP, null)).rejects.toThrow(/Unknown step kind/);
    await expect(t.goTo('nope')).rejects.toThrow(/isn't on this timeline/);
    expect(t.entries()).toHaveLength(2);
    expect(t.current).toBe(v1);
    await t.saved();
    expect(t.notSaving).toBeNull();
    expect(await store.list()).toEqual(before);
    // And the timeline goes on.
    expect((await t.apply('set-background', { grey: 2 })).step.input).toBe(v1);
  });

  test("a step that makes a document no store can hold adds nothing, and leaves no trace that breaks later saves", async () => {
    const { t, store } = await start();
    const before = t.current;
    await expect(t.apply('unstorable', null)).rejects.toThrow(/can't be stored with a Map at document.extra/);
    expect(t.entries()).toHaveLength(1);
    expect(t.current).toBe(before);
    // The label map it made is new to the store when a later step keeps it.
    await t.apply('reuse', null);
    await t.saved();
    expect(t.notSaving).toBeNull();
    expect(store.arraysSaved).toBe(2);
  });

  test('an array in two places in one document is stored once', async () => {
    const { t, store, options } = await start();
    await t.apply('twice', null);
    await t.saved();
    expect(store.arraysSaved).toBe(2);
    const loaded = await (await Timeline.load({ ...options, cacheSize: 0 }, t.id))!.document();
    const [a, b] = loaded.layers.slice(1) as LabelLayer[];
    expect(a!.data).toBe(b!.data);
  });

  test('steps and moves run in the order asked, even when not awaited', async () => {
    const { t } = await start();
    const root = t.current;
    const p1 = t.apply('set-background', { grey: 1 });
    const p2 = t.apply('set-background', { grey: 2 });
    const p3 = t.goTo(root);
    const p4 = t.apply('fail', null);
    const p5 = t.apply('set-background', { grey: 3 });
    const [e1, e2] = await Promise.all([p1, p2, p3]);
    await expect(p4).rejects.toThrow();
    const e5 = await p5;
    expect(e2!.step.input).toBe(e1!.version);
    expect(e5.step.input).toBe(root);
  });

  test('steps don’t wait for saving: a version is there at once, and saves land in the order made', async () => {
    const store = new WatchedStore();
    const { t, options } = await start(setup(store));
    await t.saved();
    // Hold every save until let go.
    let letGo!: () => void;
    const held = new Promise<void>((resolve) => (letGo = resolve));
    const saves: string[] = [];
    const saveVersion = store.saveVersion.bind(store);
    store.saveVersion = async (tl, v, px) => {
      await held;
      saves.push(v.entry.version);
      await saveVersion(tl, v, px);
    };
    const v1 = (await t.apply('set-background', { grey: 1 })).version;
    const v2 = (await t.apply('label-all', { value: 2 })).version;
    await t.goTo(v1);
    expect(t.current).toBe(v1);
    expect((await t.document(v2)).layers).toHaveLength(2);
    expect(saves).toEqual([]);
    expect((await store.list())[0]!.versions).toBe(1);

    expect(t.savedCurrent).toBe(t.entries()[0]!.version);
    letGo();
    await t.saved();
    expect(saves).toEqual([v1, v2]);
    expect(t.notSaving).toBeNull();
    expect(t.savedCurrent).toBe(v1); // the move back to v1, saved after v2
    const again = (await Timeline.load(options, t.id))!;
    expect(again.entries().map((e) => e.version)).toEqual(t.entries().map((e) => e.version));
    expect(again.current).toBe(v1);
  });

  test('refuses an id factory that repeats a version id', async () => {
    const ids = ['t', 'v0', 'p0', 'v0'];
    const options = setup(new MemoryStore(), { newId: () => ids.shift() ?? 'spare' });
    const t = await Timeline.start(options, { name: 'x', document: opened() });
    await expect(t.apply('set-background', { grey: 1 })).rejects.toThrow(/version id it can't use/);
    expect(t.entries()).toHaveLength(1);
  });

  test('when the store refuses a save, steps go on in memory and saving stops', async () => {
    const { t, store, options } = await start();
    const v1 = (await t.apply('set-background', { grey: 1 })).version;
    await t.saved();
    store.refuse = quotaError();
    const v2 = (await t.apply('label-all', { value: 5 })).version;
    await t.saved();
    expect(t.notSaving?.name).toBe('QuotaExceededError');
    expect(t.savedCurrent).toBe(v1);
    store.refuse = null; // Room again: saving still stays off, so no version is stored without its parent.
    const v3 = (await t.apply('set-background', { grey: 3 })).version;
    await t.goTo(v1);
    const b2 = (await t.apply('set-background', { grey: 4 })).version;

    expect(t.entries().map((e) => e.version)).toHaveLength(5);
    expect((await t.document(v2)).layers).toHaveLength(2);
    expect((await t.document(v3)).background?.r).toBe(3);
    expect((await t.document(b2)).background?.r).toBe(4);
    expect(await t.back()).toBe(v1);
    expect(await t.forward()).toBe(b2);

    // A reload comes back at the last version saved.
    await t.saved();
    const again = (await Timeline.load(options, t.id))!;
    expect(again.entries().map((e) => e.version)).toEqual([t.entries()[0]!.version, v1]);
    expect(again.current).toBe(v1);
    expect(again.savedCurrent).toBe(v1);
    expect(again.notSaving).toBeNull();
    expect((await again.document()).background?.r).toBe(1);
  });

  test('when the store refuses a move, the timeline goes on and a reload starts from the last saved one', async () => {
    const { t, store, options } = await start();
    const root = t.current;
    const v1 = (await t.apply('set-background', { grey: 1 })).version;
    await t.saved();
    store.refuse = quotaError();
    await t.goTo(root);
    expect(t.current).toBe(root);
    await t.saved();
    expect(t.notSaving?.name).toBe('QuotaExceededError');
    expect(t.savedCurrent).toBe(v1);
    expect((await Timeline.load(options, t.id))!.current).toBe(v1);
  });

  test('when the store refuses the first version, the timeline works in memory only', async () => {
    const store = new WatchedStore();
    store.refuse = quotaError();
    const { t } = await start(setup(store));
    await t.saved();
    expect(t.notSaving?.name).toBe('QuotaExceededError');
    expect(t.savedCurrent).toBeNull();
    const v1 = (await t.apply('set-background', { grey: 1 })).version;
    expect(await t.back()).toBe(t.entries()[0]!.version);
    expect((await t.document(v1)).background?.r).toBe(1);
    await t.saved();
    expect(await store.list()).toEqual([]);
    expect(await Timeline.load(setup(store), t.id)).toBeNull();
  });

  test('a store error other than lack of room stops saving too, with that error', async () => {
    const { t, store } = await start();
    await t.saved();
    store.refuse = new Error('The disk went away');
    await t.apply('set-background', { grey: 1 });
    await t.saved();
    expect(t.notSaving?.message).toBe('The disk went away');
  });

  test('keeps only a few saved versions in memory, and loads the rest from the store', async () => {
    const { t } = await start(setup(new WatchedStore(), { cacheSize: 1 }));
    const versions = [t.current];
    for (let grey = 0; grey < 4; grey++) versions.push((await t.apply('set-background', { grey })).version);
    for (const [i, v] of versions.entries()) expect((await t.document(v)).background?.r).toBe(i === 0 ? undefined : i - 1);
  });

  test("doesn't load a timeline the store doesn't have", async () => {
    expect(await Timeline.load(setup(), 'nope')).toBeNull();
  });
});
