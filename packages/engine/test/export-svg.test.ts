import { NodeRasterizer } from '@logo-rewind/raster-node';
import { describe, expect, it } from 'vitest';
import {
  ExportError,
  IDENTITY,
  SVG_EXPORT,
  arcToCenter,
  exportSvg,
  geometryTransform,
  isIdentity,
  logoBounds,
  multiply,
  ownGradientFromLogoSpace,
  ownGradientToLogoSpace,
  parsePathData,
  parseXml,
  pointOnCenterArc,
  svgToDocument,
  transformGeometry,
  translation,
  typedToPath,
  validateDocument,
  type Geometry,
  type ArcSegment,
  type LogoDocument,
  type PathGeometry,
  type Point,
  type RgbaImage,
  type Segment,
  type Shape,
  type SvgVersion,
  type XmlElement,
} from '../src/index.ts';
import { viewSvg } from '../src/measure/render.ts';
import { everyKind, exportFixtures } from './export-documents.ts';

const rasterizer = new NodeRasterizer();
const fixtures = exportFixtures();
const versions: SvgVersion[] = ['gradient', 'flat'];
const cases = fixtures.flatMap(([name, doc]) => versions.map((version) => [name, version, doc] as const));

const ALLOWED = new Set(['svg', 'defs', 'linearGradient', 'radialGradient', 'stop', 'path', 'circle', 'ellipse', 'rect']);

function elements(root: XmlElement): XmlElement[] {
  const out: XmlElement[] = [root];
  for (const c of root.children) if (c.type === 'element') out.push(...elements(c));
  return out;
}

const attr = (el: XmlElement, name: string) => el.attributes.get(name);
const num = (el: XmlElement, name: string) => Number(attr(el, name));
const decimals = (text: string) => (text.split('.')[1] ?? '').length;
const numbersIn = (text: string) => text.match(/-?\d*\.?\d+(?:e-?\d+)?/g) ?? [];

function exported(doc: LogoDocument, version: SvgVersion) {
  const svg = exportSvg(doc, { version });
  const root = parseXml(svg);
  const all = elements(root);
  const drawn = root.children.filter((c): c is XmlElement => c.type === 'element' && c.name !== 'defs');
  const gradients = all.filter((e) => e.name === 'linearGradient' || e.name === 'radialGradient');
  return { svg, root, all, drawn, gradients };
}

/** The exported shapes' outlines, read back: moved to the box and rounded, as the file draws them. */
function exportedOutlines(svg: string): Map<string, Geometry> {
  const { document, warnings } = svgToDocument(svg, { version: 'read-back' });
  expect(warnings).toEqual([]);
  return new Map(document.shapes.map((s) => [s.id, s.geometry]));
}

/**
 * The document as the model means it, in its own SVG form, on the exported
 * outlines: each shape's paint (or flat colour) from the model, shared
 * gradients moved with the box, and every turned ellipse and rect written as
 * a path with its own gradient carried along, so nothing depends on how a
 * viewer places gradients inside rotate().
 *
 * The outlines are the exported ones because Skia, which draws both, turns
 * curves into straight pieces up to a quarter of a pixel off, and how it
 * splits a curve jumps with tiny changes to its numbers: moving the Kansei
 * redraw by whole pixels changed one edge pixel of its "a" by 30%, and the
 * 0.01 rounding changed 7 edge pixels of the lotus by up to 3%. Drawing the
 * same outlines takes those jumps out, so 1% checks the paint; the outlines
 * themselves are checked against the model's in numbers (below).
 */
