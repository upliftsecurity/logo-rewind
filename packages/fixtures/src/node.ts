// Reads the test logos in fixtures/logos from Node, for tests and tools.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng, type RgbaImage } from '@logo-rewind/engine';
import { parseManifest, type FixtureManifest } from './manifest.ts';

/** The repository's fixtures/logos directory: one directory per logo, holding source.png and manifest.json. */
export const FIXTURES_DIR = fileURLToPath(new URL('../../../fixtures/logos/', import.meta.url));

export interface Fixture {
  id: string;
  manifest: FixtureManifest;
  /** source.png, decoded to straight-alpha RGBA. */
  image: RgbaImage;
  /** source.png's path. */
  path: string;
}

/** Every fixture's id, sorted. */
export function fixtureIds(): string[] {
  return readdirSync(FIXTURES_DIR, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(FIXTURES_DIR, e.name, 'manifest.json')))
    .map((e) => e.name)
    .sort();
}

/** A fixture's manifest, checked. */
export function loadManifest(id: string): FixtureManifest {
  const text = readFileSync(join(FIXTURES_DIR, id, 'manifest.json'), 'utf8');
  return parseManifest(JSON.parse(text), id);
}

/** A fixture's manifest and decoded image. */
export function loadFixture(id: string): Fixture {
  const path = join(FIXTURES_DIR, id, 'source.png');
  return { id, manifest: loadManifest(id), image: decodePng(new Uint8Array(readFileSync(path))), path };
}
