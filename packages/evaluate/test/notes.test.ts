// Held-out notes (#11): a manifest in fixtures/logos' form plus the circles
// the notes list, each checked, and a folder of logos read with them.
import { mkdtempSync, mkdirSync, copyFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { loadFixture } from '@logo-rewind/fixtures/node';
import { InvalidManifestError } from '@logo-rewind/fixtures';
import { loadHeldOut, parseEvaluationManifest, validateEvaluationManifest } from '../src/notes.ts';

const fixture = loadFixture('concept-c-kansei');
const circle = { id: 'i-dot', shape: 'letter-i-dot', description: "The i's dot.", centre: [502, 392], radius: 11 };
const dir = mkdtempSync(join(tmpdir(), 'held-out-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('held-out notes', () => {
  it("takes a fixture's manifest with the circles the notes list", () => {
    expect(validateEvaluationManifest({ ...fixture.manifest, circles: [circle] })).toEqual([]);
    expect(validateEvaluationManifest({ ...fixture.manifest, circles: [] })).toEqual([]);
  });

  it('names each problem with the circles, and the rest of the manifest is checked as fixtures/logos checks it', () => {
    expect(validateEvaluationManifest(fixture.manifest)).toEqual(['circles: must be a list (empty when the notes list none)']);
    expect(validateEvaluationManifest({ ...fixture.manifest, circles: [{ ...circle, shape: 'letter-z', centre: [1], radius: 0 }] })).toEqual([
      "circles[0]: shape must name one of the manifest's shapes",
      'circles[0]: centre must be [x, y]',
      'circles[0]: radius must be a positive number',
    ]);
    expect(validateEvaluationManifest({ ...fixture.manifest, background: 'white', circles: [] })).toEqual(['background: must be #rrggbb in lower case, or null for a transparent background']);
    expect(() => parseEvaluationManifest({ ...fixture.manifest }, 'x.json')).toThrow(InvalidManifestError);
  });

  it('reads each logo in a folder with its manifest, and says which logo has none', () => {
    mkdirSync(join(dir, 'manifests'));
    copyFileSync(fixture.path, join(dir, 'kansei.png'));
    writeFileSync(join(dir, 'manifests', 'kansei.json'), JSON.stringify({ ...fixture.manifest, id: 'kansei', circles: [circle] }));
    const [logo, ...rest] = loadHeldOut(dir);
    expect(rest).toEqual([]);
    expect(logo).toMatchObject({ id: 'kansei', path: join(dir, 'kansei.png'), manifest: { circles: [circle] } });
    expect(logo!.image.width).toBe(fixture.image.width);
    copyFileSync(fixture.path, join(dir, 'other.png'));
    expect(() => loadHeldOut(dir)).toThrow(/other.png has no manifest/);
    expect(loadHeldOut(dir, ['kansei'])).toHaveLength(1);
  });
});
