// The clean SVGs: the logo as plain SVG for Figma, Illustrator and Inkscape
// (docs/EXPORT.md, "Clean SVGs").
import type {
  ArcSegment,
  Bounds,
  Contour,
  Geometry,
  Gradient,
  LinearGradient,
  LogoDocument,
  Matrix,
  Paint,
  Point,
  RadialGradient,
  Segment,
  Shape,
  SolidPaint,
} from '../model/types.ts';
import { colorToHex } from '../model/color.ts';
import { glowsByTopShape } from '../model/glow.ts';
import { arcToCenter, geometryTransform, localBounds, pointOnCenterArc, rotationCenter, type CenterArc } from '../model/geometry.ts';
import { IDENTITY, applyToPoint, invert, isIdentity, multiply, translation } from '../model/matrix.ts';
import { transformEllipse } from '../model/transform-geometry.ts';
import { assertValidDocument, ownGradientElementId } from '../model/validate.ts';
import { SVG_NAMESPACE } from '../svg/namespace.ts';
import { element, writeXml, type XmlElement } from '../svg/xml.ts';
import { logoBounds } from './frame.ts';

/** 'gradient': each shape in its paint. 'flat': each shape in its flat colour. */
export type SvgVersion = 'gradient' | 'flat';

export interface SvgExportOptions {
  /** Which of the two SVGs. Default 'gradient'. */
  version?: SvgVersion;
}

export const SVG_EXPORT = {
  /** Decimal places for coordinates and lengths: 0.01 document units. */
  COORDINATE_PLACES: 2,
  /** Decimal places for gradient stop offsets and opacities. */
  FINE_PLACES: 3,
  /**
   * Decimal places for angles, in degrees. Rounding to 0.0001° moves a point
   * 2,000 units from the centre it turns about at most 0.002.
   */
  ANGLE_PLACES: 4,
  /**
   * Document units: the furthest an exported outline is drawn from the
   * model's. Rounding moves lines, curves and typed shapes less than this;
   * an arc that would move further gets an end and radii chosen to stay
   * within it.
   */
  OUTLINE_TOLERANCE: 0.015,
};

/** A document export can't write. */
export class ExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExportError';
  }
}

function round(v: number, places: number): number {
  const k = 10 ** places;
  const r = Math.round(v * k) / k;
  return r === 0 ? 0 : r; // no -0
}

const coord = (v: number) => round(v, SVG_EXPORT.COORDINATE_PLACES);
const fine = (v: number) => round(v, SVG_EXPORT.FINE_PLACES);
const angle = (v: number) => round(v, SVG_EXPORT.ANGLE_PLACES);
const str = (v: number) => String(v);
const roundPoint = (p: Point): Point => ({ x: coord(p.x), y: coord(p.y) });
const samePoint = (a: Point, b: Point) => a.x === b.x && a.y === b.y;

// ---------------------------------------------------------------------------
// Geometry: moved so the logo's box starts at 0 0, then rounded.

function shiftPoint(p: Point, dx: number, dy: number): Point {
  return { x: p.x + dx, y: p.y + dy };
}

function shiftSegment(s: Segment, dx: number, dy: number): Segment {
  switch (s.kind) {
    case 'line':
      return { kind: 'line', to: shiftPoint(s.to, dx, dy) };
    case 'cubic':
      return { kind: 'cubic', c1: shiftPoint(s.c1, dx, dy), c2: shiftPoint(s.c2, dx, dy), to: shiftPoint(s.to, dx, dy) };
    case 'arc':
      return { ...s, to: shiftPoint(s.to, dx, dy) };
  }
}

function shift(g: Geometry, dx: number, dy: number): Geometry {
  switch (g.kind) {
    case 'path':
      return {
        ...g,
        contours: g.contours.map((c) => ({
          start: shiftPoint(c.start, dx, dy),
          segments: c.segments.map((s) => shiftSegment(s, dx, dy)),
          closed: c.closed,
        })),
      };
    case 'circle':
    case 'ellipse':
      return { ...g, cx: g.cx + dx, cy: g.cy + dy };
    case 'rect':
    case 'roundedRect':
      return { ...g, x: g.x + dx, y: g.y + dy };
  }
}

