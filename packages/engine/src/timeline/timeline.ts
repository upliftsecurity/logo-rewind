// The timeline: every version of a logo, as a tree. Opening an image makes
// the first version; each step makes a new version from the current one. A
// step run on a version that already has later ones starts a branch, and the
// later ones stay on theirs. Every version is stored whole (see snapshot.ts),
// so going back loads it and never runs a step again. Saving happens behind
// the steps: a version is there to show as soon as its step has run, and the
// saves follow one at a time, in the order they were asked for.
import { labelFromKind, type JsonValue, type StepRegistry } from '../model/step.ts';
import type { LogoDocument, VersionId } from '../model/types.ts';
import { assertValidDocument } from '../model/validate.ts';
import { PixelIds, type PixelArray } from './snapshot.ts';
import type { TimelineRecord, TimelineStore, VersionEntry } from './store.ts';

type Snapshot = ReturnType<PixelIds['split']>;

/** The kind of the step that opens an image and starts a timeline. Nothing runs it again. */
export const OPEN_STEP = 'open';

export interface TimelineOptions {
  store: TimelineStore;
  /** The step kinds the timeline can run. */
  registry: StepRegistry;
  /** Makes ids for timelines, versions and pixel arrays: non-empty and unique, such as crypto.randomUUID(). */
  newId: () => string;
  /** The time in milliseconds since 1970. Date.now() unless given. */
  now?: () => number;
  /** How many saved versions' documents to keep in memory. 8 unless given. */
  cacheSize?: number;
}

export interface OpenedImage {
  /** The image's name, such as its file name. */
  name: string;
  /** The opened document. Its version id is replaced by the timeline's. */
  document: LogoDocument;
  /** What to record about the image in the opening step, such as its format and size. */
  params?: { [key: string]: JsonValue };
}

export class Timeline {
  private readonly store: TimelineStore;
  private readonly registry: StepRegistry;
  private readonly newId: () => string;
  private readonly now: () => number;
  private readonly cacheSize: number;
  private readonly pixels: PixelIds;

  /** Every version, in the order they were made. */
  private readonly versions = new Map<VersionId, VersionEntry>();
  private readonly kids = new Map<VersionId, VersionId[]>();
  private forwardTo: Record<VersionId, VersionId> = {};
  private currentVersion: VersionId = '';
  private created = 0;

  /** Saved versions' documents recently used, least recent first. */
  private readonly cache = new Map<VersionId, LogoDocument>();
  /** Versions the store doesn't have yet, or won't: they live only here. */
  private readonly held = new Map<VersionId, LogoDocument>();
  private stopped: Error | null = null;
  /** The current version as the store last accepted it; null while it holds none of this timeline. */
  private storedCurrent: VersionId | null = null;
  /** Steps and moves run one at a time, in the order they were asked for. */
  private tail: Promise<unknown> = Promise.resolve();
  /** So do saves, behind them. */
  private saves: Promise<void> = Promise.resolve();

  /** The timeline's id in its store. */
  readonly id: string;
  /** The opened image's name. */
  readonly name: string;

  private constructor(options: TimelineOptions, id: string, name: string) {
    this.id = id;
    this.name = name;
    this.store = options.store;
    this.registry = options.registry;
    this.newId = options.newId;
    this.now = options.now ?? Date.now;
    this.cacheSize = options.cacheSize ?? 8;
    this.pixels = new PixelIds(options.newId);
  }

  /**
   * Starts a timeline with an opened image as its first version, and starts
   * saving it (see `saved`). If the store refuses, the timeline still works
   * but isn't saved (see `notSaving`).
   */
  static async start(options: TimelineOptions, opened: OpenedImage): Promise<Timeline> {
    const t = new Timeline(options, options.newId(), opened.name);
    const version = t.newVersionId();
    const entry: VersionEntry = {
      version,
      step: { kind: OPEN_STEP, params: { name: opened.name, ...opened.params }, input: null, output: version },
      label: `Opened ${opened.name}`,
      made: t.now(),
    };
    const document = { ...opened.document, version };
    assertValidDocument(document);
    const snapshot = t.pixels.split(document);
    t.created = entry.made;
    t.add(entry);
    t.currentVersion = version;
    t.save(entry, document, snapshot);
    return t;
  }

