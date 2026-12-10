// The test logos separated, and corrected as #4 allows, once per test file:
// phase 2's tests and phase 3's start from the same documents.
import { createHash } from 'node:crypto';
import { StepRegistry, createDocument, mergeShapesStep, separate, splitShapeStep, type LogoDocument } from '@logo-rewind/engine';
import type { FixtureManifest } from '../src/manifest.ts';
import { loadFixture } from '../src/node.ts';
import { SEPARATION_CORRECTIONS, labelAt, separationLabels } from '../src/separation.ts';

export interface Separation {
  doc: LogoDocument;
  manifest: FixtureManifest;
}

const separated = new Map<string, Separation>();
const opened = new Map<string, LogoDocument>();
export function separation(id: string): Separation {
  let s = separated.get(id);
  if (!s) {
    const f = loadFixture(id);
    const doc = createDocument(f.image, id);
    opened.set(id, doc);
    s = { doc: separate(doc), manifest: f.manifest };
    separated.set(id, s);
  }
  return s;
}

/** How long a function takes to run, ms. */
export function timed(run: () => unknown): number {
  const t0 = performance.now();
  run();
  return performance.now() - t0;
}

/** How many rounds each timing check runs. */
export const TIMED_ROUNDS = 3;

/**
 * A step's time and separation's for a logo, ms, from the best of
 * TIMED_ROUNDS rounds. Each round separates the logo and then runs the step
 * (`run`, which times one run of it), back to back, so load from other test
 * files running alongside slows both alike. The round where the step took
 * the smallest share of separating's time is the one returned. A time is
 * never set against one from another round: under load, separating a logo
 * has taken three times as long as it did minutes before (#169).
 */
export function bestRound(id: string, run: () => number): { step: number; separating: number } {
  separation(id); // opens the logo, once per test file
  const doc = opened.get(id)!;
  let best = { step: Infinity, separating: 1 };
  for (let round = 0; round < TIMED_ROUNDS; round++) {
    const separating = timed(() => separate(doc));
    const step = run();
    if (step / separating < best.step / best.separating) best = { step, separating };
  }
  return best;
}

/** Each shape's regions, and each region's shapes, in a separation of the logo. */
export function regionsOf(doc: LogoDocument, manifest: FixtureManifest): { ofShape: Map<string, Set<number>>; ofRegion: Map<number, Set<string>>; count: number } {
  const ofShape = new Map<string, Set<number>>();
  const ofRegion = new Map<number, Set<string>>();
  for (const shape of manifest.shapes) {
    const ls = new Set(shape.points.map((p) => labelAt(doc, p)));
    ofShape.set(shape.id, ls);
    for (const l of ls) ofRegion.set(l, (ofRegion.get(l) ?? new Set()).add(shape.id));
  }
  return { ofShape, ofRegion, count: separationLabels(doc).paints!.length };
}

const corrections = new StepRegistry().register(mergeShapesStep).register(splitShapeStep);
const correctedDocs = new Map<string, LogoDocument>();
/** The logo's separation after its corrections, each run as the step the app runs. */
export function corrected(id: string): LogoDocument {
  let doc = correctedDocs.get(id);
  if (!doc) {
    doc = separation(id).doc;
    for (const [k, shape] of (SEPARATION_CORRECTIONS[id] ?? []).entries()) {
      const shapes: number[] = [...regionsOf(doc, separation(id).manifest).ofShape.get(shape)!];
      doc = corrections.apply('merge-shapes', { shapes }, doc, `${id}-corrected-${k + 1}`).document;
    }
    correctedDocs.set(id, doc);
  }
  return doc;
}

/**
 * A document with each pixel array replaced by its type, length and hash:
 * comparing typed arrays of millions of entries runs vitest out of memory.
 */
export function digest(value: unknown): unknown {
  if (ArrayBuffer.isView(value)) {
    const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    return { [value.constructor.name]: (value as unknown as ArrayLike<number>).length, sha1: createHash('sha1').update(bytes).digest('hex') };
  }
  if (Array.isArray(value)) return value.map(digest);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, digest(v)]));
  return value;
}
