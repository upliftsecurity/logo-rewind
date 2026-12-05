// Messages between the page and the engine's worker. The page sends the
// file's bytes; the worker decodes them, makes the working copy and keeps the
// logo's timeline. Every answer about a timeline carries what the page shows:
// its versions, the current one, and that version's picture. Pixel buffers
// and file bytes move rather than copy (transferables). Engine work that draws
// SVG asks the page to draw it (RasterRequest), since a worker can't.
import type {
  AcceptedSuggestion,
  AppIconSize,
  Color,
  FillRule,
  JsonValue,
  RgbaImage,
  SmallSizeVersion,
  SmallSizeWarning,
  SolidPaint,
  Suggestion,
  SvgVersion,
  TabColor,
  TabMode,
  TabPaint,
  VersionId,
  VersionPicture,
} from '@logo-rewind/engine';

export type ImageFormat = 'png' | 'jpeg' | 'webp';

/** The most the history of every logo together may take in the browser: 250 MB. */
export const HISTORY_CAP = 250_000_000;

/** Sent once, before any request. */
export interface WorkerSettings {
  type: 'settings';
  /** Make opening IndexedDB fail, as some private windows do. The fixtures build's browser tests only. */
  failStorage: boolean;
  /** The size cap in bytes: HISTORY_CAP, or a lower one for the fixtures build's browser tests. */
  cap: number;
  /** The page's address, which the worker's own (a blob: URL) can't stand in for: files the worker fetches from the site resolve against it. */
  base: string;
}

export type WorkerRequest =
  /** The timeline used last, at its current version. */
  | { id: number; type: 'resume' }
  | { id: number; type: 'open'; name: string; bytes: ArrayBuffer }
  /** Run a step on the current version. */
  | { id: number; type: 'run'; timeline: string; kind: string; params: JsonValue }
  | { id: number; type: 'go'; timeline: string; version: VersionId }
  | { id: number; type: 'back' | 'forward'; timeline: string }
  /** A version's picture, to compare it with another. */
  | { id: number; type: 'picture'; timeline: string; version: VersionId }
  /** The logos whose history is kept, and the open one. */
  | { id: number; type: 'logos' }
  /** Opens a kept logo at the version that was current. */
  | { id: number; type: 'reopen'; timeline: string }
  /** Removes a logo's history from the browser, closing the logo if it is open. Answered with the logos left. */
  | { id: number; type: 'delete'; timeline: string }
  /** A version as a clean SVG for editors. */
  | { id: number; type: 'export-svg'; timeline: string; version: VersionId; svg: SvgVersion }
  /** A version's favicon set, made with the choices given. */
  | { id: number; type: 'favicon'; timeline: string; version: VersionId; choices: FaviconChoices }
  /** A version's suggestions: those found on it and those it has accepted. */
  | { id: number; type: 'suggestions'; timeline: string; version: VersionId }
  /** What accepting one of a version's suggestions, by id, would make of it. */
  | { id: number; type: 'preview'; timeline: string; version: VersionId; suggestion: string };

/**
 * A version's suggestions (upliftsecurity/logo-rewind#7): those found on it,
 * in the order the panel lists them, accepted ones among them, and the
 * suggestions it has accepted.
 */
export interface SuggestionList {
  found: Suggestion[];
  accepted: AcceptedSuggestion[];
}

/** A shape a previewed suggestion changes: its number, and its visible outline as it is and as accepting would make it, as SVG path data in logo coordinates. */
export interface PreviewShape {
  label: number;
  fillRule: FillRule;
  now: string;
  after: string;
}

/** A preview as the page drew it, for the browser tests (the fixtures build only): its shapes, and the map from logo coordinates to the canvas's pixels. */
export interface TestPreview {
  suggestion: string;
  matrix: [number, number, number, number, number, number];
  shapes: PreviewShape[];
}

/**
 * What accepting a suggestion would make of a version: the outlines of the
 * shapes it changes, and the logo's shapes as SVG, as a picture's `svg`; or,
 * where accepting it stops, why.
 */
export type SuggestionPreview = { suggestion: string; shapes: PreviewShape[]; svg: string } | { suggestion: string; stops: string };

/** What the visitor picks for a favicon set; see the engine's FaviconOptions. */
export interface FaviconChoices {
  /** The version each app icon is drawn in. */
  appVersions: Record<AppIconSize, SvgVersion>;
  /** The tile's colour, null for none, or 'background' for the document's background (none when it has none). */
  tile: Color | null | 'background';
  /** The colour picked for each flat colour that needs a variant, by TabColor key; one not named gets its suggestion. */
  light: Record<string, SolidPaint>;
  dark: Record<string, SolidPaint>;
}

/** One file of a favicon set. Its bytes move to the page. */
export interface ExportFile {
  name: string;
  type: string;
  bytes: Uint8Array<ArrayBuffer>;
}

/** A version's favicon set, as the page shows and downloads it. */
export interface FaviconExport {
  version: VersionId;
  files: ExportFile[];
  zip: Uint8Array<ArrayBuffer>;
  /** The flat colours' light and dark check. */
  colors: TabColor[];
  /** The colours the tab icons draw, in the order of `colors`. */
  tabPaints: TabPaint[];
  /** The tab icon's SVG in each mode's colours. */
  tabIcons: Record<TabMode, string>;
}

