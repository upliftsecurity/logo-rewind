// Where a timeline keeps its versions. The engine has a store in memory, for
// tests and for a browser that won't store anything; the app keeps history in
// IndexedDB through the same interface.
import type { Step } from '../model/step.ts';
import type { VersionId } from '../model/types.ts';
import type { PixelArray, StoredDocument, StoredPixels, StoredValue } from './snapshot.ts';

/** One version on a timeline: the step that made it and the label the timeline shows. */
export interface VersionEntry {
  version: VersionId;
  /** The step that made this version. The first version's step opened the image: its input is null. */
  step: Step;
  label: string;
  /** When it was made, in milliseconds since 1970. */
  made: number;
}

/** A timeline's own record. */
export interface TimelineRecord {
  id: string;
  /** The opened image's name. */
  name: string;
  /** When the image was opened and when the timeline was last used, in milliseconds since 1970. */
  created: number;
  used: number;
  current: VersionId;
  /** For each version, the child that was last current under it: where Forward goes. */
  forward: Record<VersionId, VersionId>;
}

/** A timeline in a store's list. */
export interface TimelineSummary extends TimelineRecord {
  versions: number;
  /** How much room it takes, as the store counts it. */
  bytes: number;
}

/** A stored version: its entry, its document's record, and the ids of every pixel array the record refers to. */
export interface VersionRecord {
  entry: VersionEntry;
  document: StoredDocument;
  pixelIds: string[];
}

/**
 * Keeps timelines. Every method either does all it says or nothing, and a
 * store never holds a version whose parent or pixel arrays it lacks.
 */
export interface TimelineStore {
  /** Every timeline, most recently used first. */
  list(): Promise<TimelineSummary[]>;
  /**
   * Saves a version, the pixel arrays it adds, and the timeline's record, all
   * at once. A version whose step has no input starts a new timeline. Refuses
   * a version that is already stored, a first version for a timeline that
   * already exists, a later one for a timeline that doesn't, a parent it
   * doesn't hold, and a pixel id that is neither stored nor in `pixels`.
   */
  saveVersion(timeline: TimelineRecord, version: VersionRecord, pixels: readonly StoredPixels[]): Promise<void>;
  /** Saves the timeline's record. Refuses a timeline it doesn't hold, or a current version it doesn't. */
  saveTimeline(timeline: TimelineRecord): Promise<void>;
  /** A timeline's record and its versions' entries in the order they were saved, or null if it isn't stored. */
  loadTimeline(id: string): Promise<{ timeline: TimelineRecord; entries: VersionEntry[] } | null>;
  /** One stored version. Throws if it isn't stored. */
  loadVersion(id: string, version: VersionId): Promise<VersionRecord>;
  /** Pixel arrays by id. Throws if one isn't stored. */
  loadPixels(id: string, pixelIds: readonly string[]): Promise<Map<string, PixelArray>>;
  /** Removes a timeline with every version and pixel array it has. Removing one that isn't there does nothing. */
  deleteTimeline(id: string): Promise<void>;
}

/** Thrown by a store for a save it refuses because of what was asked, not for lack of room. */
export class TimelineStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TimelineStoreError';
  }
}

/** A copy of plain stored data, so what a store holds can't be changed through its caller's objects. */
function copy<T extends StoredValue | TimelineRecord | VersionEntry>(v: T): T {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map((x: StoredValue) => copy(x)) as T;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) out[k] = copy(x as StoredValue);
  return out as T;
}

/** A rough size of plain data, for a store's byte count: its length as JSON. */
function plainSize(v: unknown): number {
  return JSON.stringify(v)?.length ?? 0;
}

interface MemoryTimeline {
  record: TimelineRecord;
  versions: Map<VersionId, VersionRecord>;
  pixels: Map<string, PixelArray>;
  bytes: number;
}

/**
 * A store in memory. It copies records and keeps pixel arrays as they are
 * given: by the step contract, nothing changes a pixel array once a version
 * holds it.
 */
export class MemoryStore implements TimelineStore {
  private readonly timelines = new Map<string, MemoryTimeline>();

  async list(): Promise<TimelineSummary[]> {
    return [...this.timelines.values()]
      .map((t) => ({ ...copy(t.record), versions: t.versions.size, bytes: t.bytes }))
      .sort((a, b) => b.used - a.used);
  }

  async saveVersion(timeline: TimelineRecord, version: VersionRecord, pixels: readonly StoredPixels[]): Promise<void> {
    const { entry } = version;
    let t = this.timelines.get(timeline.id);
    if (entry.step.input === null) {
      if (t) throw new TimelineStoreError(`Timeline ${timeline.id} already exists`);
    } else {
      if (!t) throw new TimelineStoreError(`Timeline ${timeline.id} isn't stored`);
      if (t.versions.has(entry.version)) throw new TimelineStoreError(`Version ${entry.version} is already stored`);
      if (!t.versions.has(entry.step.input)) throw new TimelineStoreError(`Version ${entry.step.input} isn't stored`);
    }
    const adding = new Map(pixels.map((p) => [p.id, p.data]));
    for (const id of version.pixelIds) {
      if (!adding.has(id) && !t?.pixels.has(id)) throw new TimelineStoreError(`Pixel array ${id} isn't stored`);
    }
    if (timeline.current !== entry.version && !t?.versions.has(timeline.current)) {
      throw new TimelineStoreError(`Version ${timeline.current} isn't stored`);
    }
    t ??= { record: timeline, versions: new Map(), pixels: new Map(), bytes: 0 };
    this.timelines.set(timeline.id, t);
    t.record = copy(timeline);
    const record = { entry: copy(entry), document: copy(version.document), pixelIds: [...version.pixelIds] };
    t.versions.set(entry.version, record);
    t.bytes += plainSize(record);
    for (const [id, data] of adding) {
      if (t.pixels.has(id)) continue;
      t.pixels.set(id, data);
      t.bytes += data.byteLength;
    }
  }

  async saveTimeline(timeline: TimelineRecord): Promise<void> {
    const t = this.timelines.get(timeline.id);
    if (!t) throw new TimelineStoreError(`Timeline ${timeline.id} isn't stored`);
    if (!t.versions.has(timeline.current)) throw new TimelineStoreError(`Version ${timeline.current} isn't stored`);
    t.record = copy(timeline);
  }

  async loadTimeline(id: string): Promise<{ timeline: TimelineRecord; entries: VersionEntry[] } | null> {
    const t = this.timelines.get(id);
    if (!t) return null;
    return { timeline: copy(t.record), entries: [...t.versions.values()].map((v) => copy(v.entry)) };
  }

  async loadVersion(id: string, version: VersionId): Promise<VersionRecord> {
    const v = this.timelines.get(id)?.versions.get(version);
    if (!v) throw new TimelineStoreError(`Version ${version} of timeline ${id} isn't stored`);
    return { entry: copy(v.entry), document: copy(v.document), pixelIds: [...v.pixelIds] };
  }

  async loadPixels(id: string, pixelIds: readonly string[]): Promise<Map<string, PixelArray>> {
    const t = this.timelines.get(id);
    const out = new Map<string, PixelArray>();
    for (const p of pixelIds) {
      const data = t?.pixels.get(p);
      if (!data) throw new TimelineStoreError(`Pixel array ${p} of timeline ${id} isn't stored`);
      out.set(p, data);
    }
    return out;
  }

  async deleteTimeline(id: string): Promise<void> {
    this.timelines.delete(id);
  }
}
