// Mirrored paint (upliftsecurity/logo-rewind#7): two shapes that are mirror
// images painted as mirror images, a shape symmetric with itself painted
// symmetric, and a glow over a symmetric group of shapes painted symmetric
// (PaintConstraint).
//
// Paint follows the box of each shape's visible outline, and a glow's
// gradients the box of the glow's outline (accept.ts), so paint is mirrored in
// the units of those boxes: 0,0 a box's top left, 1,1 its bottom right. There
// a mirror is the mirror across a box's middle line, and maps one shape's box
// onto the other's; where the outlines are mirror images, it is the mirror
// across their own line. In those units paint stays as it is whatever else is
// accepted, so what a mirrored paint paints is worked out from the paint as it
// was before it (its `was`), and is the same whichever suggestions are
// accepted with it.
//
// Each gradient is averaged across the line: at points over the shapes, from
// the shape-label map, the colour and opacity of the paint and of its mirror
// image are averaged, and a gradient is fitted to those averages (the stop fit
// of separate/paint.ts), along the geometry of either of the two, the one that
// fits closer: for two shapes, either's, mirrored; for a shape or a glow's
// gradient symmetric with itself, its own made symmetric. Two shapes painted
// solid take the average of their colours, and two shapes the average of
// their flat colours. A glow's gradients are paired with their mirror images,
// each pair averaged as two shapes' gradients are, and one that is its own
// image made symmetric.
import type { AcceptedSuggestion, Bounds, Gradient, LabelLayer, LogoDocument, Matrix, MirrorAxis, OwnGradientPaint, PaintConstraint, PaintWas, Point, Shape, SolidPaint } from '../model/types.ts';
import { moveGradient, ownGradientToLogoSpace } from '../model/gradient.ts';
import { IDENTITY, applyToPoint, invert, multiply } from '../model/matrix.ts';
import { SolveError } from '../fit/solve.ts';
import { bestHinge, fitLine, gradientRgbaAt, stopsFrom, type Targets } from '../separate/paint.ts';
import { SYM, type FitSymmetries, type SymKind } from './symmetry.ts';
import { cap, shapeWords, type Found } from './view.ts';

export const MIRRORED = {
  /** Label px between the points paint is averaged and compared at, each way... */
  STRIDE: 2,
  /** ...or more, so that a shape has at most about this many. */
  MAX_POINTS: 20_000,
  /** Paint that differs from its mirror image by less than this share of full colour, or of full opacity, is mirrored as drawn: not suggested. */
  AS_DRAWN: 0.005,
};

/** Paint in the units of a box: a solid colour, or a gradient whose transform maps its own coordinates into them. */
export type BoxPaint = SolidPaint | Gradient;

/** A shape's paint and flat colour, its own gradient in box units (PaintWas). */
export type ShapePaint = { paint: SolidPaint | OwnGradientPaint; flat: SolidPaint };

/** The map from a box's units to logo coordinates. */
export const fromBox = (b: Bounds): Matrix => [b.width, 0, 0, b.height, b.x, b.y];
/** The map from logo coordinates to a box's units. */
export const toBox = (b: Bounds): Matrix => [1 / b.width, 0, 0, 1 / b.height, -b.x / b.width, -b.y / b.height];

/** The mirror across a box's middle line, in its units. */
const FLIP: Record<MirrorAxis, Matrix> = { vertical: [-1, 0, 0, 1, 1, 0], horizontal: [1, 0, 0, -1, 0, 1] };

/** The maps of box units a paint symmetric across `axes` is the same under: the mirror, or both mirrors and the half turn they make. */
export function flipsOf(axes: readonly MirrorAxis[]): Matrix[] {
  return axes.length === 1 ? [FLIP[axes[0]!]] : [FLIP.vertical, FLIP.horizontal, multiply(FLIP.vertical, FLIP.horizontal)];
}

/** The mirror two shapes' boxes, or a glow's gradients, map onto each other by, in box units. */
export const flipOf = (axis: MirrorAxis): Matrix => FLIP[axis];

// ---------------------------------------------------------------------------
// Points and colours

/**
 * Points over shapes, from the shape-label map: every STRIDE-th pixel of
 * theirs each way (more where there are many, MAX_POINTS), at its middle, in
 * the units of the box of their pixels; none for labels with no pixels.
 */
export function regionPoints(layer: LabelLayer, labels: readonly number[]): Float64Array {
  const { width: w, height: h, data } = layer;
  const want = new Set(labels);
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  let count = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (want.has(data[y * w + x]!)) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        count++;
      }
    }
  }
  if (x1 < 0) return new Float64Array(0);
  const stride = Math.max(MIRRORED.STRIDE, Math.ceil(Math.sqrt(count / MIRRORED.MAX_POINTS)));
  const bw = x1 + 1 - x0;
  const bh = y1 + 1 - y0;
  const out: number[] = [];
  for (let y = y0; y <= y1; y += stride) for (let x = x0; x <= x1; x += stride) if (want.has(data[y * w + x]!)) out.push((x + 0.5 - x0) / bw, (y + 0.5 - y0) / bh);
  return Float64Array.from(out);
}