/** The opened image, as its timeline's first step recorded it. */
export interface ImageInfo {
  name: string;
  format: ImageFormat;
  /** The file's own size. */
  originalWidth: number;
  originalHeight: number;
  /** The working copy: the file's pixels, scaled down if its longer side was over 2048. */
  width: number;
  height: number;
  /** Whether any pixel is see-through. */
  transparent: boolean;
}

export interface VersionInfo {
  version: VersionId;
  /** The version it was made from; null for the first. */
  input: VersionId | null;
  /** The kind of step that made it. */
  kind: string;
  label: string;
}

/**
 * Whether the timeline is being kept in the browser. `unavailable`: storage
 * wouldn't open, so nothing is kept. `full`: the browser had no more room.
 * `refused`: the browser refused a save for another reason. `cap`: the
 * logo's history would go over the size cap by itself. `cap-open`: the room
 * under the cap is taken by logos open in other tabs. In all but the first,
 * what was saved before stays; `kept` says whether any of it was, so a
 * reload brings the logo back.
 */
export type Saving =
  | { saved: true }
  | { saved: false; why: 'unavailable' | 'full' | 'refused' | 'cap' | 'cap-open'; kept: boolean; detail: string };

export interface History {
  timeline: string;
  image: ImageInfo;
  /** Every version, in the order they were made. */
  versions: VersionInfo[];
  current: VersionId;
  /** Where Back and Forward go, or null. */
  back: VersionId | null;
  forward: VersionId | null;
  saving: Saving;
  /** The current version's picture. Its pixels are the page's own copy. */
  picture: VersionPicture;
}

/** A logo in the list of earlier ones. */
export interface LogoSummary {
  /** Its timeline's id. */
  id: string;
  name: string;
  /** When it was last used, in milliseconds since 1970. */
  used: number;
  versions: number;
  /** Whether it is the logo open in this tab. */
  open: boolean;
}

export interface Logos {
  /** Most recently used first. The open logo is listed even before any of it is kept. */
  logos: LogoSummary[];
  /** Whether the browser is keeping history; when not, the list holds what was opened since the page loaded. */
  kept: boolean;
}

export type WorkerResponse =
  | { id: number; type: 'history'; history: History }
  /** Nothing to resume. */
  | { id: number; type: 'none' }
  /** Its pixels are the page's own copy. */
  | { id: number; type: 'picture'; version: VersionId; picture: VersionPicture }
  | { id: number; type: 'logos'; logos: Logos }
  | { id: number; type: 'svg'; text: string }
  | { id: number; type: 'favicon'; favicon: FaviconExport }
  | { id: number; type: 'suggestions'; suggestions: SuggestionList }
  | { id: number; type: 'preview'; preview: SuggestionPreview }
  | { id: number; type: 'error'; message: string };

/**
 * Sent by the worker when engine work needs SVG drawn: the page draws it, as
 * the engine's Rasterizer would, and answers with a RasterAnswer of the same
 * id. Ids count up from 1 in each worker, apart from request ids.
 */
export interface RasterRequest {
  type: 'rasterize';
  id: number;
  svg: string;
  width: number;
  height: number;
}

/** The page's answer to a RasterRequest: the pixels, which move to the worker, or why it couldn't draw them. */
export type RasterAnswer = { type: 'rasterized'; id: number; image: RgbaImage } | { type: 'rasterized'; id: number; error: string };

/**
 * Sent without a request when a save made behind a step is refused: steps
 * don't wait for their saves, so the answer to the step may have said
 * history was being kept.
 */
export interface SavingNotice {
  type: 'saving';
  timeline: string;
  saving: Saving;
}

/** Sent without a request when logos' history was removed to keep under the size cap. */
export interface RemovedNotice {
  type: 'removed';
  /** The removed logos' names. */
  names: string[];
}

export type WorkerNotice = SavingNotice | RemovedNotice;

/**
 * The small-size check's requests (docs/SMALL-SIZES.md). They run beside the
 * other requests, not in their queue: another request waits only while the
 * check works between two drawings, up to a few seconds as it sets up a
 * version, not for the minutes a check can take at the largest sizes. One
 * check is open at a time.
 */
export type SmallSizeRequest =
  /** Starts checking an SVG, dropping the check open before. */
  | { id: number; type: 'small-open'; svg: string }
  /** A view of the open check: its preview, and its warnings when asked. */
  | { id: number; type: 'small-view'; check: number; size: number; density: number; version: SmallSizeVersion; background: Color; warnings: boolean }
  /** Drops the open check. */
  | { id: number; type: 'small-close' };

export type SmallSizeResponse =
  /** `drawn` is false when the SVG draws nothing; `leftOut` is what the engine couldn't read in it. */
  | { id: number; type: 'small-opened'; check: number; drawn: boolean; leftOut: string[] }
  /** The preview's pixels move to the page. `warnings` is null when they weren't asked for. */
  | { id: number; type: 'small-view'; preview: RgbaImage; warnings: SmallSizeWarning[] | null }
  | { id: number; type: 'small-closed' };
