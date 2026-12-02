// The timeline's store in the browser: IndexedDB, in the engine's worker, so
// a logo's history survives a reload. Three object stores: `timelines` (one
// record each), `versions` (keyed by timeline and version) and `pixels`
// (keyed by timeline and pixel id). Pixel arrays are stored gzip-compressed,
// with their type and length. Each save is one transaction: it all lands, or
// none of it does.
import {
  TimelineStoreError,
  type PixelArray,
  type StoredPixels,
  type TimelineRecord,
  type TimelineStore,
  type TimelineSummary,
  type VersionEntry,
  type VersionId,
  type VersionRecord,
} from '@logo-rewind/engine';

export const DATABASE_NAME = 'logo-rewind';
const DATABASE_VERSION = 1;

interface TimelineRow {
  id: string;
  record: TimelineRecord;
  versions: number;
  bytes: number;
}

interface VersionRow {
  timeline: string;
  version: VersionId;
  /** The order it was saved in, within its timeline. */
  seq: number;
  record: VersionRecord;
}

interface PixelRow {
  timeline: string;
  id: string;
  /** The typed array's constructor name, such as "Uint16Array". */
  type: string;
  /** Its number of elements. */
  length: number;
  gzip: ArrayBuffer;
}

const ARRAY_TYPES = [
  Int8Array,
  Uint8Array,
  Uint8ClampedArray,
  Int16Array,
  Uint16Array,
  Int32Array,
  Uint32Array,
  Float32Array,
  Float64Array,
];

/** Every key of one timeline in `versions` or `pixels`: an array sorts after any string. */
const allOf = (timeline: string) => IDBKeyRange.bound([timeline], [timeline, []]);

export class IdbStore implements TimelineStore {
  private readonly db: IDBDatabase;

  private constructor(db: IDBDatabase) {
    this.db = db;
  }

  /** Opens (or makes) the database. Rejects if the browser won't open it, as some private windows don't. */
  static async open(factory: IDBFactory | undefined = globalThis.indexedDB, name = DATABASE_NAME): Promise<IdbStore> {
    if (!factory) throw new Error('This browser has no IndexedDB');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = factory.open(name, DATABASE_VERSION);
      r.onupgradeneeded = () => {
        const db = r.result;
        db.createObjectStore('timelines', { keyPath: 'id' });
        db.createObjectStore('versions', { keyPath: ['timeline', 'version'] }).createIndex('order', ['timeline', 'seq']);
        db.createObjectStore('pixels', { keyPath: ['timeline', 'id'] });
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error ?? new Error('IndexedDB would not open'));
      r.onblocked = () => reject(new Error('IndexedDB is held by an older copy of this page in another tab'));
    });
    // A newer copy of the app in another tab may need to upgrade the database.
    db.onversionchange = () => db.close();
    return new IdbStore(db);
  }

  /** Closes the connection. The store can't be used afterwards. */
  close(): void {
    this.db.close();
  }

  async list(): Promise<TimelineSummary[]> {
    const tx = this.db.transaction('timelines', 'readonly');
    const rows = await request<TimelineRow[]>(tx.objectStore('timelines').getAll());
    return rows.map((r) => ({ ...r.record, versions: r.versions, bytes: r.bytes })).sort((a, b) => b.used - a.used);
  }

  async saveVersion(timeline: TimelineRecord, version: VersionRecord, pixels: readonly StoredPixels[]): Promise<void> {
    // Compressing waits on streams, which would let a transaction close, so it happens first.
    const given = new Map<string, PixelRow>();
    for (const p of pixels) if (!given.has(p.id)) given.set(p.id, await pack(timeline.id, p));
    const { entry } = version;
    await this.write(['timelines', 'versions', 'pixels'], async (tx) => {
      const timelines = tx.objectStore('timelines');
      const versions = tx.objectStore('versions');
      const stored = tx.objectStore('pixels');
      const has = async (store: IDBObjectStore, key: IDBValidKey) => (await request(store.getKey(key))) !== undefined;

      const row = await request<TimelineRow | undefined>(timelines.get(timeline.id));
      if (entry.step.input === null) {
        if (row) throw new TimelineStoreError(`Timeline ${timeline.id} already exists`);
      } else {
        if (!row) throw new TimelineStoreError(`Timeline ${timeline.id} isn't stored`);
        if (await has(versions, [timeline.id, entry.version])) throw new TimelineStoreError(`Version ${entry.version} is already stored`);
        if (!(await has(versions, [timeline.id, entry.step.input]))) throw new TimelineStoreError(`Version ${entry.step.input} isn't stored`);
      }
      const already = new Set<string>();
      for (const id of new Set([...version.pixelIds, ...given.keys()])) {
        if (row && (await has(stored, [timeline.id, id]))) already.add(id);
      }
      for (const id of version.pixelIds) {
        if (!given.has(id) && !already.has(id)) throw new TimelineStoreError(`Pixel array ${id} isn't stored`);
      }
      if (timeline.current !== entry.version && !(row && (await has(versions, [timeline.id, timeline.current])))) {
        throw new TimelineStoreError(`Version ${timeline.current} isn't stored`);
      }

      const seq = row?.versions ?? 0;
      let bytes = (row?.bytes ?? 0) + plainSize(version);
      versions.add({ timeline: timeline.id, version: entry.version, seq, record: version } satisfies VersionRow);
      for (const [id, p] of given) {
        if (already.has(id)) continue;
        stored.add(p);
        bytes += p.gzip.byteLength;
      }
      timelines.put({ id: timeline.id, record: timeline, versions: seq + 1, bytes } satisfies TimelineRow);
    });
  }

  async saveTimeline(timeline: TimelineRecord): Promise<void> {
    await this.write(['timelines', 'versions'], async (tx) => {
      const timelines = tx.objectStore('timelines');
      const row = await request<TimelineRow | undefined>(timelines.get(timeline.id));
      if (!row) throw new TimelineStoreError(`Timeline ${timeline.id} isn't stored`);
      if ((await request(tx.objectStore('versions').getKey([timeline.id, timeline.current]))) === undefined) {
        throw new TimelineStoreError(`Version ${timeline.current} isn't stored`);
      }
      timelines.put({ ...row, record: timeline } satisfies TimelineRow);
    });
  }

  async loadTimeline(id: string): Promise<{ timeline: TimelineRecord; entries: VersionEntry[] } | null> {
    const tx = this.db.transaction(['timelines', 'versions'], 'readonly');
    const [row, versions] = await Promise.all([
      request<TimelineRow | undefined>(tx.objectStore('timelines').get(id)),
      request<VersionRow[]>(tx.objectStore('versions').index('order').getAll(allOf(id))),
    ]);
    if (!row) return null;
    return { timeline: row.record, entries: versions.map((v) => v.record.entry) };
  }

  async loadVersion(id: string, version: VersionId): Promise<VersionRecord> {
    const tx = this.db.transaction('versions', 'readonly');
    const row = await request<VersionRow | undefined>(tx.objectStore('versions').get([id, version]));
    if (!row) throw new TimelineStoreError(`Version ${version} of timeline ${id} isn't stored`);
    return row.record;
  }

  async loadPixels(id: string, pixelIds: readonly string[]): Promise<Map<string, PixelArray>> {
    const tx = this.db.transaction('pixels', 'readonly');
    const store = tx.objectStore('pixels');
    const rows = await Promise.all(pixelIds.map((p) => request<PixelRow | undefined>(store.get([id, p]))));
    const out = new Map<string, PixelArray>();
    for (const [i, row] of rows.entries()) {
      if (!row) throw new TimelineStoreError(`Pixel array ${pixelIds[i]} of timeline ${id} isn't stored`);
    }
    for (const row of rows) out.set(row!.id, await unpack(row!));
    return out;
  }

  async deleteTimeline(id: string): Promise<void> {
    await this.write(['timelines', 'versions', 'pixels'], async (tx) => {
      tx.objectStore('timelines').delete(id);
      tx.objectStore('versions').delete(allOf(id));
      tx.objectStore('pixels').delete(allOf(id));
    });
  }

  /**
   * Runs `body` in a read-write transaction and waits until the transaction
   * has committed. If `body` throws, nothing it wrote is kept. A refusal from
   * the browser itself, such as QuotaExceededError when the site is out of
   * room, rejects with the browser's error.
   */
  private async write(stores: string[], body: (tx: IDBTransaction) => Promise<void>): Promise<void> {
    const tx = this.db.transaction(stores, 'readwrite');
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new DOMException('The save was cancelled', 'AbortError'));
    });
    // Handled below; this stops it counting as unhandled in the meantime.
    done.catch(() => undefined);
    try {
      await body(tx);
    } catch (e) {
      try {
        tx.abort();
      } catch {
        // Already aborting, after a request failed.
      }
      await done.catch(() => undefined);
      throw e;
    }
    await done;
  }
}

