// Lines (upliftsecurity/logo-rewind#7): lines nearly horizontal, vertical
// or at 45° made so, and lines nearly in line made one.
import type { Constraint, LineAngle, Point } from '../model/types.ts';
import { FIND, cap, count, px, shapeWords, shapesOf, toLogo, uniq, type FitView, type Found, type FoundPiece } from './view.ts';


/** Each line of the fit once, a feature's over all its pieces: its pieces, direction (degrees in [0, 180)), and length. */
interface FoundLine {
  pieces: FoundPiece[];
  angle: number;
  length: number;
  /** A point on it and its direction, logo coordinates. */
  at: Point;
  dir: Point;
  /** The stretches of it its pieces draw, each from the foot of its first sample to its last's. */
  segs: [Point, Point][];
}

function linesOf(view: FitView): FoundLine[] {
  const byLine = new Map<string, FoundPiece[]>();
  for (const p of view.pieces) {
    if (!p.piece.line) continue;
    const k = p.piece.kind === 'feature' ? `f${p.piece.feature}` : p.piece.run !== undefined && p.piece.run >= 0 ? `r${p.piece.run}` : `p${p.c}:${p.i}`;
    byLine.set(k, [...(byLine.get(k) ?? []), p]);
  }
  const out: FoundLine[] = [];
  for (const ps of byLine.values()) {
    const L = ps[0]!.piece.line!;
    const m = view.m;
    const d = { x: m[0] * L.dx + m[2] * L.dy, y: m[1] * L.dx + m[3] * L.dy };
    const len = Math.hypot(d.x, d.y);
    const dir = { x: d.x / len, y: d.y / len };
    const angle = (((Math.atan2(dir.y, dir.x) * 180) / Math.PI) % 180 + 180) % 180;
    const at = toLogo(m, { x: L.cx, y: L.cy });
    // Its pieces' stretches of the line: from the first sample's foot to the last's.
    const segs = ps.map((p) => [p.pts[0]!, p.pts[p.pts.length - 1]!].map((q) => {
      const t = (q.x - at.x) * dir.x + (q.y - at.y) * dir.y;
      return { x: at.x + dir.x * t, y: at.y + dir.y * t };
    }) as [Point, Point]);
    out.push({ pieces: ps, angle, length: ps.reduce((n, p) => n + p.length, 0), at, dir, segs });
  }
  return out;
}

/** How far a line's ends lie off running at `angle` degrees: its length times the sine of the difference. */
function offDirection(l: FoundLine, angle: number): number {
  const a = (angle * Math.PI) / 180;
  return l.length * Math.abs(l.dir.x * Math.sin(a) - l.dir.y * Math.cos(a));
}

/** Each direction lines are made to run in: what they run within so many degrees of, and what they are made. */
const DIRECTIONS: { name: string; of: string; made: string; angles: readonly LineAngle[] }[] = [
  { name: 'horizontal', of: 'horizontal', made: 'horizontal', angles: [0] },
  { name: 'vertical', of: 'vertical', made: 'vertical', angles: [90] },
  { name: '45', of: '45°', made: 'run at 45°', angles: [45, 135] },
];

/** A line's longest piece, which names it. */
const refOf = (l: FoundLine) => l.pieces.reduce((a, b) => (b.length > a.length ? b : a)).ref;

/**
 * How far a group of lines' stretches lie at most off the one line that best
 * fits them all, along their length: the most an end moves to hold them as one.
 */
function offOneLine(ls: FoundLine[]): number {
  // The stretches, as points every logo px or so.
  const pts: Point[] = [];
  for (const l of ls) {
    for (const [a, b] of l.segs) {
      const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y)));
      for (let k = 0; k <= n; k++) pts.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
    }
  }
  let cx = 0, cy = 0;
  for (const p of pts) (cx += p.x), (cy += p.y);
  cx /= pts.length;
  cy /= pts.length;
  let sxx = 0, sxy = 0, syy = 0;
  for (const p of pts) (sxx += (p.x - cx) ** 2), (sxy += (p.x - cx) * (p.y - cy)), (syy += (p.y - cy) ** 2);
  const a = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const n = { x: -Math.sin(a), y: Math.cos(a) };
  return Math.max(...ls.flatMap((l) => l.segs.flat()).map((p) => Math.abs((p.x - cx) * n.x + (p.y - cy) * n.y)));
}

/** Degrees between two directions, in [0, 90]. */
const angleApart = (a: number, b: number) => Math.min(Math.abs(a - b), 180 - Math.abs(a - b));

/**
 * Lines that lie nearly in line: groups of lines of different runs, every two
 * within ONE_LINE_ANGLE in direction and all their stretches within
 * ONE_LINE_NEAR of one line, each of them MIN_LINE long. The groups
 * are joined the nearest first, each join only where the whole group still
 * lies within that, so a long chain of near misses isn't one line.
 */