/** Points mapped by m. */
function mapped(pts: Float64Array, m: Matrix): Float64Array {
  const out = new Float64Array(pts.length);
  for (let i = 0; i < pts.length; i += 2) {
    const x = pts[i]!;
    const y = pts[i + 1]!;
    out[i] = m[0] * x + m[2] * y + m[4];
    out[i + 1] = m[1] * x + m[3] * y + m[5];
  }
  return out;
}

/** Point lists one after another. */
function joined(...lists: Float64Array[]): Float64Array {
  const out = new Float64Array(lists.reduce((n, l) => n + l.length, 0));
  let at = 0;
  for (const l of lists) {
    out.set(l, at);
    at += l.length;
  }
  return out;
}

type Rgba = [number, number, number, number];
type Reader = (x: number, y: number) => Rgba;

/** A paint's colour and opacity at a point, as `paint` reads it after the point is mapped by m. */
function reader(paint: BoxPaint, m: Matrix = IDENTITY): Reader {
  if (paint.kind === 'solid') {
    const v: Rgba = [paint.color.r, paint.color.g, paint.color.b, paint.opacity];
    return () => v;
  }
  const inverse = paint.transform ? invert(paint.transform) : undefined;
  return (x, y) => gradientRgbaAt(paint, m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5], inverse);
}

/** Layers of paint laid one over another, in order, as one colour and opacity at a point. */
function over(layers: Reader[]): Reader {
  return (x, y) => {
    const out: Rgba = [0, 0, 0, 0];
    for (const at of layers) {
      const v = at(x, y);
      const a = v[3];
      const total = a + out[3] * (1 - a);
      if (total > 0) for (let k = 0; k < 3; k++) out[k] = (v[k]! * a + out[k]! * out[3] * (1 - a)) / total;
      out[3] = total;
    }
    return out;
  };
}

/** The colour and opacity at each point averaged over the readers, r, g, b and opacity a point. */
function averaged(pts: Float64Array, readers: Reader[]): Float64Array {
  const n = pts.length / 2;
  const out = new Float64Array(n * 4);
  for (let i = 0; i < n; i++) {
    for (const at of readers) {
      const v = at(pts[2 * i]!, pts[2 * i + 1]!);
      for (let k = 0; k < 4; k++) out[4 * i + k]! += v[k]! / readers.length;
    }
  }
  return out;
}

/**
 * The most any point's colour or opacity differs between two readers, as a
 * share of full colour or of full opacity; a colour weighed by its opacity,
 * so that where paint is see-through its colour counts as little as it shows.
 */
function differs(pts: Float64Array, a: Reader, b: Reader): number {
  let most = 0;
  for (let i = 0; i < pts.length; i += 2) {
    const u = a(pts[i]!, pts[i + 1]!);
    const v = b(pts[i]!, pts[i + 1]!);
    for (let k = 0; k < 3; k++) most = Math.max(most, Math.abs(u[k]! * u[3] - v[k]! * v[3]) / 255);
    most = Math.max(most, Math.abs(u[3] - v[3]));
  }
  return most;
}

// ---------------------------------------------------------------------------
// Averaging

/** Where each point lies along a gradient's geometry, in its own coordinates: how far from a radial one's centre, or how far along a linear one's line (0 at its start, 1 at its end). */
function along(g: Gradient, pts: Float64Array): Float64Array {
  const inv = g.transform ? invert(g.transform) : IDENTITY;
  const n = pts.length / 2;
  const ts = new Float64Array(n);
  const dx = g.kind === 'linear' ? g.x2 - g.x1 : 0;
  const dy = g.kind === 'linear' ? g.y2 - g.y1 : 0;
  const d2 = dx * dx + dy * dy || 1;
  for (let i = 0; i < n; i++) {
    const x = pts[2 * i]!;
    const y = pts[2 * i + 1]!;
    const px = inv[0] * x + inv[2] * y + inv[4];
    const py = inv[1] * x + inv[3] * y + inv[5];
    ts[i] = g.kind === 'radial' ? Math.hypot(px - g.cx, py - g.cy) : ((px - g.x1) * dx + (py - g.y1) * dy) / d2;
  }
  return ts;
}

