// The engine's worker: all engine work happens here, off the page's thread,
// so the page stays responsive while large images decode and steps run. It
// keeps the open logo's timeline, stored in IndexedDB so history survives a
// reload, or in memory if the browser won't store anything. Stored history
// stays under a size cap; each tab holds a shared Web Lock on the logo it has
// open, so no tab removes a logo another has open.
import {
  CappedStore,
  ExportError,
  HistoryCapError,
  MemoryStore,
  Timeline,
  createDocument,
  decodePng,
  documentToSvg,
  exportSvg,
  faviconSet,
  hasTransparency,
  prepareImage,
  versionPicture,
  type FaviconOptions,
  type JsonValue,
  type LogoDocument,
  type Rasterizer,
  type RgbaImage,
  type TimelineOptions,
  type TimelineStore,
  type VersionId,
  type VersionPicture,
} from '@logo-rewind/engine';
import {
  HISTORY_CAP,
  type ExportFile,
  type FaviconChoices,
  type FaviconExport,
  type History,
  type ImageFormat,
  type ImageInfo,
  type Logos,
  type LogoSummary,
  type RasterAnswer,
  type RasterRequest,
  type Saving,
  type SmallSizeRequest,
  type SmallSizeResponse,
  type WorkerNotice,
  type WorkerRequest,
  type WorkerResponse,
  type WorkerSettings,
} from '../protocol.ts';
import { PageRasterizer } from '../raster-bridge.ts';
import { MAX_PIXELS, MIME, pngSize, sniffFormat } from './formats.ts';
import { IdbStore } from './idb-store.ts';
import { SmallSizeError, smallSizes } from './small-sizes.ts';
import { createRegistry, prepareStep } from './steps.ts';
import { SuggestionError, suggestionList, suggestionPreview } from './suggestions.ts';

/** A message written for the visitor, shown as it is. */
class UserError extends Error {}

interface Storage {
  store: TimelineStore;
  /** Why IndexedDB wouldn't open, when the store is in memory instead. */
  unavailable: Error | null;
}

const registry = createRegistry();
/** Draws SVG for engine work here, by asking the page. */
const rasterizer = new PageRasterizer((request) => post(request));
let settings: WorkerSettings = { type: 'settings', failStorage: false, cap: HISTORY_CAP, base: '' };
let opening: Promise<Storage> | null = null;
let opened: Storage | null = null;
/** The open logo's timeline. */
let timeline: Timeline | null = null;
/** Timelines whose page has been told their saving stopped. */
const toldStopped = new WeakSet<Timeline>();

/** The prefix of the Web Locks a tab holds on the logos it has open. */
const LOCK = 'logo-rewind:timeline:';
const locks: LockManager | undefined = (navigator as Partial<WorkerNavigator>).locks;
/** The timelines this tab holds a lock on: the open one, and any opened before whose saves are still going. */
const live = new Map<string, Timeline>();
/** Each lock this tab holds, by timeline id: how to let go of it, and when it is gone. */
const held = new Map<string, { letGo: () => void; gone: Promise<unknown> }>();

/** The current version's document, or null when no logo is open. Later steps read the logo through this; export names the version it reads. */
export async function currentDocument(): Promise<LogoDocument | null> {
  return timeline ? timeline.document() : null;
}

// The browser tests measure a trace in Node from the whole document, layers
// and all, read out as SVG here. Before they reload the page, they wait here
// for the open logo's saves so far: a step is shown before it is saved, and a
// reload before its save is done comes back without it. The fixtures build only.
if (import.meta.env.MODE === 'fixtures') {
  const hooks = self as unknown as { testDocumentSvg: () => Promise<string | null>; testSaved: () => Promise<void> };
  hooks.testDocumentSvg = async () => {
    const doc = await currentDocument();
    return doc && documentToSvg(doc);
  };
  hooks.testSaved = async () => {
    await timeline?.saved();
  };
}

/** IndexedDB under the size cap, opened at the first request; a store in memory if it won't open. */
function storage(): Promise<Storage> {
  opening ??= (async () => {
    try {
      if (settings.failStorage) throw new DOMException('Storage was turned off for this test', 'InvalidStateError');
      const store = new CappedStore(await IdbStore.open(), {
        cap: settings.cap,
        claim,
        onRemoved: (removed) => post({ type: 'removed', names: removed.map((t) => t.name) }),
      });
      opened = { store, unavailable: null };
    } catch (e) {
      opened = { store: new MemoryStore(), unavailable: asError(e) };
    }
    return opened;
  })();
  return opening;
}

