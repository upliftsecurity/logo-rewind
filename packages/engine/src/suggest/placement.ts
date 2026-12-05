// Placement (upliftsecurity/logo-rewind#7): a mark centred on a line of
// lettering, and missing gaps: where a shape passes in front of another with
// a gap on one side and none on the other, and with gaps on both sides where
// it crosses elsewhere, a gap cut on the other side as wide as the one
// opposite (the orbit at the K's stem).
import type { Constraint, Point } from '../model/types.ts';
import type { BrokenCircle } from './round.ts';
import type { FoundBand } from './sizes.ts';
import { cap, count, px, shapeWords, shapesOf, toLogo, uniq, type FitView, type Found, type FoundPiece } from './view.ts';

export const PLACE = {
  /** A mark whose centre lies within this share of the logo's longer side of a line of lettering's centre line is suggested centred on it. */
  CENTRED: 0.04,
  /** A round shape whose centre lies within this share of the size of the shape round it of that shape's middle, either way, is suggested centred in it. */
  CENTRED_IN: 0.03,
  /** Shapes smaller than this many logo px² aren't part of a mark. */
  MIN_AREA: 400,
  /** How far past the shape in front a gap opposite is looked for, in widths of the gap there is. */
  OPPOSITE: 3,
};

/** Each label's box on the fit's map, in logo coordinates. */
function boxes(view: FitView): Map<number, { x0: number; y0: number; x1: number; y1: number; area: number }> {
  const out = new Map<number, { x0: number; y0: number; x1: number; y1: number; area: number }>();
  const { data, w, h } = view;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const l = data[y * w + x]!;
      if (!l) continue;
      const b = out.get(l);
      if (b) [b.x0, b.y0, b.x1, b.y1, b.area] = [Math.min(b.x0, x), Math.min(b.y0, y), Math.max(b.x1, x + 1), Math.max(b.y1, y + 1), b.area + 1];
      else out.set(l, { x0: x, y0: y, x1: x + 1, y1: y + 1, area: 1 });
    }
  }
  for (const [l, b] of out) {
    const a = toLogo(view.m, { x: b.x0, y: b.y0 });
    const c = toLogo(view.m, { x: b.x1, y: b.y1 });
    out.set(l, { x0: a.x, y0: a.y, x1: c.x, y1: c.y, area: b.area * view.scale * view.scale });
  }
  return out;
}

/**
 * The logo's mark centred on its line of lettering: its shapes moved, as
 * they are, across it (sideways over or under it, up or down beside it) until
 * their centre lies on its centre line, where it lies within CENTRED of it. The
 * mark's centre is a round shape's (`round`, the eye's iris) or a broken
 * circle's (`circles`, the orbit's circle, made circles with it as making it arcs does), the
 * nearest that line, where one lies within CENTRED of it; else the middle of
 * its box. Lettering doesn't move.
 */