/**
 * A gradient with `geometry`'s geometry and `stops` stops, fitted to the
 * colour and opacity `target` gives each point (r, g, b and opacity a point),
 * and how far it misses them: its summed squares, an opacity counting as a
 * colour channel of 0 to 255. It spans the points, as a fitted gradient does
 * (separate/paint.ts), or ends, or starts, where `geometry`'s own stops do,
 * padded beyond them as SVG pads a gradient; its middle stop is tried where
 * the stop fit tries one, and where `geometry`'s own lie. A glow's gradient
 * fades out near its middle, nearer than most of the points over its shapes,
 * and stays clear beyond. Null where the geometry puts every point at one
 * place.
 */
function refit(geometry: Gradient, pts: Float64Array, target: Float64Array, stops: number): { g: Gradient; sse: number } | null {
  const ts = along(geometry, pts);
  const n = ts.length;
  let t0 = Infinity;
  let t1 = -Infinity;
  for (const t of ts) {
    if (t < t0) t0 = t;
    if (t > t1) t1 = t;
  }
  if (!(t1 > t0)) return null;
  const cs = new Float64Array(n * 3);
  const as = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    cs[3 * i] = target[4 * i]!;
    cs[3 * i + 1] = target[4 * i + 1]!;
    cs[3 * i + 2] = target[4 * i + 2]!;
    as[i] = target[4 * i + 3]!;
  }
  const X: Targets = { cs, w: null, as, wa: new Float64Array(n).fill(1), d2: 255 * 255 };
  // Its own stops where its points lie: a radial gradient's offsets are its distance over its radius, a linear one's how far along its line.
  const own = geometry.stops.map((st) => st.offset * (geometry.kind === 'radial' ? geometry.r : 1));
  const inside = (t: number) => t > t0 && t < t1;
  const starts = [t0, ...(inside(own[0]!) ? [own[0]!] : [])];
  const ends = [t1, ...(inside(own[own.length - 1]!) ? [own[own.length - 1]!] : [])];
  const clamped = new Float64Array(n);
  let best: { coef: number[][]; sse: number; tm: number | undefined; s: number; e: number } | null = null;
  for (const s of starts) {
    for (const e of ends.filter((x) => x > s)) {
      for (let i = 0; i < n; i++) clamped[i] = Math.min(e, Math.max(s, ts[i]!));
      const tries = stops === 3 ? [bestHinge(clamped, X), ...own.slice(1, -1).filter((tm) => tm > s && tm < e).map((tm) => ({ ...fitLine(clamped, X, tm), tm }))] : [{ ...fitLine(clamped, X), tm: undefined }];
      for (const f of tries) if (!best || f.sse < best.sse) best = { ...f, s, e };
    }
  }
  const { coef, sse, tm, s, e } = best!;
  if (geometry.kind === 'radial') return { g: { ...geometry, r: e, stops: stopsFrom(coef, s, e, tm, (t) => t / e) }, sse };
  const dx = geometry.x2 - geometry.x1;
  const dy = geometry.y2 - geometry.y1;
  const g: Gradient = {
    ...geometry,
    x1: geometry.x1 + s * dx,
    y1: geometry.y1 + s * dy,
    x2: geometry.x1 + e * dx,
    y2: geometry.y1 + e * dy,
    stops: stopsFrom(coef, s, e, tm, (t) => (t - s) / (e - s)),
  };
  return { g, sse };
}

/** Two solid colours averaged: each channel to the nearest whole value, the opacity exactly. */
function averageSolid(a: SolidPaint, b: SolidPaint): SolidPaint {
  const mid = (u: number, v: number) => Math.round((u + v) / 2);
  return { kind: 'solid', color: { r: mid(a.color.r, b.color.r), g: mid(a.color.g, b.color.g), b: mid(a.color.b, b.color.b) }, opacity: (a.opacity + b.opacity) / 2 };
}

/** The colour and opacity the targets average to, as a solid paint: for geometry that can't be fitted. */
function meanSolid(target: Float64Array): SolidPaint {
  const n = target.length / 4;
  const sum = [0, 0, 0, 0];
  for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) sum[k]! += target[4 * i + k]!;
  const ch = (k: number) => Math.max(0, Math.min(255, Math.round(sum[k]! / n)));
  return { kind: 'solid', color: { r: ch(0), g: ch(1), b: ch(2) }, opacity: Math.max(0, Math.min(1, sum[3]! / n)) };
}

const stopsOf = (p: BoxPaint) => (p.kind === 'solid' ? 2 : p.stops.length);

/**
 * Two paints made mirror images (see the top of this file): what `b` is
 * painted with, in its box's units; `a`, whose box `flip` maps onto b's, is
 * painted with that mapped back by flip. `ptsA` and `ptsB`: points over each,
 * in its own box's units.
 */
