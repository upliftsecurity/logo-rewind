// Suggestions in the browser (#7, "Done when", "In the app" and time): each
// test logo separated, corrected, traced, fitted and repainted as the
// repainting tests do. Asked to, the Suggestions panel lists the suggestions
// Node finds on the repainted version read out of the engine's worker, with
// their conflicts, and from then on lists them for each repainted version.
// Previewing the first draws it over the original image: the outlines Node's
// solve gives, on the original's pixels, and the logo within them. Accepting
// it and then reverting it each make a version drawn as Node's step draws
// it, the panel marking it accepted and the suggestions it conflicts with
// blocked; the reverted version is the one before accepting, and draws as
// it. Finding, accepting and reverting each take no longer than separating.
//
// Node's fit of the browser's shape-label map isn't the browser's to the
// last digit: on the eye they differ by up to 7e-12 px, and on the knot one
// straight edge is split at another point along the line. Solving refuses a
// document whose lettering its own fit doesn't give exactly (#75), so Node
// solves the browser's version with its outlines as Node fits them
// (nodeFitted), and what the browser makes is compared with Node's as drawn.
import { expect, test, type Page } from '@playwright/test';
import { createCanvas, Path2D as NodePath2D, type SKRSContext2D } from '@napi-rs/canvas';
import {
  acceptSuggestion,
  findSuggestions,
  fitAndStack,
  localBounds,
  parsePathData,
  prepareImage,
  revertSuggestion,
  versionPicture,
  type LogoDocument,
  type Point,
  type RgbaImage,
  type Suggestion,
} from '@logo-rewind/engine';
import { SOLVE_TIME_SHARE } from '@logo-rewind/fixtures';
import { fixtureIds, loadFixture } from '@logo-rewind/fixtures/node';
import { NodeRasterizer } from '@logo-rewind/raster-node';
import type { PreviewShape, TestPreview } from '../src/protocol.ts';
import { ACCENT } from '../src/shape-map.ts';
import { acceptedPart, conflictLine, suggestionRows } from '../src/suggestions.ts';
import { suggestionPreview } from '../src/worker/suggestions.ts';
import { canvasImage, openedImage } from './helpers.ts';
import { shown } from './history-helpers.ts';
import { drawnAsInNode } from './picture-helpers.ts';
import { TIMED_ROUNDS, correct, currentLabel, goTo, openDocument, timedClick, timedStep } from './shape-helpers.ts';

const rasterizer = new NodeRasterizer();
const REPAINTED = /^Repainted \d+ shapes?$/;
/** Every number of two documents within this: two documents the browser made are the same. */
const SAME = 1e-9;
/** In 255: an outline the preview draws is Node's where, filled at twice the preview's size, no pixel's coverage differs by more than this. */
const OUTLINE = 2;
/** In 255, each channel: a pixel the preview draws as expected, where it is the original's own or a stroke's. */
const NEAR = 3;
/** In 255, each channel, premultiplied: a pixel of the logo the preview draws as Node draws it (see repaint.spec.ts). */
const DRAWN = 8;

