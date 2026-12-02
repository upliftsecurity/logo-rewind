import type { Contour, Point, Segment } from '../model/types.ts';

/**
 * Numbers in full precision: the shortest text that reads back as the same
 * number, so model → SVG → model is exact. Negative zero keeps its sign.
 */
export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) throw new Error(`Cannot write ${n} to SVG`);
  return Object.is(n, -0) ? '-0' : String(n);
}

const fmtPoint = (p: Point) => `${formatNumber(p.x)} ${formatNumber(p.y)}`;

/** Path data for contours, absolute commands only: M, L, C, A, Z. */
export function formatPathData(contours: Contour[]): string {
  const parts: string[] = [];
  for (const c of contours) {
    parts.push(`M${fmtPoint(c.start)}`);
    for (const s of c.segments) {
      switch (s.kind) {
        case 'line':
          parts.push(`L${fmtPoint(s.to)}`);
          break;
        case 'cubic':
          parts.push(`C${fmtPoint(s.c1)} ${fmtPoint(s.c2)} ${fmtPoint(s.to)}`);
          break;
        case 'arc':
          parts.push(
            `A${formatNumber(s.rx)} ${formatNumber(s.ry)} ${formatNumber(s.rotation)} ${s.largeArc ? 1 : 0} ${s.sweep ? 1 : 0} ${fmtPoint(s.to)}`,
          );
          break;
      }
    }
    if (c.closed) parts.push('Z');
  }
  return parts.join(' ');
}

export class PathDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PathDataError';
  }
}

const NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;
const SEPARATORS = /[\s,]*/y;
const COMMAND = /[MmLlHhVvCcSsQqTtAaZz]/;
const ARGS: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };

/**
 * Parses SVG path data (every command, absolute and relative) into contours
 * of lines, cubics and arcs. H and V become lines, S and T are expanded, and
 * quadratics are raised to the exact equivalent cubics. Per the SVG spec, an
 * arc with a zero radius becomes a line and an arc to its own start point is
 * dropped. Malformed data throws a PathDataError.
 */
export function parsePathData(d: string): Contour[] {
  const contours: Contour[] = [];
  let pos = 0;
  let current: Contour | null = null;
  let at: Point = { x: 0, y: 0 };
  let subpathStart: Point = { x: 0, y: 0 };
  // Reflection points for S and T.
  let lastCubicCtrl: Point | null = null;
  let lastQuadCtrl: Point | null = null;

  const skipSep = () => {
    SEPARATORS.lastIndex = pos;
    SEPARATORS.exec(d);
    pos = SEPARATORS.lastIndex;
  };
  const readNumber = (): number => {
    skipSep();
    NUMBER.lastIndex = pos;
    const m = NUMBER.exec(d);
    if (!m) throw new PathDataError(`Expected a number at character ${pos} of path data`);
    pos = NUMBER.lastIndex;
    return parseFloat(m[0]);
  };
  const readFlag = (): boolean => {
    skipSep();
    const ch = d[pos];
    if (ch !== '0' && ch !== '1') throw new PathDataError(`Expected an arc flag at character ${pos} of path data`);
    pos++;
    return ch === '1';
  };
  const hasNumberNext = (): boolean => {
    skipSep();
    NUMBER.lastIndex = pos;
    return NUMBER.test(d);
  };
  const ensureContour = (): Contour => {
    if (!current) {
      // A drawing command after Z (or at the start) begins a subpath at the current point.
      current = { start: { ...at }, segments: [], closed: false };
      contours.push(current);
      subpathStart = { ...at };
    }
    return current;
  };
  const push = (s: Segment) => {
    ensureContour().segments.push(s);
    at = s.to;
  };

  skipSep();
  let first = true;
  while (pos < d.length) {
    const ch = d[pos]!;
    if (!COMMAND.test(ch)) throw new PathDataError(`Expected a command at character ${pos} of path data`);
    if (first && ch !== 'M' && ch !== 'm') throw new PathDataError('Path data must start with M');
    first = false;
    pos++;
    const lower = ch.toLowerCase();
    const rel = ch === lower;
    let cmd = lower;
    let repeat = false;
    do {
      // Absolute coordinates are taken as written (adding 0 would turn -0 into 0).
      const base = at;
      const X = () => (rel ? readNumber() + base.x : readNumber());
      const Y = () => (rel ? readNumber() + base.y : readNumber());
      const P = (): Point => ({ x: X(), y: Y() });
      let cubicCtrl: Point | null = null;
      let quadCtrl: Point | null = null;
      switch (cmd) {
        case 'm': {
          const p = P();
          current = { start: p, segments: [], closed: false };
          contours.push(current);
          subpathStart = p;
          at = p;
          cmd = 'l'; // Further pairs after M are implicit L (relative after m).
          break;
        }
        case 'l':
          push({ kind: 'line', to: P() });
          break;
        case 'h':
          push({ kind: 'line', to: { x: X(), y: at.y } });
          break;
        case 'v':
          push({ kind: 'line', to: { x: at.x, y: Y() } });
          break;
        case 'c': {
          const c1 = P();
          const c2 = P();
          const to = P();
          push({ kind: 'cubic', c1, c2, to });
          cubicCtrl = c2;
          break;
        }
        case 's': {
          const c1: Point = lastCubicCtrl ? { x: 2 * at.x - lastCubicCtrl.x, y: 2 * at.y - lastCubicCtrl.y } : { ...at };
          const c2 = P();
          const to = P();
          push({ kind: 'cubic', c1, c2, to });
          cubicCtrl = c2;
          break;
        }
        case 'q': {
          const q = P();
          const to = P();
          push(quadToCubic(at, q, to));
          quadCtrl = q;
          break;
        }
        case 't': {
          const q: Point = lastQuadCtrl ? { x: 2 * at.x - lastQuadCtrl.x, y: 2 * at.y - lastQuadCtrl.y } : { ...at };
          const to = P();
          push(quadToCubic(at, q, to));
          quadCtrl = q;
          break;
        }
        case 'a': {
          const rx = Math.abs(readNumber());
          const ry = Math.abs(readNumber());
          const rotation = readNumber();
          const largeArc = readFlag();
          const sweep = readFlag();
          const to = P();
          if (to.x === at.x && to.y === at.y) break;
          if (rx === 0 || ry === 0) push({ kind: 'line', to });
          else push({ kind: 'arc', rx, ry, rotation, largeArc, sweep, to });
          break;
        }
        case 'z':
          if (current) current.closed = true;
          current = null;
          at = { ...subpathStart };
          break;
      }
      lastCubicCtrl = cubicCtrl;
      lastQuadCtrl = quadCtrl;
      repeat = ARGS[cmd]! > 0 && hasNumberNext();
    } while (repeat);
    skipSep();
  }
  return contours;
}

/** The cubic that traces exactly the same curve as a quadratic. */
function quadToCubic(p0: Point, q: Point, to: Point): Segment {
  return {
    kind: 'cubic',
    c1: { x: p0.x + (2 / 3) * (q.x - p0.x), y: p0.y + (2 / 3) * (q.y - p0.y) },
    c2: { x: to.x + (2 / 3) * (q.x - to.x), y: to.y + (2 / 3) * (q.y - to.y) },
    to,
  };
}