/**
 * How far apart two arcs are drawn: the largest distance between their
 * points at the same share of their sweep, a bound on how far either strays
 * from the other.
 */
function arcGap(a: CenterArc, b: CenterArc, samples = 32): number {
  let gap = 0;
  for (let i = 0; i <= samples; i++) {
    const f = i / samples;
    const p = pointOnCenterArc(a, a.startAngle + f * a.sweepAngle);
    const q = pointOnCenterArc(b, b.startAngle + f * b.sweepAngle);
    gap = Math.max(gap, Math.hypot(p.x - q.x, p.y - q.y));
  }
  return gap;
}

const floorTo = (v: number, places: number) => Math.floor(v * 10 ** places) / 10 ** places;

/**
 * Radii to try for an arc from `pen` to `to` meant to draw the model's arc,
 * in order: (1) near a half ellipse, radii a hair under fitting the ends,
 * which SVG scales up to fit them exactly, so every viewer draws the exact
 * half; (2) the model's radii, rounded; (3) those of the ellipse through the
 * ends whose centre is nearest the model's, its proportions and turn kept.
 * (1) and (3) come again with more places, up to 8.
 */
function radiiToTry(model: CenterArc, s: ArcSegment, rotation: number, pen: Point, to: Point): ArcSegment[] {
  const arc = (rx: number, ry: number): ArcSegment => ({ kind: 'arc', rx, ry, rotation, largeArc: s.largeArc, sweep: s.sweep, to });
  // The ends in the frame where the model's ellipse is a circle of radius model.rx.
  const k = model.ry / model.rx;
  const t = (rotation * Math.PI) / 180;
  const cos = Math.cos(t);
  const sin = Math.sin(t);
  const frame = (p: Point): Point => ({ x: cos * p.x + sin * p.y, y: (-sin * p.x + cos * p.y) / k });
  const a = frame(pen);
  const b = frame(to);
  const c = frame({ x: model.cx, y: model.cy });
  const half = Math.hypot(b.x - a.x, b.y - a.y) / 2;
  const nx = -(b.y - a.y) / (2 * half);
  const ny = (b.x - a.x) / (2 * half);
  const offset = (c.x - (a.x + b.x) / 2) * nx + (c.y - (a.y + b.y) / 2) * ny;
  const fit = Math.hypot(half, offset);
  const under = half * (1 - 1e-6);
  const radii = [arc(floorTo(under, 2), floorTo(k * under, 2)), arc(Math.max(coord(s.rx), 0.01), Math.max(coord(s.ry), 0.01))];
  for (let places = 2; places <= 8; places++) {
    const unit = 10 ** -places;
    radii.push(arc(Math.max(round(fit, places), unit), Math.max(round(k * fit, places), unit)));
    if (places > 2) radii.push(arc(floorTo(under, places), floorTo(k * under, places)));
  }
  return radii.filter((r) => r.rx > 0 && r.ry > 0);
}

/**
 * An arc from `pen` (where the rounded path already is) that draws within
 * SVG_EXPORT.OUTLINE_TOLERANCE of the model's arc from `from`, or null when
 * the model's draws next to nothing. Rounding the numbers alone isn't
 * enough. An arc whose radius just fits its ends (about a half ellipse)
 * moves its centre by about √(2·r·Δ) when an end or the radius moves by Δ, a
 * whole unit at r = 50. And an arc's centre sits on the line square across
 * the middle of its chord, so when the ends are close (a ring with a small
 * gap), rounding them turns that line and swings the centre about them.
 *
 * So the end is tried rounded, then as the model's end moved as far as
 * rounding moved the start, which keeps the chord the model's, with 3 places
 * and up to 12. For each end, the radii from radiiToTry(). The first pair
 * that draws close enough is written. Failing all, the model's arc itself,
 * moved with its start: rounding moved the start less than the tolerance, so
 * that always draws close enough.
 */
