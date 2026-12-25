// The way out (#632): published as sw.js in place of the service worker when OFFLINE in tools/site.ts is false.
// Browsers look for a new sw.js by themselves at every visit, whatever the old one does, so this reaches everyone who
// has it. It takes over at once, clears this app's own files (never drafts, nor other sites' files) and removes
// itself. No page is reloaded: the next one loaded comes from the network. See docs/offline-site.md.
import { cachePrefix } from './sw-logic.ts';

const sw = self as unknown as { registration: ServiceWorkerRegistration; skipWaiting(): Promise<void>; addEventListener(type: string, f: (e: any) => void): void };
sw.addEventListener('install', () => void sw.skipWaiting());
sw.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const n of await caches.keys()) if (n.startsWith(cachePrefix(sw.registration.scope))) await caches.delete(n);
  await sw.registration.unregister();
})()));
// a page still open offers the reload itself (pwa.ts)
sw.addEventListener('message', (e) => { if (e.data?.type === 'hs-version') e.ports[0]?.postMessage({ version: 'removed' }); });
