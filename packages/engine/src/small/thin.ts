// Thin parts and narrow background, decided on drawn tiles of the analysis
// grid (docs/SMALL-SIZES.md, "Thin details" and "Gaps that close").
//
// The analysis grid has `scale` px per target px. A tile is one drawn area of
// it; the pixels of its core are decided there, and its padding holds what
// they depend on. Decided pixels from every tile go into one Collector, keyed
// by their place on the grid, so parts are joined across tiles.
import { components, insideDistances, squaredDistance } from './distance.ts';
import type { CutOut } from './render.ts';

export const THIN = 0;
export const GAP = 1;

/** Analysis px around a pixel searched for the most opaque logo pixel, whose colour it is drawn with. */
const SOLID_REACH = 2;

/** A tile: where it sits on the analysis grid, and the part of it whose pixels it decides. */
export interface Tile {
  /** Grid position of the tile's top-left pixel; the frame's top-left pixel is 0, 0. */
  gx: number;
  gy: number;
  width: number;
  height: number;
  /** The core, in tile px, end exclusive. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** What the thin and gap rules take from a tile. */
export interface TileRules {
  /** One target px, in analysis px. */
  limit: number;
  /** Thick spots (wide spots of background) smaller than this many target px² join the thin parts (gaps) around them. */
  island: number;
  /** How far round a contact, in target px, the logo (background) is looked at for a part at least `body` thick. */
  look: number;
  /** In target px. */
  body: number;
  /** A part narrower than this share of the limit in some piece isn't borderline. */
  borderline: number;
}

/** Decided pixels from every tile, by grid position. */
export class Collector {
  readonly stride: number;
  readonly offset: number;
  /** Thin (logo) and narrow (background) pixels: key → index into the arrays below. */
  readonly index = new Map<number, number>();
  readonly keys: number[] = [];
  readonly kind: number[] = [];
  /** Under the borderline share of the limit: no circle that share of the limit across holds it. */
  readonly clear: boolean[] = [];
  /** Part of a small thick spot (wide spot) joined to the thin parts (gaps) around it. */
  readonly island: boolean[] = [];
  /** Distance to the nearest pixel of the other kind, analysis px (centre to centre); 0 for a joined spot. */
  readonly inside: number[] = [];
  /** Distance to the nearest thick pixel of the same kind along thin pixels, analysis px; Infinity beyond the tile. */
  readonly reach: number[] = [];
  /**
   * The colour the pixel is drawn with, [r, g, b, alpha 0–255]: for a thin
   * pixel the most opaque logo pixel near it; for a narrow pixel, that of the
   * logo pixel nearest it.
   */
  readonly color: Array<[number, number, number, number] | null> = [];
  /** Thick pixels next to a thin pixel of the same kind: key → [kind, whether the logo (background) is at least `body` thick within `look` of it]. */
  readonly contact = new Map<number, [number, boolean]>();

  constructor(
    /** Grid px across the area that can hold pixels, padding included. */
    span: number,
    /** Grid px of padding before the frame's first pixel. */
    offset: number,
  ) {
    this.offset = offset;
    this.stride = span + 2 * offset + 2;
  }

  key(gx: number, gy: number): number {
    return (gy + this.offset + 1) * this.stride + (gx + this.offset + 1);
  }

  x(key: number): number {
    return (key % this.stride) - this.offset - 1;
  }

  y(key: number): number {
    return Math.floor(key / this.stride) - this.offset - 1;
  }
}

/**
 * Pixels of `mask` that a circle `limit` analysis px across, inside the mask,
 * covers: an opening by a disc, from distance transforms. A circle holding n
 * pixels across fits around a pixel n/2 + 1/2 px from the nearest outside
 * pixel; centres between pixels are taken as the nearer pixel's, so widths
 * are known to within about one analysis px.
 */
export function openingByDisc(mask: Uint8Array, inside: Float64Array, w: number, h: number, limit: number): Uint8Array {
  const r0 = (limit + 0.5) / 2;
  const centres = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) centres[i] = mask[i] && inside[i]! >= r0 ? 1 : 0;
  const d2 = squaredDistance(centres, w, h);
  const open = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) open[i] = mask[i] && d2[i]! < r0 * r0 ? 1 : 0;
  return open;
}