export function mirrorPair(a: BoxPaint, b: BoxPaint, flip: Matrix, ptsA: Float64Array, ptsB: Float64Array): BoxPaint {
  if (a.kind === 'solid' && b.kind === 'solid') return averageSolid(a, b);
  const pts = joined(ptsB, mapped(ptsA, flip));
  const target = averaged(pts, [reader(b), reader(a, flip)]);
  const stops = Math.max(stopsOf(a), stopsOf(b));
  let best: { g: Gradient; sse: number } | null = null;
  for (const geometry of [b.kind === 'solid' ? null : b, a.kind === 'solid' ? null : moveGradient(a, flip)]) {
    const fit = geometry && refit(geometry, pts, target, stops);
    if (fit && (!best || fit.sse < best.sse)) best = fit;
  }
  return best?.g ?? meanSolid(target);
}

/**
 * A gradient's geometry made symmetric across `axes`, in its box's units: a
 * radial one centred on the middle line (both lines: the box's middle) and
 * squashed only along the lines; a linear one run along its line (across both
 * lines no linear gradient is symmetric: a circle about the box's middle).
 */
function symmetricGeometry(g: Gradient, axes: readonly MirrorAxis[]): Gradient {
  const v = axes.includes('vertical');
  const h = axes.includes('horizontal');
  if (g.kind === 'linear') {
    if (v && h) return { kind: 'radial', cx: 0.5, cy: 0.5, r: 1, stops: g.stops };
    return v ? { kind: 'linear', x1: 0.5, y1: 0, x2: 0.5, y2: 1, stops: g.stops } : { kind: 'linear', x1: 0, y1: 0.5, x2: 1, y2: 0.5, stops: g.stops };
  }
  const T = g.transform ?? IDENTITY;
  const c = applyToPoint(T, { x: g.cx, y: g.cy });
  // Its ellipse r² L Lᵀ averaged with its mirror image's: the same, with no term across the lines.
  const xx = g.r * g.r * (T[0] * T[0] + T[2] * T[2]);
  const yy = g.r * g.r * (T[1] * T[1] + T[3] * T[3]);
  return { kind: 'radial', cx: 0, cy: 0, r: 1, stops: g.stops, transform: [Math.sqrt(xx), 0, 0, Math.sqrt(yy), v ? 0.5 : c.x, h ? 0.5 : c.y] };
}

/** A paint made symmetric across `axes` (see the top of this file), in its box's units, `pts` points over it. */
export function symmetricPaint(p: BoxPaint, axes: readonly MirrorAxis[], pts: Float64Array): BoxPaint {
  if (p.kind === 'solid') return p;
  const flips = flipsOf(axes);
  const all = joined(pts, ...flips.map((f) => mapped(pts, f)));
  const target = averaged(all, [reader(p), ...flips.map((f) => reader(p, f))]);
  return refit(symmetricGeometry(p, axes), all, target, p.stops.length)?.g ?? meanSolid(target);
}

/** Where a gradient's middle lies: a radial one's centre, a linear one's middle, in the coordinates its transform maps into. */
function middleOf(g: Gradient): Point {
  const c = g.kind === 'radial' ? { x: g.cx, y: g.cy } : { x: (g.x1 + g.x2) / 2, y: (g.y1 + g.y2) / 2 };
  return applyToPoint(g.transform ?? IDENTITY, c);
}

/** The pairing of n things (each with another, or with itself) that costs least, each the index of its partner. */
function bestPairing(n: number, cost: (i: number, j: number) => number): number[] {
  let best = { sum: Infinity, p: [] as number[] };
  const p = new Array<number>(n).fill(-1);
  const go = (sum: number) => {
    const i = p.indexOf(-1);
    if (i < 0) {
      if (sum < best.sum) best = { sum, p: p.slice() };
      return;
    }
    p[i] = i;
    go(sum + cost(i, i));
    for (let j = i + 1; j < n; j++) {
      if (p[j] === -1) {
        p[i] = j;
        p[j] = i;
        go(sum + cost(i, j) + cost(j, i));
        p[j] = -1;
      }
    }
    p[i] = -1;
  };
  go(0);
  return best.p;
}

/**
 * A glow's gradients made symmetric across `axis` (see the top of this file),
 * in its box's units, `pts` points over it: each paired with the one whose
 * mirror image's middle lies nearest its own, or with itself.
 */
export function symmetricLayers(layers: readonly Gradient[], axis: MirrorAxis, pts: Float64Array): Gradient[] {
  const flip = FLIP[axis];
  const middles = layers.map(middleOf);
  const pairing = bestPairing(layers.length, (i, j) => {
    const m = applyToPoint(flip, middles[j]!);
    return Math.hypot(middles[i]!.x - m.x, middles[i]!.y - m.y);
  });
  // A glow's gradient stays a gradient: where none could be fitted, its stops all take the average.
  const asGradient = (p: BoxPaint, was: Gradient): Gradient => (p.kind === 'solid' ? { ...was, stops: was.stops.map((s) => ({ ...s, color: { ...p.color }, opacity: p.opacity })) } : p);
  const out = layers.slice();
  pairing.forEach((j, i) => {
    if (j === i) out[i] = asGradient(symmetricPaint(layers[i]!, [axis], pts), layers[i]!);
    else if (i < j) {
      out[i] = asGradient(mirrorPair(layers[j]!, layers[i]!, flip, pts, pts), layers[i]!);
      out[j] = moveGradient(out[i]!, flip);
    }
  });
  return out;
}

