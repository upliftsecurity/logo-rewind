import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { deltaE76, rgbToLab, type RgbaImage } from '@logo-rewind/engine';
import { colorJudgedShapes, validateManifest, type FixtureManifest, type Trait } from '../src/index.ts';
import { hexToRgb } from '../src/derive.ts';
import { DERIVED } from '../src/derived.ts';
import { FIXTURES_DIR, fixtureIds, loadFixture, loadManifest } from '../src/node.ts';

const REPO = join(FIXTURES_DIR, '..', '..');
const ids = fixtureIds();
const fixtures = ids.map(loadFixture);

function pixel(image: RgbaImage, x: number, y: number): [number, number, number, number] {
  const i = (y * image.width + x) * 4;
  return [image.data[i]!, image.data[i + 1]!, image.data[i + 2]!, image.data[i + 3]!];
}

function distanceToBackground(image: RgbaImage, x: number, y: number, background: string): number {
  const [r, g, b] = pixel(image, x, y);
  const p = rgbToLab(r, g, b);
  const q = rgbToLab(...hexToRgb(background));
  return deltaE76(p[0], p[1], p[2], q[0], q[1], q[2]);
}

/** Whether every pixel within `r` of (x, y) is the logo's, not its background. */
function inkAround(m: FixtureManifest, image: RgbaImage, x: number, y: number, r: number): boolean {
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      const X = x + dx;
      const Y = y + dy;
      if (X < 0 || Y < 0 || X >= image.width || Y >= image.height) return false;
      const ink = m.background === null ? pixel(image, X, Y)[3] === 255 : distanceToBackground(image, X, Y, m.background) > 20;
      if (!ink) return false;
    }
  }
  return true;
}

function borderPixels(image: RgbaImage): [number, number][] {
  const out: [number, number][] = [];
  for (let x = 0; x < image.width; x += 7) out.push([x, 0], [x, image.height - 1]);
  for (let y = 0; y < image.height; y += 7) out.push([0, y], [image.width - 1, y]);
  return out;
}

describe('fixtures', () => {
  it('include the five logos from the owner and one derived transparent logo', () => {
    expect(ids).toEqual([
      'concept-a-lotus',
      'concept-b-knot',
      'concept-c-kansei',
      'concept-d-kansei-eye',
      'concept-d-kansei-eye-transparent',
      'concept-e-kansei-orbit',
    ]);
    expect(fixtures.filter((f) => f.manifest.derivedFrom).map((f) => f.id)).toEqual(Object.keys(DERIVED));
  });

  it.each(ids)('%s: manifest is valid, named after its directory, and sized like source.png', (id) => {
    const f = fixtures.find((x) => x.id === id)!;
    expect(validateManifest(JSON.parse(readFileSync(join(FIXTURES_DIR, id, 'manifest.json'), 'utf8')))).toEqual([]);
    expect(f.manifest.id).toBe(id);
    expect([f.manifest.width, f.manifest.height]).toEqual([f.image.width, f.image.height]);
  });

  it.each(ids)('%s: every shape and glow point is at least 3 px inside the logo', (id) => {
    const { manifest, image } = fixtures.find((x) => x.id === id)!;
    const outside: string[] = [];
    for (const s of [...manifest.shapes, ...manifest.sharedGlows]) {
      for (const [x, y] of s.points) if (!inkAround(manifest, image, x, y, 3)) outside.push(`${s.id} (${x},${y})`);
    }
    expect(outside).toEqual([]);
  });

  it.each(ids)('%s: the background is what the manifest says, all round the edge', (id) => {
    const { manifest, image } = fixtures.find((x) => x.id === id)!;
    // Within 6 (CIE76): AI images carry a little noise, most of all in their corners.
    const off = borderPixels(image).filter(([x, y]) =>
      manifest.background === null ? pixel(image, x, y)[3] !== 0 : distanceToBackground(image, x, y, manifest.background) > 6,
    );
    expect(off).toEqual([]);
  });

  it('phase 0 logos are the same files as phase 0 started from', () => {
    const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex');
    for (const id of ['concept-a-lotus', 'concept-b-knot', 'concept-c-kansei']) {
      expect(sha(join(FIXTURES_DIR, id, 'source.png'))).toBe(sha(join(REPO, 'experiments/phase-0/inputs', `${id}.png`)));
    }
  });

  it('every fixture has small-size notes, or shares another fixture\'s', () => {
    expect(fixtures.filter((f) => f.manifest.smallSizeProblems === null).map((f) => f.id)).toEqual([]);
  });

  it.each(ids)('%s: small-size notes name an SVG and earlier notes that exist', (id) => {
    const notes = fixtures.find((f) => f.id === id)!.manifest.smallSizeProblems;
    if (!notes || 'sameAs' in notes) return;
    expect(existsSync(join(REPO, notes.svg)), notes.svg).toBe(true);
    if (notes.from) {
      const [path, anchor] = notes.from.split('#') as [string, string];
      expect(readFileSync(join(REPO, path), 'utf8').split('\n')).toContain(`## ${anchor}`);
    }
  });

  it.each(ids)('%s: shared small-size notes belong to a fixture with notes of its own', (id) => {
    const notes = fixtures.find((f) => f.id === id)!.manifest.smallSizeProblems;
    if (!notes || !('sameAs' in notes)) return;
    const target = fixtures.find((f) => f.id === notes.sameAs);
    expect(target, notes.sameAs).toBeDefined();
    expect(target!.manifest.smallSizeProblems).toHaveProperty('problems');
  });

  it('cover every kind of logo issue #3 asks for, and a transparent one', () => {
    const has = (t: Trait) => fixtures.some((f) => f.manifest.traits.includes(t));
    const required: Trait[] = ['lettering', 'circles', 'mirror-symmetry', 'thin-strokes', '3+-colours', 'solid-colours-only', 'transparent'];
    expect(required.filter((t) => !has(t))).toEqual([]);
    expect(has('fades') || has('glow')).toBe(true);
    expect(fixtures.some((f) => f.manifest.sharedGlows.length > 0)).toBe(true);
  });
});

