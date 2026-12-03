// The small-size check (docs/SMALL-SIZES.md): the logo without its background
// at each icon size, density, background and version, and the warnings for
// what breaks there.
import type { Bounds, Color, LogoDocument, RgbaImage } from '../model/types.ts';
import type { Rasterizer } from '../raster/rasterizer.ts';
import { colorToHex, parseCssColor } from '../model/color.ts';
import { MIN_GRAPHIC_CONTRAST, TAB_BACKGROUND_DARK, TAB_BACKGROUND_LIGHT } from '../measure/color-math.ts';
import type { Frame } from '../measure/frame.ts';
import { elementRaster, renderOnFrame } from '../measure/render.ts';
import { iconFrame } from '../export/frame.ts';
import { flatVersion } from '../model/flat.ts';
import {
  backgroundColor,
  contentDocument,
  drawsOnlyBackground,
  framingDocument,
  hasBackgroundLike,
  maskDocument,
} from './backdrop.ts';
import { drawnColors, seenContrast, touchingBackground } from './contrast.ts';
import { markCandidates } from './marking.ts';
import { joinParts, visibleKeys, type Part } from './parts.ts';
import { overColor, renderCutOut, type CutOutDocuments } from './render.ts';
import { Collector, GAP, THIN, analyzeTile, type Tile } from './thin.ts';
import { withoutGlows } from '../model/glow.ts';

/** The icon sizes the check draws, in px. */
export const SMALL_SIZES = [16, 20, 24, 32, 48, 64, 128, 256, 512] as const;

/** The densities: standard, and high-resolution (2 device px per px). */
export const SMALL_SIZE_DENSITIES = [1, 2] as const;

export const SMALL_SIZE = {
  /** Side of the measuring frame, px: the logo's longer side. */
  FRAME: 1024,
  /** The fewest analysis px per target px: widths are known to about 1/32 px. */
  MIN_ANALYSIS: 32,
  /** Parts and gaps narrower than this, in target px, warn. */
  LIMIT: 1,
  /** A part whose narrowest width is at least this share of the limit is borderline. */
  BORDERLINE: 0.9,
  /** Thin pixels drawn under this contrast against the background, and gap pixels beside such logo, don't warn. */
  FAINT: 2,
  /**
   * Tapering tips. A thin part meeting thick logo in one place is a tip when
   * it tapers (it fills no more than TAPER of its reach by its width) and
   * reaches no further than TIP_SHORT from it along itself, or no further than
   * TIP_REACH where the logo is at least TIP_BODY thick within TIP_LOOK of
   * where they meet: then it ends a part big enough to show, and a longer
   * tip of a smaller part is most of it. All in target px. A gap meeting wide
   * background in one place is a wedge by the same numbers. A stub or notch
   * as wide at its end as where it starts fills all of it, and counts.
   */
  TIP_SHORT: 1,
  TIP_REACH: 2,
  TIP_BODY: 2.3,
  TIP_LOOK: 3,
  TAPER: 0.8,
  /**
   * A thin part (gap) meeting thick logo (wide background) shorter than this
   * along its length (its area over its width, target px) falls within a pixel
   * or two: it doesn't count. In two or more places it is a narrowing; in one
   * place, a bump or a dent, within the tip's reach.
   */
  NARROWING: 0.7,
  /** Thick spots (wide spots of background) under this many target px² join the thin parts (gaps) around them. */
  ISLAND: 3,
  /** Specks: a thin part, a gap, the visible rest of one, or a colour's drawn area under this many target px² doesn't count. */
  SPECK_AREA: 0.1,
  /** The most analysis px across a refinement tile, padding included. */
  TILE: 1024,
};

export type SmallSizeVersion = 'gradient' | 'flat';
export type SmallSizeWarningKind = 'thin' | 'gap' | 'contrast';

export interface SmallSizeWarning {
  kind: SmallSizeWarningKind;
  /** Where it is: indexes y·side + x of the preview's pixels. */
  pixels: number[];
  /** A thin part or gap whose narrowest width is from 0.9 to 1 px. */
  borderline: boolean;
  /** Thin and gap: the widest circle inside the part, across, in target px. */
  width?: number;
  /** Contrast: the colour, its opacity, and its contrast ratio against the background. */
  color?: Color;
  opacity?: number;
  contrast?: number;
  message: string;
}

