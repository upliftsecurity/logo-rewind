// A held-out logo's notes as the evaluation reads them: a manifest in the
// form fixtures/logos uses (see its README), plus the circles the notes list,
// so the scorecard can name each one. The held-out logos and their manifests
// stay outside the repository (#11).
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { decodePng, type RgbaImage } from '@logo-rewind/engine';
import { InvalidManifestError, validateManifest, type FixtureManifest, type Point } from '@logo-rewind/fixtures';

/** A circle the notes list: where it is in the image, roughly. */
export interface NotedCircle {
  id: string;
  /** The shape whose outline it is. */
  shape: string;
  description: string;
  /** Pixels of the image. */
  centre: Point;
  radius: number;
}

export interface EvaluationManifest extends FixtureManifest {
  /** The circles the notes list, outer and inner edges each its own. Empty when there are none. */
  circles: NotedCircle[];
}

/** One logo to evaluate. */
export interface HeldOutLogo {
  id: string;
  manifest: EvaluationManifest;
  image: RgbaImage;
  /** The image's path. */
  path: string;
}

/** Problems with a manifest's circles, and with the rest of it as fixtures/logos checks it. */
export function validateEvaluationManifest(value: unknown): string[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return validateManifest(value);
  const { circles, ...rest } = value as { circles?: unknown };
  const errors = validateManifest(rest);
  const m = { ...rest, circles } as { circles?: unknown; shapes?: { id?: unknown }[] };
  if (!Array.isArray(m.circles)) return [...errors, 'circles: must be a list (empty when the notes list none)'];
  const shapes = new Set((Array.isArray(m.shapes) ? m.shapes : []).map((s) => s.id));
  m.circles.forEach((c: unknown, i) => {
    const where = `circles[${i}]`;
    const o = c as Partial<NotedCircle>;
    if (typeof o !== 'object' || o === null) return void errors.push(`${where}: must be an object`);
    if (typeof o.id !== 'string' || !o.id) errors.push(`${where}: id must be text`);
    if (!shapes.has(o.shape)) errors.push(`${where}: shape must name one of the manifest's shapes`);
    if (typeof o.description !== 'string') errors.push(`${where}: description must be text`);
    const p = o.centre;
    if (!Array.isArray(p) || p.length !== 2 || !p.every((v) => typeof v === 'number' && Number.isFinite(v))) errors.push(`${where}: centre must be [x, y]`);
    if (!(typeof o.radius === 'number' && o.radius > 0)) errors.push(`${where}: radius must be a positive number`);
  });
  return errors;
}

/** A manifest, checked; throws InvalidManifestError listing every problem. */
export function parseEvaluationManifest(value: unknown, name = 'manifest'): EvaluationManifest {
  const errors = validateEvaluationManifest(value);
  if (errors.length) throw new InvalidManifestError(name, errors);
  return value as EvaluationManifest;
}

/**
 * The logos in a held-out folder: each `<id>.png` with its manifest in
 * `manifests/<id>.json`. `only` names the ones to read.
 */
export function loadHeldOut(dir: string, only?: readonly string[]): HeldOutLogo[] {
  const ids = readdirSync(dir)
    .filter((n) => n.endsWith('.png'))
    .map((n) => basename(n, '.png'))
    .filter((id) => !only || only.includes(id))
    .sort();
  return ids.map((id) => {
    const file = join(dir, 'manifests', `${id}.json`);
    if (!existsSync(file)) throw new Error(`${id}.png has no manifest at ${file}`);
    const manifest = parseEvaluationManifest(JSON.parse(readFileSync(file, 'utf8')), file);
    const path = join(dir, `${id}.png`);
    return { id, manifest, image: decodePng(new Uint8Array(readFileSync(path))), path };
  });
}