describe('derived fixtures', () => {
  it.each(Object.keys(DERIVED))('%s: source.png is exactly what its recipe makes', (id) => {
    const recipe = DERIVED[id]!;
    const made = recipe.make(loadFixture(recipe.from).image);
    const stored = fixtures.find((f) => f.id === id)!.image;
    expect([stored.width, stored.height]).toEqual([made.width, made.height]);
    expect(Buffer.from(stored.data.buffer).equals(Buffer.from(made.data.buffer))).toBe(true);
  });

  it.each(Object.keys(DERIVED))('%s: keeps the shapes, points and words of the logo it comes from', (id) => {
    const m = loadManifest(id);
    const from = loadManifest(DERIVED[id]!.from);
    expect(m.derivedFrom?.id).toBe(from.id);
    expect(m.shapes).toEqual(from.shapes);
    expect(m.sharedGlows).toEqual(from.sharedGlows);
    expect(m.relationships).toEqual(from.relationships);
  });

  it('the transparent eye is opaque inside its shapes, clear elsewhere, and smooth at its edges', () => {
    const { image } = fixtures.find((f) => f.id === 'concept-d-kansei-eye-transparent')!;
    const alphas = new Map<number, number>();
    for (let i = 3; i < image.data.length; i += 4) alphas.set(image.data[i]!, (alphas.get(image.data[i]!) ?? 0) + 1);
    const partial = [...alphas].filter(([a]) => a > 0 && a < 255).reduce((n, [, c]) => n + c, 0);
    const opaque = alphas.get(255) ?? 0;
    // Edges keep their anti-aliasing: a band of partly covered pixels, a small share of the logo.
    expect(partial).toBeGreaterThan(opaque * 0.05);
    expect(partial).toBeLessThan(opaque * 0.5);
    expect(alphas.get(0)! / (image.width * image.height)).toBeGreaterThan(0.8);
  });
});

