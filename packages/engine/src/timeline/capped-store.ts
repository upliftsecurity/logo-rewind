// A size cap on a store: every save first checks that the store will stay
// under it. Over it, whole timelines go, the least recently used first, never
// one that is open (in this tab or, in the app, any other): each is claimed
// before it goes, and the claim holds off anyone opening it until it is gone.
// If the timeline being saved is too large on its own, or the room is held by
// open ones, the save is refused, and the timeline stops saving as for any
// refusal.
import type { VersionId } from '../model/types.ts';
import type { PixelArray, StoredPixels } from './snapshot.ts';
import type { TimelineRecord, TimelineStore, TimelineSummary, VersionEntry, VersionRecord } from './store.ts';

export interface CapOptions {
  /** The most the store may hold, in bytes as it counts them (see TimelineSummary.bytes). */
  cap: number;
  /**
   * Claims a timeline for removal: resolves to a function that gives the
   * claim up, or to null if the timeline is open. While the claim holds,
   * nothing may open the timeline, so one claimed is never removed from under
   * whoever opens it next. In the app, an exclusive Web Lock, granted only if
   * no tab holds or is waiting for one on it.
   */
  claim: (id: string) => Promise<(() => void) | null>;
  /** Told which timelines were removed to make room, once they are gone. */
  onRemoved?: (removed: TimelineSummary[]) => void;
}

/**
 * Thrown for a save the cap refuses. `alone`: the timeline would be over the
 * cap by itself. `open`: removing every timeline that could be claimed
 * wouldn't make room.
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

    // Claim the ones to remove, least recently used first, skipping any that
    // are open; remove none unless the claims make room, and hold every claim
    // until its timeline is gone.
    const claims: { t: TimelineSummary; giveUp: () => void }[] = [];
    const removed: TimelineSummary[] = [];
    try {
      for (const t of [...all].sort((a, b) => a.used - b.used)) {
        if (total <= cap) break;
        if (t.id === timeline.id) continue;
        const giveUp = await this.options.claim(t.id);
        if (!giveUp) continue;
        claims.push({ t, giveUp });
        total -= t.bytes;
      }
      if (total > cap) throw new HistoryCapError('open', cap);
      for (const { t } of claims) {
        await this.inner.deleteTimeline(t.id);
        removed.push(t);
      }
    } finally {
      for (const { giveUp } of claims) giveUp();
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