for (const id of fixtureIds()) {
  test(`${id}: the Suggestions panel lists Node's suggestions and their conflicts; previewing one draws it over the original; accepting and reverting it each make Node's version, the reverted one drawn as before; finding, accepting and reverting each in no longer than separating (each the fastest of ${TIMED_ROUNDS} runs)`, async ({
    page,
  }) => {
    test.setTimeout(1_200_000);
    await page.goto('/');
    await page.getByTestId('test-logo').selectOption(id);
    await openedImage(page, id);
    await expect(page.getByTestId('version')).toHaveCount(1);
    const opened = await shown(page);

    const separating = [await timedStep(page, 'separate', /^Separated into \d+ shapes?$/)];
    await shown(page);
    await correct(page, id, await openDocument(page));
    await page.getByTestId('trace').click();
    await expect(currentLabel(page)).toHaveText(/^Traced \d+ shapes?$/, { timeout: 300_000 });
    await shown(page);
    await page.getByTestId('fit').click();
    await expect(currentLabel(page)).toHaveText(/^Fitted \d+ shapes?$/, { timeout: 300_000 });
    const fitted = await shown(page);
    // No suggestions before repainting.
    await expect(page.getByTestId('suggestions')).toHaveCount(0);

    await page.getByTestId('repaint').click();
    await expect(currentLabel(page)).toHaveText(REPAINTED, { timeout: 300_000 });
    await shown(page);
    // Suggestions are found once asked for.
    await expect(page.getByTestId('suggestions')).toHaveAttribute('data-state', 'idle');
    const finding = [await timedFind(page)];
    const repainted = await openDocument(page);
    const inNode = nodeFitted(repainted);
    const pictureBefore = await canvasImage(page, 'image');

    // The panel lists what Node finds on the same version, numbered, by kind, with their conflicts.
    const found = findSuggestions(repainted);
    expect(found.length, 'suggestions are found').toBeGreaterThan(0);
    await listsAsNode(page, repainted);

    // Previewing the first: the outlines Node's solve gives, drawn over the original image.
    const s = found[0]!;
    await row(page, s.id).getByTestId('suggestion-preview').click();
    // Nothing is drawn until the preview is worked out.
    await expect(page.getByTestId('preview')).toHaveAttribute('data-state', 'working');
    await expect(page.locator('[data-testid=preview] figure')).toHaveCount(0);
    await expect(page.getByTestId('preview')).toHaveAttribute('data-state', 'ready', { timeout: 120_000 });
    await expect(page.locator('[data-testid=preview] figure')).toHaveCount(2);
    await expect(page.getByTestId('preview-description')).toHaveText(s.description);
    await expect(page.getByTestId('image')).toBeHidden();
    await previewsAsNode(page, id, inNode, s);

    // Accepting it, from the preview: Node's accepted document, the panel marking it accepted and blocking what it conflicts with.
    const accepting = [await timedClick(page, '[data-testid=preview-accept]', exactly(s.label))];
    await shown(page);
    await expect(page.getByTestId('preview')).toHaveCount(0);
    const accepted = await openDocument(page);
    expect(accepted.accepted).toEqual([acceptedPart(s)]);
    const acceptedInNode = acceptSuggestion(inNode, acceptedPart(s));
    await drawnAsInNode(page, acceptedInNode, 'gradient');
    await listsAsNode(page, accepted);
    const blocked = await page.locator('[data-testid=suggestion]:has([data-testid=suggestion-accept]:disabled)').evaluateAll((li) => li.map((l) => l.getAttribute('data-suggestion')));
    expect(blocked.sort(), 'the suggestions it conflicts with can’t be accepted').toEqual([...s.conflicts].sort());
    test.info().annotations.push({ type: 'accepted', description: `${s.label}${s.conflicts.length ? `; blocks ${s.conflicts.join(', ')}` : ''}` });

    // Reverting it: Node's reverted document, the repainted one again, drawn as it.
    const reverting = [await timedClick(page, revertButton(s.id), exactly(`Reverted “${s.label}”`))];
    await shown(page);
    const reverted = await openDocument(page);
    expect(apart(reverted, repainted), 'reverted to the repainted document').toBeLessThanOrEqual(SAME);
    await drawnAsInNode(page, revertSuggestion(acceptedInNode, s.id), 'gradient');
    await listsAsNode(page, reverted);
    expect(differing(await canvasImage(page, 'image'), pictureBefore), 'the reverted version drawn as the one before accepting').toBe(0);

    // Timed again: separating the opened version, repainting the fitted one, and accepting and reverting there.
    for (let round = 1; round < TIMED_ROUNDS; round++) {
      await goTo(page, opened);
      separating.push(await timedStep(page, 'separate', /^Separated into \d+ shapes?$/));
      await shown(page);
      await goTo(page, fitted);
      finding.push((await repaintAndFind(page)).ms);
      accepting.push(await timedClick(page, acceptButton(s.id), exactly(s.label)));
      await shown(page);
      // Revert is offered once the panel lists the accepted version's suggestions.
      await expect(page.locator(revertButton(s.id))).toBeEnabled({ timeout: 120_000 });
      reverting.push(await timedClick(page, revertButton(s.id), exactly(`Reverted “${s.label}”`)));
      await shown(page);
      // Going to another version waits behind finding this one's suggestions: let it finish.
      await expect(page.getByTestId('suggestions')).toHaveAttribute('data-state', 'listed', { timeout: 120_000 });
    }
    const ms = (runs: number[]) => runs.map((t) => Math.round(t)).join(', ');
    const runs = `separating ${ms(separating)} ms; finding ${ms(finding)} ms; accepting ${ms(accepting)} ms; reverting ${ms(reverting)} ms`;
    test.info().annotations.push({ type: 'times', description: runs });
    const sep = Math.min(...separating);
    expect(Math.min(...finding), runs).toBeLessThanOrEqual(SOLVE_TIME_SHARE * sep);
    expect(Math.min(...accepting), runs).toBeLessThanOrEqual(SOLVE_TIME_SHARE * sep);
    expect(Math.min(...reverting), runs).toBeLessThanOrEqual(SOLVE_TIME_SHARE * sep);
  });
}