function roundArc(from: Point, pen: Point, s: ArcSegment): ArcSegment | null {
  const model = arcToCenter(from, s);
  const rotation = angle(s.rotation);
  const rounded = roundPoint(s.to);
  // A zero radius can't happen in a valid document; equal ends draw nothing.
  if (!model) return samePoint(pen, rounded) ? null : { ...s, rx: Math.max(coord(s.rx), 0.01), ry: Math.max(coord(s.ry), 0.01), rotation, to: rounded };
  const tolerance = SVG_EXPORT.OUTLINE_TOLERANCE;
  if (samePoint(pen, rounded) && Math.abs(model.sweepAngle) * Math.max(model.rx, model.ry) <= tolerance) return null;
  const moved = { x: pen.x + s.to.x - from.x, y: pen.y + s.to.y - from.y };
  const ends = [rounded];
  for (let places = SVG_EXPORT.COORDINATE_PLACES + 1; places <= 12; places++) ends.push({ x: round(moved.x, places), y: round(moved.y, places) });
  let last: Point | null = null;
  for (const to of ends) {
    if (samePoint(pen, to) || (last && samePoint(last, to))) continue;
    last = to;
    for (const candidate of radiiToTry(model, s, rotation, pen, to)) {
      const drawn = arcToCenter(pen, candidate);
      if (drawn && arcGap(drawn, model) <= tolerance) return candidate;
    }
  }
  return { ...s, to: moved };
}

/**
 * A segment rounded, from `pen` (where the rounded path is) for a model
 * segment from `from`; null when it draws nothing once rounded: a line to
 * where it starts, or a cubic all at one point.
 */
function roundSegment(from: Point, pen: Point, s: Segment): Segment | null {
  switch (s.kind) {
    case 'line': {
      const to = roundPoint(s.to);
      return samePoint(pen, to) ? null : { kind: 'line', to };
    }
    case 'cubic': {
      const r = { kind: 'cubic', c1: roundPoint(s.c1), c2: roundPoint(s.c2), to: roundPoint(s.to) } as const;
      return samePoint(pen, r.to) && samePoint(pen, r.c1) && samePoint(pen, r.c2) ? null : r;
    }
    case 'arc':
      return roundArc(from, pen, s);
  }
}

/** Rounded edges, so shapes that share an edge still share it once rounded. */
function roundSpan(start: number, length: number): [number, number] {
  const a = coord(start);
  return [a, coord(coord(start + length) - a)];
}

/** The geometry rounded for writing, or null when rounding leaves nothing to draw. */
function roundGeometry(g: Geometry): Geometry | null {
  switch (g.kind) {
    case 'path': {
      const contours: Contour[] = [];
      for (const c of g.contours) {
        const start = roundPoint(c.start);
        const segments: Segment[] = [];
        let from = c.start;
        let pen = start;
        for (const s of c.segments) {
          const r = roundSegment(from, pen, s);
          from = s.to;
          if (!r) continue;
          segments.push(r);
          pen = r.to;
        }
        if (segments.length) contours.push({ start, segments, closed: c.closed });
      }
      return contours.length ? { kind: 'path', fillRule: g.fillRule, contours } : null;
    }
    case 'circle': {
      const r = coord(g.r);
      return r > 0 ? { kind: 'circle', cx: coord(g.cx), cy: coord(g.cy), r } : null;
    }
    case 'ellipse': {
      const rx = coord(g.rx);
      const ry = coord(g.ry);
      return rx > 0 && ry > 0 ? { kind: 'ellipse', cx: coord(g.cx), cy: coord(g.cy), rx, ry, rotation: angle(g.rotation) } : null;
    }
    case 'rect':
    case 'roundedRect': {
      const [x, width] = roundSpan(g.x, g.width);
      const [y, height] = roundSpan(g.y, g.height);
      if (!(width > 0 && height > 0)) return null;
      const rotation = angle(g.rotation);
      if (g.kind === 'rect') return { kind: 'rect', x, y, width, height, rotation };
      return { kind: 'roundedRect', x, y, width, height, rx: coord(g.rx), ry: coord(g.ry), rotation };
    }
  }
}

