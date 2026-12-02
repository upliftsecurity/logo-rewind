// The page's side of the engine worker: one promise per request.
import type { JsonValue, VersionId } from '@logo-rewind/engine';
import type { History, Saving, SavingNotice, WorkerRequest, WorkerResponse, WorkerSettings } from './protocol.ts';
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
  /** Told when a save made behind a step is refused. */
  onSaving: ((timeline: string, saving: Saving) => void) | null = null;

  constructor(settings: Omit<WorkerSettings, 'type'> = { failStorage: false }) {
    this.settings = settings;
    this.worker = this.start();
  }

  private start(): Worker {
    const worker: Worker = new EngineWorker();
    worker.postMessage({ type: 'settings', ...this.settings } satisfies WorkerSettings);
    worker.addEventListener('message', (e: MessageEvent<WorkerResponse | SavingNotice>) => {
      const msg = e.data;
      if (msg.type === 'saving') {
        this.onSaving?.(msg.timeline, msg.saving);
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

  private request(req: Without<WorkerRequest, 'id'>, transfer: Transferable[], failure: string): Promise<History | null> {
    const id = this.nextId++;
    return new Promise<WorkerResponse>((resolve, reject) => {
      this.pending.set(id, { resolve, reject, failure });
      this.worker.postMessage({ ...req, id } as WorkerRequest, transfer);
    }).then((res) => {
      if (res.type === 'error') throw new Error(res.message);
      return res.type === 'history' ? res.history : null;
    });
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
}
