// The engine's worker: all engine work happens here, off the page's thread,
// so the page stays responsive while large images decode and scale.
import { createDocument, decodePng, hasTransparency, prepareImage, type LogoDocument, type RgbaImage } from '@logo-rewind/engine';
import type { ImageFormat, OpenRequest, WorkerRequest, WorkerResponse } from '../protocol.ts';
import { MAX_PIXELS, MIME, pngSize, sniffFormat } from './formats.ts';

/** The open document. Later phases run their steps on it here. */
let current: LogoDocument | null = null;

class OpenError extends Error {}

const tooLarge = (w: number, h: number) =>
  new OpenError(`This image is ${w} × ${h} pixels, too large to open. Try one under ${MAX_PIXELS / 1e6} million pixels.`);

async function decodeWithBrowser(bytes: Uint8Array<ArrayBuffer>, format: ImageFormat): Promise<RgbaImage> {
  const blob = new Blob([bytes], { type: MIME[format] });
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  } catch {
    throw new OpenError('This image could not be read. The file may be damaged.');
  }
  const { width, height } = bitmap;
  if (width * height > MAX_PIXELS) {
    bitmap.close();
    throw tooLarge(width, height);
  }
  const ctx = new OffscreenCanvas(width, height).getContext('2d');
  if (!ctx) throw new OpenError('This browser cannot read images in the background.');
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return { width, height, data: ctx.getImageData(0, 0, width, height).data };
}

async function decode(bytes: Uint8Array<ArrayBuffer>, format: ImageFormat): Promise<RgbaImage> {
  if (format === 'png') {
    const size = pngSize(bytes);
    if (size && size.width * size.height > MAX_PIXELS) throw tooLarge(size.width, size.height);
    // The engine's own decoder keeps transparent pixels' colours exactly;
    // the browser's premultiplies them. Fall back to the browser for PNGs it can't read.
    try {
      return decodePng(bytes);
    } catch {
      return decodeWithBrowser(bytes, format);
    }
  }
  return decodeWithBrowser(bytes, format);
}

async function open(req: OpenRequest): Promise<WorkerResponse> {
  const bytes = new Uint8Array(req.bytes);
  const format = sniffFormat(bytes);
  if (!format) throw new OpenError('This file isn’t a PNG, JPEG or WebP image.');
  const original = await decode(bytes, format);
  const { image } = prepareImage(original);
  current = createDocument(image, 'opened');
  // The document keeps its own copy; the page gets this one.
  const pixels = image.data.slice().buffer;
  return {
    id: req.id,
    type: 'opened',
    image: {
      name: req.name,
      format,
      originalWidth: original.width,
      originalHeight: original.height,
      width: image.width,
      height: image.height,
      pixels,
      transparent: hasTransparency(image),
    },
  };
}

self.addEventListener('message', async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  let res: WorkerResponse;
  try {
    res = await open(req);
  } catch (e) {
    const message = e instanceof OpenError ? e.message : 'Something went wrong while opening this image.';
    if (!(e instanceof OpenError)) console.error(e);
    res = { id: req.id, type: 'error', message };
  }
  const transfer = res.type === 'opened' ? [res.image.pixels] : [];
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(res, transfer);
});
