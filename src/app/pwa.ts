// The published site as an app that works without a network (#632): registers the service worker (sw.ts), offers a new
// version without ever loading it by itself, and says what cannot be had while offline. Only tools/site.ts adds this
// script to a page, so `bun run dev` and the Home Assistant panel never have it. See docs/offline-site.md.
import { autosave } from './files.ts';
import { inHomeAssistant } from './hosted.ts';
import { t, tn } from './i18n.ts';
import type { Editor } from './editor.ts';
import { modelOf, type FromOffline, type ToOffline } from './sw-logic.ts';

const CHECK_EVERY = 30 * 60_000;      // an installed app can stay open for days
const editor = (): Editor | undefined => (window as any).studio?.ed;
const mine = document.querySelector<HTMLMetaElement>('meta[name=home-studio-version]')?.content ?? '';

// --- the note: one at a time, a row under the toolbar ----------------------------------------------------
let note: HTMLElement | null = null;
function show(id: string, text: string, ...acts: [label: string, run: () => void][]): void {
  if (!note) {
    note = document.createElement('div');
    note.id = 'site-note';
    note.setAttribute('role', 'status');
    document.querySelector('#toolbar')!.after(note);
  }
  note.dataset.note = id;
  const line = document.createElement('span');
  line.textContent = text;
  note.replaceChildren(line, ...acts.map(([label, run], i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    if (i === 0 && acts.length > 1) b.className = 'primary';
    b.onclick = run;
    return b;
  }));
}
const hide = (id?: string) => { if (note && (!id || note.dataset.note === id)) { note.remove(); note = null; } };

// --- a new version -----------------------------------------------------------------------------------
function ask<T>(worker: ServiceWorker, m: ToOffline): Promise<T | null> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = (e) => resolve(e.data as T);
    setTimeout(() => resolve(null), 5000);
    worker.postMessage(m, [port2]);
  });
}

/** The unsaved edits are in this browser's storage, exactly as they are on the screen. */
async function draftKept(): Promise<boolean> {
  const ed = editor();
  if (!ed?.dirty || !ed.doc) return true;
  await ed.drafts.flush();
  try { return (await autosave.list()).some((d) => d.id === ed.drafts.currentId && d.text === ed.fileDoc!.toString()); } catch { return false; }
}
// Once the person has agreed and the draft is kept, the browser's own "leave the page?" would ask a second time. This
// listener has to be there before the editor's own (Chrome calls them in order): the site loads this script first.
let agreed = false;
addEventListener('beforeunload', (e) => { if (agreed) e.stopImmediatePropagation(); });
function reload(): void {
  agreed = true;
  location.reload();
}

function offer(waiting: ServiceWorker | null): void {
  let busy = false;
  const go = async () => {
    if (busy) return;
    busy = true;
    try {
      (document.activeElement as HTMLElement | null)?.blur();      // a value being typed is an edit too
      if (!await draftKept()) return show('update', t('Your changes could not be kept in this browser. Save the house, then reload.'), [t('Reload|page'), () => void go()], [t('Not now'), () => hide()]);
      if (!waiting || waiting.state === 'activated') return reload();
      const r = await ask<{ others: number }>(waiting, { type: 'hs-activate' });
      if (r?.others) return show('update', tn(r.others, 'Home Studio is open in {n} other tab. Close it, then reload.', 'Home Studio is open in {n} other tabs. Close them, then reload.'), [t('Reload|page'), () => void go()], [t('Not now'), () => hide()]);
      // the page keeps its own files until the new version has taken over, then loads again at once
      const done = () => { if (waiting.state === 'activated') void draftKept().then((ok) => { if (ok) reload(); else offer(null); }); };
      if (waiting.state === 'redundant') return void look();
      waiting.addEventListener('statechange', done);
      done();
    } finally { busy = false; }
  };
  show('update', editor()?.dirty ? t('A new version is ready. Your unsaved changes are kept as a draft.') : t('A new version is ready.'), [t('Reload|page'), () => void go()], [t('Not now'), () => hide()]);
}

let registration: ServiceWorkerRegistration | null = null;
let offered: ServiceWorker | null = null;
async function look(): Promise<void> {
  const worker = registration?.waiting ?? navigator.serviceWorker.controller;
  if (!worker || worker === offered) return;
  const r = await ask<{ version: string }>(worker, { type: 'hs-version' });
  if (!r || r.version === mine || worker === offered) return;
  offered = worker;
  offer(worker === registration?.waiting ? worker : null);
}