/** A version the browser made, its shapes' outlines as Node fits its shape-label map (see the top of this file). */
function nodeFitted(doc: LogoDocument): LogoDocument {
  const fitted = new Map(fitAndStack(doc).stacked.shapes.map((sh) => [sh.labelId, sh.geometry]));
  return { ...doc, shapes: doc.shapes.map((sh) => (sh.labelId !== undefined && fitted.has(sh.labelId) ? { ...sh, geometry: fitted.get(sh.labelId)! } : sh)) };
}

const exactly = (label: string) => new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
const row = (page: Page, id: string) => page.locator(`[data-testid=suggestion][data-suggestion="${id}"]`);
const acceptButton = (id: string) => `[data-testid=suggestion][data-suggestion="${id}"] [data-testid=suggestion-accept]`;
const revertButton = (id: string) => `[data-testid=suggestion][data-suggestion="${id}"] [data-testid=suggestion-revert]`;

/** Clicks Find suggestions and times, in the page, until the panel lists the current version's suggestions. */
function timedFind(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const version = document.querySelector('[data-testid=version][data-current=true]')?.getAttribute('data-version');
        const observer = new MutationObserver(() => {
          if (!document.querySelector(`[data-testid=suggestions][data-version="${version}"][data-state=listed]`)) return;
          observer.disconnect();
          resolve(performance.now() - t0);
        });
        observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
        const t0 = performance.now();
        document.querySelector<HTMLButtonElement>('[data-testid=find-suggestions]')!.click();
      }),
  );
}

/**
 * Clicks Repaint and times, in the page, from the repainted version being
 * shown in the history until the Suggestions panel, already asked to find
 * suggestions, lists that version's: what the visitor waits for to see them.
 */
async function repaintAndFind(page: Page): Promise<{ version: string; ms: number }> {
  const out = await page.evaluate(
    ({ source }) =>
      new Promise<{ version: string; ms: number }>((resolve) => {
        const pattern = new RegExp(source);
        const before = document.querySelector('[data-testid=version][data-current=true]')?.getAttribute('data-version');
        let version: string | null = null;
        let t0 = 0;
        const check = () => {
          if (version === null) {
            const current = document.querySelector('[data-testid=version][data-current=true]');
            const v = current?.getAttribute('data-version');
            if (!current || !v || v === before || !pattern.test(current.textContent ?? '')) return;
            version = v;
            t0 = performance.now();
          }
          if (!document.querySelector(`[data-testid=suggestions][data-version="${version}"][data-state=listed]`)) return;
          observer.disconnect();
          resolve({ version, ms: performance.now() - t0 });
        };
        const observer = new MutationObserver(check);
        observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
        document.querySelector<HTMLButtonElement>('[data-testid=repaint]')!.click();
      }),
    { source: REPAINTED.source },
  );
  await shown(page);
  return out;
}

