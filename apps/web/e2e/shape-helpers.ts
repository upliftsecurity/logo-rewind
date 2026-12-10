// Steps the tracing, fitting, repainting and suggestions tests share: reading
// the open version out of the engine's worker, timing a step as the visitor
// waits for it, against a separation run right before it, clicking shapes on
// the picture, and phase 2's corrections made on the shape map.
import { expect, type Page, type Worker } from '@playwright/test';
import { svgToDocument, type LogoDocument } from '@logo-rewind/engine';
import { SEPARATION_CORRECTIONS, framePoint, labelAt } from '@logo-rewind/fixtures';
import { loadManifest } from '@logo-rewind/fixtures/node';
import { at, shown } from './history-helpers.ts';

export const currentLabel = (page: Page) => page.locator('[data-testid=version][data-current=true]');

/** The engine's worker, where the fixtures build's test hooks are. */
function engineWorker(page: Page): Worker {
  const worker = page.workers().find((w) => w.url().startsWith('blob:'));
  expect(worker, 'the engine worker is running').toBeDefined();
  return worker!;
}

/** The open version, whole: read out of the engine's worker through the fixtures build's hook. */
export async function openDocument(page: Page): Promise<LogoDocument> {
  const svg = await engineWorker(page).evaluate(() => (self as unknown as { testDocumentSvg: () => Promise<string | null> }).testDocumentSvg());
  expect(svg).not.toBeNull();
  const { document, warnings } = svgToDocument(svg!);
  expect(warnings).toEqual([]);
  return document;
}

/**
 * Clicks a button and times it in the page, until the history shows a new
 * current version whose label matches: what the visitor waits for.
 */
export function timedStep(page: Page, button: string, label: RegExp): Promise<number> {
  return timedClick(page, `[data-testid=${button}]`, label);
}

/** timedStep, the button found by a CSS selector. */
export function timedClick(page: Page, selector: string, label: RegExp): Promise<number> {
  return page.evaluate(
    ({ selector, source, flags }) =>
      new Promise<number>((resolve) => {
        const pattern = new RegExp(source, flags);
        const before = document.querySelector('[data-testid=version][data-current=true]')?.getAttribute('data-version');
        const done = () => {
          const current = document.querySelector('[data-testid=version][data-current=true]');
          return current && current.getAttribute('data-version') !== before && pattern.test(current.textContent ?? '');
        };
        const t0 = performance.now();
        const observer = new MutationObserver(() => {
          if (!done()) return;
          observer.disconnect();
          resolve(performance.now() - t0);
        });
        observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
        document.querySelector<HTMLButtonElement>(selector)!.click();
      }),
    { selector, source: label.source, flags: label.flags },
  );
}

/** Goes to a version, chosen in the history, and waits until it is shown. */
export async function goTo(page: Page, version: string) {
  await page.locator(`[data-testid=version][data-version="${version}"]`).getByRole('button').click();
  await at(page, version);
}

/** The label of a version separation made. */
export const SEPARATED = /^Separated into \d+ shapes?$/;

/** How many rounds each timing check runs. */
export const TIMED_ROUNDS = 3;

/** One round of a timing check: how long separating took, then each step run after it, ms, by name. */
export type Round = { separating: number; [step: string]: number };

/**
 * A step's time and separation's, from the round where the step took the
 * smallest share of separating's time. A step's time is only ever set
 * against the separation of its own round: under load from other tests,
 * separating a logo has taken three times as long as it did minutes before
 * (#169).
 */
export function inBestRound(rounds: readonly Round[], step: string): { step: number; separating: number } {
  let best = { step: Infinity, separating: 1 };
  for (const r of rounds) if (r[step]! / r.separating < best.step / best.separating) best = { step: r[step]!, separating: r.separating };
  return best;
}