// ---------------------------------------------------------------------------
// A document's mirrored paints

/** The boxes paint is mirrored in: each shape's visible outline's, by label, and each glow's, by its index in the document's glows. */
export interface PaintBoxes {
  shape: (label: number) => Bounds | null;
  glow: (index: number) => Bounds | null;
}

/** A mirrored paint's glow: its index in the document's glows, the glow over exactly its shapes; −1 for none. */
export function glowOf(doc: LogoDocument, c: PaintConstraint): number {
  const labelOf = new Map(doc.shapes.map((s) => [s.id, s.labelId]));
  const key = (ls: readonly (number | undefined)[]) => [...ls].sort((a, b) => (a ?? -1) - (b ?? -1)).join(' ');
  return (doc.glows ?? []).findIndex((g) => key(g.shapeIds.map((id) => labelOf.get(id))) === key(c.shapes));
}

/** A label's shape. */
const shapeWith = (doc: LogoDocument, label: number): Shape | undefined => doc.shapes.find((s) => s.labelId === label);

/**
 * Refuses mirrored paints that can't hold on a document: one across lines
 * other than one vertical or horizontal line (a shape's across both), or
 * naming no shape, more than two, a shape it hasn't, lettering, a shape
 * painted with a gradient other shapes share, or a glow it hasn't; and two
 * painting one shape or one glow.
 */
export function checkPaints(doc: LogoDocument, cons: readonly PaintConstraint[], lettering: ReadonlySet<number>): void {
  const painted = new Set<string>();
  for (const c of cons) {
    const axesOk = c.axes.length >= 1 && c.axes.length <= 2 && c.axes.every((a) => a === 'vertical' || a === 'horizontal') && new Set(c.axes).size === c.axes.length;
    const countOk = c.glow ? c.axes.length === 1 && c.shapes.length >= 1 : c.shapes.length === 1 || (c.shapes.length === 2 && c.axes.length === 1 && c.shapes[0] !== c.shapes[1]);
    if (!axesOk || !countOk) throw new SolveError('Paint is mirrored across one vertical or horizontal line, between two shapes or within a shape or a glow, a shape’s across both lines too.');
    for (const l of c.shapes) if (lettering.has(l)) throw new SolveError(`That would change shape ${l}, and suggestions leave lettering as it is.`);
    if (c.glow) {
      const i = glowOf(doc, c);
      if (i < 0) throw new SolveError(`This version has no glow over ${shapeWords(c.shapes)}.`);
      const ids = new Set(doc.glows![i]!.gradientIds);
      if (doc.shapes.some((s) => s.paint.kind === 'shared' && ids.has(s.paint.gradientId))) throw new SolveError(`The glow over ${shapeWords(c.shapes)} shares its paint with shapes, so it can’t be mirrored on its own.`);
      if (painted.has(`glow ${i}`)) throw new SolveError(`Two suggestions paint the glow over ${shapeWords(c.shapes)}.`);
      painted.add(`glow ${i}`);
    } else {
      for (const l of c.shapes) {
        const s = shapeWith(doc, l);
        if (!s) throw new SolveError(`This version has no shape ${l}.`);
        if (s.paint.kind === 'shared') throw new SolveError(`${cap(shapeWords([l]))} shares its paint with other shapes, so it can’t be mirrored on its own.`);
        if (painted.has(`shape ${l}`)) throw new SolveError(`Two suggestions paint ${shapeWords([l])}.`);
        painted.add(`shape ${l}`);
      }
    }
  }
}

/** A shape's paint and flat colour as they are, in the units of its box. */
function shapeInBox(s: Shape, box: Bounds): ShapePaint {
  const paint: SolidPaint | OwnGradientPaint =
    s.paint.kind === 'gradient' ? { kind: 'gradient', gradient: moveGradient(ownGradientToLogoSpace(s.geometry, s.paint.gradient), toBox(box)) } : (s.paint as SolidPaint);
  return { paint, flat: s.flat };
}

/** A box, or a SolveError where a shape or glow has none. */
function boxed(b: Bounds | null, what: string): Bounds {
  if (!b || !(b.width > 0) || !(b.height > 0)) throw new SolveError(`${cap(what)} has no outline to mirror its paint in.`);
  return b;
}

