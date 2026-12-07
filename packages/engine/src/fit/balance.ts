// How deep a continuation goes, boundary by boundary (upliftsecurity/logo-rewind#6).
//
// At tab sizes a pixel holds parts of several shapes, and each shape is
// anti-aliased on its own: a pixel a shape covers a share c of is painted
// over what lies under it with opacity c. Where two shapes only meet, the
// pixel ends 1 − (1 − a)(1 − b) covered instead of a + b, and a line of
// background shows. A continuation under the upper shape covers part of the
// upper shape's share as well: too little leaves background, too much shows
// the lower shape's colour through the upper one's anti-aliased edge. Where
// the balance lies depends on what else fills those pixels, so it is found
// for each lower shape under each shape above it: on the label map, the
// pixels their shared boundary passes through, drawn this way at
// BALANCE.SIZES over BALANCE.PLACEMENTS placements across a pixel, with the
// continuation each share in BALANCE.SHARES of the way across; the share
// that leaves them closest to as covered as the shapes are, at the size
// where it is worst.
import { placement } from '../measure/seams.ts';
import { STACK, carriedPixels, type Reach, type RunPoint } from './stack.ts';

export const BALANCE = {
  /** Pixels across the logo's longer side the depth is balanced at: the tab sizes. */
  SIZES: [16, 32],
  /** Placements of the logo across a pixel, from the same sequence the seam measure uses. */
  PLACEMENTS: 16,
  /** The shares of the way across the shapes above that are tried. */
  SHARES: [0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.9, 1],
};