  /** A stored timeline, at its current version; null if the store doesn't have it. */
  static async load(options: TimelineOptions, id: string): Promise<Timeline | null> {
    const stored = await options.store.loadTimeline(id);
    if (!stored || stored.entries.length === 0) return null;
    const t = new Timeline(options, id, stored.timeline.name);
    t.created = stored.timeline.created;
    for (const e of stored.entries) t.add(e);
    t.forwardTo = { ...stored.timeline.forward };
    t.currentVersion = t.versions.has(stored.timeline.current) ? stored.timeline.current : stored.entries.at(-1)!.version;
    t.storedCurrent = t.currentVersion;
    return t;
  }

  /** The version shown, which the next step runs on. */
  get current(): VersionId {
    return this.currentVersion;
  }

  /**
   * Null while every version is saved or being saved. Once the store refuses
   * a save, the error it gave: that version and every later one stay in
   * memory only, so the store never holds a version without its parent, and
   * a reload comes back at the last version saved.
   */
  get notSaving(): Error | null {
    return this.stopped;
  }

  /**
   * Resolves once every save asked for so far is done: stored, or refused
   * (see `notSaving`). Steps and moves don't wait for their saves; wait for
   * this before reading the store, or to learn whether a save was refused.
   */
  saved(): Promise<void> {
    return this.saves;
  }

  /**
   * The version a reload comes back at, as far as saves have landed: the
   * current version the store last accepted. Null while the store holds none
   * of this timeline, as when it refused the first version.
   */
  get savedCurrent(): VersionId | null {
    return this.storedCurrent;
  }

  /** Every version, in the order they were made. */
  entries(): VersionEntry[] {
    return [...this.versions.values()];
  }

  entry(version: VersionId): VersionEntry | undefined {
    return this.versions.get(version);
  }

  /** The versions made from this one, in the order they were made. */
  children(version: VersionId): VersionEntry[] {
    return (this.kids.get(version) ?? []).map((v) => this.versions.get(v)!);
  }

  /** Where Back goes from the current version: the version it was made from, or null for the first. */
  get backTarget(): VersionId | null {
    return this.versions.get(this.currentVersion)?.step.input ?? null;
  }

  /**
   * Where Forward goes from the current version: the child that was last
   * current under it, otherwise the newest child, or null if it has none.
   */
  get forwardTarget(): VersionId | null {
    const kids = this.kids.get(this.currentVersion) ?? [];
    const last = this.forwardTo[this.currentVersion];
    if (last !== undefined && kids.includes(last)) return last;
    return kids.at(-1) ?? null;
  }

  /** A version's document (the current one's unless named), from memory or from the store. */
  async document(version: VersionId = this.currentVersion): Promise<LogoDocument> {
    const held = this.held.get(version);
    if (held) return held;
    const cached = this.cache.get(version);
    if (cached) {
      this.cache.delete(version);
      this.cache.set(version, cached);
      return cached;
    }
    if (!this.versions.has(version)) throw new Error(`Version ${version} isn't on this timeline`);
    const record = await this.store.loadVersion(this.id, version);
    // The arrays found in memory are held here, not only weakly by `pixels`,
    // so the collector can't take them while the others load.
    const arrays = new Map<string, PixelArray>();
    const missing: string[] = [];
    for (const p of record.pixelIds) {
      const array = this.pixels.get(p);
      if (array) arrays.set(p, array);
      else missing.push(p);
    }
    if (missing.length) {
      for (const [p, array] of await this.store.loadPixels(this.id, missing)) {
        this.pixels.remember(p, array);
        arrays.set(p, array);
      }
    }
    const document = this.pixels.join(record.document, arrays);
    this.keep(version, document);
    return document;
  }

  /**
   * Runs a step on the current version and makes the version it makes
   * current, then starts saving it (see `saved`). A step that throws, or
   * makes a document that breaks the model's rules or can't be stored (see
   * PixelIds.split), adds nothing and leaves the current version as it was.
   */
  apply(kind: string, params: JsonValue): Promise<VersionEntry> {
    return this.exclusive(async () => {
      const input = await this.document(this.currentVersion);
      const version = this.newVersionId();
      const { step, document } = this.registry.apply(kind, params, input, version);
      assertValidDocument(document);
      const snapshot = this.pixels.split(document);
      const entry: VersionEntry = { version, step, label: this.label(kind, step.params, document), made: this.now() };
      this.add(entry);
      this.moveTo(version);
      this.save(entry, document, snapshot);
      return entry;
    });
  }

