// The engine's worker: all engine work happens here, off the page's thread,
// so the page stays responsive while large images decode and steps run. It
// keeps the open logo's timeline, stored in IndexedDB so history survives a
// reload, or in memory if the browser won't store anything.
import {
  MemoryStore,
  Timeline,
  createDocument,
  decodePng,
  hasTransparency,
  prepareImage,
  versionPicture,
  type JsonValue,
  type LogoDocument,
  type RgbaImage,
  type TimelineOptions,
  type TimelineStore,
} from '@logo-rewind/engine';
import type { History, ImageFormat, ImageInfo, Saving, SavingNotice, WorkerRequest, WorkerResponse, WorkerSettings } from '../protocol.ts';
import { MAX_PIXELS, MIME, pngSize, sniffFormat } from './formats.ts';
import { IdbStore } from './idb-store.ts';
import { createRegistry } from './steps.ts';

/** A message written for the visitor, shown as it is. */
class UserError extends Error {}

interface Storage {
  store: TimelineStore;
  /** Why IndexedDB wouldn't open, when the store is in memory instead. */
  unavailable: Error | null;
}

const registry = createRegistry();
let settings: WorkerSettings = { type: 'settings', failStorage: false };
let opening: Promise<Storage> | null = null;
let opened: Storage | null = null;
/** The open logo's timeline. */
let timeline: Timeline | null = null;
/** Timelines whose page has been told their saving stopped. */
const toldStopped = new WeakSet<Timeline>();

/** The current version's document, or null when no logo is open. Export and later steps read the logo through this. */
export async function currentDocument(): Promise<LogoDocument | null> {
  return timeline ? timeline.document() : null;
}

/** IndexedDB, opened at the first request; a store in memory if it won't open. */
function storage(): Promise<Storage> {
  opening ??= (async () => {
    try {
      if (settings.failStorage) throw new DOMException('Storage was turned off for this test', 'InvalidStateError');
      opened = { store: await IdbStore.open(), unavailable: null };
    } catch (e) {
      opened = { store: new MemoryStore(), unavailable: asError(e) };
    }
    return opened;
  })();
  return opening;
}

async function options(): Promise<TimelineOptions> {
  return { store: (await storage()).store, registry, newId: () => crypto.randomUUID() };
}

const tooLarge = (w: number, h: number) =>
  new UserError(`This image is ${w} × ${h} pixels, too large to open. Try one under ${MAX_PIXELS / 1e6} million pixels.`);

async function decodeWithBrowser(bytes: Uint8Array<ArrayBuffer>, format: ImageFormat): Promise<RgbaImage> {
  const blob = new Blob([bytes], { type: MIME[format] });
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  } catch {
    throw new UserError('This image could not be read. The file may be damaged.');
  }
  const { width, height } = bitmap;
  if (width * height > MAX_PIXELS) {
    bitmap.close();
    throw tooLarge(width, height);
  }
  const ctx = new OffscreenCanvas(width, height).getContext('2d');
  if (!ctx) throw new UserError('This browser cannot read images in the background.');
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

async function open(name: string, buffer: ArrayBuffer): Promise<Timeline> {
  const bytes = new Uint8Array(buffer);
  const format = sniffFormat(bytes);
  if (!format) throw new UserError('This file isn’t a PNG, JPEG or WebP image.');
  const original = await decode(bytes, format);
  const { image } = prepareImage(original);
  const params = {
    format,
    originalWidth: original.width,
    originalHeight: original.height,
    width: image.width,
    height: image.height,
    transparent: hasTransparency(image),
  };
  return Timeline.start(await options(), { name, document: createDocument(image, 'opened'), params });
}

/** The timeline a request names: the open one, or the stored one brought back (after the worker restarted, say). */
async function timelineFor(id: string): Promise<Timeline> {
  if (timeline?.id === id) return timeline;
  const loaded = await Timeline.load(await options(), id);
  if (!loaded) throw new UserError('This logo’s history is no longer here. Open the image again.');
  return (timeline = loaded);
}