export interface SmallSizeView {
  size: number;
  density: number;
  /** The preview's side in device px: size × density. */
  side: number;
  background: Color;
  version: SmallSizeVersion;
  /** The logo without its background, drawn over the background: side × side, opaque. */
  preview: RgbaImage;
  warnings: SmallSizeWarning[];
}

export interface SmallSizeReport {
  /** The colour cut out as background, or null when there is none. */
  background: Color | null;
  /** The square of the document every preview shows, in document units; null when nothing is drawn. */
  frame: Bounds | null;
  views: SmallSizeView[];
}

/**
 * Where thin parts and gaps are decided at sizes the measuring frame can't
 * decide alone. 'marked' (the default) decides only the candidates marking
 * finds; 'all' decides the whole frame; rectangles (in target px) decide
 * everything in them.
 */
export type Refinement = 'marked' | 'all' | readonly Bounds[];

export interface SmallSizeOptions {
  rasterizer: Rasterizer;
  sizes?: readonly number[];
  densities?: readonly number[];
  /** Default: the light and dark tab backgrounds. */
  backgrounds?: readonly Color[];
  versions?: readonly SmallSizeVersion[];
  refine?: Refinement;
}

const hex = (s: string): Color => {
  const c = parseCssColor(s);
  if (!c) throw new Error(`Not a colour: ${s}`);
  return c.color;
};

/** The default backgrounds, light and dark. */
export function tabBackgrounds(): Color[] {
  return [hex(TAB_BACKGROUND_LIGHT), hex(TAB_BACKGROUND_DARK)];
}

/** Everything about one version that doesn't depend on the size. */
interface VersionContext {
  doc: LogoDocument;
  version: SmallSizeVersion;
  docs: CutOutDocuments;
  viewBox: Bounds;
  rasterizer: Rasterizer;
  /** Per shape, whether it draws only background. */
  backgroundOnly: boolean[];
  /** The element raster on the measuring frame. */
  top: Int32Array;
  /** Per shape, the frame px where it is the topmost shape. */
  drawnArea: number[];
  touching: Set<number>;
}

/** What the analysis at one side found: the joined parts, and the grid they're on. */
export interface SideAnalysis {
  side: number;
  /** Analysis px per target px. */
  scale: number;
  collector: Collector;
  parts: Part[];
  /** Frame px marked as candidates (refined sides only). */
  candidates: Uint8Array | null;
  /** How many analysis px were drawn and decided. */
  drawnPixels: number;
}

/**
 * Lets the host's event loop turn between tiles. A rasterizer may free what
 * it allocated only once the loop turns (the Node one does), and a worker
 * running the check stays able to take messages.
 */
function yieldToLoop(): Promise<void> {
  // Every host the engine runs in has setTimeout; the engine's types name no host.
  const later = (globalThis as { setTimeout?: (run: () => void, ms: number) => unknown }).setTimeout;
  return new Promise((resolve) => (later ? later(resolve, 0) : resolve()));
}

/**
 * Grid px of padding a tile needs around its core so every core pixel is
 * decided as on the whole grid: a contact's thickness looks TIP_LOOK round
 * it, and each pixel there needs one limit more to be measured.
 */
export function tilePadding(scale: number): number {
  return Math.ceil((Math.max(SMALL_SIZE.TIP_LOOK, SMALL_SIZE.TIP_REACH) + SMALL_SIZE.LIMIT) * scale) + 2;
}

/** The document area of a rectangle of the analysis grid. */
function gridArea(ctx: VersionContext, side: number, scale: number, gx: number, gy: number, w: number, h: number): Bounds {
  const unit = ctx.viewBox.width / (side * scale);
  return { x: ctx.viewBox.x + gx * unit, y: ctx.viewBox.y + gy * unit, width: w * unit, height: h * unit };
}

