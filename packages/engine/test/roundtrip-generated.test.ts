import { describe, expect, it } from 'vitest';
import {
  documentToSvg,
  svgToDocument,
  validateDocument,
  type Color,
  type Contour,
  type Geometry,
  type Gradient,
  type LogoDocument,
  type Matrix,
  type Paint,
  type Segment,
  type Shape,
} from '../src/index.ts';

// Seeded random documents, to back the promise that every document the
// validator accepts comes back exactly from its SVG form. Values are drawn
// from pools that include the awkward ones: -0, tiny, huge and repeating
// fractions, identity transforms, and ids shaped like the SVG form's own
// derived ids.

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const COORDS = [0, -0, 1, -1, 0.5, 1 / 3, 2 / 3, 1e-7, 5e-324, 1e21, -123.456, 99.999999999, 400, 1024.25];
const POSITIVE = [0.5, 1, 7.25, 1 / 3, 1e-7, 1e21, 640, 12.5];
const UNIT = [0, -0, 1, 0.5, 1 / 3, 0.999999, 1e-9];
const ANGLES = [0, -0, 30, -35, 45.5, 90, 180, 1e-9, 359.999];
const IDS = ['a', 'b', 'a-paint', 'b-paint', 'shape-1', 'shape-2', 'glow', 'x.y', '_z', 'Q9', 'glow-2', 'paint'];

describe('generated documents', () => {
  it('every valid one comes back exactly, and writes the same SVG again', () => {
    const random = rng(20261202);
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(random() * xs.length)]!;
    const chance = (p: number) => random() < p;
    const color = (): Color => ({ r: Math.floor(random() * 256), g: Math.floor(random() * 256), b: Math.floor(random() * 256) });
    const point = () => ({ x: pick(COORDS), y: pick(COORDS) });
    const matrix = (): Matrix | undefined =>
      chance(0.3) ? [1, 0, 0, 1, 0, 0] : chance(0.4) ? [pick(POSITIVE), pick(UNIT), pick(UNIT), pick(POSITIVE), pick(COORDS), pick(COORDS)] : undefined;
    const gradient = (): Gradient => {
      const n = chance(0.5) ? 2 : 3;
      const offsets = Array.from({ length: n }, () => pick(UNIT)).sort((x, y) => x - y);
      const stops = offsets.map((offset) => ({ offset, color: color(), opacity: pick(UNIT) }));
      const t = matrix();
      const g: Gradient = chance(0.5)
        ? { kind: 'linear', x1: pick(COORDS), y1: pick(COORDS), x2: pick(COORDS), y2: pick(COORDS), stops }
        : { kind: 'radial', cx: pick(COORDS), cy: pick(COORDS), r: pick(POSITIVE), stops };
      if (t) g.transform = t;
      return g;
    };
    const segment = (): Segment => {
      const r = random();
      if (r < 0.4) return { kind: 'line', to: point() };
      if (r < 0.75) return { kind: 'cubic', c1: point(), c2: point(), to: point() };
      return { kind: 'arc', rx: pick(POSITIVE), ry: pick(POSITIVE), rotation: pick(ANGLES), largeArc: chance(0.5), sweep: chance(0.5), to: point() };
    };
    const geometry = (): Geometry => {
      const r = random();
      if (r < 0.4) {
        const contours: Contour[] = Array.from({ length: 1 + Math.floor(random() * 3) }, () => ({
          start: point(),
          segments: Array.from({ length: Math.floor(random() * 5) }, segment),
          closed: chance(0.6),
        }));
        return { kind: 'path', contours, fillRule: chance(0.5) ? 'nonzero' : 'evenodd' };
      }
      if (r < 0.55) return { kind: 'circle', cx: pick(COORDS), cy: pick(COORDS), r: pick(POSITIVE) };
      if (r < 0.7) return { kind: 'ellipse', cx: pick(COORDS), cy: pick(COORDS), rx: pick(POSITIVE), ry: pick(POSITIVE), rotation: pick(ANGLES) };
      const width = pick(POSITIVE);
      const height = pick(POSITIVE);
      if (r < 0.85) return { kind: 'rect', x: pick(COORDS), y: pick(COORDS), width, height, rotation: pick(ANGLES) };
      return { kind: 'roundedRect', x: pick(COORDS), y: pick(COORDS), width, height, rx: width / 2, ry: height / 4, rotation: pick(ANGLES) };
    };

    let valid = 0;
    let tried = 0;
    while (valid < 300 && tried < 5000) {
      tried++;
      const shared = Array.from({ length: Math.floor(random() * 3) }, () => ({ id: pick(IDS), gradient: gradient() }));
      const shapes: Shape[] = Array.from({ length: 1 + Math.floor(random() * 4) }, (_, i) => {
        const paintKind = random();
        const paint: Paint =
          paintKind < 0.4 || shared.length === 0
            ? paintKind < 0.2
              ? { kind: 'solid', color: color(), opacity: pick(UNIT) }
              : { kind: 'gradient', gradient: gradient() }
            : { kind: 'shared', gradientId: pick(shared).id };
        const s: Shape = {
          id: pick(IDS),
          order: chance(0.2) ? pick([-0, 0.5, -3, 1e-7]) : i,
          geometry: geometry(),
          paint,
          flat: { kind: 'solid', color: color(), opacity: pick(UNIT) },
        };
        if (chance(0.4)) s.labelId = pick([1, 2, 255, 256, 65535]);
        return s;
      });
      const doc: LogoDocument = {
        version: pick(['v', 'v-2', 'with "quotes" & <angles>']),
        width: pick(POSITIVE),
        height: pick(POSITIVE),
        background: chance(0.5) ? color() : null,
        layers: chance(0.3)
          ? [{ kind: 'labels', id: pick(IDS), bounds: { x: pick(COORDS), y: pick(COORDS), width: 3, height: 2 }, width: 3, height: 2, data: Uint16Array.from([0, 1, 2, 65535, 300, 0]) }]
          : [],
        gradients: shared,
        shapes,
        regions: chance(0.4) ? [{ id: pick(IDS), flags: chance(0.5) ? ['lettering'] : [], shapeIds: [shapes[0]!.id], labelIds: [1] }] : [],
      };
      if (validateDocument(doc).length) continue;
      valid++;
      const svg = documentToSvg(doc);
      const { document, warnings } = svgToDocument(svg);
      expect(warnings).toEqual([]);
      expect(document).toStrictEqual({ ...doc, shapes: [...doc.shapes].sort((x, y) => x.order - y.order) });
      expect(documentToSvg(document)).toBe(svg);
    }
    expect(valid).toBe(300);
  });
});