async function handle(req: WorkerRequest): Promise<WorkerResponse> {
  switch (req.type) {
    case 'resume': {
      const [last] = await (await storage()).store.list();
      const loaded = last ? await Timeline.load(await options(), last.id) : null;
      if (!loaded) return { id: req.id, type: 'none' };
      timeline = loaded;
      break;
    }
    case 'open':
      timeline = await open(req.name, req.bytes);
      break;
    case 'run': {
      const t = await timelineFor(req.timeline);
      try {
        await t.apply(req.kind, req.params);
      } catch (e) {
        // Steps' errors are written for the visitor.
        throw new UserError(asError(e).message);
      }
      break;
    }
    case 'go':
      await (await timelineFor(req.timeline)).goTo(req.version);
      break;
    case 'back':
      await (await timelineFor(req.timeline)).back();
      break;
    case 'forward':
      await (await timelineFor(req.timeline)).forward();
      break;
  }
  return { id: req.id, type: 'history', history: await historyOf(timeline!) };
}

async function historyOf(t: Timeline): Promise<History> {
  let picture = versionPicture(await t.document());
  // The document keeps its own pixels; the page gets a copy.
  if (picture.content.kind === 'image') {
    const { image } = picture.content;
    picture = { ...picture, content: { ...picture.content, image: { ...image, data: image.data.slice() } } };
  }
  return {
    timeline: t.id,
    image: imageInfo(t),
    versions: t.entries().map((e) => ({ version: e.version, input: e.step.input, label: e.label })),
    current: t.current,
    back: t.backTarget,
    forward: t.forwardTarget,
    // Read again just before the answer goes; see answer().
    saving: saving(t),
    picture,
  };
}

/** What the first step recorded about the opened image. */
function imageInfo(t: Timeline): ImageInfo {
  const params = t.entries()[0]?.step.params;
  const p = params && typeof params === 'object' && !Array.isArray(params) ? params : {};
  const num = (v: JsonValue | undefined) => (typeof v === 'number' ? v : 0);
  const format = p['format'];
  return {
    name: t.name,
    format: format === 'jpeg' || format === 'webp' ? format : 'png',
    originalWidth: num(p['originalWidth']),
    originalHeight: num(p['originalHeight']),
    width: num(p['width']),
    height: num(p['height']),
    transparent: p['transparent'] === true,
  };
}

/** Whether the timeline is being kept, as of now. Storage has opened by the time a timeline exists. */
function saving(t: Timeline): Saving {
  const describe = (e: Error) => `${e.name}: ${e.message}`;
  if (opened?.unavailable) return { saved: false, why: 'unavailable', kept: false, detail: describe(opened.unavailable) };
  const stopped = t.notSaving;
  if (!stopped) return { saved: true };
  const why = stopped.name === 'QuotaExceededError' ? 'full' : 'refused';
  return { saved: false, why, kept: t.savedCurrent !== null, detail: describe(stopped) };
}

/** Once the timeline's saves so far are done, tells the page if one was refused and it hasn't been told. */
function watchSaving(t: Timeline): void {
  void t.saved().then(() => {
    const now = saving(t);
    if (now.saved || toldStopped.has(t)) return;
    toldStopped.add(t);
    post({ type: 'saving', timeline: t.id, saving: now } satisfies SavingNotice);
  });
}

function post(message: WorkerResponse | SavingNotice, transfer: Transferable[] = []): void {
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(message, transfer);
}

function asError(e: unknown): Error {
  return e instanceof Error ? e : new Error(String(e));
}

async function answer(req: WorkerRequest): Promise<void> {
  let res: WorkerResponse;
  try {
    res = await handle(req);
  } catch (e) {
    if (!(e instanceof UserError)) console.error(e);
    const message =
      e instanceof UserError
        ? e.message
        : req.type === 'open'
          ? 'Something went wrong while opening this image.'
          : 'Something went wrong with this logo’s history.';
    res = { id: req.id, type: 'error', message };
  }
  const transfer: Transferable[] = [];
  if (res.type === 'history' && timeline) {
    // Read and sent with nothing in between, so a notice from watchSaving
    // can't arrive before an answer that says less.
    res.history.saving = saving(timeline);
    if (!res.history.saving.saved) toldStopped.add(timeline);
    const { content } = res.history.picture;
    if (content.kind === 'image' || content.kind === 'shape-map') transfer.push(content.image.data.buffer);
    watchSaving(timeline);
  }
  post(res, transfer);
}

/** Requests are answered one at a time, in the order they came. */
let queue: Promise<void> = Promise.resolve();

self.addEventListener('message', (event: MessageEvent<WorkerSettings | WorkerRequest>) => {
  const msg = event.data;
  if (msg.type === 'settings') {
    settings = msg;
    return;
  }
  queue = queue.then(() => answer(msg));
});