async function analyzeSide(ctx: VersionContext, side: number, refine: Refinement): Promise<SideAnalysis> {
  const F = SMALL_SIZE.FRAME;
  const framePerTarget = F / side;
  const scale = Math.max(framePerTarget, SMALL_SIZE.MIN_ANALYSIS);
  const span = Math.ceil(side * scale);
  const pad = tilePadding(scale);
  const collector = new Collector(span, pad);
  let drawnPixels = 0;
  const run = async (tile: Tile, keep?: (gx: number, gy: number) => boolean) => {
    const cut = await renderCutOut(ctx.rasterizer, ctx.docs, gridArea(ctx, side, scale, tile.gx, tile.gy, tile.width, tile.height), tile.width, tile.height);
    drawnPixels += tile.width * tile.height;
    await yieldToLoop();
    analyzeTile(cut, tile, { limit: scale * SMALL_SIZE.LIMIT, island: SMALL_SIZE.ISLAND, look: SMALL_SIZE.TIP_LOOK, body: SMALL_SIZE.TIP_BODY, borderline: SMALL_SIZE.BORDERLINE }, collector, keep);
  };
  if (framePerTarget >= SMALL_SIZE.MIN_ANALYSIS) {
    // The measuring frame is fine enough: one tile, the frame and its padding.
    await run({ gx: -pad, gy: -pad, width: span + 2 * pad, height: span + 2 * pad, x0: pad, y0: pad, x1: pad + span, y1: pad + span });
    return { side, scale, collector, parts: joinParts(collector, scale, SMALL_SIZE.SPECK_AREA), candidates: null, drawnPixels };
  }
  // Refinement: decide the candidates on tiles at MIN_ANALYSIS per target px.
  const perFrame = scale / framePerTarget; // grid px per frame px
  let candidates: Uint8Array;
  if (refine === 'marked') {
    candidates = await markCandidates(ctx, side, F, scale);
  } else {
    candidates = new Uint8Array(F * F);
    for (const r of refine === 'all' ? [{ x: 0, y: 0, width: side, height: side }] : refine) {
      const fx0 = Math.max(0, Math.floor(r.x * framePerTarget));
      const fy0 = Math.max(0, Math.floor(r.y * framePerTarget));
      const fx1 = Math.min(F, Math.ceil((r.x + r.width) * framePerTarget));
      const fy1 = Math.min(F, Math.ceil((r.y + r.height) * framePerTarget));
      for (let y = fy0; y < fy1; y++) for (let x = fx0; x < fx1; x++) candidates[y * F + x] = 1;
    }
  }
  const keep = (gx: number, gy: number) => {
    const fx = Math.floor(gx / perFrame);
    const fy = Math.floor(gy / perFrame);
    return fx >= 0 && fy >= 0 && fx < F && fy < F && candidates[fy * F + fx] === 1;
  };
  const core = SMALL_SIZE.TILE - 2 * pad;
  const cells = Math.ceil(span / core);
  for (let cy = 0; cy < cells; cy++) {
    for (let cx = 0; cx < cells; cx++) {
      const gx0 = cx * core;
      const gy0 = cy * core;
      const gx1 = Math.min(span, gx0 + core);
      const gy1 = Math.min(span, gy0 + core);
      // Only cells holding a candidate are drawn.
      const fx0 = Math.floor(gx0 / perFrame);
      const fy0 = Math.floor(gy0 / perFrame);
      const fx1 = Math.min(F, Math.ceil(gx1 / perFrame));
      const fy1 = Math.min(F, Math.ceil(gy1 / perFrame));
      let any = false;
      for (let y = fy0; y < fy1 && !any; y++) for (let x = fx0; x < fx1; x++) if (candidates[y * F + x]) {
        any = true;
        break;
      }
      if (!any) continue;
      const w = gx1 - gx0 + 2 * pad;
      const h = gy1 - gy0 + 2 * pad;
      await run({ gx: gx0 - pad, gy: gy0 - pad, width: w, height: h, x0: pad, y0: pad, x1: pad + gx1 - gx0, y1: pad + gy1 - gy0 }, keep);
    }
  }
  return { side, scale, collector, parts: joinParts(collector, scale, SMALL_SIZE.SPECK_AREA), candidates, drawnPixels };
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/** The preview pixels some of a part's keys cover. */
function partPixels(a: SideAnalysis, keys: readonly number[]): number[] {
  const out = new Set<number>();
  const { collector: c, scale, side } = a;
  for (const k of keys) {
    const x = Math.floor(c.x(k) / scale);
    const y = Math.floor(c.y(k) / scale);
    if (x >= 0 && y >= 0 && x < side && y < side) out.add(y * side + x);
  }
  return [...out].sort((p, q) => p - q);
}

/** Whether a part warns at all, before the background is known: specks, tapering tips, and short bumps, dents and narrowings don't. */
export function partCounts(part: Part): boolean {
  const S = SMALL_SIZE;
  if (part.area < S.SPECK_AREA) return false;
  const short = part.width > 0 && part.area / part.width <= S.NARROWING;
  if (part.contacts === 1 && (part.reach <= S.TIP_SHORT || (part.reach <= S.TIP_REACH && part.big))) {
    if (short || part.area <= S.TAPER * part.reach * part.width) return false;
  }
  if (part.contacts >= 2 && short) return false;
  return true;
}

function partWarnings(a: SideAnalysis, background: Color): SmallSizeWarning[] {
  const out: SmallSizeWarning[] = [];
  for (const part of a.parts) {
    if (!partCounts(part)) continue;
    const visible = visibleKeys(a.collector, part, background, SMALL_SIZE.FAINT, a.scale * SMALL_SIZE.LIMIT);
    const visibleThin = visible.filter((k) => !a.collector.island[a.collector.index.get(k)!]).length;
    if (visibleThin < SMALL_SIZE.SPECK_AREA * a.scale * a.scale) continue;
    const pixels = partPixels(a, visible);
    const borderline = !part.clear;
    const width = round2(part.width);
    const message =
      part.kind === THIN
        ? `A part of the logo is thinner than 1 px here (at most ${width} px)${borderline ? ', only just' : ''}.`
        : `A gap in the logo is narrower than 1 px here (at most ${width} px), so it closes${borderline ? ', only just' : ''}.`;
    out.push({ kind: part.kind === GAP ? 'gap' : 'thin', pixels, borderline, width, message });
  }
  return out;
}

/** Per shape, the preview pixels at `side` where it is the topmost shape. */
function shapePixels(ctx: VersionContext, side: number): Map<number, Set<number>> {
  const F = SMALL_SIZE.FRAME;
  const out = new Map<number, Set<number>>();
  for (let y = 0; y < F; y++) {
    const ty = Math.floor((y * side) / F);
    for (let x = 0; x < F; x++) {
      const t = ctx.top[y * F + x]!;
      if (!t) continue;
      let set = out.get(t - 1);
      if (!set) out.set(t - 1, (set = new Set()));
      set.add(ty * side + Math.floor((x * side) / F));
    }
  }
  return out;
}

function contrastWarnings(ctx: VersionContext, side: number, background: Color, pixelsOf: Map<number, Set<number>>): SmallSizeWarning[] {
  const out: SmallSizeWarning[] = [];
  const framePerTarget = SMALL_SIZE.FRAME / side;
  for (const c of drawnColors(ctx.doc, ctx.version === 'flat', ctx.docs.background, ctx.touching)) {
    const ratio = seenContrast(c, background);
    if (ratio >= MIN_GRAPHIC_CONTRAST) continue;
    // A colour drawn over less than a speck can't be seen at this size.
    const drawn = c.shapes.reduce((sum, s) => sum + ctx.drawnArea[s]!, 0) / (framePerTarget * framePerTarget);
    if (drawn < SMALL_SIZE.SPECK_AREA) continue;
    const pixels = new Set<number>();
    for (const s of c.shapes) for (const p of pixelsOf.get(s) ?? []) pixels.add(p);
    const shown = c.opacity < 1 ? `${colorToHex(c.color)} at ${Math.round(c.opacity * 100)}% opacity` : colorToHex(c.color);
    out.push({
      kind: 'contrast',
      pixels: [...pixels].sort((p, q) => p - q),
      borderline: false,
      color: c.color,
      opacity: c.opacity,
      contrast: round2(ratio),
      message: `${shown} has a contrast of ${round2(ratio)}:1 against the background, under ${MIN_GRAPHIC_CONTRAST}:1.`,
    });
  }
  return out;
}

/**
 * Frame pixels that show at least half logo: every shape drawn in its order,
 * the logo's in black and those that draw only background in white, all
 * opaque, so shapes that only meet cover the line between them together, and
 * background drawn over the logo hides it.
 */
async function logoCoverage(doc: LogoDocument, backgroundOnly: boolean[], frame: Frame, rasterizer: Rasterizer): Promise<Uint8Array> {
  const fill = (white: boolean) => ({ kind: 'solid', color: white ? { r: 255, g: 255, b: 255 } : { r: 0, g: 0, b: 0 }, opacity: 1 }) as const;
  const silhouettes: LogoDocument = { ...withoutGlows(doc), gradients: [], shapes: doc.shapes.map((s, i) => ({ ...s, paint: fill(backgroundOnly[i]!), flat: fill(backgroundOnly[i]!) })) };
  const { data } = await renderOnFrame(silhouettes, frame, rasterizer);
  const out = new Uint8Array(frame.width * frame.height);
  // Straight alpha: the black share of a pixel is its alpha times how dark it is.
  for (let p = 0; p < out.length; p++) out[p] = data[p * 4 + 3]! * (255 - data[p * 4]!) >= 128 * 255 ? 1 : 0;
  return out;
}

/** One version of the document, and the two documents its cut-out draws. */
function versionDocuments(doc: LogoDocument, version: SmallSizeVersion, background: Color | null): { vdoc: LogoDocument; docs: CutOutDocuments } {
  const vdoc = version === 'flat' ? flatVersion(doc) : doc;
  const cutOut = background !== null && hasBackgroundLike(vdoc, background);
  return {
    vdoc,
    docs: {
      content: cutOut ? contentDocument(vdoc, background) : vdoc,
      mask: cutOut ? maskDocument(vdoc, background) : null,
      background,
    },
  };
}

async function versionContext(doc: LogoDocument, version: SmallSizeVersion, background: Color | null, viewBox: Bounds, rasterizer: Rasterizer): Promise<VersionContext> {
  const { vdoc, docs } = versionDocuments(doc, version, background);
  const backgroundOnly = vdoc.shapes.map((s) => background !== null && drawsOnlyBackground(vdoc, s.paint, background));
  const F = SMALL_SIZE.FRAME;
  const frame = { width: F, height: F, scale: F / viewBox.width, originX: viewBox.x, originY: viewBox.y };
  const top = await elementRaster(vdoc, frame, rasterizer);
  const touching = touchingBackground(top, await logoCoverage(vdoc, backgroundOnly, frame, rasterizer), F, F, (i) => backgroundOnly[i]!);
  const drawnArea = vdoc.shapes.map(() => 0);
  for (const t of top) if (t) drawnArea[t - 1]!++;
  return { doc: vdoc, version, docs, viewBox, rasterizer, backgroundOnly, top, drawnArea, touching };
}

/** Whether the flat version draws exactly what the gradient version does: every shape solid in its flat colour, and no glow, which the flat version leaves out. */
function flatIsSame(doc: LogoDocument): boolean {
  return !doc.glows?.length && doc.shapes.every(
    (s) => s.paint.kind === 'solid' && s.paint.opacity === s.flat.opacity && s.paint.color.r === s.flat.color.r && s.paint.color.g === s.flat.color.g && s.paint.color.b === s.flat.color.b,
  );
}

/** What a map holds for a key, made once; a failure is forgotten, so the next ask tries again. */
function once<T>(map: Map<string, Promise<T>>, key: string, make: () => Promise<T>): Promise<T> {
  let p = map.get(key);
  if (!p) {
    p = make();
    map.set(key, p);
    p.catch(() => {
      if (map.get(key) === p) map.delete(key);
    });
  }
  return p;
}

/**
 * The check one view at a time, for an app that shows a view as soon as it
 * can. It keeps what it works out: each version's set-up, each side's
 * analysis and the drawing without the background. So a view on another
 * background costs almost nothing, and a preview waits only for its drawing.
 * Its views are exactly checkSmallSizes's, and asks may overlap.
 */
export class SmallSizeChecker {
  /** The colour cut out as background, or null when there is none. */
  readonly background: Color | null;
  /** The square of the document every preview shows, in document units; null when nothing is drawn. */
  readonly frame: Bounds | null;
  private readonly doc: LogoDocument;
  private readonly rasterizer: Rasterizer;
  private readonly refine: Refinement;
  /** Whether the flat version draws exactly what the gradient version does, so they share their work. */
  private readonly same: boolean;
  private readonly contexts = new Map<string, Promise<VersionContext>>();
  private readonly analyses = new Map<string, Promise<SideAnalysis>>();
  private readonly cuts = new Map<string, Promise<RgbaImage>>();
  private readonly pixels = new Map<string, Promise<Map<number, Set<number>>>>();

  constructor(doc: LogoDocument, rasterizer: Rasterizer, refine: Refinement = 'marked') {
    this.doc = doc;
    this.rasterizer = rasterizer;
    this.refine = refine;
    this.background = backgroundColor(doc);
    this.frame = iconFrame(framingDocument(doc, this.background), SMALL_SIZE.FRAME, 'tab')?.viewBox ?? null;
    this.same = flatIsSame(doc);
  }

  private viewBox(): Bounds {
    if (!this.frame) throw new Error('Nothing is drawn, so there is nothing to check');
    return this.frame;
  }

  /** The key of work two versions share when they draw the same. */
  private shared(version: SmallSizeVersion): string {
    return this.same ? 'any' : version;
  }

  private context(version: SmallSizeVersion): Promise<VersionContext> {
    const viewBox = this.viewBox();
    const ctx = once(this.contexts, this.shared(version), () => versionContext(this.doc, version, this.background, viewBox, this.rasterizer));
    return ctx.then((c) => (c.version === version ? c : { ...c, version }));
  }

  /** The drawing without its background at a side: premultiplied, for any background. */
  private cut(version: SmallSizeVersion, side: number): Promise<RgbaImage> {
    const viewBox = this.viewBox();
    return once(this.cuts, `${this.shared(version)}/${side}`, async () => {
      const { docs } = versionDocuments(this.doc, version, this.background);
      return (await renderCutOut(this.rasterizer, docs, viewBox, side, side)).image;
    });
  }

  /** The preview alone: the logo without its background at a size and density, over a background. */
  async preview(size: number, density: number, version: SmallSizeVersion, background: Color): Promise<RgbaImage> {
    return overColor(await this.cut(version, size * density), background);
  }

  /** The preview and its warnings at a size and density, on a background, for a version. */
  async view(size: number, density: number, version: SmallSizeVersion, background: Color): Promise<SmallSizeView> {
    const side = size * density;
    const ctx = await this.context(version);
    const key = `${this.shared(version)}/${side}`;
    const a = await once(this.analyses, key, () => analyzeSide(ctx, side, this.refine));
    const pixelsOf = await once(this.pixels, key, async () => shapePixels(ctx, side));
    return {
      size,
      density,
      side,
      background: { ...background },
      version,
      preview: await this.preview(size, density, version, background),
      warnings: [...partWarnings(a, background), ...contrastWarnings(ctx, side, background, pixelsOf)],
    };
  }
}

/**
 * Runs the small-size check: for each size, density, background and version,
 * the preview and its warnings. Sizes and densities that give the same number
 * of device px share their analysis.
 */
export async function checkSmallSizes(doc: LogoDocument, options: SmallSizeOptions): Promise<SmallSizeReport> {
  const checker = new SmallSizeChecker(doc, options.rasterizer, options.refine ?? 'marked');
  const { background, frame } = checker;
  if (!frame) return { background, frame: null, views: [] };
  const views: SmallSizeView[] = [];
  for (const version of options.versions ?? (['gradient', 'flat'] as const)) {
    for (const size of options.sizes ?? SMALL_SIZES) {
      for (const density of options.densities ?? SMALL_SIZE_DENSITIES) {
        for (const bg of options.backgrounds ?? tabBackgrounds()) views.push(await checker.view(size, density, version, bg));
      }
    }
  }
  return { background, frame, views };
}

/** One version's context, for tests and tools that look inside the check; null when nothing is drawn. */
export async function smallSizeContext(doc: LogoDocument, version: SmallSizeVersion, rasterizer: Rasterizer): Promise<VersionContext | null> {
  const background = backgroundColor(doc);
  const framed = iconFrame(framingDocument(doc, background), SMALL_SIZE.FRAME, 'tab');
  return framed ? versionContext(doc, version, background, framed.viewBox, rasterizer) : null;
}

/** The analysis at one side for one version, for tests and tools that look inside the check. */
export async function analyzeSmallSize(doc: LogoDocument, side: number, version: SmallSizeVersion, rasterizer: Rasterizer, refine: Refinement = 'marked'): Promise<SideAnalysis | null> {
  const background = backgroundColor(doc);
  const framed = iconFrame(framingDocument(doc, background), SMALL_SIZE.FRAME, 'tab');
  if (!framed) return null;
  const ctx = await versionContext(doc, version, background, framed.viewBox, rasterizer);
  return analyzeSide(ctx, side, refine);
}

export type { VersionContext };