/** Checks the panel lists the suggestions Node finds on the version, as it has them accepted: in order, numbered, by kind, each open or accepted, with its conflicts, and Accept offered where none it conflicts with is accepted. */
async function listsAsNode(page: Page, doc: LogoDocument) {
  const found = findSuggestions(doc);
  const version = await currentLabel(page).getAttribute('data-version');
  await expect(page.getByTestId('suggestions')).toHaveAttribute('data-state', 'listed', { timeout: 120_000 });
  await expect(page.getByTestId('suggestions')).toHaveAttribute('data-version', version!);
  const { groups, others } = suggestionRows({ found, accepted: doc.accepted ?? [] });
  expect(others).toEqual([]);
  const expected = groups.flatMap((g) =>
    g.rows.map((r) => ({
      id: r.suggestion.id,
      number: r.number,
      kind: r.suggestion.kind,
      accepted: r.accepted,
      text: r.accepted ? `${r.suggestion.label}.` : r.suggestion.description,
      conflicts: conflictLine(r),
      acceptable: !r.accepted && !r.blockedBy.length,
    })),
  );
  const listed = await page.getByTestId('suggestion').evaluateAll((items) =>
    items.map((li) => ({
      id: li.getAttribute('data-suggestion'),
      number: Number(li.getAttribute('data-number')),
      kind: li.getAttribute('data-kind'),
      accepted: li.getAttribute('data-accepted') === 'true',
      text: li.querySelector('[data-testid=suggestion-text]')?.textContent ?? '',
      conflicts: li.querySelector('[data-testid=suggestion-conflicts]')?.textContent ?? '',
      acceptable: !!li.querySelector('[data-testid=suggestion-accept]:enabled'),
    })),
  );
  expect(listed).toEqual(expected);
  const headings = await page.locator('[data-testid=suggestion-group] h3').allTextContents();
  expect(headings).toEqual(groups.map((g) => g.name));
}

/** A canvas's pixel at (x, y), RGBA. */
const pixel = (image: RgbaImage, x: number, y: number) => [...image.data.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 4)];

/** Whether two RGBA colours are within `tolerance` in every channel, premultiplied: a colour counts as far as it shows. */
function near(a: readonly number[], b: readonly number[], tolerance: number): boolean {
  const [aa, ba] = [a[3]!, b[3]!];
  if (Math.abs(aa - ba) > tolerance) return false;
  return [0, 1, 2].every((c) => Math.abs((a[c]! * aa - b[c]! * ba) / 255) <= tolerance);
}

/** Whether an image is one colour in the square of side 2r + 1 round (x, y), within 1 in each channel; that colour, or null. */
function flatAround(image: RgbaImage, x: number, y: number, r: number): number[] | null {
  if (x - r < 0 || y - r < 0 || x + r >= image.width || y + r >= image.height) return null;
  const c = pixel(image, x, y);
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (!near(pixel(image, x + dx, y + dy), c, 1)) return null;
  return c;
}

/** The pixels within r of where any of the fills (RGBA, `width` × `height`) meets its outside, as 1: those a square of side 2r + 1 round finds both inside and out. */
function edgeBand(fills: readonly Uint8ClampedArray[], width: number, height: number, r: number): Uint8Array {
  const band = new Uint8Array(width * height);
  const w1 = width + 1;
  for (const f of fills) {
    // How many pixels inside, above and left of each corner.
    const sum = new Int32Array(w1 * (height + 1));
    for (let y = 0; y < height; y++) {
      let row = 0;
      for (let x = 0; x < width; x++) {
        row += f[(y * width + x) * 4 + 3]! > 127 ? 1 : 0;
        sum[(y + 1) * w1 + x + 1] = sum[y * w1 + x + 1]! + row;
      }
    }
    for (let y = 0; y < height; y++) {
      const [y0, y1] = [Math.max(0, y - r), Math.min(height, y + r + 1)];
      for (let x = 0; x < width; x++) {
        const [x0, x1] = [Math.max(0, x - r), Math.min(width, x + r + 1)];
        const n = sum[y1 * w1 + x1]! - sum[y0 * w1 + x1]! - sum[y1 * w1 + x0]! + sum[y0 * w1 + x0]!;
        if (n > 0 && n < (y1 - y0) * (x1 - x0)) band[y * width + x] = 1;
      }
    }
  }
  return band;
}