function reference(doc: LogoDocument, version: SvgVersion, outlines: Map<string, Geometry>): LogoDocument {
  const box = logoBounds(doc)!;
  const toBox = translation(-box.x, -box.y);
  const shapes = doc.shapes.flatMap((s): Shape[] => {
    const geometry = outlines.get(s.id);
    if (!geometry) return [];
    const paint = version === 'flat' ? s.flat : s.paint;
    const turn = geometryTransform(geometry);
    if (isIdentity(turn)) return [{ ...s, geometry, paint }];
    const outline = transformGeometry(typedToPath({ ...geometry, rotation: 0 } as typeof geometry), turn);
    if (paint.kind !== 'gradient') return [{ ...s, geometry: outline, paint }];
    const own = ownGradientFromLogoSpace(outline, ownGradientToLogoSpace(geometry, paint.gradient));
    return [{ ...s, geometry: outline, paint: { kind: 'gradient', gradient: own } }];
  });
  const gradients =
    version === 'flat'
      ? []
      : doc.gradients.map((g) => ({ ...g, gradient: { ...g.gradient, transform: multiply(toBox, g.gradient.transform ?? IDENTITY) } }));
  return { ...doc, width: box.width, height: box.height, layers: [], regions: [], gradients, shapes };
}

// The exporter checks 33 points along each arc; this checks 257 along every segment.
const REACH = SVG_EXPORT.OUTLINE_TOLERANCE + 0.001;
const SHARES = Array.from({ length: 257 }, (_, i) => i / 256);
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** A segment's point at share f of it: along a line, at t on a cubic, at that share of an arc's sweep. */
function pointAt(from: Point, s: Segment, f: number): Point {
  if (s.kind === 'cubic') {
    const m = 1 - f;
    const [a, b, c, d] = [m * m * m, 3 * m * m * f, 3 * m * f * f, f * f * f];
    return { x: a * from.x + b * s.c1.x + c * s.c2.x + d * s.to.x, y: a * from.y + b * s.c1.y + c * s.c2.y + d * s.to.y };
  }
  if (s.kind === 'arc') {
    const c = arcToCenter(from, s);
    if (c) return pointOnCenterArc(c, c.startAngle + f * c.sweepAngle);
  }
  return { x: from.x + (s.to.x - from.x) * f, y: from.y + (s.to.y - from.y) * f };
}

/** The geometry as drawn: typed shapes as paths, turned by their rotation, all moved by (dx, dy). */
function drawnOutline(g: Geometry, dx: number, dy: number): PathGeometry {
  const path = transformGeometry(typedToPath({ ...g, rotation: 0 } as typeof g), geometryTransform(g)) as PathGeometry;
  const at = (p: Point): Point => ({ x: p.x + dx, y: p.y + dy });
  const move = (s: Segment): Segment => (s.kind === 'cubic' ? { ...s, c1: at(s.c1), c2: at(s.c2), to: at(s.to) } : { ...s, to: at(s.to) });
  return { ...path, contours: path.contours.map((c) => ({ start: at(c.start), segments: c.segments.map(move), closed: c.closed })) };
}

/**
 * How far the exported outline is drawn from the model's. Matched segment by
 * segment, it is the largest distance between their points at the same share
 * of each, a bound on how far either strays from the other. A segment
 * rounding dropped counts how far its points stray from where the export
 * already is, and a contour dropped whole how far it strays from its start.
 * Infinity when the written outline has a segment or contour the model's
 * hasn't.
 */
function outlineGap(model: PathGeometry, written: PathGeometry): number {
  let gap = 0;
  let w = 0;
  for (const mc of model.contours) {
    const wc = written.contours[w];
    if (!wc || distance(wc.start, mc.start) > REACH || wc.closed !== mc.closed) {
      let from = mc.start;
      for (const s of mc.segments) {
        for (const f of SHARES) gap = Math.max(gap, distance(pointAt(from, s, f), mc.start));
        from = s.to;
      }
      continue;
    }
    w++;
    gap = Math.max(gap, distance(wc.start, mc.start));
    let k = 0;
    let modelFrom = mc.start;
    let writtenFrom = wc.start;
    for (const ms of mc.segments) {
      const ws = wc.segments[k];
      if (ws && ws.kind === ms.kind && distance(ws.to, ms.to) <= REACH) {
        for (const f of SHARES) gap = Math.max(gap, distance(pointAt(writtenFrom, ws, f), pointAt(modelFrom, ms, f)));
        writtenFrom = ws.to;
        k++;
      } else {
        for (const f of SHARES) gap = Math.max(gap, distance(pointAt(modelFrom, ms, f), writtenFrom));
      }
      modelFrom = ms.to;
    }
    if (k !== wc.segments.length) return Infinity;
  }
  return w === written.contours.length ? gap : Infinity;
}