/** What a mirrored paint's shapes or glow are painted with as they are, in box units: its `was` on accepting it. */
export function paintAsItIs(doc: LogoDocument, c: PaintConstraint, boxes: PaintBoxes): PaintWas {
  if (c.glow) {
    const i = glowOf(doc, c);
    const box = boxed(boxes.glow(i), `the glow over ${shapeWords(c.shapes)}`);
    return { gradients: doc.glows![i]!.gradientIds.map((id) => moveGradient(doc.gradients.find((g) => g.id === id)!.gradient, toBox(box))) };
  }
  return { shapes: c.shapes.map((l) => shapeInBox(shapeWith(doc, l)!, boxed(boxes.shape(l), shapeWords([l])))) };
}

/** A shape's paint in box units as a BoxPaint. */
const boxPaint = (p: SolidPaint | OwnGradientPaint): BoxPaint => (p.kind === 'gradient' ? p.gradient : p);
/** And back. */
const shapePaint = (p: BoxPaint): SolidPaint | OwnGradientPaint => (p.kind === 'solid' ? p : { kind: 'gradient', gradient: p });

/** What a mirrored paint paints (see the top of this file), from its `was`, in box units, as its `was` is given; `layer` the shape-label map its points are read from. */
export function mirroredValues(layer: LabelLayer, c: PaintConstraint & { was: PaintWas }): PaintWas {
  if ('gradients' in c.was) return { gradients: symmetricLayers(c.was.gradients, c.axes[0]!, regionPoints(layer, c.shapes)) };
  const was = c.was.shapes;
  if (was.length === 1) return { shapes: [{ paint: shapePaint(symmetricPaint(boxPaint(was[0]!.paint), c.axes, regionPoints(layer, c.shapes))), flat: was[0]!.flat }] };
  const flip = FLIP[c.axes[0]!];
  const a = was[0]!;
  const b = was[1]!;
  const onB = mirrorPair(boxPaint(a.paint), boxPaint(b.paint), flip, regionPoints(layer, [c.shapes[0]!]), regionPoints(layer, [c.shapes[1]!]));
  const onA: BoxPaint = onB.kind === 'solid' ? onB : moveGradient(onB, flip);
  const flat = averageSolid(a.flat, b.flat);
  return { shapes: [{ paint: shapePaint(onA), flat }, { paint: shapePaint(onB), flat }] };
}

/** Whether two mirrored paints name the same shapes or glow across the same lines: one suggestion's, accepted and offered. */
export const samePaint = (a: PaintConstraint, b: PaintConstraint) => !!a.glow === !!b.glow && a.axes.join(' ') === b.axes.join(' ') && a.shapes.join(' ') === b.shapes.join(' ');

const isPaint = (c: { kind: string }): c is PaintConstraint => c.kind === 'paint';

/**
 * The document without the accepted mirrored paints `drops` picks: painting
 * by hand or repainting changes the paint they hold, so they no longer hold
 * it, and solving again would undo the change. A suggestion left with no
 * constraints goes too. The paint stays as it is.
 */
export function droppingPaints(doc: LogoDocument, drops: (c: PaintConstraint) => boolean): LogoDocument {
  if (!doc.accepted?.some((a) => a.constraints.some((c) => isPaint(c) && drops(c)))) return doc;
  const accepted = doc.accepted.map((a) => ({ ...a, constraints: a.constraints.filter((c) => !(isPaint(c) && drops(c))) })).filter((a) => a.constraints.length);
  const { accepted: _all, ...rest } = doc;
  return accepted.length ? { ...rest, accepted } : rest;
}

/** What solving paints: in box units, each shape's paint and flat colour by label, and each glow gradient by id. */
export interface SolvedPaint {
  shapes: Map<number, ShapePaint>;
  gradients: Map<string, Gradient>;
}

/**
 * A set's mirrored paints on a document (see the top of this file): the set
 * with each one's `was`, which the document's accepted suggestion with its id
 * has, or else the paint as it is (as it was before any mirrored paint the set
 * reverts); and what to paint, in box units: what each mirrored paint in the
 * set paints, and the `was` of each the document has that the set reverts.
 * Every other shape's paint follows its outline.
 */