function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('An IndexedDB request failed'));
  });
}

/** A rough size of plain data, for the byte count: its length as JSON, as MemoryStore counts it. */
function plainSize(v: unknown): number {
  return JSON.stringify(v)?.length ?? 0;
}

async function pack(timeline: string, { id, data }: StoredPixels): Promise<PixelRow> {
  const type = ARRAY_TYPES.find((T) => data instanceof T);
  if (!type) throw new TimelineStoreError(`Pixel array ${id} isn't a typed array the store keeps`);
  // The app's arrays are never on shared memory, which the page isn't allowed to use.
  const bytes = new Uint8Array(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength);
  return { timeline, id, type: type.name, length: data.length, gzip: await through(bytes, new CompressionStream('gzip')) };
}

async function unpack(row: PixelRow): Promise<PixelArray> {
  const type = ARRAY_TYPES.find((T) => T.name === row.type);
  if (!type) throw new TimelineStoreError(`Pixel array ${row.id} has a type the store doesn't know: ${row.type}`);
  const buffer = await through(new Uint8Array(row.gzip), new DecompressionStream('gzip'));
  if (buffer.byteLength !== row.length * type.BYTES_PER_ELEMENT) {
    throw new TimelineStoreError(`Pixel array ${row.id} came back the wrong size`);
  }
  return new (type as unknown as new (b: ArrayBuffer) => PixelArray)(buffer);
}

/** How much to put through a stream at once: about 10 ms of compressing. */
const CHUNK = 1 << 16;

/**
 * Bytes through a compression or decompression stream, a chunk at a time,
 * letting other work in the worker run between chunks: saves happen behind
 * the steps, and a large image shouldn't hold up the next request.
 */
async function through(bytes: Uint8Array<ArrayBuffer>, stream: CompressionStream | DecompressionStream): Promise<ArrayBuffer> {
  const result = new Response(stream.readable).arrayBuffer();
  const writer = stream.writable.getWriter();
  try {
    for (let at = 0; at < bytes.length; at += CHUNK) {
      await writer.write(bytes.subarray(at, at + CHUNK));
      await nextTask();
    }
    await writer.close();
  } catch {
    // The readable side fails with the reason.
  }
  return result;
}

/** Waits for a new task, so messages waiting in the worker are handled first; unlike setTimeout, with no minimum delay. */
function nextTask(): Promise<void> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });
}