/** The largest difference in any channel at any pixel, colour premultiplied by alpha, as a share of 255. */
function largestDifference(a: RgbaImage, b: RgbaImage): { share: number; at: { x: number; y: number } } {
  let worst = 0;
  let at = { x: -1, y: -1 };
  for (let p = 0; p < a.width * a.height; p++) {
    const i = p * 4;
    const aa = a.data[i + 3]! / 255;
    const ba = b.data[i + 3]! / 255;
    const diffs = [0, 1, 2].map((c) => Math.abs(a.data[i + c]! * aa - b.data[i + c]! * ba));
    diffs.push(Math.abs(a.data[i + 3]! - b.data[i + 3]!));
    const d = Math.max(...diffs);
    if (d > worst) {
      worst = d;
      at = { x: p % a.width, y: Math.floor(p / a.width) };
    }
  }
  return { share: worst / 255, at };
}

describe('exportSvg: fixtures', () => {
  it('the hand-made fixture is a valid document', () => {
    expect(validateDocument(everyKind())).toEqual([]);
  });

  it.each(cases)('%s, %s: valid XML using only the allowed elements, with none of the model data', (_name, version, doc) => {
    const { root, all, svg } = exported(doc, version);
    expect(root.name).toBe('svg');
    expect([...new Set(all.map((e) => e.name))].filter((n) => !ALLOWED.has(n))).toEqual([]);
    expect(svg).not.toMatch(/lr:|metadata|data:|xmlns:/);
    for (const e of all) for (const k of e.attributes.keys()) expect(k).not.toContain(':');
  });

  it.each(cases)('%s, %s: viewBox is the logo box moved to 0 0, with width and height to match', (_name, version, doc) => {
    const { root } = exported(doc, version);
    const box = logoBounds(doc)!;
    expect(attr(root, 'viewBox')).toBe(`0 0 ${box.width} ${box.height}`);
    expect([attr(root, 'width'), attr(root, 'height')]).toEqual([String(box.width), String(box.height)]);
  });

  it.each(cases)('%s, %s: every shape in painting order with its id; no background', (_name, version, doc) => {
    const { drawn } = exported(doc, version);
    const ids = [...doc.shapes].sort((a, b) => a.order - b.order).map((s) => s.id);
    expect(drawn.map((e) => attr(e, 'id'))).toEqual(ids);
  });

  it.each(cases)('%s, %s: no transforms, except a turned ellipse or rect turned about its own centre', (_name, version, doc) => {
    const { all } = exported(doc, version);
    for (const e of all) {
      const t = attr(e, 'transform');
      if (t === undefined) continue;
      expect(['ellipse', 'rect']).toContain(e.name);
      const m = /^rotate\((-?[\d.]+) (-?[\d.]+) (-?[\d.]+)\)$/.exec(t);
      expect(m, t).not.toBeNull();
      const centre = e.name === 'ellipse' ? [num(e, 'cx'), num(e, 'cy')] : [num(e, 'x') + num(e, 'width') / 2, num(e, 'y') + num(e, 'height') / 2];
      expect(Number(m![2])).toBeCloseTo(centre[0]!, 9);
      expect(Number(m![3])).toBeCloseTo(centre[1]!, 9);
      expect(Number(m![1])).not.toBe(0);
    }
  });

  it.each(cases)('%s, %s: gradients in userSpaceOnUse; a gradientTransform only on an oval radial fade', (_name, version, doc) => {
    const { gradients } = exported(doc, version);
    if (version === 'flat') expect(gradients).toEqual([]);
    for (const g of gradients) {
      expect(attr(g, 'gradientUnits')).toBe('userSpaceOnUse');
      const stops = g.children.filter((c): c is XmlElement => c.type === 'element');
      expect(stops.length).toBeGreaterThanOrEqual(2);
      expect(stops.length).toBeLessThanOrEqual(3);
      const t = attr(g, 'gradientTransform');
      if (t === undefined) continue;
      expect(g.name).toBe('radialGradient');
      expect([attr(g, 'cx'), attr(g, 'cy'), attr(g, 'r')]).toEqual(['0', '0', '1']);
      const m = /^translate\((-?[\d.]+) (-?[\d.]+)\)(?: rotate\((-?[\d.]+)\))? scale\(([\d.]+) ([\d.]+)\)$/.exec(t);
      expect(m, t).not.toBeNull();
      expect(m![4]).not.toBe(m![5]);
    }
  });

  it.each(cases)('%s, %s: coordinates to 0.01 (an arc\'s end and radii as they need), offsets and opacities to 0.001, angles to 0.0001', (_name, version, doc) => {
    const { all } = exported(doc, version);
    const COORDS = ['x', 'y', 'width', 'height', 'cx', 'cy', 'r', 'rx', 'ry', 'x1', 'y1', 'x2', 'y2'];
    const FINE = ['offset', 'stop-opacity', 'fill-opacity'];
    for (const e of all) {
      if (e.name === 'svg') continue;
      for (const k of COORDS) if (attr(e, k) !== undefined) expect(decimals(attr(e, k)!), `${e.name} ${k}`).toBeLessThanOrEqual(2);
      for (const k of FINE) if (attr(e, k) !== undefined) expect(decimals(attr(e, k)!), `${e.name} ${k}`).toBeLessThanOrEqual(3);
      // Angles keep 4 places; the centres and lengths in these, 3 at most.
      for (const k of ['transform', 'gradientTransform']) for (const n of numbersIn(attr(e, k) ?? '')) expect(decimals(n)).toBeLessThanOrEqual(4);
      const d = attr(e, 'd');
      if (d === undefined) continue;
      for (const c of parsePathData(d)) {
        // An arc's end may keep more places, to keep a short chord where the model has it (docs/EXPORT.md, "Arcs").
        const pts = [c.start, ...c.segments.flatMap((s) => (s.kind === 'cubic' ? [s.c1, s.c2, s.to] : s.kind === 'line' ? [s.to] : []))];
        for (const p of pts) for (const v of [p.x, p.y]) expect(decimals(String(v)), d).toBeLessThanOrEqual(2);
      }
      expect(d).toMatch(/^M[^a-zHVSQT]*$/);
    }
  });

  it.each(cases)('%s, %s: adds no points: each shape keeps its kind, and a path no more segments', (_name, version, doc) => {
    const { drawn } = exported(doc, version);
    const byId = new Map(doc.shapes.map((s) => [s.id, s]));
    for (const e of drawn) {
      const g = byId.get(attr(e, 'id')!)!.geometry;
      const kind = g.kind === 'roundedRect' ? 'rect' : g.kind;
      expect(e.name).toBe(kind);
      if (g.kind !== 'path') continue;
      const written = parsePathData(attr(e, 'd')!);
      expect(written.length).toBeLessThanOrEqual(g.contours.length);
      const count = (cs: typeof written) => cs.reduce((n, c) => n + c.segments.length, 0);
      expect(count(written)).toBeLessThanOrEqual(count(g.contours));
    }
  });

  it.each(cases)("%s, %s: every outline is drawn within 0.015 of the model's, moved to the box", (_name, version, doc) => {
    const box = logoBounds(doc)!;
    const outlines = exportedOutlines(exportSvg(doc, { version }));
    for (const s of doc.shapes) {
      const written = outlines.get(s.id);
      expect(written, s.id).toBeDefined();
      expect(outlineGap(drawnOutline(s.geometry, -box.x, -box.y), drawnOutline(written!, 0, 0)), s.id).toBeLessThanOrEqual(REACH);
    }
  });

  it.each(cases)(
    '%s, %s: drawn at the logo size, matches the document as the model means it within 1% per channel',
    async (_name, version, doc) => {
      const box = logoBounds(doc)!;
      const svg = exportSvg(doc, { version });
      const whole = { x: 0, y: 0, width: box.width, height: box.height };
      const [ours, model] = await Promise.all([
        rasterizer.rasterize(svg, box.width, box.height),
        rasterizer.rasterize(viewSvg(reference(doc, version, exportedOutlines(svg)), whole), box.width, box.height),
      ]);
      const diff = largestDifference(ours, model);
      expect(diff.share, `worst at ${diff.at.x},${diff.at.y}`).toBeLessThanOrEqual(0.01);
    },
    30_000,
  );

  it.each(fixtures)('%s: the flat version paints every shape in its flat colour', (_name, doc) => {
    const { drawn, all } = exported(doc, 'flat');
    expect(all.some((e) => e.name === 'defs')).toBe(false);
    const byId = new Map(doc.shapes.map((s) => [s.id, s]));
    for (const e of drawn) {
      const flat = byId.get(attr(e, 'id')!)!.flat;
      const hex = '#' + [flat.color.r, flat.color.g, flat.color.b].map((v) => v.toString(16).padStart(2, '0')).join('');
      expect(attr(e, 'fill')).toBe(hex);
      expect(attr(e, 'fill-opacity')).toBe(flat.opacity === 1 ? undefined : String(flat.opacity));
    }
  });

  it.each(fixtures)('%s: leaves the document as it was', (_name, doc) => {
    const before = structuredClone(doc);
    exportSvg(doc);
    exportSvg(doc, { version: 'flat' });
    expect(doc).toEqual(before);
  });
});

