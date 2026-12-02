// The page's side of the engine worker: one promise per request.
import type { OpenedImage, WorkerRequest, WorkerResponse } from './protocol.ts';
// Built into the page and started from a blob: URL, so the page's Content
// Security Policy covers the worker too. A worker loaded from its own URL
// would only follow a policy sent in that file's HTTP headers, which a
// <meta> tag can't provide.
import EngineWorker from './worker/engine.worker.ts?worker&inline';

type Pending = { resolve: (r: WorkerResponse) => void; reject: (e: Error) => void };

export class EngineClient {
  private worker: Worker;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();

  constructor() {
    this.worker = this.start();
  }

  private start(): Worker {
    const worker: Worker = new EngineWorker();
    worker.addEventListener('message', (e: MessageEvent<WorkerResponse>) => {
      const p = this.pending.get(e.data.id);
      this.pending.delete(e.data.id);
      p?.resolve(e.data);
    });
    // The worker failed outside any request's own error handling (it ran out
    // of memory, say). Fail what was waiting, and start a fresh one so the
    // next image can still open.
    worker.addEventListener('error', () => {
      for (const p of this.pending.values()) p.reject(new Error('Something went wrong while opening this image.'));
      this.pending.clear();
      worker.terminate();
      this.worker = this.start();
    });
    return worker;
  }

  /** Decodes the file's bytes and makes the working copy. The bytes are moved to the worker. */
  open(name: string, bytes: ArrayBuffer): Promise<OpenedImage> {
    const id = this.nextId++;
    const req: WorkerRequest = { id, type: 'open', name, bytes };
    return new Promise<WorkerResponse>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage(req, [bytes]);
    }).then((res) => {
      if (res.type === 'error') throw new Error(res.message);
      return res.image;
    });
  }
}