/** A window's pixels from column x0 to x1 and row y0 to y1, each end exclusive. */
interface Part {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * Counts of a window `w` wide's pixels whose value in `values` is `value`, or
 * with `value` 0 any but 0, in its rectangles that lie within `part`, from
 * the prefix sums of that part.
 */
function prefixSums(w: number, values: Uint8Array | Uint16Array, value: number, part: Part): (xa: number, ya: number, xb: number, yb: number) => number {
  const { x0, y0 } = part;
  const pw = part.x1 - x0;
  const ph = part.y1 - y0;
  const S = new Int32Array((pw + 1) * (ph + 1));
  for (let y = 0; y < ph; y++) {
    let row = 0;
    const k0 = (y0 + y) * w + x0;
    const above = y * (pw + 1) + 1;
    const at = above + pw + 1;
    for (let x = 0; x < pw; x++) {
      const v = values[k0 + x]!;
      if (value ? v === value : v !== 0) row++;
      S[at + x] = S[above + x]! + row;
    }
  }
  return (xa, ya, xb, yb) => {
    xa -= x0;
    xb -= x0;
    ya -= y0;
    yb -= y0;
    return S[yb * (pw + 1) + xb]! - S[ya * (pw + 1) + xb]! - S[yb * (pw + 1) + xa]! + S[ya * (pw + 1) + xa]!;
  };
}

/**
 * For the shape `r` reaches from (on the whole map `data`, `w` wide, in a
 * logo whose box is `logo`), the share of the way across each shape above it
 * that balances their shared boundary at tab sizes. `rank` gives each
 * label's place in the painting order. Sets each choice into `r.share` as it
 * goes, so later choices see earlier ones.
 */
export function balanceDepths(r: Reach, runs: { pts: RunPoint[]; straight: boolean }[], data: Uint16Array, w: number, logo: { x0: number; y0: number; x1: number; y1: number }, rank: (label: number) => number): Map<number, number> {
  const chosen = new Map<number, number>();
  const { x0, y0, w: rw, h: rh, kind } = r;
  // The window's labels, row by row.
  const win = new Uint16Array(rw * rh);
  for (let y = 0; y < rh; y++) win.set(data.subarray((y0 + y) * w + x0, (y0 + y) * w + x0 + rw), y * rw);
  const labelAt = (k: number) => win[k]!;
  // Each label's pixels in the window, and the shared boundary's sites with each shape above: pixel edges between the shape and it.
  const labels = new Set<number>();
  const sites = new Map<number, { x: number; y: number }[]>();
  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++) {
      const k = y * rw + x;
      const l = labelAt(k);
      if (l) labels.add(l);
      if (kind[k] !== 1) continue;
      for (const [dx, dy] of [
        [1, 0],
        [0, 1],
        [-1, 0],
        [0, -1],
      ] as const) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= rw || ny >= rh || kind[ny * rw + nx] !== 2) continue;
        const u = labelAt(ny * rw + nx);
        if (!sites.has(u)) sites.set(u, []);
        sites.get(u)!.push({ x: x + 0.5 + dx / 2, y: y + 0.5 + dy / 2 });
      }
    }
  }
  const painted = [...labels].sort((p, q) => rank(p) - rank(q));
  const whole: Part = { x0: 0, y0: 0, x1: rw, y1: rh };
  const counts = painted.map((l) => prefixSums(rw, win, l, whole));
  const any = prefixSums(rw, win, 0, whole);
  const longer = Math.max(logo.x1 - logo.x0, logo.y1 - logo.y0);
  // The largest pixel tried, in label px.
  const widest = longer / Math.min(...BALANCE.SIZES);
  // The logo's box in window pixels.
  const lx0 = logo.x0 - x0;
  const ly0 = logo.y0 - y0;

  /** How much more covered than the shapes the pixels the sites fall in are, averaged over sites and placements. */
  const coverError = (at: { x: number; y: number }[], carried: (xa: number, ya: number, xb: number, yb: number) => number, cell: number): number => {
    let sum = 0;
    for (let n = 1; n <= BALANCE.PLACEMENTS; n++) {
      const [ox, oy] = placement(n);
      const cache = new Map<number, number>();
      for (const s of at) {
        const i = Math.floor((s.x - lx0) / cell + ox);
        const j = Math.floor((s.y - ly0) / cell + oy);
        const key = i * 100003 + j;
        let err = cache.get(key);
        if (err === undefined) {
          // The pixel's label pixels: those whose centres fall in it.
          const xa = Math.max(0, Math.ceil(lx0 + (i - ox) * cell - 0.5));
          const xb = Math.min(rw, Math.ceil(lx0 + (i + 1 - ox) * cell - 0.5));
          const ya = Math.max(0, Math.ceil(ly0 + (j - oy) * cell - 0.5));
          const yb = Math.min(rh, Math.ceil(ly0 + (j + 1 - oy) * cell - 0.5));
          const area = (xb - xa) * (yb - ya);
          // Shape by shape in painting order, each over what lies under it with its own coverage.
          let alpha = 0;
          painted.forEach((l, q) => {
            const c = (counts[q]!(xa, ya, xb, yb) + (l === r.label ? carried(xa, ya, xb, yb) : 0)) / area;
            alpha += Math.min(1, c) * (1 - alpha);
          });
          err = area ? alpha - any(xa, ya, xb, yb) / area : 0;
          cache.set(key, err);
        }
        sum += err;
      }
    }
    return sum / (at.length * BALANCE.PLACEMENTS);
  };

  for (const [upper, at] of [...sites].sort((p, q) => q[1].length - p[1].length)) {
    // The pixels the reach may go into under the shape above.
    const under: number[] = [];
    for (let k = 0; k < rw * rh; k++) if (kind[k] === 2 && win[k] === upper) under.push(k);
    // The part of the window coverError reads: the pixel a site falls in, at any size and placement, lies within one widest pixel of the site.
    let sx0 = Infinity, sy0 = Infinity, sx1 = -Infinity, sy1 = -Infinity;
    for (const s of at) [sx0, sy0, sx1, sy1] = [Math.min(sx0, s.x), Math.min(sy0, s.y), Math.max(sx1, s.x), Math.max(sy1, s.y)];
    const near: Part = { x0: Math.max(0, Math.floor(sx0 - widest - 1.5)), y0: Math.max(0, Math.floor(sy0 - widest - 1.5)), x1: Math.min(rw, Math.ceil(sx1 + widest + 1.5)), y1: Math.min(rh, Math.ceil(sy1 + widest + 1.5)) };
    let best = STACK.DEPTH;
    let bestErr = Infinity;
    for (const f of BALANCE.SHARES) {
      for (const k of under) r.share[k] = f;
      const fill = carriedPixels(r, runs);
      const carried = prefixSums(rw, fill, 1, near);
      const errs = BALANCE.SIZES.map((size) => coverError(at, carried, longer / size));
      const worst = Math.max(...errs.map(Math.abs));
      if (worst < bestErr - 1e-9) {
        bestErr = worst;
        best = f;
      }
    }
    for (const k of under) r.share[k] = best;
    chosen.set(upper, best);
  }
  return chosen;
}