function inLine(lines: FoundLine[]): FoundLine[][] {
  let groups = lines.map((l) => [l]);
  const fits = (g: FoundLine[]) => g.every((l) => l.length >= FIND.MIN_LINE) && g.every((a) => g.every((b) => angleApart(a.angle, b.angle) <= FIND.ONE_LINE_ANGLE));
  for (;;) {
    let best: { i: number; j: number; off: number } | null = null;
    for (let i = 0; i < groups.length; i++) {
      for (let j = i + 1; j < groups.length; j++) {
        const g = [...groups[i]!, ...groups[j]!];
        if (!fits(g)) continue;
        const off = offOneLine(g);
        if (off <= FIND.ONE_LINE_NEAR && (!best || off < best.off)) best = { i, j, off };
      }
    }
    if (!best) return groups;
    const joined = [...groups[best.i]!, ...groups[best.j]!];
    groups = [...groups.filter((_, k) => k !== best!.i && k !== best!.j), joined];
  }
}

/**
 * Lines nearly horizontal, vertical or at 45° made so, one suggestion for
 * each, the lines among them that lie nearly in line made one line too; and
 * lines at other angles that lie nearly in line made one line, each group.
 */
export function findLines(view: FitView): Found[] {
  const groups = inLine(linesOf(view));
  const out: Found[] = [];
  const taken = new Set<FoundLine[]>();
  // How far a group's ends lie off one line through them: none for a line alone.
  const lineOff = (g: FoundLine[]) => (g.length > 1 ? offOneLine(g) : 0);
  for (const { of, made, angles } of DIRECTIONS) {
    const near: { g: FoundLine[]; angle: LineAngle; dev: number; off: number }[] = [];
    for (const g of groups) {
      if (!g.some((l) => l.length >= FIND.MIN_LINE)) continue;
      const longest = g.reduce((a, b) => (b.length > a.length ? b : a));
      for (const a of angles) {
        const dev = angleApart(longest.angle, a);
        if (dev > FIND.DIRECTION) continue;
        const off = Math.max(lineOff(g), ...g.map((l) => offDirection(l, a)));
        if (off > FIND.HOLDS) near.push({ g, angle: a, dev, off });
        taken.add(g);
      }
    }
    if (!near.length) continue;
    const constraints: Constraint[] = angles
      .map((a) => near.filter((n) => n.angle === a))
      .filter((ns) => ns.length)
      .map((ns) => ({ kind: 'direction', angle: ns[0]!.angle, pieces: ns.flatMap((n) => n.g.map(refOf)) }));
    for (const n of near) if (n.g.length > 1) constraints.push({ kind: 'line', pieces: n.g.map(refOf) });
    const shapes = uniq(near.flatMap((n) => n.g.flatMap((l) => l.pieces.flatMap(shapesOf))));
    const lines = near.reduce((k, n) => k + n.g.length, 0);
    const dev = Math.max(...near.map((n) => n.dev));
    const joined = near.filter((n) => n.g.length > 1);
    const inLineCount = joined.reduce((k, n) => k + n.g.length, 0);
    const words = lines === 1 ? 'an edge' : count(lines, 'edge');
    const them = lines === 1 ? 'it' : 'them';
    // Which of them lie in line, and what accepting makes of them.
    const all = inLineCount === lines;
    const groupsOf = joined.length === 1 ? '' : ` in ${joined.length} groups`;
    const inLine = !joined.length ? '' : all ? `,${groupsOf} nearly in line` : `, ${inLineCount} of them${groupsOf} nearly in line`;
    const joining = !joined.length ? '' : joined.length > 1 ? `, ${all ? '' : 'and '}each group one straight line` : all ? ' and one straight line' : `, and those ${inLineCount} one straight line`;
    const within = dev < 0.05 ? `less than 0.1° off ${of}` : `within ${dev.toFixed(1)}° of ${of}`;
    out.push({
      key: `direction-${angles.join('-')}`,
      kind: 'lines',
      constraints,
      shapes,
      off: Math.max(...near.map((n) => n.off)),
      description: `${cap(words)} of ${shapeWords(shapes)} ${lines === 1 ? 'runs' : 'run'} ${within}${inLine}: make ${them} ${made}${joining}?`,
      label: `Made ${words} ${made}`,
    });
  }
  for (const g of groups) {
    if (g.length < 2 || taken.has(g)) continue;
    const off = lineOff(g);
    if (off <= FIND.HOLDS) continue;
    const shapes = uniq(g.flatMap((l) => l.pieces.flatMap(shapesOf)));
    const refs = g.map(refOf);
    out.push({
      key: `line-${refs.map((r) => `${Math.round(r.at.x)},${Math.round(r.at.y)}`).join('-')}`,
      kind: 'lines',
      constraints: [{ kind: 'line', pieces: refs }],
      shapes,
      off,
      description: `${cap(count(g.length, 'straight edge'))} of ${shapeWords(shapes)} lie in line, to within ${px(off)}: make them one straight line?`,
      label: `Made ${count(g.length, 'edge')} one straight line`,
    });
  }
  return out;
}