/**
 * An image's colour at a point between its pixels' centres, weighed from the
 * four round it; null where any pixel within one of them isn't opaque or
 * differs from them by more than DRAWN in a channel (an edge, not a fade).
 */
function smoothAt(image: RgbaImage, x: number, y: number): number[] | null {
  const [x0, y0] = [Math.floor(x), Math.floor(y)];
  if (x0 < 1 || y0 < 1 || x0 + 2 >= image.width || y0 + 2 >= image.height) return null;
  const base = pixel(image, x0, y0);
  for (let dy = -1; dy <= 2; dy++) {
    for (let dx = -1; dx <= 2; dx++) {
      const c = pixel(image, x0 + dx, y0 + dy);
      if (c[3] !== 255 || c.some((v, i) => Math.abs(v - base[i]!) > DRAWN)) return null;
    }
  }
  const [fx, fy] = [x - x0, y - y0];
  const at = (dx: number, dy: number) => pixel(image, x0 + dx, y0 + dy);
  return [0, 1, 2, 3].map((i) => (1 - fx) * (1 - fy) * at(0, 0)[i]! + fx * (1 - fy) * at(1, 0)[i]! + (1 - fx) * fy * at(0, 1)[i]! + fx * fy * at(1, 1)[i]!);
}

/** Points along SVG path data, every segment's ends and points between them, in logo coordinates. */
function pointsOf(d: string): Point[] {
  const out: Point[] = [];
  for (const c of parsePathData(d)) {
    out.push(c.start);
    let from = c.start;
    for (const seg of c.segments) {
      if (seg.kind === 'line') for (let t = 0.25; t < 1; t += 0.25) out.push({ x: from.x + (seg.to.x - from.x) * t, y: from.y + (seg.to.y - from.y) * t });
      out.push(seg.to);
      from = seg.to;
    }
  }
  return out;
}

/**
 * Checks the preview is drawn as Node's solve says: each side's outlines
 * (`now`, `after`) those of the preview worked out in Node, stroked in the
 * accent colour where the path data puts them; with the shapes at no
 * opacity, the original image's pixels everywhere off the outlines; and with
 * them at full opacity, inside them, the logo as Node draws that side's SVG.
 */
