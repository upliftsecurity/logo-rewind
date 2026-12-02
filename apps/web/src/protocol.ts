// Messages between the page and the engine's worker. The page sends the
// file's bytes; the worker decodes them, makes the working copy and keeps
// the document. Pixel buffers move rather than copy (transferables).

export type ImageFormat = 'png' | 'jpeg' | 'webp';

export interface OpenRequest {
  id: number;
  type: 'open';
  name: string;
  bytes: ArrayBuffer;
}

export type WorkerRequest = OpenRequest;

export interface OpenedImage {
  name: string;
  format: ImageFormat;
  /** The file's own size. */
  originalWidth: number;
  originalHeight: number;
  /** The working copy: the file's pixels, scaled down if its longer side was over 2048. */
  width: number;
  height: number;
  /** Straight-alpha RGBA, 4 bytes per pixel. */
  pixels: ArrayBuffer;
  /** Whether any pixel is see-through. */
  transparent: boolean;
}

export type WorkerResponse =
  | { id: number; type: 'opened'; image: OpenedImage }
  | { id: number; type: 'error'; message: string };