function pathData(contours: Contour[]): string {
  const pt = (p: Point) => `${str(p.x)} ${str(p.y)}`;
  const parts: string[] = [];
  for (const c of contours) {
    parts.push(`M${pt(c.start)}`);
    for (const s of c.segments) {
      if (s.kind === 'line') parts.push(`L${pt(s.to)}`);
      else if (s.kind === 'cubic') parts.push(`C${pt(s.c1)} ${pt(s.c2)} ${pt(s.to)}`);
      else parts.push(`A${str(s.rx)} ${str(s.ry)} ${str(s.rotation)} ${s.largeArc ? 1 : 0} ${s.sweep ? 1 : 0} ${pt(s.to)}`);
    }
    if (c.closed) parts.push('Z');
  }
  return parts.join(' ');
}

/** A turned ellipse or rect's rotate(angle cx cy), about its own centre; undefined when it isn't turned. */
function rotateAttribute(g: Geometry): string | undefined {
  if (g.kind === 'path' || g.kind === 'circle' || g.rotation === 0) return undefined;
  const c = rotationCenter(g);
  return `rotate(${str(g.rotation)} ${str(fine(c.x))} ${str(fine(c.y))})`;
}

function geometryElement(g: Geometry): { name: string; attrs: Record<string, string | undefined> } {
  switch (g.kind) {
    case 'path':
      return { name: 'path', attrs: { d: pathData(g.contours), 'fill-rule': g.fillRule === 'evenodd' ? 'evenodd' : undefined } };
    case 'circle':
      return { name: 'circle', attrs: { cx: str(g.cx), cy: str(g.cy), r: str(g.r) } };
    case 'ellipse':
      return { name: 'ellipse', attrs: { cx: str(g.cx), cy: str(g.cy), rx: str(g.rx), ry: str(g.ry), transform: rotateAttribute(g) } };
    case 'rect':
    case 'roundedRect': {
      const corners = g.kind === 'roundedRect' && (g.rx > 0 || g.ry > 0);
      return {
        name: 'rect',
        attrs: {
          x: str(g.x),
          y: str(g.y),
          width: str(g.width),
          height: str(g.height),
          rx: corners ? str(g.rx) : undefined,
          ry: corners ? str(g.ry) : undefined,
          transform: rotateAttribute(g),
        },
      };
    }
  }
}

// ---------------------------------------------------------------------------
// Gradients, every one in userSpaceOnUse.

/**
 * A linear gradient whose coordinates `m` maps into user space, written as
 * one with no transform. Its colour at p depends only on t(p) = a·p + b, and
 * that is still so after any affine map, though the gradient's line may no
 * longer cross its lines of equal colour square on. Written from its start
 * point, moved by `m`, to that point plus a/|a|², it has the same t
 * everywhere: on a shape that isn't square, a fade from corner to corner
 * keeps its colour running along the other diagonal.
 */
function linearAttributes(g: LinearGradient, m: Matrix): Record<string, string> {
  const dx = g.x2 - g.x1;
  const dy = g.y2 - g.y1;
  const dd = dx * dx + dy * dy;
  const p1 = applyToPoint(m, { x: g.x1, y: g.y1 });
  let p2 = p1; // SVG paints a gradient with no length in its last stop's colour.
  if (dd > 0) {
    const [i0, i1, i2, i3] = invert(m);
    const ax = (i0 * dx + i1 * dy) / dd;
    const ay = (i2 * dx + i3 * dy) / dd;
    const aa = ax * ax + ay * ay;
    p2 = { x: p1.x + ax / aa, y: p1.y + ay / aa };
  }
  return { x1: str(coord(p1.x)), y1: str(coord(p1.y)), x2: str(coord(p2.x)), y2: str(coord(p2.y)) };
}

/** An angle in degrees as the same line through the origin, in (-90, 90]. */
function axisAngle(degrees: number): number {
  let a = degrees % 180;
  if (a <= -90) a += 180;
  else if (a > 90) a -= 180;
  return a;
}

/**
 * A radial gradient whose coordinates `m` maps into user space. Its circle
 * becomes an ellipse there. A circle is written as one, with no transform; an
 * oval as a unit circle under translate(cx cy) rotate(angle) scale(rx ry),
 * the form Figma writes.
 */
