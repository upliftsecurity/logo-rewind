// Centring (upliftsecurity/logo-rewind#7): shapes moved, as they are, to be
// centred on others. After the rest of solving, each centred constraint's
// shapes move together across its axis until their centre lies on the centre
// line of the shapes they are centred on: the middle of the box of those
// shapes' outlines, lettering included (which never moves). Their own centre
// is the middle of their outlines' box, or the one centre of the arcs and
// circles the constraint names. Only the drawing moves: each boundary of a
// moved shape is drawn where solving drew it, shifted, so every other
// constraint holds as it did. Shapes that touch move together, and nothing
// moved may come to touch what stays (fit.ts's solvedMap says so).
import { applyToPoint, invert } from '../model/matrix.ts';
import { arcToCenter } from '../model/geometry.ts';
import { shapeBounds } from '../export/frame.ts';
import type { CentredConstraint, Geometry, Matrix, Point, Segment } from '../model/types.ts';
import { dist } from './curves.ts';
import type { ChainDrawing } from './draw.ts';
import type { BoundaryGraph } from './graph.ts';
import { SolveError, type SolveInput } from './solve.ts';
import { Polyline, followDrawing } from './widths.ts';

export const CENTRED = {
  /** Label px: arcs a centring names share one centre within this. */
  ONE_CENTRE: 1e-6,
  /** Label px: a stretch solving reports (a width's, or a symmetry's own fit) lies on a moved boundary within this. */
  ON: 0.05,
};

/** What centring did: the drawings with the moved boundaries shifted, how far each shape moved (by label), and how far a stretch lying on one of them was moved (none for the rest). */
export interface Centring {
  drawn: ChainDrawing[];
  moved: Map<number, Point>;
  shiftOf(pts: readonly Point[]): Point | null;
}

const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

/** A drawing moved by d. */
export function shiftDrawing(dr: ChainDrawing, d: Point): ChainDrawing {
  const p = (q: Point) => ({ x: q.x + d.x, y: q.y + d.y });
  const seg = (s: Segment): Segment => (s.kind === 'cubic' ? { ...s, c1: p(s.c1), c2: p(s.c2), to: p(s.to) } : { ...s, to: p(s.to) });
  return { start: p(dr.start), segs: dr.segs.map((x) => ({ ...x, seg: seg(x.seg) })) };
}

/**
 * The drawings with each centred constraint's shapes moved onto their centre
 * line (see the top of this file), in label pixels; `m` places them in logo
 * coordinates, where the constraints' pieces are named.
 */