/** Takes a shared lock on a timeline, if this tab doesn't hold one, and waits until it is granted. */
async function lock(id: string): Promise<void> {
  if (!locks || held.has(id)) return;
  await new Promise<void>((granted) => {
    // The callback runs once the lock is granted, always after request() has returned.
    const gone: Promise<unknown> = locks.request(LOCK + id, { mode: 'shared' }, () =>
      new Promise<void>((letGo) => {
        held.set(id, { letGo, gone });
        granted();
      }),
    );
  });
}

/** Lets go of this tab's lock on a timeline, and of the timeline. Resolves once the lock is gone. */
async function release(id: string): Promise<void> {
  const lock = held.get(id);
  held.delete(id);
  live.delete(id);
  if (!lock) return;
  lock.letGo();
  await lock.gone;
}

/**
 * Claims a timeline for the size cap to remove: an exclusive lock, granted
 * only if no tab holds or is waiting for one on it, and held until given up,
 * so no tab opens it while it goes. Null if it is open in any tab.
 */
function claim(id: string): Promise<(() => void) | null> {
  if (live.has(id)) return Promise.resolve(null);
  if (!locks) return Promise.resolve(() => {});
  return new Promise((resolve) => {
    void locks.request(LOCK + id, { mode: 'exclusive', ifAvailable: true }, (granted) => {
      if (!granted) return resolve(null);
      return new Promise<void>((giveUp) => resolve(giveUp));
    });
  });
}

/** Makes a timeline the open one. The one open before keeps its lock until its saves are done. */
async function show(t: Timeline): Promise<Timeline> {
  await lock(t.id);
  const before = timeline;
  timeline = t;
  live.set(t.id, t);
  if (before && before.id !== t.id) {
    void before.saved().then(() => {
      if (timeline?.id !== before.id) void release(before.id);
    });
  }
  return t;
}

