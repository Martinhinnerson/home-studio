// The editor's side of the Home Assistant panel's protocol (#409, #658): requests to the parent window (the integration's
// "Home Studio" panel, ha-home-studio frontend/home-studio-panel.js), which answers them with the signed-in user's
// session, and the messages it pushes by itself ({hs: 'host'}: Home Assistant's narrow changed; {hs: 'states'}: watched
// states changed; {hs: 'read'}: a service that only answers did). No token ever reaches this page.
//
// Both src/ha/panel-host.ts and the editor bundle (Render · Live) use this module. Request ids carry a random tag, so
// two copies of it in one page (a build without a shared chunk) never take each other's answers.

import { t } from '../app/i18n.ts';

export type HostOp = 'ws' | 'publish' | 'user' | 'hello' | 'menu' | 'features' | 'watch' | 'unwatch' | 'reads' | 'service' | 'file-get' | 'file-put';
type Reply = { hs: 'res'; id: string | number; ok: boolean; result?: any; error?: { code: string; message: string; reason?: string } };

export class HostError extends Error {
  /** `reason`: why Home Assistant refused a publish, when it says (#647: 'different_house') */
  constructor(readonly code: string, message: string, readonly reason?: string) { super(message); }
}

const tag = Math.random().toString(36).slice(2, 10);
const pending = new Map<string, { resolve: (v: any) => void; reject: (e: Error) => void }>();
const pushes = new Set<(m: any) => void>();
let nextId = 1, installed = false;

function onMessage(e: MessageEvent<Reply | { hs: string }>): void {
  const m = e.data;
  if (e.source !== parent || e.origin !== location.origin || !m || typeof m !== 'object') return;
  if (m.hs !== 'res') {
    for (const cb of [...pushes]) { try { cb(m); } catch { /* the listener's own error */ } }
    return;
  }
  const r = m as Reply, key = String(r.id);
  const p = pending.get(key);
  if (!p) return;                // another copy's request, or one that timed out
  pending.delete(key);
  if (r.ok) p.resolve(r.result);
  else p.reject(new HostError(r.error?.code ?? 'error', r.error?.message ?? 'failed', r.error?.reason));
}

function install(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('message', onMessage);
}

/** Is this page the editor in Home Assistant's panel (an iframe opened with ?host=ha)? */
export const inPanel = (): boolean => typeof window !== 'undefined' && window.parent !== window && new URLSearchParams(location.search).get('host') === 'ha';

/** One request to the panel (the parent window), answered with the HA session. */
export function request<T = any>(op: HostOp, body: Record<string, unknown> = {}, timeoutMs = 120_000): Promise<T> {
  install();
  return new Promise<T>((resolve, reject) => {
    const id = `${tag}-${nextId++}`;
    const timer = setTimeout(() => { pending.delete(id); reject(new HostError('timeout', t('Home Assistant did not answer ({op})', { op }))); }, timeoutMs);
    pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
    parent.postMessage({ hs: 'req', id, op, ...body }, location.origin);
  });
}

/** Messages the panel sends by itself (host, states, read). Returns the unsubscribe. */
export function onPush(cb: (m: any) => void): () => void {
  install();
  pushes.add(cb);
  return () => { pushes.delete(cb); };
}