export function centreShapes(g: BoundaryGraph, drawn: ChainDrawing[], m: Matrix, input: SolveInput, outline: (label: number, moving: boolean) => Geometry): Centring {
  const cons = input.constraints.filter((c): c is CentredConstraint => c.kind === 'centred');
  if (!cons.length) return { drawn, moved: new Map(), shiftOf: () => null };
  const name = input.name ?? ((l: number) => (l ? `shape ${l}` : 'the background'));
  const has = (l: number) => g.outlines.has(l);
  for (const c of cons) {
    if (!c.shapes.length || !c.onto.length) throw new SolveError('Centring moves some shapes onto the centre line of others.');
    for (const l of [...c.shapes, ...c.onto]) if (!has(l)) throw new SolveError(`The outline has changed: there is no ${name(l)}.`);
    const fixed = c.shapes.find((l) => input.fixedLabels?.has(l));
    if (fixed !== undefined) throw new SolveError(`${cap(name(fixed))} is lettering, which suggestions leave as it is.`);
    const both = c.shapes.find((l) => c.onto.includes(l));
    if (both !== undefined) throw new SolveError(`${cap(name(both))} can’t be centred on itself.`);
    const moved = new Set(c.shapes);
    // Shapes that touch move together.
    for (const ch of g.chains) {
      const [a, b] = [ch.left, ch.right];
      if (moved.has(a) !== moved.has(b) && a && b) {
        const [mv, st] = moved.has(a) ? [a, b] : [b, a];
        throw new SolveError(`${cap(name(mv))} touches ${name(st)}: shapes that touch are centred together.`);
      }
    }
  }
  // Along one axis, no shape is moved twice, or moved by one centring and centred on by another, but where one centring
  // lies inside another: its shapes and those it centres them on all move with the other's (the eye's iris centred in the
  // eye, and the mark with them centred on the lettering). The inner ones are done first.
  const inside = (a: CentredConstraint, b: CentredConstraint) => a.axis === b.axis && [...a.shapes, ...a.onto].every((l) => b.shapes.includes(l));
  for (const a of cons) {
    for (const b of cons) {
      if (a === b || a.axis !== b.axis || inside(a, b) || inside(b, a)) continue;
      if (a.shapes.some((l) => b.shapes.includes(l) || b.onto.includes(l))) throw new SolveError('These shapes can’t be centred two ways at once along one line.');
    }
  }
  const order = [...cons].sort((a, b) => cons.filter((x) => inside(x, a)).length - cons.filter((x) => inside(x, b)).length);
  // The middle of the box of shapes' outlines as the document draws them (`outline`, its rotation applied), in label pixels, before anything moves.
  // How far each moved label goes, and each chain with it.
  const byLabel = new Map<number, Point>();
  const boxOf = (labels: number[], moving: boolean) => {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const l of labels) {
      const b = shapeBounds(outline(l, moving));
      if (!b) continue;
      // Where a centring inside this one moved it already.
      const d = byLabel.get(l) ?? { x: 0, y: 0 };
      [x0, y0, x1, y1] = [Math.min(x0, b.x + d.x), Math.min(y0, b.y + d.y), Math.max(x1, b.x + b.width + d.x), Math.max(y1, b.y + b.height + d.y)];
    }
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  };
  const toMap = invert(m);
  const centreOf = (c: CentredConstraint): Point => {
    if (!c.pieces?.length) return boxOf(c.shapes, true);
    const centres = c.pieces.map((ref) => {
      if (!ref.labels.some((l) => c.shapes.includes(l))) throw new SolveError('A centring’s arcs lie on the shapes it moves.');
      const at = applyToPoint(toMap, ref.at);
      // The drawn arc nearest the point, on the boundary between its two regions.
      let best: { c: Point; d: number } | null = null;
      g.chains.forEach((ch, k) => {
        if (!((ch.left === ref.labels[0] && ch.right === ref.labels[1]) || (ch.left === ref.labels[1] && ch.right === ref.labels[0]))) return;
        let from = drawn[k]!.start;
        for (const { seg } of drawn[k]!.segs) {
          if (seg.kind === 'arc') {
            const a = arcToCenter(from, seg);
            if (a) {
              const d = Math.min(...followDrawing({ start: from, segs: [{ seg, line: -1 }] }, 0.5).map((p) => dist(p, at)));
              if (!best || d < best.d) best = { c: { x: a.cx, y: a.cy }, d };
            }
          }
          from = seg.to;
        }
      });
      if (!best) throw new SolveError('Shapes can be centred on the centre of an arc or a circle, and this is drawn as neither.');
      return (best as { c: Point }).c;
    });
    if (centres.some((p) => dist(p, centres[0]!) > CENTRED.ONE_CENTRE)) throw new SolveError('These arcs don’t have one centre to centre the shapes on: give them one centre first.');
    // Where a centring inside this one moved the arcs' shape already.
    const d = byLabel.get(c.pieces.flatMap((r) => r.labels).find((l) => c.shapes.includes(l))!) ?? { x: 0, y: 0 };
    return { x: centres[0]!.x + d.x, y: centres[0]!.y + d.y };
  };
  for (const c of order) {
    const own = centreOf(c);
    const onto = boxOf(c.onto, false);
    const d = c.axis === 'vertical' ? { x: onto.x - own.x, y: 0 } : { x: 0, y: onto.y - own.y };
    for (const l of c.shapes) {
      const had = byLabel.get(l) ?? { x: 0, y: 0 };
      byLabel.set(l, { x: had.x + d.x, y: had.y + d.y });
    }
  }
  const byChain = new Map<number, Point>();
  g.chains.forEach((ch, k) => {
    const d = byLabel.get(ch.left) ?? byLabel.get(ch.right);
    if (d) byChain.set(k, d);
  });
  const lines = [...byChain.keys()].map((k) => ({ d: byChain.get(k)!, line: new Polyline(followDrawing(drawn[k]!, 0.5)) }));
  return {
    drawn: drawn.map((dr, k) => (byChain.has(k) ? shiftDrawing(dr, byChain.get(k)!) : dr)),
    moved: byLabel,
    shiftOf: (pts) => {
      if (!pts.length) return null;
      const p = pts[pts.length >> 1]!;
      for (const { d, line } of lines) if (line.nearest(p)!.d <= CENTRED.ON) return d;
      return null;
    },
  };
}