/**
 * For each thin (or joined) pixel, how far it is from the nearest thick pixel
 * along a path through thin and joined pixels (steps of 1 across and √2
 * diagonally); Infinity when no such path reaches a thick pixel. A thin bar
 * beside a thick shape across a slit reaches as far as its own length, not
 * the slit's width.
 */
export function reachAlong(thick: Uint8Array, thin: Uint8Array, joined: Uint8Array, w: number, h: number): Float64Array {
  const n = w * h;
  const dist = new Float64Array(n).fill(Infinity);
  // A binary heap of pixel indexes, ordered by distance.
  let heap = new Int32Array(1024);
  let size = 0;
  const push = (i: number) => {
    if (size === heap.length) {
      const grown = new Int32Array(heap.length * 2);
      grown.set(heap);
      heap = grown;
    }
    let k = size++;
    while (k > 0) {
      const parent = (k - 1) >> 1;
      if (dist[heap[parent]!]! <= dist[i]!) break;
      heap[k] = heap[parent]!;
      k = parent;
    }
    heap[k] = i;
  };
  const pop = (): number => {
    const top = heap[0]!;
    const last = heap[--size]!;
    let k = 0;
    for (;;) {
      const l = 2 * k + 1;
      if (l >= size) break;
      const r = l + 1;
      const c = r < size && dist[heap[r]!]! < dist[heap[l]!]! ? r : l;
      if (dist[heap[c]!]! >= dist[last]!) break;
      heap[k] = heap[c]!;
      k = c;
    }
    heap[k] = last;
    return top;
  };
  for (let i = 0; i < n; i++) {
    if (!thick[i]) continue;
    dist[i] = 0;
    // Only thick pixels next to a thin one start a path.
    const x = i % w;
    const y = (i - x) / w;
    if (besideAny(thin, joined, w, h, x, y)) push(i);
  }
  while (size) {
    const i = pop();
    const d = dist[i]!;
    const x = i % w;
    const y = (i - x) / w;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const xx = x + dx;
        const yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const j = yy * w + xx;
        if (!thin[j] && !joined[j]) continue;
        const nd = d + (dx && dy ? Math.SQRT2 : 1);
        if (nd < dist[j]!) {
          dist[j] = nd;
          push(j);
        }
      }
    }
  }
  return dist;
}

/** Whether any of the 8 pixels around (x, y) is set in `a` or `b`. */
function besideAny(a: Uint8Array, b: Uint8Array, w: number, h: number, x: number, y: number): boolean {
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx;
      const yy = y + dy;
      if (xx >= 0 && yy >= 0 && xx < w && yy < h && (a[yy * w + xx] || b[yy * w + xx])) return true;
    }
  }
  return false;
}

/**
 * Decides the core pixels of one drawn tile into `into`. With `keep`, only the
 * thin and narrow pixels it keeps are recorded (the candidates).
 */