export function findCentring(view: FitView, round: ReadonlyMap<number, { c: Point; piece: FoundPiece }>, circles: readonly BrokenCircle[]): Found[] {
  const box = boxes(view);
  const letters = [...box.keys()].filter((l) => view.lettering.has(l));
  const mark = [...box.keys()].filter((l) => !view.lettering.has(l) && box.get(l)!.area >= PLACE.MIN_AREA).sort((a, b) => a - b);
  if (!letters.length || !mark.length) return [];
  const union = (ls: number[]) => ls.map((l) => box.get(l)!).reduce((a, b) => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1), area: a.area + b.area }));
  const L = union(letters);
  const M = union(mark);
  // Over or under the lettering, centred sideways; beside it, up or down.
  const overlapX = Math.min(L.x1, M.x1) - Math.max(L.x0, M.x0);
  const overlapY = Math.min(L.y1, M.y1) - Math.max(L.y0, M.y0);
  const axis: 'vertical' | 'horizontal' = overlapX / Math.min(L.x1 - L.x0, M.x1 - M.x0) >= overlapY / Math.min(L.y1 - L.y0, M.y1 - M.y0) ? 'vertical' : 'horizontal';
  const along = (p: Point) => (axis === 'vertical' ? p.x : p.y);
  const line = axis === 'vertical' ? (L.x0 + L.x1) / 2 : (L.y0 + L.y1) / 2;
  const size = Math.max(...[...box.values()].map((b) => b.x1)) - Math.min(...[...box.values()].map((b) => b.x0));
  const refs: { at: Point; what: string; pieces?: FoundPiece[]; circle?: BrokenCircle }[] = [{ at: { x: (M.x0 + M.x1) / 2, y: (M.y0 + M.y1) / 2 }, what: 'the middle of its box' }];
  for (const [l, r] of round) if (mark.includes(l)) refs.push({ at: r.c, what: `${shapeWords([l])}'s centre`, pieces: [r.piece] });
  // A broken circle's centre as making it a circle sets it (with the other side of its band, where it is one's side).
  for (const c of circles) if (c.pieces.some((p) => shapesOf(p).some((l) => mark.includes(l)))) refs.push({ at: { x: c.C.cx, y: c.C.cy }, what: `the centre of ${c.banded ? 'two circles' : 'a circle'} ${shapeWords(c.shapes)}'s curves lie within ${px(c.off)} of`, pieces: [c.pieces[0]!], circle: c });
  // A round shape's or circle's centre where one lies near the line, the nearest; else the box's.
  const reach = PLACE.CENTRED * Math.max(size, M.x1 - M.x0, M.y1 - M.y0);
  const near = refs.map((r) => ({ ...r, off: Math.abs(along(r.at) - line) })).filter((r) => r.off <= reach);
  const best = [...near.filter((r) => r.pieces), ...near].sort((a, b) => (a.pieces ? 0 : 1) - (b.pieces ? 0 : 1) || a.off - b.off)[0];
  if (!best || best.off <= 1e-3) return [];
  const constraints: Constraint[] = [
    ...(best.circle?.constraints ?? []),
    { kind: 'centred', axis, shapes: mark, onto: letters.sort((a, b) => a - b), ...(best.pieces ? { pieces: best.pieces.map((p) => p.ref) } : {}) },
  ];
  const where = axis === 'vertical' ? (M.y1 <= L.y0 ? 'over' : M.y0 >= L.y1 ? 'under' : 'on') : 'beside';
  return [
    {
      key: `centred-${mark.join('-')}`,
      kind: 'placement',
      constraints,
      shapes: uniq([...mark, ...(best.circle?.shapes ?? [])]),
      off: Math.max(best.off, best.circle?.off ?? 0),
      description: `${cap(shapeWords(mark))} ${mark.length === 1 ? 'sits' : 'sit'} ${px(best.off)} off centre ${where} the lettering${best.pieces ? `, judged by ${best.what}` : ''}: ${best.circle ? `make the curves arcs of ${best.circle.banded ? 'them, the band keeping its width,' : 'it,'} and centre the shapes` : `centre ${mark.length === 1 ? 'it' : 'them'}`} ${where} the lettering?`,
      label: `Centred ${shapeWords(mark)} ${where} the lettering`,
    },
  ];
}

/**
 * A round shape (`round`, such as the eye's iris) centred in the shape round
 * it: moved, as it is, until its centre lies on the middle of that shape's
 * outlines, across and up and down, where it lies within CENTRED_IN of it.
 * The shape round it is the smallest whose box holds it; lettering is never
 * one.
 */
export function findCentredIn(view: FitView, round: ReadonlyMap<number, { c: Point; piece: FoundPiece }>): Found[] {
  const box = boxes(view);
  const out: Found[] = [];
  for (const [l, r] of round) {
    const b = box.get(l);
    if (!b || view.lettering.has(l)) continue;
    const around = [...box.entries()]
      .filter(([o, a]) => o !== l && !view.lettering.has(o) && a.x0 <= b.x0 && a.y0 <= b.y0 && a.x1 >= b.x1 && a.y1 >= b.y1)
      .sort((x, y) => (x[1].x1 - x[1].x0) * (x[1].y1 - x[1].y0) - (y[1].x1 - y[1].x0) * (y[1].y1 - y[1].y0))[0];
    if (!around) continue;
    const [o, a] = around;
    const middle = { x: (a.x0 + a.x1) / 2, y: (a.y0 + a.y1) / 2 };
    const size = Math.max(a.x1 - a.x0, a.y1 - a.y0);
    const off = { vertical: Math.abs(r.c.x - middle.x), horizontal: Math.abs(r.c.y - middle.y) };
    if (Math.max(off.vertical, off.horizontal) > PLACE.CENTRED_IN * size) continue;
    const axes = (['vertical', 'horizontal'] as const).filter((ax) => off[ax] > 1e-3);
    if (!axes.length) continue;
    const far = Math.hypot(r.c.x - middle.x, r.c.y - middle.y);
    out.push({
      key: `centred-in-${l}-${o}`,
      kind: 'placement',
      constraints: axes.map((axis) => ({ kind: 'centred' as const, axis, shapes: [l], onto: [o], pieces: [r.piece.ref] })),
      shapes: [l],
      off: far,
      description: `${cap(shapeWords([l]))} sits ${px(far)} off the middle of ${shapeWords([o])}: centre it in ${shapeWords([o])}?`,
      label: `Centred ${shapeWords([l])} in ${shapeWords([o])}`,
    });
  }
  return out;
}

