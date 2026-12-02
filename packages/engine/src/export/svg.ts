// The clean SVGs: the logo as plain SVG for Figma, Illustrator and Inkscape
// (docs/EXPORT.md, "Clean SVGs").
import type {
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
import { geometryTransform, localBounds, rotationCenter } from '../model/geometry.ts';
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
  /** Decimal places for angles (degrees), gradient stop offsets and opacities. */
  FINE_PLACES: 3,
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

function roundSegment(s: Segment): Segment {
  switch (s.kind) {
    case 'line':
      return { kind: 'line', to: roundPoint(s.to) };
    case 'cubic':
      return { kind: 'cubic', c1: roundPoint(s.c1), c2: roundPoint(s.c2), to: roundPoint(s.to) };
    case 'arc':
      // A radius rounded to 0 would make SVG draw a straight line instead.
      return {
        kind: 'arc',
        rx: Math.max(coord(s.rx), 0.01),
        ry: Math.max(coord(s.ry), 0.01),
        rotation: fine(s.rotation),
        largeArc: s.largeArc,
        sweep: s.sweep,
        to: roundPoint(s.to),
      };
  }
}

/** True when the segment draws nothing from `at`: a line or arc to where it starts, a cubic all at one point. */
function drawsNothing(at: Point, s: Segment): boolean {
  if (!samePoint(at, s.to)) return false;
  return s.kind !== 'cubic' || (samePoint(at, s.c1) && samePoint(at, s.c2));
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
        let at = start;
        for (const s of c.segments) {
          const r = roundSegment(s);
          if (drawsNothing(at, r)) continue;
          segments.push(r);
          at = r.to;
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
      return rx > 0 && ry > 0 ? { kind: 'ellipse', cx: coord(g.cx), cy: coord(g.cy), rx, ry, rotation: fine(g.rotation) } : null;
    }
    case 'rect':
    case 'roundedRect': {
      const [x, width] = roundSpan(g.x, g.width);
      const [y, height] = roundSpan(g.y, g.height);
      if (!(width > 0 && height > 0)) return null;
      const rotation = fine(g.rotation);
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
  const angle = fine(axisAngle(e.rotation));
  const turn = angle === 0 ? '' : ` rotate(${str(angle)})`;
  return {
    cx: '0',
    cy: '0',
    r: '1',
    gradientTransform: `translate(${str(coord(c.x))} ${str(coord(c.y))})${turn} scale(${str(coord(e.rx))} ${str(coord(e.ry))})`,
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
  const used = new Set<string>(doc.gradients.map((g) => g.id));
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

/**
 * Writes one of the two clean SVGs: the logo's shapes and their paint as
 * plain SVG for editors, with none of the model's own data (docs/EXPORT.md,
 * "Clean SVGs"). The viewBox is the logo's box moved to start at 0 0, and the
 * background is left out. Throws InvalidDocumentError for a document that
 * breaks the model's rules, and ExportError for one with no shapes to draw.
 */
export function exportSvg(doc: LogoDocument, options: SvgExportOptions = {}): string {
  const version = options.version ?? 'gradient';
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
    for (const sg of doc.gradients) if (sharedUsed.has(sg.id)) defs.push(gradientElement(sg.id, sg.gradient, toBox));
    defs.push(...own);
  }

  const children: XmlElement[] = [];
  if (defs.length) children.push(element('defs', {}, defs));
  for (const { shape, geometry } of placed) {
    const { name, attrs } = geometryElement(geometry);
    children.push(element(name, { id: shape.id, ...attrs, ...fills.get(shape.id) }));
  }
  const root = element(
    'svg',
    { xmlns: SVG_NAMESPACE, width: str(box.width), height: str(box.height), viewBox: `0 0 ${str(box.width)} ${str(box.height)}` },
    children,
  );
  return `<?xml version="1.0" encoding="UTF-8"?>\n${writeXml(root)}\n`;
}