export function mirrorPaints(doc: LogoDocument, set: readonly AcceptedSuggestion[], layer: LabelLayer, lettering: ReadonlySet<number>, before: PaintBoxes): { set: AcceptedSuggestion[]; paint: SolvedPaint } {
  checkPaints(doc, set.flatMap((a) => a.constraints.filter(isPaint)), lettering);
  const into = (target: SolvedPaint, c: PaintConstraint, v: PaintWas) => {
    if ('gradients' in v) doc.glows![glowOf(doc, c)]!.gradientIds.forEach((id, k) => target.gradients.set(id, v.gradients[k]!));
    else c.shapes.forEach((l, k) => target.shapes.set(l, v.shapes[k]!));
  };
  const paint: SolvedPaint = { shapes: new Map(), gradients: new Map() };
  // The document's mirrored paints the set reverts: what they restore, which a new one there takes as its `was`.
  const kept = new Map(set.map((a) => [a.id, a]));
  const earlier: SolvedPaint = { shapes: new Map(), gradients: new Map() };
  for (const a of doc.accepted ?? []) {
    for (const c of a.constraints) {
      const stays = kept.get(a.id)?.constraints.some((d) => isPaint(d) && isPaint(c) && samePaint(c, d));
      if (isPaint(c) && c.was && !stays) {
        into(paint, c, c.was);
        into(earlier, c, c.was);
      }
    }
  }
  const out = set.map((a) => {
    if (!a.constraints.some(isPaint)) return a;
    const own = doc.accepted?.find((d) => d.id === a.id);
    const constraints = a.constraints.map((c) => {
      if (!isPaint(c)) return c;
      const accepted = own?.constraints.find((d): d is PaintConstraint => isPaint(d) && samePaint(c, d) && !!d.was);
      let was: PaintWas;
      if (accepted) was = accepted.was!;
      else {
        const now = paintAsItIs(doc, c, before);
        if ('gradients' in now) {
          const ids = doc.glows![glowOf(doc, c)]!.gradientIds;
          was = { gradients: now.gradients.map((g, k) => earlier.gradients.get(ids[k]!) ?? g) };
        } else was = { shapes: now.shapes.map((s, k) => earlier.shapes.get(c.shapes[k]!) ?? s) };
      }
      const { was: _given, ...rest } = c;
      const resolved: PaintConstraint & { was: PaintWas } = { ...rest, was };
      into(paint, resolved, mirroredValues(layer, resolved));
      return resolved;
    });
    return { ...a, constraints };
  });
  return { set: out, paint };
}

// ---------------------------------------------------------------------------
// Finding

const AXIS: Partial<Record<SymKind, MirrorAxis>> = { v: 'vertical', h: 'horizontal' };

/** "across a vertical line", "across a vertical and a horizontal line". */
const acrossWords = (axes: readonly MirrorAxis[]) => `across ${axes.map((a) => (a === 'vertical' ? 'a vertical' : 'a horizontal')).join(' and ')} line`;

/** A share as the descriptions give it: a whole percent, at least 1. */
const percent = (share: number) => `${Math.max(1, Math.round(share * 100))}%`;

/**
 * The fit's mirrored paints (see the top of this file), from its symmetries:
 * two shapes that are mirror images, both painted solid or both with
 * gradients of their own, as mirror images; a shape symmetric with itself
 * across a line, painted with a gradient of its own, symmetric across its
 * lines; and a glow over shapes that, across one line, are mirror images in
 * pairs or symmetric with themselves, about one line, symmetric across it.
 * Each is suggested where the paint differs from its mirror image by AS_DRAWN
 * or more: measured on the paint as it was before any mirrored paint the
 * document has accepted, in the boxes `boxes` gives, which it asks for only
 * where there is paint as it is to measure.
 */