describe('manifest checks', () => {
  const valid = (): Record<string, unknown> => ({
    id: 'test',
    width: 10,
    height: 10,
    background: '#ffffff',
    shapes: [
      { id: 'a', paint: 'solid', description: 'A.', points: [[1, 1]] },
      { id: 'b', paint: 'simple-fade', description: 'B.', points: [[5, 5]] },
      { id: 'c', paint: 'complex-shading', description: 'C.', points: [[8, 8]] },
    ],
    sharedGlows: [{ id: 'g', spans: ['a', 'b'], description: 'G.', points: [[3, 3]] }],
    hasLettering: true,
    lettering: { shapes: ['a'], note: 'A is a letter.' },
    relationships: ['A and B are the same size'],
    traits: ['lettering', 'glow'],
    smallSizeProblems: {
      svg: 'fixtures/test.svg',
      from: 'NOTES.md#test',
      problems: [
        { sizes: [16, 32], backgrounds: ['light'], origin: 'design', warnings: ['thin', 'gap'], shapes: ['a'], points: [[2, 2]], note: 'A thins.' },
        { sizes: [32], backgrounds: ['dark'], origin: 'tracing', warnings: [], points: [[4, 4]], note: 'B is banded.' },
      ],
    },
  });
  const problem = (m: Record<string, any>): Record<string, any> => m.smallSizeProblems.problems[0];

  it('accept a valid manifest', () => {
    expect(validateManifest(valid())).toEqual([]);
  });

  it('accept small-size notes that are missing, shared, or have no warnings to raise', () => {
    for (const notes of [null, { sameAs: 'other' }]) expect(validateManifest({ ...valid(), smallSizeProblems: notes })).toEqual([]);
    const m = valid();
    problem(m).warnings = [];
    expect(validateManifest(m)).toEqual([]);
  });

  it.each([
    ['a point off the image', (m: Record<string, any>) => (m.shapes[0].points = [[10, 0]]), /not a pixel of the 10×10 image/],
    ['a shape with no points', (m: Record<string, any>) => (m.shapes[0].points = []), /at least one point/],
    ['an unknown paint kind', (m: Record<string, any>) => (m.shapes[1].paint = 'gradient'), /paint must be one of/],
    ['an undetermined paint with no note', (m: Record<string, any>) => (m.shapes[1].paint = 'undetermined'), /needs a paintNote saying why/],
    ['an empty paint note', (m: Record<string, any>) => (m.shapes[1].paintNote = ' '), /paintNote must be text/],
    ['a shape id used twice', (m: Record<string, any>) => (m.shapes[1].id = 'a'), /"a" is used twice/],
    ['a glow over a shape that does not exist', (m: Record<string, any>) => (m.sharedGlows[0].spans = ['a', 'z']), /"z", which is not a shape/],
    ['lettering without saying which shapes', (m: Record<string, any>) => delete m.lettering, /which shapes are letters/],
    ['an unknown trait', (m: Record<string, any>) => (m.traits = ['sparkly']), /traits: each must be one of/],
    ['an unknown field', (m: Record<string, any>) => (m.colour = 'red'), /unknown field "colour"/],
    ['a transparent fixture not marked as one', (m: Record<string, any>) => (m.background = null), /must list "transparent"/],
    ['upper-case background', (m: Record<string, any>) => (m.background = '#FFFFFF'), /background: must be #rrggbb/],
    ['small-size notes in the old form', (m: Record<string, any>) => (m.smallSizeProblems = { notes: 'NOTES.md#a' }), /unknown field "notes"/],
    ['small-size notes without a heading to carry over', (m: Record<string, any>) => (m.smallSizeProblems.from = 'NOTES.md'), /from must be/],
    ['small-size notes on a file that is not an SVG', (m: Record<string, any>) => (m.smallSizeProblems.svg = 'a.png'), /svg must be/],
    ['small-size notes with no problems', (m: Record<string, any>) => (m.smallSizeProblems.problems = []), /at least one problem/],
    ['a small-size problem at an unnoted size', (m: Record<string, any>) => (problem(m).sizes = [24]), /sizes: each must be one of 16, 32/],
    ['a small-size problem with no sizes', (m: Record<string, any>) => (problem(m).sizes = []), /sizes: must list at least one/],
    ['a small-size problem listing a background twice', (m: Record<string, any>) => (problem(m).backgrounds = ['dark', 'dark']), /backgrounds: listed twice/],
    ['a small-size problem on an unknown background', (m: Record<string, any>) => (problem(m).backgrounds = ['grey']), /backgrounds: each must be one of light, dark/],
    ['an unknown warning kind', (m: Record<string, any>) => (problem(m).warnings = ['blur']), /warnings: each must be one of thin, gap, contrast/],
    ['an unknown origin', (m: Record<string, any>) => (problem(m).origin = 'export'), /origin must be one of design, tracing/],
    ['a warning on a problem tracing caused', (m: Record<string, any>) => Object.assign(problem(m), { origin: 'tracing' }), /tracing caused has no warnings/],
    ['a small-size problem with no place', (m: Record<string, any>) => (delete problem(m).shapes, delete problem(m).points), /with shapes, points or both/],
    ['a small-size problem on a shape that does not exist', (m: Record<string, any>) => (problem(m).shapes = ['z']), /"z", which is not a shape/],
    ['a small-size problem point off the image', (m: Record<string, any>) => (problem(m).points = [[0, 10]]), /not a pixel of the 10×10 image/],
    ['a small-size problem with no note', (m: Record<string, any>) => (problem(m).note = ' '), /note is missing/],
    ['an unknown small-size problem field', (m: Record<string, any>) => (problem(m).blur = true), /unknown field "blur"/],
    ['notes shared with the fixture itself', (m: Record<string, any>) => (m.smallSizeProblems = { sameAs: 'test' }), /names the fixture itself/],
    ['shared notes with a note of their own', (m: Record<string, any>) => (m.smallSizeProblems = { sameAs: 'other', svg: 'a.svg' }), /unknown field "svg"/],
  ])('reject %s', (_name, change, message) => {
    const m = valid();
    change(m);
    expect(validateManifest(m).join('\n')).toMatch(message);
  });

  it('accept an undetermined paint with a note, and a note on any paint', () => {
    const m = valid();
    Object.assign((m.shapes as Record<string, unknown>[])[1]!, { paint: 'undetermined', paintNote: 'Fade or fading out: the image cannot tell.' });
    Object.assign((m.shapes as Record<string, unknown>[])[2]!, { paintNote: 'Shaded two ways at once.' });
    expect(validateManifest(m)).toEqual([]);
  });

  it('judge the colour of every shape but complex shading', () => {
    expect(colorJudgedShapes(valid() as unknown as FixtureManifest)).toEqual(['a', 'b']);
    const m = valid();
    Object.assign((m.shapes as Record<string, unknown>[])[1]!, { paint: 'undetermined', paintNote: 'Either.' });
    expect(colorJudgedShapes(m as unknown as FixtureManifest)).toEqual(['a', 'b']);
  });
});
