// Separation on the test logos, checked against their manifests: the shapes
// each splits into, its fades, its glows, its paint kinds, and the warnings
// it raises.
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
  type PaintKind,
} from '@logo-rewind/engine';
import { fixtureIds, loadFixture } from '../src/node.ts';
import type { FixtureManifest, PaintKind as ManifestPaint, Point } from '../src/manifest.ts';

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

/** The frame pixel under a manifest point (a pixel of source.png). */
function framePoint(doc: LogoDocument, [x, y]: Point): [number, number] {
  const source = doc.layers.find((l) => l.id === 'source') as ImageLayer;
  const s = source.bounds.width / source.image.width;
  return [Math.round(source.bounds.x + (x + 0.5) * s - 0.5), Math.round(source.bounds.y + (y + 0.5) * s - 0.5)];
}

/** The label under a manifest point. */
function labelAt(doc: LogoDocument, p: Point): number {
  const labels = labelsOf(doc);
  const [fx, fy] = framePoint(doc, p);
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

/** The manifest's name for each paint kind separation gives. */
const MANIFEST_PAINT: Record<PaintKind, ManifestPaint> = { solid: 'solid', fade: 'simple-fade', complex: 'complex-shading' };

/**
 * Logos that need merge or split corrections before their paint kinds can be
 * judged (#4 allows at most 5 on the knot); every other logo splits into its
 * manifest's shapes as it is.
 */
const NEEDS_CORRECTIONS = new Set(['concept-b-knot']);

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

  test.each(ids)('%s: every glow the manifest lists is one glow layer spanning the shapes it names, and there are no others', (id) => {
    const { doc, manifest } = separation(id);
    const { ofShape } = regions(id);
    const glows = doc.regions.filter((r) => r.flags.includes('glow'));
    const byLabels = (ls: number[]) => [...ls].sort((a, b) => a - b).join(' ');
    const expected = manifest.sharedGlows.map((g) => byLabels(g.spans.flatMap((s) => [...ofShape.get(s)!])));
    expect(glows.map((r) => byLabels(r.labelIds)).sort()).toEqual(expected.sort());
    for (const r of glows) {
      expect(r.layerIds).toHaveLength(1);
      const layer = doc.layers.find((l) => l.id === r.layerIds![0]) as ImageLayer;
      expect(layer.kind).toBe('image');
      expect(layer.role).toBe('glow');
    }
    // Each glow lies over the point its manifest gives, at least 20% opaque.
    for (const g of manifest.sharedGlows) {
      const r = glows.find((q) => byLabels(q.labelIds) === byLabels(g.spans.flatMap((s) => [...ofShape.get(s)!])))!;
      const layer = doc.layers.find((l) => l.id === r.layerIds![0]) as ImageLayer;
      for (const p of g.points) {
        const [fx, fy] = framePoint(doc, p);
        const x = fx - layer.bounds.x;
        const y = fy - layer.bounds.y;
        expect(layer.image.data[(y * layer.image.width + x) * 4 + 3], `${g.id} at ${p}`).toBeGreaterThanOrEqual(0.2 * 255);
      }
    }
  });

  test.each(ids.filter((id) => !NEEDS_CORRECTIONS.has(id)))("%s: every shape's paint kind matches its manifest's", (id) => {
    const { doc, manifest } = separation(id);
    const { ofShape } = regions(id);
    const paints = labelsOf(doc).paints!;
    for (const shape of manifest.shapes) {
      if (shape.paint === 'undetermined') continue;
      for (const l of ofShape.get(shape.id)!) expect(MANIFEST_PAINT[paints[l - 1]!.kind], shape.id).toBe(shape.paint);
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

  test.each(['concept-b-knot', 'concept-a-lotus'])("%s: the separation reads back exactly from its SVG form, warnings and glows and all", (id) => {
    const { doc } = separation(id);
    const { document, warnings } = svgToDocument(documentToSvg(doc));
    expect(warnings).toEqual([]);
    expect(digest(document)).toStrictEqual(digest(doc));
  });
});