function radialAttributes(g: RadialGradient, m: Matrix): Record<string, string | undefined> {
  const c = applyToPoint(m, { x: g.cx, y: g.cy });
  const e = transformEllipse(m, g.r, g.r, 0);
  if (Math.abs(e.rx - e.ry) <= 1e-9 * Math.max(e.rx, e.ry)) {
    return { cx: str(coord(c.x)), cy: str(coord(c.y)), r: str(coord((e.rx + e.ry) / 2)) };
  }
  const turn = angle(axisAngle(e.rotation));
  const rotate = turn === 0 ? '' : ` rotate(${str(turn)})`;
  return {
    cx: '0',
    cy: '0',
    r: '1',
    gradientTransform: `translate(${str(coord(c.x))} ${str(coord(c.y))})${rotate} scale(${str(coord(e.rx))} ${str(coord(e.ry))})`,
  };
}

/** The gradient element, placed by `m`: from the gradient's coordinates (before its own transform) to user space. */
function gradientElement(id: string, g: Gradient, m: Matrix): XmlElement {
  const full = multiply(m, g.transform ?? IDENTITY);
  const stops = g.stops.map((s) =>
    element('stop', {
      offset: str(fine(s.offset)),
      'stop-color': colorToHex(s.color),
      'stop-opacity': fine(s.opacity) === 1 ? undefined : str(fine(s.opacity)),
    }),
  );
  const common = { id, gradientUnits: 'userSpaceOnUse' };
  if (g.kind === 'linear') return element('linearGradient', { ...common, ...linearAttributes(g, full) }, stops);
  return element('radialGradient', { ...common, ...radialAttributes(g, full) }, stops);
}

function solidAttributes(p: SolidPaint): Record<string, string | undefined> {
  const opacity = fine(p.opacity);
  return { fill: colorToHex(p.color), 'fill-opacity': opacity === 1 ? undefined : str(opacity) };
}

// ---------------------------------------------------------------------------

interface Placed {
  shape: Shape;
  /** Moved and rounded: what the element draws. */
  geometry: Geometry;
}

/**
 * Ids for the shared-gradient copies turned shapes get: <shape id>-paint, or
 * the first <shape id>-paint-N no other id in the file uses.
 */
function copyIds(doc: LogoDocument, placed: Placed[]): Map<string, string> {
  const used = new Set<string>([...doc.gradients.map((g) => g.id), ...(doc.glows ?? []).map((g) => g.id)]);
  for (const { shape } of placed) {
    used.add(shape.id);
    if (shape.paint.kind === 'gradient') used.add(ownGradientElementId(shape.id));
  }
  const ids = new Map<string, string>();
  for (const { shape, geometry } of placed) {
    if (shape.paint.kind !== 'shared' || isIdentity(geometryTransform(geometry))) continue;
    const base = ownGradientElementId(shape.id);
    let id = base;
    for (let k = 2; used.has(id); k++) id = `${base}-${k}`;
    used.add(id);
    ids.set(shape.id, id);
  }
  return ids;
}

/** A clean SVG as an XML tree, before it is written out. */
export interface CleanSvg {
  /** The root <svg> element. Each shape's element carries the shape's id. */
  root: XmlElement;
  /** The logo's box in document units: the file's coordinates are the document's moved by -box.x, -box.y. */
  box: Bounds;
}

/**
 * Builds one of the two clean SVGs as an XML tree (see exportSvg). The
 * favicons start from it. Throws as exportSvg does.
 */
