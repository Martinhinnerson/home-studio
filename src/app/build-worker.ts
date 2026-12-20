// The build worker: runs build() (src/build.ts) off the editor's main thread, so the editor stays
// responsive while a house builds (about 0.3 s for a large one). It asks the page for the files the
// house refers to (models; the page knows where the house came from) and sends back each floor
// root's model only when it changed since the last build it sent. The dev server bundles it at
// /build-worker.js (src/app/server.ts); the page falls back to building on its own thread when there
// is no worker (src/app/model.ts). The messages: ToWorker and FromWorker.

import { build } from '../build.ts';
import type { House } from '../core/spec.ts';
import { buffers, wireRoots, type WireRoot } from './wire.ts';

export type ToWorker =
  | { type: 'build'; id: number; house: House }
  | { type: 'reset' }
  | { type: 'file'; rid: number; data?: Uint8Array; error?: string };

export type FromWorker =
  | { type: 'read'; rid: number; path: string }
  | { type: 'built'; id: number; roots: WireRoot[]; ms: number; triangles: number }
  | { type: 'failed'; id: number; error: string };

const scope = self as unknown as { postMessage(m: FromWorker, transfer?: Transferable[]): void; onmessage: ((e: MessageEvent<ToWorker>) => void) | null };
const sent = new Map<string, string>();
const reads = new Map<number, { resolve: (d: Uint8Array) => void; reject: (e: Error) => void }>();
let rid = 0;

function readFile(path: string): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const i = ++rid;
    reads.set(i, { resolve, reject });
    scope.postMessage({ type: 'read', rid: i, path });
  });
}

// builds run one at a time, in order
let queue: Promise<void> = Promise.resolve();

scope.onmessage = (e) => {
  const m = e.data;
  if (m.type === 'file') {
    const r = reads.get(m.rid);
    reads.delete(m.rid);
    if (r) m.data ? r.resolve(m.data) : r.reject(new Error(m.error ?? 'no file'));
  } else if (m.type === 'reset') {
    sent.clear();
  } else if (m.type === 'build') {
    queue = queue.then(async () => {
      const t0 = performance.now();
      try {
        const r = await build(m.house, { readFile });
        const roots = wireRoots(r.nodes, sent);
        const transfer = roots.flatMap((x) => (x.node ? buffers(x.node) : []));
        scope.postMessage({ type: 'built', id: m.id, roots, ms: performance.now() - t0, triangles: r.stats.triangles }, transfer);
      } catch (err) {
        scope.postMessage({ type: 'failed', id: m.id, error: (err as Error).message ?? String(err) });
      }
    });
  }
};
