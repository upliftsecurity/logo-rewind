// Separation on the test logos, checked against their manifests: the shapes
// each splits into, its fades, and the warnings it raises.
import { createHash } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import {
  SEPARATION_LAYERS,
  createDocument,
  documentToSvg,
  separate,
  svgToDocument,
  validateDocument,
  type ImageLayer,
  type LabelLayer,
  type LogoDocument,
} from '@logo-rewind/engine';
import { fixtureIds, loadFixture } from '../src/node.ts';
import type { FixtureManifest, Point } from '../src/manifest.ts';

const separated = new Map<string, { doc: LogoDocument; manifest: FixtureManifest }>();
function separation(id: string): { doc: LogoDocument; manifest: FixtureManifest } {
  let s = separated.get(id);
  if (!s) {
    const f = loadFixture(id);
    s = { doc: separate(createDocument(f.image, id)), manifest: f.manifest };
    separated.set(id, s);
  }
  return s;
}

/**
 * A document with each pixel array replaced by its type, length and hash:
 * comparing typed arrays of millions of entries runs vitest out of memory.
 */
function digest(value: unknown): unknown {
  if (ArrayBuffer.isView(value)) {
    const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    return { [value.constructor.name]: (value as unknown as ArrayLike<number>).length, sha1: createHash('sha1').update(bytes).digest('hex') };
  }
  if (Array.isArray(value)) return value.map(digest);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, digest(v)]));
  return value;
}

const labelsOf = (doc: LogoDocument) => doc.layers.find((l) => l.id === SEPARATION_LAYERS.labels) as LabelLayer;

/** The label under a manifest point (a pixel of source.png). */
function labelAt(doc: LogoDocument, [x, y]: Point): number {
  const source = doc.layers.find((l) => l.id === 'source') as ImageLayer;
  const labels = labelsOf(doc);
  const s = source.bounds.width / source.image.width;
  const fx = Math.round(source.bounds.x + (x + 0.5) * s - 0.5);
  const fy = Math.round(source.bounds.y + (y + 0.5) * s - 0.5);
  return labels.data[fy * labels.width + fx]!;
}

/** Each shape's regions, and each region's shapes. */
function regions(id: string): { ofShape: Map<string, Set<number>>; ofRegion: Map<number, Set<string>>; count: number } {
  const { doc, manifest } = separation(id);
  const ofShape = new Map<string, Set<number>>();
  const ofRegion = new Map<number, Set<string>>();
  for (const shape of manifest.shapes) {
    const ls = new Set(shape.points.map((p) => labelAt(doc, p)));
    ofShape.set(shape.id, ls);
    for (const l of ls) ofRegion.set(l, (ofRegion.get(l) ?? new Set()).add(shape.id));
  }
  return { ofShape, ofRegion, count: labelsOf(doc).paints!.length };
}

/**
 * Shapes that come out split where #4 allows a correction: a junction under
 * 3 px wide, one merge each. The wordmark K in concept-c-kansei meets its
 * arms through a bridge 1 to 2 px wide (fixtures/logos/README.md).
 */
const ALLOWED_SPLITS: Record<string, Record<string, number>> = {
  'concept-c-kansei': { 'letter-K': 2 },
};

/**
 * Where the knot's bands pass under one another, from its manifest: a band
 * that darkens into the background where it passes under another, and the
 * bands that meet at a notch where one band's end darkens.
 */
const KNOT_CROSSINGS = [
  ['loop-top-left', 'loop-bottom-left'],
  ['arm-top', 'hook-right'],
  ['loop-bottom-right', 'hook-right'],
  ['arm-bottom', 'loop-bottom-left'],
  ['arm-left', 'loop-top-left'],
  ['arm-left', 'arm-top'],
  ['hook-right', 'loop-top-left'],
  ['loop-bottom-left', 'loop-bottom-right'],
].map((pair) => pair.sort().join(' '));

describe('separation on the test logos', { timeout: 600_000 }, () => {
  const ids = fixtureIds();

  test.each(ids)('%s splits into the shapes its manifest lists, with no specks', (id) => {
    const { doc } = separation(id);
    expect(validateDocument(doc)).toEqual([]);
    const { ofShape, ofRegion, count } = regions(id);
    expect(ofRegion.has(0), 'a point on the background').toBe(false);
    // No region holds two shapes, and every region holds a shape: no specks.
    for (const [l, shapes] of ofRegion) expect([...shapes], `region ${l}`).toHaveLength(1);
    expect(ofRegion.size).toBe(count);
    for (const [shape, ls] of ofShape) expect(ls.size, shape).toBe(ALLOWED_SPLITS[id]?.[shape] ?? 1);
  });

  test.each(ids)('%s: every shape the manifest marks as a fade is exactly one region', (id) => {
    const { manifest } = separation(id);
    const { ofShape, ofRegion } = regions(id);
    for (const shape of manifest.shapes.filter((s) => s.paint === 'simple-fade')) {
      const ls = [...ofShape.get(shape.id)!];
      expect(ls, shape.id).toHaveLength(1);
      expect([...ofRegion.get(ls[0]!)!], shape.id).toEqual([shape.id]);
    }
  });

  test.each(ids)('%s: the shading-order warning fires on the knot, at its crossings, and nowhere else', (id) => {
    const { doc, manifest } = separation(id);
    const order = labelsOf(doc).warnings!.filter((w) => w.kind === 'shading-order');
    if (id !== 'concept-b-knot') {
      expect(order).toEqual([]);
      return;
    }
    expect(order.length).toBeGreaterThanOrEqual(3);
    const shapeOf = new Map<number, string>();
    for (const shape of manifest.shapes) for (const p of shape.points) shapeOf.set(labelAt(doc, p), shape.id);
    for (const w of order) {
      const pair = w.labelIds.map((l) => shapeOf.get(l)!);
      expect(KNOT_CROSSINGS, pair.join(' over ')).toContain(pair.sort().join(' '));
      expect(w.places.length).toBeGreaterThan(0);
    }
  });

  test.each(ids)('%s raises no effects warning', (id) => {
    const { doc } = separation(id);
    expect(labelsOf(doc).warnings!.filter((w) => w.kind !== 'shading-order')).toEqual([]);
  });

  test('the transparent eye keeps its transparency: no background colour', () => {
    expect(separation('concept-d-kansei-eye-transparent').doc.background).toBeNull();
    expect(separation('concept-d-kansei-eye').doc.background).not.toBeNull();
  });

  test("the knot's separation reads back exactly from its SVG form, warnings and all", () => {
    const { doc } = separation('concept-b-knot');
    const { document, warnings } = svgToDocument(documentToSvg(doc));
    expect(warnings).toEqual([]);
    expect(digest(document)).toStrictEqual(digest(doc));
  });
});
