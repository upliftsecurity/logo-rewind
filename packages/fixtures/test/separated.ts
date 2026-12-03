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
  /** How long separating took, ms. */
  ms: number;
}

const separated = new Map<string, Separation>();
const opened = new Map<string, LogoDocument>();
export function separation(id: string): Separation {
  let s = separated.get(id);
  if (!s) {
    const f = loadFixture(id);
    const doc = createDocument(f.image, id);
    opened.set(id, doc);
    let out!: LogoDocument;
    const ms = timed(() => (out = separate(doc)));
    s = { doc: out, manifest: f.manifest, ms };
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

/** How many times each timing check runs a step and separation. */
export const TIMED_ROUNDS = 3;

/**
 * A step's time and separation's for a logo, ms, each the fastest of
 * TIMED_ROUNDS runs. The first runs are the ones the tests already made
 * (`first`, and separation(id)'s); the rest are taken in turn, separating
 * and then the step (`again`, which times one more run of it), so load from
 * other test files running alongside slows both alike. A timing check
 * compares the two at the share it always has: one slow run no longer
 * decides it.
 */
export function fastestRuns(id: string, first: number, again: () => number): { step: number; separating: number } {
  const steps = [first];
  const separating = [separation(id).ms];
  const doc = opened.get(id)!;
  for (let round = 1; round < TIMED_ROUNDS; round++) {
    separating.push(timed(() => separate(doc)));
    steps.push(again());
  }
  return { step: Math.min(...steps), separating: Math.min(...separating) };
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