/** Each round's times, for a test's annotation: "separating 3585, fit 1867 ms; separating 3402, fit 1610 ms". */
export function roundTimes(rounds: readonly Round[]): string {
  return rounds.map((r) => `${Object.entries(r).map(([name, ms]) => `${name} ${Math.round(ms)}`).join(', ')} ms`).join('; ');
}

/**
 * A step timed in TIMED_ROUNDS rounds, as the visitor waits for it, with
 * separation: its time and separation's from the best round (inBestRound),
 * and every round's times. Each round separates the opened version and then
 * runs the step on the version it runs on, back to back, each a branch in
 * the history, so load from other tests running alongside slows both alike.
 * With `reload`, each round starts in a reloaded page, so the step is the
 * first of its kind there, with any loading that takes. Ends on the last
 * version the step made.
 */
export async function bestRound(
  page: Page,
  versions: { opened: string; from: string },
  step: { button: string; label: RegExp; reload?: boolean },
): Promise<{ step: number; separating: number; runs: string }> {
  const rounds: Round[] = [];
  for (let round = 0; round < TIMED_ROUNDS; round++) {
    if (step.reload) {
      const current = await shown(page);
      // A step is shown before it is saved: reloaded before then, the page comes back without it.
      await engineWorker(page).evaluate(() => (self as unknown as { testSaved: () => Promise<void> }).testSaved());
      await page.reload();
      // The page reads the history back from storage first: on a busy machine, that has taken over 5 s.
      await expect(page.getByTestId('image')).toHaveAttribute('data-version', current, { timeout: 120_000 });
      await at(page, current);
    }
    await goTo(page, versions.opened);
    const separating = await timedStep(page, 'separate', SEPARATED);
    await shown(page);
    await goTo(page, versions.from);
    const ms = await timedStep(page, step.button, step.label);
    await shown(page);
    rounds.push({ separating, [step.button]: ms });
  }
  return { ...inBestRound(rounds, step.button), runs: roundTimes(rounds) };
}

/**
 * Clicks a point of the picture, in logo coordinates (the middle of the
 * pixel there), on the overlay that picks shapes: `shape-overlay` on a shape
 * map, `shapes-overlay` on fitted shapes. Shift held to add to the selection.
 */
export async function clickShape(page: Page, doc: LogoDocument, [x, y]: [number, number], add: boolean, overlayId = 'shape-overlay') {
  const overlay = page.getByTestId(overlayId);
  const width = await overlay.evaluate((c: HTMLCanvasElement) => c.clientWidth);
  const css = width / doc.width;
  await overlay.click({ position: { x: (x + 0.5) * css, y: (y + 0.5) * css }, modifiers: add ? ['Shift'] : [] });
}

/** Phase 2's corrections, made as the visitor makes them: the pieces of each shape clicked on the shape map, then merged. */
export async function correct(page: Page, id: string, separated: LogoDocument) {
  const manifest = loadManifest(id);
  for (const name of SEPARATION_CORRECTIONS[id] ?? []) {
    const shape = manifest.shapes.find((s) => s.id === name)!;
    // One manifest point for each label the shape was separated into.
    const pieces = new Map<number, [number, number]>();
    for (const p of shape.points) {
      const label = labelAt(separated, p);
      if (label && !pieces.has(label)) pieces.set(label, framePoint(separated, p));
    }
    expect(pieces.size, `${name} comes apart in separation`).toBeGreaterThan(1);
    let first = true;
    for (const at of pieces.values()) {
      await clickShape(page, separated, at, !first);
      first = false;
    }
    const labels = [...pieces.keys()].sort((a, b) => a - b);
    await expect(page.getByTestId('shape-hint')).toHaveText(`Selected: shapes ${labels.slice(0, -1).join(', ')} and ${labels.at(-1)}.`);
    await page.getByTestId('merge').click();
    await expect(currentLabel(page)).toHaveText(/^Merged shapes /, { timeout: 60_000 });
    await shown(page);
  }
}