async function previewsAsNode(page: Page, id: string, doc: LogoDocument, s: Suggestion) {
  const expected = suggestionPreview(doc, s.id);
  if ('stops' in expected) throw new Error(`Node says accepting ${s.id} stops: ${expected.stops}`);
  const drawn = await page.evaluate(() => (window as unknown as { testPreview?: TestPreview }).testPreview);
  expect(drawn?.suggestion).toBe(s.id);
  expect(drawn!.shapes.map((sh) => [sh.label, sh.fillRule])).toEqual(expected.shapes.map((sh) => [sh.label, sh.fillRule]));
  expect(expected.shapes.map((sh) => sh.label)).toEqual(s.shapes);
  const m = drawn!.matrix;
  // The outlines drawn are Node's, as drawn (see the top of this file).
  expected.shapes.forEach((sh, i) => {
    for (const side of ['now', 'after'] as const) {
      expect(outlinesApart(drawn!.shapes[i]![side], sh[side], sh.fillRule, m), `shape ${sh.label} ${side}: pixels apart from Node's outline`).toBe(0);
    }
  });
  const toFrame = (p: Point) => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
  const original = prepareImage(loadFixture(id).image).image;
  const now = versionPicture(doc).content;
  if (now.kind !== 'shapes') throw new Error('The repainted version shows shapes');

  await page.getByTestId('preview-opacity').fill('0');
  const bare = { now: await canvasImage(page, 'preview-now'), after: await canvasImage(page, 'preview-after') };
  await page.getByTestId('preview-opacity').fill('100');
  const full = { now: await canvasImage(page, 'preview-now'), after: await canvasImage(page, 'preview-after') };
  const notes: string[] = [];
  for (const side of ['now', 'after'] as const) {
    const image = bare[side];
    const { width, height } = image;
    const scale = width / original.width;
    // Canvas pixels per CSS pixel, as the preview is shown: its strokes are 2 and 4 CSS px wide.
    const css = width / (await page.getByTestId(`preview-${side}`).evaluate((c: HTMLCanvasElement) => c.clientWidth));
    const paths = expected.shapes.map((sh: PreviewShape) => ({ path: new NodePath2D(sh[side]), rule: sh.fillRule, d: sh[side] }));
    const mask = (draw: (ctx: SKRSContext2D) => void) => {
      const c = createCanvas(width, height);
      const ctx = c.getContext('2d');
      ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
      draw(ctx);
      return ctx.getImageData(0, 0, width, height).data;
    };
    // Each shape filled, and the pixels its outline's strokes may reach: within
    // a pixel of them (onOutline), or with room to spare (nearOutline). Read
    // from the fills, not stroked: Skia's stroke here can leave a hole where a
    // very short segment meets an arc.
    const fills = paths.map((p) => mask((ctx) => ctx.fill(p.path, p.rule)));
    const inside = new Uint8Array(width * height);
    for (const f of fills) for (let i = 0; i < inside.length; i++) if (f[i * 4 + 3]! > 127) inside[i] = 1;
    const onOutline = edgeBand(fills, width, height, Math.ceil(2 * css + 1));
    const nearOutline = edgeBand(fills, width, height, Math.ceil(2 * css + 4));

    // The outlines, where the path data puts them.
    const on = paths.flatMap((p) => pointsOf(p.d)).map(toFrame).filter((q) => q.x >= 0 && q.y >= 0 && q.x < width && q.y < height);
    const stroked = on.filter((q) => near(pixel(image, Math.floor(q.x), Math.floor(q.y)), [...ACCENT, 255], NEAR + 40)).length;
    expect(on.length).toBeGreaterThan(0);
    expect(stroked / on.length, `${side}: points of its outlines drawn in the accent colour`).toBeGreaterThanOrEqual(0.95);

    // The original image's pixels off the outlines, where it is one colour round about (so smoothing as it is scaled changes nothing).
    let checked = 0;
    let unlike = 0;
    for (let y = 0; y < height; y += 7) {
      for (let x = 0; x < width; x += 7) {
        if (nearOutline[y * width + x]) continue;
        const c = flatAround(original, Math.floor(x / scale), Math.floor(y / scale), 2);
        if (!c) continue;
        checked++;
        if (!near(pixel(image, x, y), c, NEAR)) unlike++;
      }
    }
    expect(checked, `${side}: pixels of the original checked`).toBeGreaterThan(1000);
    expect(unlike, `${side}: pixels off the outlines that aren't the original's`).toBe(0);

    // At full opacity, inside the shapes and off their outlines: the logo as Node draws it, where it is opaque and smooth round about.
    const k = m[0];
    const logo = await rasterizer.rasterize(side === 'now' ? now.svg : expected.svg, Math.max(1, Math.round(doc.width * k)), Math.max(1, Math.round(doc.height * k)));
    let painted = 0;
    const off: string[] = [];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        if (!inside[i] || onOutline[i]) continue;
        // The frame pixel's centre in the logo's raster, between its pixels' centres.
        const c = smoothAt(logo, ((x + 0.5 - m[4]) / m[0]) * (logo.width / doc.width) - 0.5, ((y + 0.5 - m[5]) / m[3]) * (logo.height / doc.height) - 0.5);
        if (!c) continue;
        painted++;
        if (!near(pixel(full[side], x, y), c, DRAWN)) off.push(`(${x}, ${y}): ${pixel(full[side], x, y).join(' ')} against ${c.map((v) => Math.round(v)).join(' ')}`);
      }
    }
    notes.push(`${side}: ${on.length} outline points, ${checked} original pixels, ${painted} logo pixels checked`);
    expect(painted, `${side}: pixels of the logo checked`).toBeGreaterThan(10);
    expect(off, `${side}: pixels inside the shapes that aren't the logo's`).toEqual([]);
  }
  test.info().annotations.push({ type: 'preview', description: notes.join('; ') });
}

