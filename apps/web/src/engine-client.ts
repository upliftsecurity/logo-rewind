// The page's side of the engine worker: one promise per request. It also
// draws the SVG the worker's engine work asks for (raster-bridge.ts).
import type { JsonValue, Rasterizer, VersionId, VersionPicture } from '@logo-rewind/engine';
import {
  HISTORY_CAP,
  type History,
  type Logos,
  type RasterRequest,
  type Saving,
  type WorkerNotice,
  type WorkerRequest,
  type WorkerResponse,
  type WorkerSettings,
} from './protocol.ts';
import { answerRaster } from './raster-bridge.ts';
// Built into the page and started from a blob: URL, so the page's Content
// Security Policy covers the worker too. A worker loaded from its own URL
// would only follow a policy sent in that file's HTTP headers, which a
// <meta> tag can't provide.
import EngineWorker from './worker/engine.worker.ts?worker&inline';

type Pending = { resolve: (r: WorkerResponse) => void; reject: (e: Error) => void; failure: string };

/** Distributes Omit over a union, so each request keeps its own fields. */
type Without<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export class EngineClient {
  private worker: Worker;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly settings: Omit<WorkerSettings, 'type'>;
  /** Draws the SVG the worker asks for. */
  private readonly rasterizer: Rasterizer;
  /** Told when a save made behind a step is refused. */
  onSaving: ((timeline: string, saving: Saving) => void) | null = null;
  /** Told the names of logos whose history was removed to keep under the size cap. */
  onRemoved: ((names: string[]) => void) | null = null;

  constructor(rasterizer: Rasterizer, settings: Omit<WorkerSettings, 'type'> = { failStorage: false, cap: HISTORY_CAP }) {
    this.rasterizer = rasterizer;
    this.settings = settings;
    this.worker = this.start();
  }

  private start(): Worker {
    const worker: Worker = new EngineWorker();
    worker.postMessage({ type: 'settings', ...this.settings } satisfies WorkerSettings);
    worker.addEventListener('message', (e: MessageEvent<WorkerResponse | WorkerNotice | RasterRequest>) => {
      const msg = e.data;
      if (msg.type === 'rasterize') {
        // Answered to the worker that asked, even if it has been replaced since.
        void answerRaster(msg, this.rasterizer, (answer, transfer) => worker.postMessage(answer, transfer));
        return;
      }
      if (msg.type === 'saving') {
        this.onSaving?.(msg.timeline, msg.saving);
        return;
      }
      if (msg.type === 'removed') {
        this.onRemoved?.(msg.names);
        return;
      }
      const p = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      p?.resolve(msg);
    });
    // The worker failed outside any request's own error handling (it ran out
    // of memory, say). Fail what was waiting, and start a fresh one, which
    // brings the timeline back from storage at the next request.
    worker.addEventListener('error', () => {
      for (const p of this.pending.values()) p.reject(new Error(p.failure));
      this.pending.clear();
      worker.terminate();
      this.worker = this.start();
    });
    return worker;
  }

  /** Sends a request; its answer, or an Error with the worker's message. */
  private async ask(req: Without<WorkerRequest, 'id'>, transfer: Transferable[], failure: string): Promise<WorkerResponse> {
    const id = this.nextId++;
    const res = await new Promise<WorkerResponse>((resolve, reject) => {
      this.pending.set(id, { resolve, reject, failure });
      this.worker.postMessage({ ...req, id } as WorkerRequest, transfer);
    });
    if (res.type === 'error') throw new Error(res.message);
    return res;
  }

  private async request(req: Without<WorkerRequest, 'id'>, transfer: Transferable[], failure: string): Promise<History | null> {
    const res = await this.ask(req, transfer, failure);
    return res.type === 'history' ? res.history : null;
  }

  /** The logo used last, as it was left; null if there is none. */
  resume(): Promise<History | null> {
    return this.request({ type: 'resume' }, [], 'Something went wrong while bringing back your last logo.');
  }

  /** Decodes the file's bytes, makes the working copy and starts its timeline. The bytes are moved to the worker. */
  async open(name: string, bytes: ArrayBuffer): Promise<History> {
    return (await this.request({ type: 'open', name, bytes }, [bytes], 'Something went wrong while opening this image.'))!;
  }

  /** Runs a step on the current version. Rejects with the step's own message if it fails. */
  async run(timeline: string, kind: string, params: JsonValue): Promise<History> {
    return (await this.request({ type: 'run', timeline, kind, params }, [], 'Something went wrong while running this step.'))!;
  }

  async go(timeline: string, version: VersionId): Promise<History> {
    return (await this.request({ type: 'go', timeline, version }, [], 'Something went wrong while going to this version.'))!;
  }

  async back(timeline: string): Promise<History> {
    return (await this.request({ type: 'back', timeline }, [], 'Something went wrong while going back.'))!;
  }

  async forward(timeline: string): Promise<History> {
    return (await this.request({ type: 'forward', timeline }, [], 'Something went wrong while going forward.'))!;
  }

  /** A version's picture, to compare it with another. */
  async picture(timeline: string, version: VersionId): Promise<VersionPicture> {
    const res = await this.ask({ type: 'picture', timeline, version }, [], 'Something went wrong while drawing this version.');
    if (res.type !== 'picture') throw new Error('Something went wrong while drawing this version.');
    return res.picture;
  }

  /** The logos whose history is kept, and the open one. */
  async logos(): Promise<Logos> {
    return expectLogos(await this.ask({ type: 'logos' }, [], 'Something went wrong while listing your logos.'));
  }

  /** Opens a kept logo at the version that was current. */
  async reopen(timeline: string): Promise<History> {
    return (await this.request({ type: 'reopen', timeline }, [], 'Something went wrong while opening this logo.'))!;
  }

  /** Removes a logo's history from the browser, closing it if it is open; the logos left. */
  async delete(timeline: string): Promise<Logos> {
    return expectLogos(await this.ask({ type: 'delete', timeline }, [], 'Something went wrong while deleting this logo’s history.'));
  }
}

function expectLogos(res: WorkerResponse): Logos {
  if (res.type !== 'logos') throw new Error('Something went wrong while listing your logos.');
  return res.logos;
}