export function findPaint(doc: LogoDocument, layer: LabelLayer, syms: FitSymmetries, boxes: () => PaintBoxes): Found[] {
  // What each shape and glow was painted with before the document's accepted mirrored paints, in box units.
  const before: SolvedPaint = { shapes: new Map(), gradients: new Map() };
  for (const a of doc.accepted ?? []) {
    for (const c of a.constraints) {
      if (isPaint(c) && c.was) {
        const was = c.was;
        if ('gradients' in was) doc.glows?.[glowOf(doc, c)]?.gradientIds.forEach((id, k) => before.gradients.set(id, was.gradients[k]!));
        else c.shapes.forEach((l, k) => before.shapes.set(l, was.shapes[k]!));
      }
    }
  }
  let measured: PaintBoxes | null = null;
  /** A mirrored paint's shapes or glow as painted before any accepted, in box units. */
  const valuesOf = (c: PaintConstraint): PaintWas => {
    const ids = c.glow ? doc.glows![glowOf(doc, c)]!.gradientIds : [];
    const known = c.glow ? ids.every((id) => before.gradients.has(id)) : c.shapes.every((l) => before.shapes.has(l));
    const now = known ? null : paintAsItIs(doc, c, (measured ??= boxes()));
    if (c.glow) return { gradients: ids.map((id, k) => before.gradients.get(id) ?? (now as { gradients: Gradient[] }).gradients[k]!) };
    return { shapes: c.shapes.map((l, k) => before.shapes.get(l) ?? (now as { shapes: ShapePaint[] }).shapes[k]!) };
  };
  const kindOf = (l: number) => shapeWith(doc, l)?.paint.kind;
  const out: Found[] = [];

  for (const p of syms.mirrored) {
    const axis = AXIS[p.kind];
    const [a, b] = p.orbits[0]!.flat() as [number, number];
    const same = kindOf(a) === kindOf(b) && (kindOf(a) === 'gradient' || kindOf(a) === 'solid');
    if (axis && same) {
      const c: PaintConstraint = { kind: 'paint', axes: [axis], shapes: [a, b] };
      const v = valuesOf(c) as { shapes: ShapePaint[] };
      const flip = FLIP[axis];
      const pts = joined(regionPoints(layer, [b]), mapped(regionPoints(layer, [a]), flip));
      const flats = differs(new Float64Array(2), reader(v.shapes[0]!.flat), reader(v.shapes[1]!.flat));
      const off = Math.max(differs(pts, reader(boxPaint(v.shapes[1]!.paint)), reader(boxPaint(v.shapes[0]!.paint), flip)), flats);
      if (off >= MIRRORED.AS_DRAWN) {
        out.push({
          key: `paint-${p.kind}-${a}-${b}`,
          kind: 'paint',
          constraints: [c],
          shapes: [a, b],
          off: 0,
          description: `${cap(shapeWords([a, b]))} mirror each other, and their paint differs by up to ${percent(off)} between mirrored points: paint them as mirror images?`,
          label: `Painted ${shapeWords([a, b])} as mirror images`,
        });
      }
    }
  }

  for (const { a, kinds } of syms.selves) {
    const ks = kinds.map((k) => k.kind);
    const axes: MirrorAxis[] = ks.includes('t90') && (ks.includes('v') || ks.includes('h')) ? ['vertical', 'horizontal'] : (['v', 'h'] as const).filter((k) => ks.includes(k)).map((k) => AXIS[k]!);
    if (axes.length && kindOf(a) === 'gradient') {
      const c: PaintConstraint = { kind: 'paint', axes, shapes: [a] };
      const p = boxPaint((valuesOf(c) as { shapes: ShapePaint[] }).shapes[0]!.paint);
      const pts = regionPoints(layer, [a]);
      const off = Math.max(...flipsOf(axes).map((f) => differs(joined(pts, mapped(pts, f)), reader(p), reader(p, f))));
      if (off >= MIRRORED.AS_DRAWN) {
        out.push({
          key: `paint-${axes.map((x) => (x === 'vertical' ? 'v' : 'h')).join('-')}-${a}`,
          kind: 'paint',
          constraints: [c],
          shapes: [a],
          off: 0,
          description: `${cap(shapeWords([a]))}’s paint differs by up to ${percent(off)} ${acrossWords(axes)}: paint it symmetric?`,
          label: `Painted ${shapeWords([a])} symmetric`,
        });
      }
    }
  }

  const labelOf = new Map(doc.shapes.map((s) => [s.id, s.labelId]));
  for (const glow of doc.glows ?? []) {
    const labels = glow.shapeIds.map((id) => labelOf.get(id));
    const ids = new Set(glow.gradientIds);
    const shared = doc.shapes.some((s) => s.paint.kind === 'shared' && ids.has(s.paint.gradientId));
    const group = labels.every((l) => l !== undefined) && !shared ? [...(labels as number[])].sort((x, y) => x - y) : [];
    // The first line the group is symmetric across: each shape in a pair with another of it, or symmetric with itself, all about one line.
    const kind = (['v', 'h'] as const).find((k) => {
      const lines: number[] = [];
      const covered = group.every((l) => {
        const pair = syms.mirrored.find((p) => p.kind === k && p.orbits[0]!.flat().includes(l));
        if (pair) {
          lines.push(k === 'v' ? pair.m.centre.x : pair.m.centre.y);
          return pair.orbits[0]!.flat().every((x) => group.includes(x));
        }
        const self = syms.selves.find((s) => s.a === l)?.kinds.find((x) => x.kind === k);
        if (self) lines.push(k === 'v' ? self.m.centre.x : self.m.centre.y);
        return !!self;
      });
      return group.length > 0 && covered && Math.max(...lines) - Math.min(...lines) <= SYM.SHARE;
    });
    if (kind) {
      const axis = AXIS[kind]!;
      const c: PaintConstraint = { kind: 'paint', axes: [axis], shapes: group, glow: true };
      const v = valuesOf(c) as { gradients: Gradient[] };
      const flip = FLIP[axis];
      const pts = regionPoints(layer, group);
      const off = differs(joined(pts, mapped(pts, flip)), over(v.gradients.map((g) => reader(g))), over(v.gradients.map((g) => reader(g, flip))));
      if (off >= MIRRORED.AS_DRAWN) {
        out.push({
          key: `paint-glow-${kind}-${group.join('-')}`,
          kind: 'paint',
          constraints: [c],
          shapes: group,
          off: 0,
          description: `The glow over ${shapeWords(group)} differs by up to ${percent(off)} ${acrossWords([axis])}: make it symmetric?`,
          label: `Made the glow over ${shapeWords(group)} symmetric`,
        });
      }
    }
  }
  return out;
}