describe('exportSvg: paint', () => {
  const { drawn, gradients } = exported(everyKind(), 'gradient');
  const fill = (id: string) => attr(drawn.find((e) => attr(e, 'id') === id)!, 'fill');
  const gradient = (id: string) => gradients.find((g) => attr(g, 'id') === id);

  it('a shared gradient stays one gradient for the shapes that are not turned', () => {
    expect(fill('wave')).toBe('url(#sheen)');
    expect(fill('glow-disc')).toBe('url(#glow)');
    expect(fill('shadow')).toBe('url(#shade)');
    expect(gradients.filter((g) => attr(g, 'id') === 'sheen')).toHaveLength(1);
  });

  it('a turned shape on a shared gradient gets its own copy, named after the shape', () => {
    expect(fill('turned-card')).toBe('url(#turned-card-paint)');
    expect(fill('turned-pill')).toBe('url(#turned-pill-paint)');
    expect(fill('turned-shadow')).toBe('url(#turned-shadow-paint)');
    expect(gradient('turned-card-paint')?.name).toBe('linearGradient');
    expect(gradient('turned-pill-paint')?.name).toBe('radialGradient');
  });

  it('straight and circular fades need no gradientTransform, turned or not; oval ones do', () => {
    for (const id of ['back-card-paint', 'sheen', 'glow', 'turned-card-paint', 'turned-pill-paint', 'tilted-badge-paint', 'skewed-paint']) {
      expect(attr(gradient(id)!, 'gradientTransform'), id).toBeUndefined();
    }
    expect(attr(gradient('oval-paint')!, 'gradientTransform')).toBe('translate(483 99) scale(90 45)');
    expect(attr(gradient('shade')!, 'gradientTransform')).toBe('translate(413 139) rotate(52) scale(90 50)');
    // Turned back by the shape's 70°: the oval keeps its place in the logo.
    expect(attr(gradient('turned-shadow-paint')!, 'gradientTransform')).toMatch(/^translate\([\d.-]+ [\d.-]+\) rotate\(-18\) scale\(90 50\)$/);
  });

  it('the box moves everything by the same amount: here 37 and 21', () => {
    const disc = drawn.find((e) => attr(e, 'id') === 'glow-disc')!;
    expect([attr(disc, 'cx'), attr(disc, 'cy'), attr(disc, 'r')]).toEqual(['263', '229', '120']);
    expect([attr(gradient('glow')!, 'cx'), attr(gradient('glow')!, 'cy'), attr(gradient('glow')!, 'r')]).toEqual(['263', '229', '180']);
  });

  it('a segment that rounding shrinks to nothing is dropped', () => {
    const spark = drawn.find((e) => attr(e, 'id') === 'spark')!;
    expect(attr(spark, 'd')).toBe('M363 19 L403 59 L363 99 L323 59 Z');
    expect(attr(spark, 'fill-opacity')).toBe('0.6');
  });

  it('an evenodd path keeps its fill rule; a nonzero one leaves it to the default', () => {
    expect(attr(drawn.find((e) => attr(e, 'id') === 'ring')!, 'fill-rule')).toBe('evenodd');
    expect(attr(drawn.find((e) => attr(e, 'id') === 'wave')!, 'fill-rule')).toBeUndefined();
  });

  it('a fade to transparent keeps each stop’s opacity', () => {
    const stops = gradient('glow')!.children.filter((c): c is XmlElement => c.type === 'element');
    expect(stops.map((s) => [attr(s, 'offset'), attr(s, 'stop-color'), attr(s, 'stop-opacity')])).toEqual([
      ['0', '#ffb4c8', undefined],
      ['0.45', '#c878ff', '0.7'],
      ['1', '#7850ff', '0'],
    ]);
  });
});

