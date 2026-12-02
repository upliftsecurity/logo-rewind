// A version as the timeline stores it. Everything in a document except its
// typed arrays is plain data and goes into the version's record. Each typed
// array (the pixels of an image, a label map) is stored apart, once per
// timeline, under an id, and the record names it by that id. Arrays are told
// apart by identity: a step that keeps a layer's pixels passes on the same
// array, so every version that keeps it shares one stored copy.
import type { LogoDocument } from '../model/types.ts';

/** The typed arrays a document may hold. */
export type PixelArray =
  | Int8Array
  | Uint8Array
  | Uint8ClampedArray
  | Int16Array
  | Uint16Array
  | Int32Array
  | Uint32Array
  | Float32Array
  | Float64Array;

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

/** Where a document had a typed array, its record has this: the array's id among the timeline's pixel arrays. */
export interface PixelRef {
  $pixels: string;
}

/** A value in a stored record: plain data, with typed arrays replaced by references. */
export type StoredValue = null | undefined | boolean | number | string | PixelRef | StoredValue[] | { [key: string]: StoredValue };

/** A document as stored: its plain data, with references to its pixel arrays. */
export type StoredDocument = { [key: string]: StoredValue };

/** One pixel array and its id. */
export interface StoredPixels {
  id: string;
  data: PixelArray;
}

function isPixelArray(v: unknown): v is PixelArray {
  return ARRAY_TYPES.some((T) => v instanceof T);
}

function isPlainObject(v: object): v is Record<string, unknown> {
  const proto = Object.getPrototypeOf(v) as unknown;
  return proto === Object.prototype || proto === null;
}

function isRef(v: unknown): v is PixelRef {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).length === 1 && typeof (v as PixelRef).$pixels === 'string';
}

/**
 * Gives each pixel array an id, and remembers the arrays it has seen: those
 * it split off a document, and those loaded from the store, so a version
 * made after a reload still shares the arrays it keeps.
 */
export class PixelIds {
  private readonly ids = new WeakMap<PixelArray, string>();
  private readonly arrays = new Map<string, WeakRef<PixelArray>>();
  private readonly newId: () => string;

  constructor(newId: () => string) {
    this.newId = newId;
  }

  /**
   * Splits a document into its record and its pixel arrays. `pixelIds` names
   * every array the record refers to; `added` holds the arrays seen here for
   * the first time, which the store doesn't have yet. Throws for a value a
   * record can't hold: anything other than plain objects, arrays, strings,
   * numbers, booleans, null, undefined and typed arrays. New arrays are
   * remembered only once the whole document has split, so a document that
   * can't be stored leaves no ids behind for arrays the store never got.
   */
  split(doc: LogoDocument): { record: StoredDocument; pixelIds: string[]; added: StoredPixels[] } {
    const used = new Set<string>();
    const fresh = new Map<PixelArray, string>();
    const walk = (v: unknown, path: string): StoredValue => {
      if (v === null || v === undefined || typeof v === 'boolean' || typeof v === 'number' || typeof v === 'string') return v;
      if (typeof v !== 'object') throw new Error(`A document can't be stored with a ${typeof v} at ${path}`);
      if (isPixelArray(v)) {
        let id = this.ids.get(v) ?? fresh.get(v);
        if (id === undefined) {
          id = this.newId();
          fresh.set(v, id);
        }
        used.add(id);
        return { $pixels: id };
      }
      if (Array.isArray(v)) return v.map((x, i) => walk(x, `${path}[${i}]`));
      if (!isPlainObject(v)) throw new Error(`A document can't be stored with a ${v.constructor?.name ?? 'non-plain object'} at ${path}`);
      if ('$pixels' in v) throw new Error(`A document can't be stored with a "$pixels" key at ${path}`);
      const out: { [key: string]: StoredValue } = {};
      for (const [k, x] of Object.entries(v)) out[k] = walk(x, `${path}.${k}`);
      return out;
    };
    const record = walk(doc, 'document') as StoredDocument;
    const added = [...fresh].map(([data, id]) => {
      this.remember(id, data);
      return { id, data };
    });
    return { record, pixelIds: [...used], added };
  }

  /** Remembers an array under its id: one this split, or one loaded from the store. */
  remember(id: string, array: PixelArray): void {
    this.ids.set(array, id);
    this.arrays.set(id, new WeakRef(array));
  }

  /** The array with this id, if it is still in memory. */
  get(id: string): PixelArray | undefined {
    const array = this.arrays.get(id)?.deref();
    if (!array) this.arrays.delete(id);
    return array;
  }

  /**
   * Puts a document back together from its record, with each pixel array
   * from `arrays`. Throws if one isn't there. The caller holds the arrays,
   * since one this has seen can be collected once nothing else holds it.
   */
  join(record: StoredDocument, arrays: ReadonlyMap<string, PixelArray>): LogoDocument {
    const walk = (v: StoredValue): unknown => {
      if (v === null || typeof v !== 'object') return v;
      if (Array.isArray(v)) return v.map(walk);
      if (isRef(v)) {
        const array = arrays.get(v.$pixels);
        if (!array) throw new Error(`Pixel array ${v.$pixels} is missing`);
        return array;
      }
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) out[k] = walk(x);
      return out;
    };
    return walk(record) as LogoDocument;
  }
}