// --- offline ------------------------------------------------------------------------------------------
const left = new Set<string>();       // models the open house is drawn without for now
let told: '' | 'pictures' | 'furniture' = '';      // said once each time the network goes away
let again: ReturnType<typeof setTimeout> | undefined, retry: ReturnType<typeof setTimeout> | undefined;
const FIRST_RETRY = 2000, LAST_RETRY = 60_000;
let pause = FIRST_RETRY, watching = false;
function rebuild(skip: ReadonlySet<string>): void {
  const ed = editor();
  if (!ed?.doc) return;
  ed.skipModels = skip;
  ed.builder.reset();
  ed.rebuild(true);
}
function missing(m: FromOffline): void {
  if (m.why === 'changed') { void registration?.update().catch(() => {}); return; }      // offers the new version
  if (!m.path.startsWith('library/')) return;
  const ed = editor(), model = modelOf(m.path);
  if (ed && !watching) { watching = true; ed.on((what) => { if (what === 'model' && !left.size && navigator.onLine) settled(); }); }
  // one model that cannot be read stops the whole house from being drawn: draw the rest
  if (ed && model && !ed.skipModels.has(model)) {      // opening another house starts that list again
    left.add(model);
    clearTimeout(again);
    again = setTimeout(() => rebuild(new Set([...ed.skipModels, ...left])), 50);
  }
  // the browser can say it is online before anything gets through, or on a network that leads nowhere
  if (navigator.onLine) {
    clearTimeout(retry);
    retry = setTimeout(tryAgain, pause);
    pause = Math.min(pause * 2, LAST_RETRY);
  }
  const kind = left.size ? 'furniture' : 'pictures';
  if (note?.dataset.note === 'update' || told === kind || told === 'furniture') return;
  told = kind;
  show('offline', kind === 'furniture'
    ? t('You are offline. Furniture that has not been downloaded yet is left out of the drawing until you are online. The house itself is not changed.')
    : t('You are offline. Pictures that have not been downloaded yet are missing.'), [t('OK'), () => hide('offline')]);
}
/** Everything the house needs is here again. */
function settled(): void {
  hide('offline');
  told = '';
  pause = FIRST_RETRY;
}
function tryAgain(): void {
  clearTimeout(again);
  clearTimeout(retry);
  if (left.size) {      // the note stays until the house is drawn whole
    const skip = new Set([...editor()?.skipModels ?? []].filter((m) => !left.has(m)));
    left.clear();
    rebuild(skip);
  } else hide('offline');
  for (const img of document.querySelectorAll<HTMLImageElement>('img[src^="library/"]')) if (img.complete && !img.naturalWidth) img.src = img.getAttribute('src')!;
}
function online(): void {
  pause = FIRST_RETRY;
  if (!left.size) told = '';
  tryAgain();
  void registration?.update().catch(() => {});
}

// --- start ---------------------------------------------------------------------------------------------
const SHOWN_AT_MOST = 20_000;
/** On a first visit the whole site is kept for later. That shares the line with what the page itself still fetches,
 *  so it waits until the house, or the start page, is on the screen (#788), and at most `SHOWN_AT_MOST` after the page has loaded. */
async function shown(): Promise<void> {
  if (document.readyState !== 'complete') await new Promise((r) => addEventListener('load', r, { once: true }));
  const opening = new URLSearchParams(location.search).has('example'), until = Date.now() + SHOWN_AT_MOST;
  const there = () => { const ed = editor(); return !!ed && (ed.doc ? !!ed.lastBuild || !!ed.error : !opening || !!document.querySelector('dialog[open]')); };
  while (!there() && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
  await new Promise((r) => (window.requestIdleCallback ?? setTimeout)(r));
}
async function start(): Promise<void> {
  const sw = navigator.serviceWorker;
  if (!sw.controller) await shown();
  sw.addEventListener('message', (e) => { if (e.data?.type === 'hs-missing') missing(e.data as FromOffline); });
  sw.addEventListener('controllerchange', () => void look());
  addEventListener('online', online);
  // the worker answers only for this folder: other sites on the same address are not touched
  registration = await sw.register('./sw.js', { scope: './', updateViaCache: 'none' });
  registration.addEventListener('updatefound', () => {
    const w = registration!.installing;
    w?.addEventListener('statechange', () => { if (w.state === 'installed') void look(); });
  });
  void look();
  void sw.ready.then((r) => { if (!sw.controller) r.active?.postMessage({ type: 'hs-claim', version: mine } satisfies ToOffline); });
  let checked = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || Date.now() - checked < CHECK_EVERY) return;
    checked = Date.now();
    void registration!.update().catch(() => {});
  });
}
// No support (an old browser, a private window, plain http): the site works as it always has, online.
if (mine && 'serviceWorker' in navigator && !inHomeAssistant()) start().catch((e) => console.warn('No offline use:', e));