/** A logo this tab holds, or one brought back from storage; null if it isn't stored. */
async function bringBack(id: string): Promise<Timeline | null> {
  const t = live.get(id);
  if (t) return show(t);
  // Locked first, so no tab removes it while it loads.
  await lock(id);
  const loaded = await Timeline.load(await options(), id);
  if (!loaded) {
    await release(id);
    return null;
  }
  return show(loaded);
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

const gone = () => new UserError('This logo’s history is no longer here. Open the image again.');

/** The timeline a request names: the open one, or the stored one brought back (after the worker restarted, say). */
async function timelineFor(id: string): Promise<Timeline> {
  if (timeline?.id === id) return timeline;
  const t = await bringBack(id);
  if (!t) throw gone();
  return t;
}

/** The logos whose history is kept, most recently used first, and the open one. */
async function logos(): Promise<Logos> {
  const { store, unavailable } = await storage();
  const list: LogoSummary[] = (await store.list()).map((t) => ({ id: t.id, name: t.name, used: t.used, versions: t.versions, open: false }));
  if (timeline) {
    const open = { id: timeline.id, name: timeline.name, used: Date.now(), versions: timeline.entries().length, open: true };
    const at = list.findIndex((l) => l.id === open.id);
    if (at >= 0) list.splice(at, 1);
    list.unshift(open);
  }
  return { logos: list, kept: !unavailable };
}

/**
 * Removes a logo's history, unless another tab has it open. Its saves so far
 * land first, so none lands after it is gone.
 */
async function remove(id: string): Promise<void> {
  const { store } = await storage();
  const t = live.get(id);
  await t?.saved();
  const wasOpen = timeline?.id === id;
  await release(id);
  const removed = locks
    ? await locks.request(LOCK + id, { mode: 'exclusive', ifAvailable: true }, async (granted) => {
        if (!granted) return false;
        await store.deleteTimeline(id);
        return true;
      })
    : (await store.deleteTimeline(id), true);
  if (removed) {
    if (wasOpen) timeline = null;
    return;
  }
  if (t) {
    await lock(id);
    live.set(id, t);
  }
  throw new UserError('This logo is open in another tab. Close it there, then delete it here.');
}

/**
 * A picture for the page, whose pixels move to it: the opened image's, and a
 * shape map's numbers, are the document's own, so the page gets a copy.
 */
function pageCopy(picture: VersionPicture): VersionPicture {
  const { content } = picture;
  if (content.kind === 'image') return { ...picture, content: { ...content, image: { ...content.image, data: content.image.data.slice() } } };
  if (content.kind === 'shape-map') return { ...picture, content: { ...content, labels: { ...content.labels, data: content.labels.data.slice() } } };
  return picture;
}

async function handle(req: WorkerRequest): Promise<WorkerResponse> {
  switch (req.type) {
    case 'resume': {
      const [last] = await (await storage()).store.list();
      if (!last || !(await bringBack(last.id))) return { id: req.id, type: 'none' };
      break;
    }
    case 'open':
      await show(await open(req.name, req.bytes));
      break;
    case 'reopen': {
      const t = await bringBack(req.timeline);
      if (!t) throw gone();
      await t.touch();
      break;
    }
    case 'picture': {
      const t = await timelineFor(req.timeline);
      return { id: req.id, type: 'picture', version: req.version, picture: pageCopy(versionPicture(await t.document(req.version))) };
    }
    case 'logos':
      return { id: req.id, type: 'logos', logos: await logos() };
    case 'delete':
      await remove(req.timeline);
      return { id: req.id, type: 'logos', logos: await logos() };
    case 'run': {
      const t = await timelineFor(req.timeline);
      try {
        await prepareStep(req.kind, settings.base);
        await t.apply(req.kind, req.params);
      } catch (e) {
        // Steps' errors, and the tracer's when it won't load, are written for the visitor.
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
    case 'export-svg': {
      const doc = await exportDocument(req);
      return { id: req.id, type: 'svg', text: await exporting(async () => exportSvg(doc, { version: req.svg })) };
    }
    case 'favicon': {
      const doc = await exportDocument(req);
      return { id: req.id, type: 'favicon', favicon: await exporting(() => favicon(req.id, doc, req.version, req.choices)) };
    }
    case 'suggestions': {
      const doc = await (await timelineFor(req.timeline)).document(req.version);
      return { id: req.id, type: 'suggestions', suggestions: suggesting(() => suggestionList(doc)) };
    }
    case 'preview': {
      const doc = await (await timelineFor(req.timeline)).document(req.version);
      return { id: req.id, type: 'preview', preview: suggesting(() => suggestionPreview(doc, req.suggestion)) };
    }
  }
  return { id: req.id, type: 'history', history: await historyOf(timeline!) };
}

type ExportRequest = Extract<WorkerRequest, { type: 'export-svg' | 'favicon' }>;

/**
 * Export requests' documents, by request id. Each is read in turn with the
 * timeline's requests; the export itself runs beside them (see the message
 * listener).
 */
const exportDocuments = new Map<number, Promise<LogoDocument>>();

function exportDocument(req: ExportRequest): Promise<LogoDocument> {
  const doc = exportDocuments.get(req.id)!;
  exportDocuments.delete(req.id);
  return doc;
}

/** The latest favicon request. A set asked for before it stops at its next drawing. */
let latestFavicon = 0;

/** Works out suggestions; its errors about the request are written for the visitor. */
function suggesting<T>(work: () => T): T {
  try {
    return work();
  } catch (e) {
    if (e instanceof SuggestionError) throw new UserError(e.message);
    throw e;
  }
}

/** Runs export work; its errors about the document are written for the visitor. */
async function exporting<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    if (e instanceof ExportError) throw new UserError(`${e.message}.`);
    throw e;
  }
}

/**
 * A version's favicon set, with the choices made, for request `id`. Its bytes
 * are fresh, so they can move to the page. A newer favicon request stops it.
 */
async function favicon(id: number, doc: LogoDocument, version: VersionId, choices: FaviconChoices): Promise<FaviconExport> {
  const tile = choices.tile === 'background' ? doc.background : choices.tile;
  const options: FaviconOptions = { appVersions: choices.appVersions, tile, light: choices.light, dark: choices.dark };
  const drawing: Rasterizer = {
    rasterize: (svg, width, height) =>
      latestFavicon === id ? rasterizer.rasterize(svg, width, height) : Promise.reject(new UserError('A newer favicon set was asked for.')),
  };
  const set = await faviconSet(doc, drawing, options);
  return {
    version,
    files: set.files.map((f) => ({ name: f.name, type: f.type, bytes: f.bytes as ExportFile['bytes'] })),
    zip: set.zip as FaviconExport['zip'],
    colors: set.colors,
    tabPaints: set.tabPaints,
    tabIcons: set.tabIcons,
  };
}

async function historyOf(t: Timeline): Promise<History> {
  const picture = pageCopy(versionPicture(await t.document()));
  return {
    timeline: t.id,
    image: imageInfo(t),
    versions: t.entries().map((e) => ({ version: e.version, input: e.step.input, kind: e.step.kind, label: e.label })),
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
  const why =
    stopped instanceof HistoryCapError
      ? stopped.reason === 'alone'
        ? 'cap'
        : 'cap-open'
      : stopped.name === 'QuotaExceededError'
        ? 'full'
        : 'refused';
  return { saved: false, why, kept: t.savedCurrent !== null, detail: describe(stopped) };
}

/** Once the timeline's saves so far are done, tells the page if one was refused and it hasn't been told. */
function watchSaving(t: Timeline): void {
  void t.saved().then(() => {
    const now = saving(t);
    if (now.saved || toldStopped.has(t)) return;
    toldStopped.add(t);
    post({ type: 'saving', timeline: t.id, saving: now });
  });
}

function post(message: WorkerResponse | WorkerNotice | SmallSizeResponse | RasterRequest, transfer: Transferable[] = []): void {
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
          : req.type === 'export-svg'
            ? 'Something went wrong while making this SVG.'
            : req.type === 'favicon'
              ? 'Something went wrong while making the favicon set.'
              : req.type === 'suggestions'
                ? 'Something went wrong while looking for suggestions.'
                : req.type === 'preview'
                  ? 'Something went wrong while previewing this suggestion.'
                  : 'Something went wrong with this logo’s history.';
    res = { id: req.id, type: 'error', message };
  }
  const transfer: Transferable[] = [];
  if (res.type === 'history' && timeline) {
    // Read and sent with nothing in between, so a notice from watchSaving
    // can't arrive before an answer that says less.
    res.history.saving = saving(timeline);
    if (!res.history.saving.saved) toldStopped.add(timeline);
    watchSaving(timeline);
  }
  const picture = res.type === 'history' ? res.history.picture : res.type === 'picture' ? res.picture : null;
  if (picture?.content.kind === 'image' || picture?.content.kind === 'shape-map') transfer.push(picture.content.image.data.buffer);
  if (picture?.content.kind === 'shape-map') transfer.push(picture.content.labels.data.buffer);
  if (res.type === 'favicon') {
    // Each buffer once: a list naming one twice can't be sent.
    transfer.push(...new Set([res.favicon.zip.buffer, ...res.favicon.files.map((f) => f.bytes.buffer)]));
  }
  post(res, transfer);
}

/** Answers a small-size request, beside the queue: the check draws through the page and yields between tiles, so other requests run as it works. */
async function answerSmallSize(req: SmallSizeRequest): Promise<void> {
  let res: SmallSizeResponse | WorkerResponse;
  try {
    res = await smallSizes(req, rasterizer);
  } catch (e) {
    if (!(e instanceof SmallSizeError)) console.error(e);
    res = { id: req.id, type: 'error', message: e instanceof SmallSizeError ? e.message : 'Something went wrong while checking this logo at small sizes.' };
  }
  post(res, res.type === 'small-view' ? [res.preview.data.buffer] : []);
}

/** Requests are answered one at a time, in the order they came; small-size requests and the export itself (below) run beside them. */
let queue: Promise<void> = Promise.resolve();
/** Export work, one request at a time, beside the queue: making a favicon set takes seconds, and moves through history shouldn't wait for it. */
let exports: Promise<void> = Promise.resolve();

self.addEventListener('message', (event: MessageEvent<WorkerSettings | WorkerRequest | SmallSizeRequest | RasterAnswer>) => {
  const msg = event.data;
  if (msg.type === 'settings') {
    settings = msg;
    return;
  }
  // Pixels the page drew for a request being answered: they can't wait in the queue behind it.
  if (msg.type === 'rasterized') {
    rasterizer.answer(msg);
    return;
  }
  if (msg.type === 'small-open' || msg.type === 'small-view' || msg.type === 'small-close') {
    void answerSmallSize(msg);
    return;
  }
  if (msg.type === 'export-svg' || msg.type === 'favicon') {
    if (msg.type === 'favicon') latestFavicon = msg.id;
    // The document is read in turn, so the version is the one the page had when it asked.
    const doc = new Promise<LogoDocument>((resolve, reject) => {
      queue = queue.then(() => timelineFor(msg.timeline).then((t) => t.document(msg.version)).then(resolve, reject));
    });
    // Its failure is answered by answer(); this keeps it from counting as unhandled meanwhile.
    doc.catch(() => undefined);
    exportDocuments.set(msg.id, doc);
    exports = exports.then(() => answer(msg));
    return;
  }
  queue = queue.then(() => answer(msg));
});
