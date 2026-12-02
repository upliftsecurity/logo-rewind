// Messages between the page and the engine's worker. The page sends the
// file's bytes; the worker decodes them, makes the working copy and keeps the
// logo's timeline. Every answer about a timeline carries what the page shows:
// its versions, the current one, and that version's picture. Pixel buffers
// move rather than copy (transferables).
import type { JsonValue, VersionId, VersionPicture } from '@logo-rewind/engine';

export type ImageFormat = 'png' | 'jpeg' | 'webp';

/** Sent once, before any request. */
export interface WorkerSettings {
  type: 'settings';
  /** Make opening IndexedDB fail, as some private windows do. The fixtures build's browser tests only. */
  failStorage: boolean;
}

export type WorkerRequest =
  /** The timeline used last, at its current version. */
  | { id: number; type: 'resume' }
  | { id: number; type: 'open'; name: string; bytes: ArrayBuffer }
  /** Run a step on the current version. */
  | { id: number; type: 'run'; timeline: string; kind: string; params: JsonValue }
  | { id: number; type: 'go'; timeline: string; version: VersionId }
  | { id: number; type: 'back' | 'forward'; timeline: string };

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
  label: string;
}

/**
 * Whether the timeline is being kept in the browser. `unavailable`: storage
 * wouldn't open, so nothing is kept. `full`: the browser had no more room.
 * `refused`: the browser refused a save for another reason. In the last two
 * cases, what was saved before stays; `kept` says whether any of it was, so
 * a reload brings the logo back.
 */
export type Saving = { saved: true } | { saved: false; why: 'unavailable' | 'full' | 'refused'; kept: boolean; detail: string };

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

export type WorkerResponse =
  | { id: number; type: 'history'; history: History }
  /** Nothing to resume. */
  | { id: number; type: 'none' }
  | { id: number; type: 'error'; message: string };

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
