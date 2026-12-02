// Separation on the test logos, checked against their manifests: the shapes
// each splits into, before and after the merge or split corrections #4
// allows, its fades, its glows, its paint kinds, and the warnings it raises.
import { describe, expect, test } from 'vitest';
import {
  documentToSvg,
  svgToDocument,
  validateDocument,
  type ImageLayer,
  type PaintKind,
} from '@logo-rewind/engine';
import { fixtureIds } from '../src/node.ts';
import type { PaintKind as ManifestPaint } from '../src/manifest.ts';
import { SEPARATION_CORRECTIONS as CORRECTIONS, framePoint, labelAt, separationLabels as labelsOf } from '../src/separation.ts';
import { corrected, digest, regionsOf, separation } from './separated.ts';

const regions = (id: string) => regionsOf(separation(id).doc, separation(id).manifest);

/** #4 allows at most 5 corrections on the knot, and elsewhere only at junctions under 3 px wide, one merge or split each (SEPARATION_CORRECTIONS). */
const MAX_CORRECTIONS: Record<string, number> = { 'concept-b-knot': 5 };

/** The manifest's name for each paint kind separation gives. */
const MANIFEST_PAINT: Record<PaintKind, ManifestPaint> = { solid: 'solid', fade: 'simple-fade', complex: 'complex-shading' };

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

  test.each(ids)('%s splits into the shapes its manifest lists, with no specks, but where #4 allows a correction', (id) => {
    const { doc } = separation(id);
    expect(validateDocument(doc)).toEqual([]);
    const { ofShape, ofRegion, count } = regions(id);
    expect(ofRegion.has(0), 'a point on the background').toBe(false);
    // No region holds two shapes, and every region holds a shape: no specks.
    for (const [l, shapes] of ofRegion) expect([...shapes], `region ${l}`).toHaveLength(1);
    expect(ofRegion.size).toBe(count);
    // A shape the logo's corrections merge back comes out in one more region per correction.
    const merges = (shape: string) => (CORRECTIONS[id] ?? []).filter((s) => s === shape).length;
    for (const [shape, ls] of ofShape) expect(ls.size, shape).toBe(1 + merges(shape));
  });

  test.each(ids)("%s reaches its manifest's shapes, with no specks, after at most the corrections #4 allows", (id) => {
    expect((CORRECTIONS[id] ?? []).length).toBeLessThanOrEqual(MAX_CORRECTIONS[id] ?? (CORRECTIONS[id] ?? []).length);
    const doc = corrected(id);
    expect(validateDocument(doc)).toEqual([]);
    const { ofShape, ofRegion, count } = regionsOf(doc, separation(id).manifest);
    expect(ofRegion.has(0), 'a point on the background').toBe(false);
    for (const [l, shapes] of ofRegion) expect([...shapes], `region ${l}`).toHaveLength(1);
    expect(ofRegion.size).toBe(count);
    for (const [shape, ls] of ofShape) expect(ls.size, shape).toBe(1);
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

  test.each(ids)("%s: after its corrections, every shape's paint kind matches its manifest's, but where the manifest can't tell", (id) => {
    const doc = corrected(id);
    const { manifest } = separation(id);
    const { ofShape } = regionsOf(doc, manifest);
    const paints = labelsOf(doc).paints!;
    for (const shape of manifest.shapes) {
      if (shape.paint === 'undetermined') continue;
      const [l] = ofShape.get(shape.id)!;
      expect(MANIFEST_PAINT[paints.find((p) => p.labelId === l)!.kind], shape.id).toBe(shape.paint);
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