export function cleanSvg(doc: LogoDocument, version: SvgVersion): CleanSvg {
  assertValidDocument(doc);
  const box = logoBounds(doc);
  if (!box) throw new ExportError('The document has no shapes to export');
  const toBox = translation(-box.x, -box.y);

  const placed: Placed[] = [];
  for (const shape of [...doc.shapes].sort((a, b) => a.order - b.order)) {
    const geometry = roundGeometry(shift(shape.geometry, -box.x, -box.y));
    if (geometry) placed.push({ shape, geometry });
  }
  if (!placed.length) throw new ExportError('Every shape is too small to draw at 0.01 units');

  const defs: XmlElement[] = [];
  const fills = new Map<string, Record<string, string | undefined>>();
  const glowsAbove = new Map<string, XmlElement[]>();
  if (version === 'flat') {
    for (const { shape } of placed) fills.set(shape.id, solidAttributes(shape.flat));
  } else {
    const copies = copyIds(doc, placed);
    const sharedUsed = new Set<string>();
    const own: XmlElement[] = [];
    for (const { shape, geometry } of placed) {
      const paint: Paint = shape.paint;
      if (paint.kind === 'solid') {
        fills.set(shape.id, solidAttributes(paint));
      } else if (paint.kind === 'gradient') {
        // Box units to the element's own coordinates: inside a turned
        // shape's rotate(), those are the shape's unturned ones.
        const b = localBounds(geometry)!;
        const id = ownGradientElementId(shape.id);
        own.push(gradientElement(id, paint.gradient, [b.width, 0, 0, b.height, b.x, b.y]));
        fills.set(shape.id, { fill: `url(#${id})` });
      } else {
        const copy = copies.get(shape.id);
        if (copy === undefined) {
          sharedUsed.add(paint.gradientId);
          fills.set(shape.id, { fill: `url(#${paint.gradientId})` });
        } else {
          // SVG places a userSpaceOnUse gradient in the element's own
          // coordinates, which rotate() turns: this copy is turned back.
          const shared = doc.gradients.find((g) => g.id === paint.gradientId)!.gradient;
          own.push(gradientElement(copy, shared, multiply(invert(geometryTransform(geometry)), toBox)));
          fills.set(shape.id, { fill: `url(#${copy})` });
        }
      }
    }
    // Each glow, its outline once per gradient, directly above the topmost shape it lies over.
    for (const [top, glows] of glowsByTopShape(doc)) {
      const drawn: XmlElement[] = [];
      for (const g of glows) {
        const geometry = roundGeometry(shift(g.geometry, -box.x, -box.y));
        if (!geometry) continue;
        const { name, attrs } = geometryElement(geometry);
        for (const id of g.gradientIds) sharedUsed.add(id);
        drawn.push(element('g', { id: g.id }, g.gradientIds.map((id) => element(name, { ...attrs, fill: `url(#${id})` }))));
      }
      glowsAbove.set(top, drawn);
    }
    for (const sg of doc.gradients) if (sharedUsed.has(sg.id)) defs.push(gradientElement(sg.id, sg.gradient, toBox));
    defs.push(...own);
  }

  const children: XmlElement[] = [];
  if (defs.length) children.push(element('defs', {}, defs));
  // A glow follows the topmost shape it lies over, or, if rounding left that one out, the shape drawn last before it.
  const order = new Map(doc.shapes.map((s) => [s.id, s.order]));
  const glowsLeft = [...glowsAbove].sort((a, b) => order.get(a[0])! - order.get(b[0])!);
  placed.forEach(({ shape, geometry }, k) => {
    const { name, attrs } = geometryElement(geometry);
    children.push(element(name, { id: shape.id, ...attrs, ...fills.get(shape.id) }));
    const next = placed[k + 1]?.shape.order ?? Infinity;
    while (glowsLeft.length && order.get(glowsLeft[0]![0])! < next) children.push(...glowsLeft.shift()![1]);
  });
  const root = element(
    'svg',
    { xmlns: SVG_NAMESPACE, width: str(box.width), height: str(box.height), viewBox: `0 0 ${str(box.width)} ${str(box.height)}` },
    children,
  );
  return { root, box };
}

/** An SVG file's text: the XML declaration and the tree. */
export function svgFileText(root: XmlElement): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n${writeXml(root)}\n`;
}

/**
 * Writes one of the two clean SVGs: the logo's shapes and their paint as
 * plain SVG for editors, with none of the model's own data (docs/EXPORT.md,
 * "Clean SVGs"). The viewBox is the logo's box moved to start at 0 0, and the
 * background is left out. Throws InvalidDocumentError for a document that
 * breaks the model's rules, and ExportError for one with no shapes to draw.
 */
export function exportSvg(doc: LogoDocument, options: SvgExportOptions = {}): string {
  return svgFileText(cleanSvg(doc, options.version ?? 'gradient').root);
}