export function analyzeTile(cut: CutOut, tile: Tile, rules: TileRules, into: Collector, keep?: (gx: number, gy: number) => boolean): void {
  const { width: w, height: h } = tile;
  const { limit } = rules;
  const n = w * h;
  const logo = new Uint8Array(n);
  const back = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const on = cut.alpha[i]! >= 0.5 ? 1 : 0;
    logo[i] = on;
    back[i] = 1 - on;
  }
  const data = cut.image.data;
  /** The colour of the most opaque logo pixel within SOLID_REACH of pixel i. */
  const solid = (i: number): [number, number, number, number] | null => {
    const x = i % w;
    const y = (i - x) / w;
    let best = -1;
    let bestA = -1;
    for (let dy = -SOLID_REACH; dy <= SOLID_REACH; dy++) {
      for (let dx = -SOLID_REACH; dx <= SOLID_REACH; dx++) {
        const xx = x + dx;
        const yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const j = yy * w + xx;
        if (logo[j] && data[j * 4 + 3]! > bestA) {
          bestA = data[j * 4 + 3]!;
          best = j;
        }
      }
    }
    return best < 0 ? null : [data[best * 4]!, data[best * 4 + 1]!, data[best * 4 + 2]!, data[best * 4 + 3]!];
  };
  const spotPixels = rules.island * limit * limit;
  const empty = new Uint8Array(0);
  // Thin pixels matter in the core and one pixel round it (a core pixel
  // touching one is a contact).
  const nx0 = Math.max(0, tile.x0 - 1);
  const ny0 = Math.max(0, tile.y0 - 1);
  const nx1 = Math.min(w, tile.x1 + 1);
  const ny1 = Math.min(h, tile.y1 + 1);
  for (const kind of [THIN, GAP]) {
    const mask = kind === THIN ? logo : back;
    const inside = insideDistances(mask, w, h);
    const open = openingByDisc(mask, inside, w, h, limit);
    const thin = new Uint8Array(n);
    for (let i = 0; i < n; i++) thin[i] = mask[i] && !open[i] ? 1 : 0;
    let any = false;
    for (let y = ny0; y < ny1 && !any; y++) for (let x = nx0; x < nx1; x++) if (thin[y * w + x]) {
      any = true;
      break;
    }
    if (!any) continue;
    const open9 = openingByDisc(mask, inside, w, h, rules.borderline * limit);
    // Small thick spots among thin parts join them: where thin strokes meet,
    // or a small counter behind a narrow opening. A spot meeting the tile's
    // edge may be larger than the tile shows, so it never joins.
    const spots = components(open, w, h);
    const joins = new Uint8Array(spots.sizes.length);
    for (let i = 0; i < n; i++) {
      const id = spots.labels[i]!;
      if (!id || joins[id] || spots.border[id] || spots.sizes[id]! >= spotPixels) continue;
      const x = i % w;
      if (besideAny(thin, empty, w, h, x, (i - x) / w)) joins[id] = 1;
    }
    const thick = new Uint8Array(n);
    const joined = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      if (!open[i]) continue;
      if (joins[spots.labels[i]!]) joined[i] = 1;
      else thick[i] = 1;
    }
    const reach = reachAlong(thick, thin, joined, w, h);
    // Where a circle at least `body` across fits in the logo (background)
    // with its centre within `look` of the pixel.
    const across = rules.body * limit;
    const bigCentres = new Uint8Array(n);
    for (let i = 0; i < n; i++) bigCentres[i] = mask[i] && 2 * inside[i]! - 1 >= across ? 1 : 0;
    const toBig = squaredDistance(bigCentres, w, h);
    const lookPx = rules.look * limit;
    let nearest: Int32Array | null = null;
    if (kind === GAP) {
      nearest = new Int32Array(n);
      squaredDistance(logo, w, h, nearest);
    }
    for (let y = tile.y0; y < tile.y1; y++) {
      for (let x = tile.x0; x < tile.x1; x++) {
        const i = y * w + x;
        const key = into.key(tile.gx + x, tile.gy + y);
        if (thin[i] || joined[i]) {
          if (into.index.has(key) || (keep && !keep(tile.gx + x, tile.gy + y))) continue;
          into.index.set(key, into.keys.length);
          into.keys.push(key);
          into.kind.push(kind);
          into.clear.push(thin[i] === 1 && !open9[i]);
          into.island.push(joined[i] === 1);
          into.inside.push(thin[i] ? inside[i]! : 0);
          into.reach.push(reach[i]!);
          const from = kind === THIN ? i : nearest![i]!;
          into.color.push(from < 0 ? null : solid(from));
        } else if (thick[i] && besideAny(thin, joined, w, h, x, y)) {
          into.contact.set(key, [kind, toBig[i]! <= lookPx * lookPx]);
        }
      }
    }
  }
}