/**
 * Missing gaps (see the top of this file): each gap between two shapes that
 * touch, the one in front with the shape behind against it across its own
 * width, where it crosses the shape behind elsewhere with a gap on both sides.
 * Named by the gap there is: its edge on the shape behind, then on the one in
 * front, as solving names it.
 */
export function findMissingGaps(view: FitView, bands: readonly FoundBand[]): Found[] {
  const { data, w, h } = view;
  const at = (p: Point) => (p.x < 0 || p.y < 0 || p.x >= w || p.y >= h ? -1 : data[Math.floor(p.y) * w + Math.floor(p.x)]!);
  const above = (a: number, b: number) => (view.order.get(a) ?? -1) > (view.order.get(b) ?? -1);
  // Gaps between two shapes, each with what lies across the shape in front from it.
  const crossings = bands.flatMap((b) => {
    const [x, y] = [shapesOf(b.a), shapesOf(b.b)];
    if (b.across !== 0 || x.length !== 1 || y.length !== 1 || x[0] === y[0]) return [];
    const [front, behind] = above(x[0]!, y[0]!) ? [x[0]!, y[0]!] : [y[0]!, x[0]!];
    // From the front shape's edge, on across it: what comes after it.
    const [start, dir] = x[0] === front ? [b.from, { x: -b.dir.x, y: -b.dir.y }] : [{ x: b.from.x + (b.dir.x * b.width) / view.scale, y: b.from.y + (b.dir.y * b.width) / view.scale }, b.dir];
    let t = 0.5;
    while (t < 400 && at({ x: start.x + dir.x * t, y: start.y + dir.y * t }) === front) t += 0.5;
    const next = at({ x: start.x + dir.x * t, y: start.y + dir.y * t });
    let opposite: 'touch' | 'gap' | 'none' = next === behind ? 'touch' : 'none';
    if (next === 0) {
      const far = t + (PLACE.OPPOSITE * b.width) / view.scale;
      while (t < far && at({ x: start.x + dir.x * t, y: start.y + dir.y * t }) === 0) t += 0.5;
      if (at({ x: start.x + dir.x * t, y: start.y + dir.y * t }) === behind) opposite = 'gap';
    }
    // Each edge named where the two face each other.
    const ref = (piece: FoundPiece, p: Point) => ({ labels: piece.ref.labels, at: toLogo(view.m, p) });
    const [edgeBehind, edgeFront] = x[0] === behind ? [ref(b.a, b.from), ref(b.b, b.to)] : [ref(b.b, b.to), ref(b.a, b.from)];
    return [{ b, front, behind, opposite, edgeBehind, edgeFront }];
  });
  const out: Found[] = [];
  for (const c of crossings) {
    if (c.opposite !== 'touch' || !crossings.some((d) => d.front === c.front && d.behind === c.behind && d.opposite === 'gap')) continue;
    const shapes = uniq([c.front, c.behind]);
    out.push({
      key: `missing-gap-${c.front}-${c.behind}-${Math.round(c.edgeFront.at.x)}_${Math.round(c.edgeFront.at.y)}`,
      kind: 'missing-gap',
      constraints: [{ kind: 'missing-gap', front: c.front, behind: c.behind, pieces: [c.edgeBehind, c.edgeFront] }],
      shapes,
      off: c.b.width,
      description: `${cap(shapeWords([c.front]))} passes in front of ${shapeWords([c.behind])} with a ${px(c.b.width)} gap on one side and none on the other, where it has a gap on both sides elsewhere: cut a gap as wide on the other side?`,
      label: `Cut a gap where ${shapeWords([c.front])} crosses ${shapeWords([c.behind])}`,
    });
  }
  return out;
}
