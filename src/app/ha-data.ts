// The browser side of the dev server's Home Assistant API: status and the entity list, cached per page.
// The token never comes here: the server keeps it.

import type { HaSnapshot } from '../ha/match.ts';

export interface HaStatus {
  configured: boolean; source: 'env' | 'file' | null; url: string | null; tokenSaved: boolean; connected: boolean;
  fetchedAt: string | null; count: number; haVersion: string | null; error: string | null;
}

let cached: Promise<HaSnapshot | null> | null = null;
const listeners = new Set<(s: HaSnapshot | null) => void>();

const send = (path: string, body?: unknown) => fetch(path, body === undefined ? { cache: 'no-store' } : {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store',
});

async function answer<T>(r: Response): Promise<T> {
  const v = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok) throw Object.assign(new Error(v.error ?? `HTTP ${r.status}`), { code: v.code, status: r.status });
  return v as T;
}

/** The server's Home Assistant status, or null when this server has no Home Assistant API (a built app). */
export async function haStatus(): Promise<HaStatus | null> {
  try {
    const r = await send('/api/ha/status');
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

/** The entity list, or null when there is no connection. Cached; `refresh` re-reads Home Assistant. */
export function haEntities(refresh = false): Promise<HaSnapshot | null> {
  if (!cached || refresh) {
    cached = send(`/api/ha/entities${refresh ? '?refresh=1' : ''}`).then((r) => r.ok ? r.json() as Promise<HaSnapshot> : null).catch(() => null);
    cached.then((s) => listeners.forEach((f) => f(s)));
  }
  return cached;
}

/** Called with each new list (after a refresh or new settings). Returns the unsubscribe. */
export function onHaEntities(f: (s: HaSnapshot | null) => void): () => void { listeners.add(f); return () => listeners.delete(f); }

export const haTest = (url: string, token: string) =>
  send('/api/ha/test', { url, token }).then((r) => answer<{ ok: true; url: string; haVersion: string | null; entities: number; areas: number }>(r));
export const haSave = (url: string, token: string) => send('/api/ha/settings', { url, token }).then((r) => answer<HaStatus>(r));
