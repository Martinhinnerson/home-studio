// The service worker of the published site (#632): written as sw.js by tools/site.ts, which puts the list of files
// before it. Nothing else loads it: not `bun run dev`, not the Home Assistant panel. The work is in sw-logic.ts.
import { editorTabs, OfflineSite, type SiteFiles, type ToOffline } from './sw-logic.ts';

declare const HOME_STUDIO_SITE: SiteFiles;
type Tab = { id: string; url: string; postMessage(m: unknown): void };
type Extendable = Event & { waitUntil(p: Promise<unknown>): void };
type Fetching = Extendable & { request: Request; clientId: string; respondWith(r: Promise<Response>): void };
type Asking = Extendable & { data: ToOffline | null; ports: MessagePort[]; source: Tab | null };
const sw = self as unknown as {
  registration: ServiceWorkerRegistration;
  clients: { get(id: string): Promise<Tab | undefined>; matchAll(o: object): Promise<Tab[]>; claim(): Promise<void> };
  skipWaiting(): Promise<void>;
  addEventListener(type: 'install' | 'activate', f: (e: Extendable) => void): void;
  addEventListener(type: 'fetch', f: (e: Fetching) => void): void;
  addEventListener(type: 'message', f: (e: Asking) => void): void;
};
const scope = sw.registration.scope;
const site = (clientId = '') => new OfflineSite(HOME_STUDIO_SITE, {
  scope, caches, fetch: (u, i) => fetch(u, i),
  tell: (m) => { if (clientId) void sw.clients.get(clientId).then((c) => c?.postMessage(m)); },
  unregister: () => sw.registration.unregister(),
});

sw.addEventListener('install', (e) => e.waitUntil(site().install()));      // then it waits: pwa.ts asks the person
sw.addEventListener('activate', (e) => e.waitUntil(site().activate()));
sw.addEventListener('fetch', (e) => { const r = site(e.clientId).answer(e.request); if (r) e.respondWith(r); });
sw.addEventListener('message', (e) => {
  const m = e.data, reply = (v: unknown) => e.ports[0]?.postMessage(v);
  const others = async () => editorTabs(await sw.clients.matchAll({ type: 'window', includeUncontrolled: true }), scope).filter((t) => t.id !== e.source?.id).length;
  if (m?.type === 'hs-version') reply({ version: HOME_STUDIO_SITE.version });
  // taking over changes the files of every open tab: only when the tab that asks is the only one
  else if (m?.type === 'hs-activate') e.waitUntil(others().then((n) => { reply({ others: n }); return n ? undefined : sw.skipWaiting(); }));
  // the first visit: the page was loaded without a worker, from these same files
  else if (m?.type === 'hs-claim' && m.version === HOME_STUDIO_SITE.version) e.waitUntil(others().then((n) => (n ? undefined : sw.clients.claim())));
});