describe('exportSvg: edge cases', () => {
  const card = (geometry: Shape['geometry'], paint: Shape['paint']): LogoDocument => ({
    version: 'v',
    width: 400,
    height: 300,
    background: null,
    layers: [],
    gradients: [],
    shapes: [{ id: 'card', order: 0, geometry, paint, flat: { kind: 'solid', color: { r: 0, g: 0, b: 0 }, opacity: 1 } }],
    regions: [],
  });
  const stops = [
    { offset: 0, color: { r: 0, g: 0, b: 0 }, opacity: 1 },
    { offset: 1, color: { r: 255, g: 255, b: 255 }, opacity: 1 },
  ];

  it("keeps a diagonal own fade's lines of equal colour: (0,0) to (1,1) on a 200 × 100 rect runs from (0,0) to (80,160)", () => {
    const doc = card({ kind: 'rect', x: 0, y: 0, width: 200, height: 100, rotation: 0 }, { kind: 'gradient', gradient: { kind: 'linear', x1: 0, y1: 0, x2: 1, y2: 1, stops } });
    const g = exported(doc, 'gradient').gradients[0]!;
    expect(['x1', 'y1', 'x2', 'y2'].map((k) => attr(g, k))).toEqual(['0', '0', '80', '160']);
  });

  it('writes a shared gradient only turned shapes use as their copies alone', () => {
    const doc: LogoDocument = {
      ...card({ kind: 'rect', x: 10, y: 10, width: 200, height: 100, rotation: 30 }, { kind: 'shared', gradientId: 'g' }),
      gradients: [{ id: 'g', gradient: { kind: 'linear', x1: 0, y1: 0, x2: 100, y2: 0, stops } }],
    };
    expect(exported(doc, 'gradient').gradients.map((g) => attr(g, 'id'))).toEqual(['card-paint']);
  });

  const arcDoc = (d: string) => card({ kind: 'path', fillRule: 'nonzero', contours: parsePathData(d) }, { kind: 'solid', color: { r: 0, g: 0, b: 0 }, opacity: 1 });
  const writtenArc = (doc: LogoDocument) => {
    const d = attr(exported(doc, 'gradient').drawn[0]!, 'd')!;
    const [contour] = parsePathData(d);
    return { d, contour: contour!, centre: arcToCenter(contour!.start, contour!.segments[0] as ArcSegment)! };
  };

  it('an arc whose radius just fits its ends stays a half circle once its ends are rounded', () => {
    // Rounded as numbers, this arc's centre would move 0.71 off the model's.
    const doc = arcDoc('M100.126 200.456 A49.999 49.999 0 0 1 200.124 200.456 Z');
    const { d, centre } = writtenArc(doc);
    expect(d).toBe('M0.13 50.46 A49.99 49.99 0 0 1 100.12 50.46 Z');
    expect(Math.hypot(centre.cx - 50.125, centre.cy - 50.456)).toBeLessThan(0.01);
    expect(Math.abs(centre.sweepAngle)).toBeCloseTo(Math.PI, 12);
    const box = logoBounds(doc)!;
    expect(outlineGap(drawnOutline(doc.shapes[0]!.geometry, -box.x, -box.y), drawnOutline(exportedOutlines(exportSvg(doc)).get('card')!, 0, 0))).toBeLessThanOrEqual(REACH);
  });

  it("an arc whose ends are close but round apart keeps its chord, so the circle doesn't swing about them", () => {
    // Rounded, the 0.011-long chord would turn 26° and draw the circle 26 units off.
    const doc = arcDoc('M100.004 50.0049 A50 50 0 1 1 100.0151 50.0051 Z');
    doc.shapes.push({ ...doc.shapes[0]!, id: 'anchor', order: 1, geometry: { kind: 'rect', x: 0, y: 0, width: 1, height: 1, rotation: 0 } });
    const { contour } = writtenArc(doc);
    const to = contour.segments[0]!.to;
    expect(to.x - contour.start.x).toBeCloseTo(0.0111, 9);
    expect(to.y - contour.start.y).toBeCloseTo(0.0002, 9);
    const box = logoBounds(doc)!;
    expect(outlineGap(drawnOutline(doc.shapes[0]!.geometry, -box.x, -box.y), drawnOutline(exportedOutlines(exportSvg(doc)).get('card')!, 0, 0))).toBeLessThanOrEqual(REACH);
  });

  it('an arc that goes nearly all the way round keeps its end beside its start', () => {
    // Its ends round to the same point, which would draw nothing.
    const doc = arcDoc('M150 100 A50 50 0 1 1 150.003 100.001 Z');
    const { contour, centre } = writtenArc(doc);
    expect(contour.start).not.toEqual(contour.segments[0]!.to);
    expect(Math.abs(centre.sweepAngle)).toBeGreaterThan(6.28);
    const box = logoBounds(doc)!;
    expect(outlineGap(drawnOutline(doc.shapes[0]!.geometry, -box.x, -box.y), drawnOutline(exportedOutlines(exportSvg(doc)).get('card')!, 0, 0))).toBeLessThanOrEqual(REACH);
  });

  it('a rounded rectangle is a rect with rx and ry', () => {
    const doc = card({ kind: 'roundedRect', x: 0, y: 0, width: 100, height: 50, rx: 10, ry: 5, rotation: 0 }, { kind: 'solid', color: { r: 1, g: 2, b: 3 }, opacity: 1 });
    const rect = exported(doc, 'gradient').drawn[0]!;
    expect([rect.name, attr(rect, 'rx'), attr(rect, 'ry'), attr(rect, 'fill')]).toEqual(['rect', '10', '5', '#010203']);
  });

  it('throws ExportError for a document with no shapes, or none big enough to draw', () => {
    expect(() => exportSvg({ ...everyKind(), shapes: [], gradients: [] })).toThrow(ExportError);
    const speck = card({ kind: 'circle', cx: 10.2, cy: 10.2, r: 0.004 }, { kind: 'solid', color: { r: 0, g: 0, b: 0 }, opacity: 1 });
    expect(() => exportSvg(speck)).toThrow(ExportError);
  });

  it('drops a shape rounding leaves with nothing to draw, and keeps the rest', () => {
    const doc = card({ kind: 'rect', x: 0, y: 0, width: 100, height: 50, rotation: 0 }, { kind: 'solid', color: { r: 0, g: 0, b: 0 }, opacity: 1 });
    doc.shapes.push({ ...doc.shapes[0]!, id: 'speck', order: 1, geometry: { kind: 'circle', cx: 20, cy: 20, r: 0.004 } });
    expect(exported(doc, 'gradient').drawn.map((e) => attr(e, 'id'))).toEqual(['card']);
  });
});

