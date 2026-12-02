// A size cap on a store: every save first checks that the store will stay
// under it. Over it, whole timelines go, the least recently used first, never
// one that is open (in this tab or, in the app, any other). If the timeline
// being saved is too large on its own, or the room is held by open ones, the
// save is refused, and the timeline stops saving as for any refusal.
import type { VersionId } from '../model/types.ts';
import type { PixelArray, StoredPixels } from './snapshot.ts';
import type { TimelineRecord, TimelineStore, TimelineSummary, VersionEntry, VersionRecord } from './store.ts';

export interface CapOptions {
  /** The most the store may hold, in bytes as it counts them (see TimelineSummary.bytes). */
  cap: number;
  /** The ids of the timelines open now, which are never removed. */
  open: () => Promise<ReadonlySet<string>> | ReadonlySet<string>;
  /** Told which timelines were removed to make room, once they are gone. */
  onRemoved?: (removed: TimelineSummary[]) => void;
}

/**
 * Thrown for a save the cap refuses. `alone`: the timeline would be over the
 * cap by itself. `open`: removing every timeline that isn't open wouldn't
 * make room.
 */
export class HistoryCapError extends Error {
  readonly reason: 'alone' | 'open';
  readonly cap: number;

  constructor(reason: 'alone' | 'open', cap: number) {
    super(
      reason === 'alone'
        ? `This timeline would take more than the ${cap} bytes kept for history`
        : `The ${cap} bytes kept for history are taken by timelines that are open`,
    );
    this.name = 'HistoryCapError';
    this.reason = reason;
    this.cap = cap;
  }
}

/** The most a save can add, before the store compresses it: its record as JSON and its new pixel arrays whole. */
export function saveSizeBound(version: VersionRecord, pixels: readonly StoredPixels[]): number {
  let bytes = JSON.stringify(version)?.length ?? 0;
  for (const p of new Map(pixels.map((p) => [p.id, p.data])).values()) bytes += p.byteLength;
  return bytes;
}

/**
 * Wraps a store with a size cap. The room a save needs is taken as the most
 * it can add (see saveSizeBound), so a store that compresses stays under the
 * cap, if sometimes with room to spare. Two stores sharing one database (two
 * tabs, in the app) check separately, so saves at the same moment can go
 * over by as much as they add.
 */
export class CappedStore implements TimelineStore {
  private readonly inner: TimelineStore;
  private readonly options: CapOptions;

  constructor(inner: TimelineStore, options: CapOptions) {
    this.inner = inner;
    this.options = options;
  }

  get cap(): number {
    return this.options.cap;
  }

  async saveVersion(timeline: TimelineRecord, version: VersionRecord, pixels: readonly StoredPixels[]): Promise<void> {
    const { cap } = this.options;
    const adding = saveSizeBound(version, pixels);
    const all = await this.inner.list();
    const own = all.find((t) => t.id === timeline.id)?.bytes ?? 0;
    if (own + adding > cap) throw new HistoryCapError('alone', cap);
    let total = adding;
    for (const t of all) total += t.bytes;
    if (total <= cap) return this.inner.saveVersion(timeline, version, pixels);

    // Which to remove, least recently used first; none unless that makes room.
    const open = await this.options.open();
    const going: TimelineSummary[] = [];
    for (const t of [...all].sort((a, b) => a.used - b.used)) {
      if (total <= cap) break;
      if (t.id === timeline.id || open.has(t.id)) continue;
      going.push(t);
      total -= t.bytes;
    }
    if (total > cap) throw new HistoryCapError('open', cap);
    const removed: TimelineSummary[] = [];
    try {
      for (const t of going) {
        await this.inner.deleteTimeline(t.id);
        removed.push(t);
      }
    } finally {
      if (removed.length) this.options.onRemoved?.(removed);
    }
    await this.inner.saveVersion(timeline, version, pixels);
  }

  list(): Promise<TimelineSummary[]> {
    return this.inner.list();
  }

  saveTimeline(timeline: TimelineRecord): Promise<void> {
    return this.inner.saveTimeline(timeline);
  }

  loadTimeline(id: string): Promise<{ timeline: TimelineRecord; entries: VersionEntry[] } | null> {
    return this.inner.loadTimeline(id);
  }

  loadVersion(id: string, version: VersionId): Promise<VersionRecord> {
    return this.inner.loadVersion(id, version);
  }

  loadPixels(id: string, pixelIds: readonly string[]): Promise<Map<string, PixelArray>> {
    return this.inner.loadPixels(id, pixelIds);
  }

  deleteTimeline(id: string): Promise<void> {
    return this.inner.deleteTimeline(id);
  }
}