/**
 * How many pixels two outlines, as SVG path data in logo coordinates, cover
 * differently by more than OUTLINE, each filled at twice the size `m` maps
 * them to.
 */
function outlinesApart(a: string, b: string, rule: CanvasFillRule, m: TestPreview['matrix']): number {
  // Both outlines' box, on the canvas they are filled on.
  const boxes = [a, b].map((d) => localBounds({ kind: 'path', contours: parsePathData(d), fillRule: rule }));
  if (boxes.some((box) => !box)) return boxes.every((box) => !box) ? 0 : Infinity;
  const corners = boxes.flatMap((box) => [box!.x, box!.x + box!.width].flatMap((x) => [box!.y, box!.y + box!.height].map((y) => ({ x: 2 * (m[0] * x + m[2] * y + m[4]), y: 2 * (m[1] * x + m[3] * y + m[5]) }))));
  const x0 = Math.floor(Math.min(...corners.map((p) => p.x))) - 4;
  const y0 = Math.floor(Math.min(...corners.map((p) => p.y))) - 4;
  const width = Math.ceil(Math.max(...corners.map((p) => p.x))) + 4 - x0;
  const height = Math.ceil(Math.max(...corners.map((p) => p.y))) + 4 - y0;
  const fill = (d: string) => {
    const ctx = createCanvas(width, height).getContext('2d');
    ctx.setTransform(2 * m[0], 2 * m[1], 2 * m[2], 2 * m[3], 2 * m[4] - x0, 2 * m[5] - y0);
    ctx.fill(new NodePath2D(d), rule);
    return ctx.getImageData(0, 0, width, height).data;
  };
  const [fa, fb] = [fill(a), fill(b)];
  let n = 0;
  for (let i = 3; i < fa.length; i += 4) if (Math.abs(fa[i]! - fb[i]!) > OUTLINE) n++;
  return n;
}

/** The most two documents' numbers differ, their pixel arrays compared byte for byte (Infinity where any differs), their version ids left out. */
function apart(a: LogoDocument, b: LogoDocument): number {
  const diff = (x: unknown, y: unknown): number => {
    if (typeof x === 'number' && typeof y === 'number') return Math.abs(x - y);
    if (ArrayBuffer.isView(x) && ArrayBuffer.isView(y)) {
      const bx = Buffer.from(x.buffer, x.byteOffset, x.byteLength);
      const by = Buffer.from(y.buffer, y.byteOffset, y.byteLength);
      return x.constructor === y.constructor && bx.equals(by) ? 0 : Infinity;
    }
    if (typeof x !== typeof y || x === null || y === null || typeof x !== 'object') return x === y ? 0 : Infinity;
    const kx = Object.keys(x as object);
    const ky = Object.keys(y as object);
    if (kx.length !== ky.length || kx.some((k) => !ky.includes(k))) return Infinity;
    let most = 0;
    for (const k of kx) most = Math.max(most, diff((x as Record<string, unknown>)[k], (y as Record<string, unknown>)[k]));
    return most;
  };
  return diff({ ...a, version: '' }, { ...b, version: '' });
}

/** How many pixels of two images of one size differ at all. */
function differing(a: RgbaImage, b: RgbaImage): number {
  expect([a.width, a.height]).toEqual([b.width, b.height]);
  let n = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if (a.data[i] !== b.data[i] || a.data[i + 1] !== b.data[i + 1] || a.data[i + 2] !== b.data[i + 2] || a.data[i + 3] !== b.data[i + 3]) n++;
  }
  return n;
}