  /** Makes a version current, so it is shown and the next step runs on it. */
  goTo(version: VersionId): Promise<void> {
    return this.exclusive(async () => {
      if (!this.versions.has(version)) throw new Error(`Version ${version} isn't on this timeline`);
      this.moveTo(version);
      this.saveRecord();
    });
  }

  /** Goes to the version the current one was made from. Returns the new current version, or null if there is none. */
  back(): Promise<VersionId | null> {
    return this.exclusive(() => this.step(this.backTarget));
  }

  /** Goes forward: see `forwardTarget`. Returns the new current version, or null if there is none. */
  forward(): Promise<VersionId | null> {
    return this.exclusive(() => this.step(this.forwardTarget));
  }

  /**
   * Saves the timeline's record with the time now, as when it is reopened, so
   * a store's list (and a size cap's choice of what to remove) sees it as
   * just used.
   */
  touch(): Promise<void> {
    return this.exclusive(async () => this.saveRecord());
  }

  private async step(to: VersionId | null): Promise<VersionId | null> {
    if (to === null) return null;
    this.moveTo(to);
    this.saveRecord();
    return to;
  }

  private label(kind: string, params: JsonValue, output: LogoDocument): string {
    try {
      return this.registry.label(kind, params, output);
    } catch {
      return labelFromKind(kind);
    }
  }

  private newVersionId(): VersionId {
    const id = this.newId();
    if (!id || this.versions.has(id)) throw new Error(`The timeline was given a version id it can't use: "${id}"`);
    return id;
  }

  private add(entry: VersionEntry): void {
    this.versions.set(entry.version, entry);
    const parent = entry.step.input;
    if (parent !== null) this.kids.set(parent, [...(this.kids.get(parent) ?? []), entry.version]);
  }

  /** Makes a version current, and remembers the way to it so Forward retraces it. */
  private moveTo(version: VersionId): void {
    this.currentVersion = version;
    for (let v: VersionId | null = version; v !== null; ) {
      const parent: VersionId | null = this.versions.get(v)?.step.input ?? null;
      if (parent !== null) this.forwardTo[parent] = v;
      v = parent;
    }
  }

  private record(): TimelineRecord {
    return {
      id: this.id,
      name: this.name,
      created: this.created,
      used: this.now(),
      current: this.currentVersion,
      forward: { ...this.forwardTo },
    };
  }

  private keep(version: VersionId, document: LogoDocument): void {
    this.cache.set(version, document);
    while (this.cache.size > this.cacheSize) this.cache.delete(this.cache.keys().next().value!);
  }

  /** Holds a new version in memory and queues its save, with the timeline's record as it is now. */
  private save(entry: VersionEntry, document: LogoDocument, { record, pixelIds, added }: Snapshot): void {
    this.held.set(entry.version, document);
    const timeline = this.record();
    this.queueSave(async () => {
      await this.store.saveVersion(timeline, { entry, document: record, pixelIds }, added);
      this.storedCurrent = timeline.current;
      this.held.delete(entry.version);
      this.keep(entry.version, document);
    });
  }

  /** Queues a save of the current version and the way Forward goes. A refusal stops saving, as for a version. */
  private saveRecord(): void {
    const timeline = this.record();
    this.queueSave(async () => {
      await this.store.saveTimeline(timeline);
      this.storedCurrent = timeline.current;
    });
  }

  /** Runs a save after those before it, unless saving has stopped; a refusal stops it. */
  private queueSave(save: () => Promise<void>): void {
    this.saves = this.saves.then(async () => {
      if (this.stopped) return;
      try {
        await save();
      } catch (e) {
        this.stopped = asError(e);
      }
    });
  }

  private exclusive<T>(f: () => Promise<T>): Promise<T> {
    const result = this.tail.then(f);
    this.tail = result.catch(() => undefined);
    return result;
  }
}

function asError(e: unknown): Error {
  return e instanceof Error ? e : new Error(String(e));
}