describe('exportSvg: arcs', () => {
  // A fixed sequence of numbers in [0, 1), so the arcs are the same on every run.
  let seed = 12345;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const black = { kind: 'solid', color: { r: 0, g: 0, b: 0 }, opacity: 1 } as const;
  const degrees = (d: number) => (d * Math.PI) / 180;
  const SWEEPS = [10, 45, 90, 179.9, 180, 180.1, 270, 300, 330, 350, 359, 359.9, 359.99].map(degrees);
  const arcs = SWEEPS.flatMap((sweep) =>
    [3, 20, 50, 200].flatMap((r) =>
      [1, 0.6].map((ratio) => {
        const arc = {
          cx: 300 + 400 * next(),
          cy: 300 + 400 * next(),
          rx: r * (1 + next() * 1e-3),
          ry: r * ratio,
          rotation: ratio === 1 ? 0 : 360 * next(),
          startAngle: 2 * Math.PI * next(),
          sweepAngle: next() < 0.5 ? sweep : -sweep,
        };
        const to = pointOnCenterArc(arc, arc.startAngle + arc.sweepAngle);
        const segment: ArcSegment = { kind: 'arc', rx: arc.rx, ry: arc.ry, rotation: arc.rotation, largeArc: sweep > Math.PI, sweep: arc.sweepAngle > 0, to };
        return [`${((sweep * 180) / Math.PI).toFixed(2)}° r ${r} ratio ${ratio}`, pointOnCenterArc(arc, arc.startAngle), segment] as const;
      }),
    ),
  );

  it.each(arcs)('%s: drawn within 0.015 of the model, wherever it sits off the grid', (_name, start, segment) => {
    const doc: LogoDocument = {
      version: 'v',
      width: 1000,
      height: 1000,
      background: null,
      layers: [],
      gradients: [],
      regions: [],
      shapes: [
        // Holds the box at 0 0, so the arc's numbers are rounded where they are.
        { id: 'anchor', order: 0, geometry: { kind: 'rect', x: 0, y: 0, width: 1, height: 1, rotation: 0 }, paint: black, flat: black },
        { id: 'arc', order: 1, geometry: { kind: 'path', fillRule: 'nonzero', contours: [{ start, segments: [segment], closed: false }] }, paint: black, flat: black },
      ],
    };
    const written = exportedOutlines(exportSvg(doc)).get('arc')!;
    expect(outlineGap(drawnOutline(doc.shapes[1]!.geometry, 0, 0), drawnOutline(written, 0, 0))).toBeLessThanOrEqual(REACH);
  });
});

describe('exportSvg: samples', () => {
  // The files the owner opens in Figma and Inkscape (fixtures/exports/README.md).
  // `npx vitest run -u` rewrites them after a change to export.
  it.each(fixtures)('%s: the committed samples are what export makes now', async (name, doc) => {
    await expect(exportSvg(doc)).toMatchFileSnapshot(`../../../fixtures/exports/${name}.svg`);
    await expect(exportSvg(doc, { version: 'flat' })).toMatchFileSnapshot(`../../../fixtures/exports/${name}-flat.svg`);
  });
});
