// Studio inside Home Assistant (#409): the editor runs in an iframe of the integration's admin-only
// "Home Studio" panel (ha-home-studio: custom_components/home_studio/frontend/home-studio-panel.js). This
// script (through panel-host.ts) is loaded next to the editor's bundle when it is served by the integration (?host=ha). It talks
// to Home Assistant only through the panel, which answers with the signed-in user's session: no token.
//
// - Open: the draft kept in Home Assistant (home_studio/studio/draft), else the published house.yaml. With neither
//   (#646) nothing is opened: the start card says there is no editable house yet and offers to import a house file,
//   open an example or start a new house (a house left in this browser's drafts, too, but only as a choice), so a
//   blank house is never saved or published by itself; the dashboard keeps its model until Publish.
//   Unsaved edits of the house opened (this browser's draft that started from its text) are offered back with the
//   same "Unsaved changes found" card as for files (#662); Restore keeps saving to Home Assistant.
// - Save (the editor's own Save, Ctrl+S): the draft goes to Home Assistant with the revision it was read
//   at (home_studio/studio/save); a save from a stale tab is refused and says so.
// - Another house opened in the tab (a new house, an example, a file, a browser draft, #660) is the one Save and Publish
//   keep in Home Assistant from then on, and is not stored there until saved; saving it over a draft that holds another
//   house asks first. Publish always saves it first, so the draft and the published house.yaml are the same house.
// - Narrow (Home Assistant's sidebar hidden): the panel tells this page so ({hs: 'host', narrow}, after a 'hello'),
//   and the editor's toolbar gets Home Assistant's menu button in place of its logo ('menu' asks the panel to open
//   the sidebar); a panel too old for 'hello' keeps its own bar with the button. On phones and narrow tablets
//   the draft's status and Versions move into the File menu.
// - Not answering (#661): when Home Assistant does not answer at open, the panel says so with Retry and tries again by
//   itself (sooner first, and at once when the page is shown again or the panel speaks); Save and Publish say "not
//   connected" meanwhile, never asking for a file or downloading one. A house opened meanwhile stays, and the draft is offered.
// - Publish: saves, builds house.glb, twin.json, building.json and, when the house opts in, derived-entities.json
//   and sun.json in the browser (the editor's build worker; src/export/ha-files.ts) and posts them with house.yaml and the
//   draft revision; the integration switches to the new version only when
//   everything was stored, so a failed publish keeps the last good one. Versions lists them, with Use to
//   go back to an earlier one. When the integration refuses a house that would replace a very different one (409
//   with reason 'different_house', #647) its message is shown with Cancel as the default and "Publish anyway",
//   which sends the same files again with the field force=true; an empty house (no rooms, no walls) gets no
//   "Publish anyway". Any other refusal (a stale revision) fails as before, with Reload draft offered when stale.
// - Files (#813): the pictures, models and other files the house refers to are kept in Home Assistant beside the draft
//   (panel-files.ts): read when the editor needs them, and sent with Save, before the text that names them. An integration
//   or a panel too old for that works as before, and says so when a file is about to be added.
// - Built by (#814): Publish says which editor made it; Versions shows that for each version, and which editor this is.
//
// The editor is reached through `window.studio` (src/app/main.ts). The source's `handle` is a small
// stand-in for a FileSystemFileHandle, so the editor's save path (src/app/files.ts save) writes to Home
// Assistant without knowing about it.

import { PairBuilder } from '../app/render-build.ts';
import type { Source } from '../app/files.ts';
import type { HostFiles } from '../app/hosted.ts';
import { carryFiles, inMemory, letGo } from '../app/house-files.ts';
import type { HaExtraFiles } from '../export/ha-files.ts';
import { t, tn } from '../app/i18n.ts';
import { askCareful, askConfirm, askYes } from '../app/ask-dialog.ts';
import { hasHouse, houseCounts, isRefusal, refusal, replacesOther, retryDelay, type HouseCounts } from './panel-logic.ts';
import { HouseDocument } from '../core/document.ts';
import { withoutViewPhotos } from '../core/view-photo-text.ts';

import { cleanBuiltBy } from '../core/built-by.ts';
import { cleanPath } from '../io/project-deps.ts';
import { HostError, inPanel, onPush, request } from './panel-channel.ts';
import { buildWords, cleanList, FileStore, NO_SUPPORT, panelBuiltBy, sameBuild, sendFiles, supportOf, wantedFiles, type FileEntry, type FileList, type Support } from './panel-files.ts';

export { HostError, request };

/** The panel says whether Home Assistant is narrow (its sidebar hidden): {hs: 'host', narrow}. */
let onHost: (m: { narrow?: boolean }) => void = () => {};

const ws = <T = any>(msg: Record<string, unknown>) => request<T>('ws', { msg });

export interface Draft { text: string | null; revision: number; saved_at: string | null; source: 'draft' | 'published' | 'none'; files?: unknown }

/** The draft in Home Assistant, shaped like the FileSystemFileHandle the editor saves to. */
export class HaDraftHandle {
  readonly kind = 'file';
  readonly name = 'house.yaml';
  /** The revision this tab last read or wrote; a save names it, and Home Assistant refuses it when stale. */
  revision: number;
  private seen: number | null = null;
  /** `text`, `source`: what was saved; another house may be open by now. */
  onSaved: (revision: number, text: string, source: Source | null) => void = () => {};
  onStale: (message: string) => void = () => {};
  onFailed: () => void = () => {};
  /** Asked before a write (#660): false keeps the draft in Home Assistant as it is, and the save fails with 'kept'. */
  confirm: (() => Promise<boolean>) | null = null;
  /** Sends the files `text` refers to (#813) and gives the whole new list for the save; undefined: an integration
   *  without files. Throws when one was not taken: then nothing is saved. */
  files: ((text: string, source: Source | null) => Promise<FileList | undefined>) | null = null;
  /** The draft as it was read again: by a save that compares, or by Reload. */
  onRead: (d: Draft) => void = () => {};
  private source: Source | null = null;
  /** The house the next write is of (src/app/files.ts save). */
  from(source: Source): void { this.source = source; }

  /** `connected` false (#661): Home Assistant has not answered yet. Saving says so, and never falls back to a file picker
   *  or a download as a source without a handle would. */
  constructor(revision: number, readonly connected = true) { this.revision = revision; }

  private online(): void {
    if (!this.connected) throw new HostError('not_connected', t('Not connected to Home Assistant'));
  }

  /** The draft as it is in Home Assistant now. files.save compares it with what was opened; when they
   *  match (or the owner chose Overwrite), the write below uses the revision read here. */
  async getFile(): Promise<File> {
    this.online();
    const d = await ws<Draft>({ type: 'home_studio/studio/draft' });
    this.seen = d.revision;
    this.onRead(d);
    return new File([d.text ?? ''], this.name, { type: 'text/yaml' });
  }

  async isSameEntry(other: unknown): Promise<boolean> { return other === this; }

  async createWritable(): Promise<{ write(text: string): Promise<void>; close(): Promise<void> }> {
    this.online();
    let text = '';
    const base = this.seen ?? this.revision, source = this.source;
    this.seen = null;
    return {
      write: async (t: string) => { text += t; },
      close: async () => {
        if (this.confirm && !await this.confirm()) throw new HostError('kept', t('Not saved: the draft in Home Assistant keeps its house'));
        try {
          const files = await this.files?.(text, source);
          const r = await ws<{ revision: number }>({ type: 'home_studio/studio/save', text: withoutViewPhotos(text), revision: base, ...(files ? { files } : {}) });
          this.revision = r.revision;
          this.onSaved(r.revision, text, source);
        } catch (e) {
          if ((e as HostError).code === 'stale') this.onStale((e as Error).message); else this.onFailed();
          throw e;
        }
      },
    };
  }
}

// The neighbours' file (site.context, #761): Home Assistant keeps it beside the draft under its own name (admins only,
// home_studio/studio/context; `home-studio ha draft push` sends it), so site.context resolves here whatever path it names.
// Read once per opened house; a failed read is asked again next time.
let contextRead: Promise<Uint8Array | null> | null = null;
const haContext = (): Promise<Uint8Array | null> => contextRead ??= ws<{ text: string | null }>({ type: 'home_studio/studio/context' })
  .then((c) => (c.text === null ? null : new TextEncoder().encode(c.text)))
  .catch(() => { contextRead = null; return null; });
const plainPath = (p: string) => p.replace(/^(\.\/)+/, '');
/** The open house's site.context, from its text (the first build runs before ed.house is set; Publish passes the
 *  house it builds). */
const openContext = (): string | undefined => {
  const ed = (window as any).studio?.ed;
  let c: unknown;
  try { c = ed?.fileDoc?.raw()?.site?.context; } catch { /* an unparsed house: the last build's */ }
  c ??= ed?.house?.site?.context;
  return typeof c === 'string' ? c : undefined;
};

async function readContext(path: string): Promise<Uint8Array> {
  const b = await haContext();
  if (b) return b.slice();      // a copy: the build worker takes the buffer it is given (a transfer)
  throw new Error(t('{path}: Home Assistant has no neighbours file for this house yet (home-studio ha draft push sends it)', { path }));
}

// --- the house's files (#813) ------------------------------------------------------------------------------------

/** What this Home Assistant can do, asked once. An integration without studio/info can do nothing of it; when it does
 *  not answer at all this rejects, and is asked again next time. */
let supported: Promise<Support> | null = null;
const support = (): Promise<Support> => supported ??= (async () => {
  let info: unknown;
  try { info = await ws({ type: 'home_studio/studio/info' }); } catch (e) {
    if ((e as HostError).code === 'unknown_command') return NO_SUPPORT;
    throw e;
  }
  if (!supportOf(info, ['files']).files) return supportOf(info);
  const panel = await request<{ features?: unknown[] }>('features', {}, 20_000).catch((e: HostError) => {
    if (e.code === 'unknown') return { features: [] };       // a panel page from before 'features'
    throw e;
  });
  return supportOf(info, Array.isArray(panel?.features) ? panel.features : []);
})().catch((e) => { supported = null; throw e; });

const store = new FileStore({
  get: async (sha256) => (await request<{ data: ArrayBuffer }>('file-get', { sha256 }, 300_000)).data,
  put: (sha256, bytes) => request('file-put', { sha256, data: bytes.slice().buffer }, 300_000),
  have: async (sha256) => (await ws<{ missing: string[] }>({ type: 'home_studio/studio/files/have', sha256 })).missing,
});

/** The files of one opened house: what Home Assistant's list has or had for it, and which of those did not come. */
class HouseInHa {
  failed = new Set<string>();
  /** The draft in Home Assistant is this house: what its list has gained elsewhere is this house's too. */
  draft: boolean;
  /** `own`: where a house opened elsewhere (an example, a file) has its files; Home Assistant's list is empty until it is saved. */
  constructor(public list: FileList, private own: Source['readFile'] | null, private onFailed: () => void) { this.draft = !own; }

  /** Library models are served with the editor; the neighbours' file of site.context is kept under a name of its own. */
  reader(): Source['readFile'] {
    return async (path) => {
      if (this.own && !this.list[cleanPath(path)]) return this.own(path);
      if (path.startsWith('library:')) {
        const r = await fetch(new URL('library/' + path.slice('library:'.length), location.href));
        if (r.ok) return new Uint8Array(await r.arrayBuffer());
      }
      const at = cleanPath(path), entry = this.list[at];
      if (!this.own) {
        const context = openContext();
        if (context && plainPath(context) === plainPath(path)) try { return await readContext(path); } catch (e) { if (!entry) throw e; }
      }
      if (!entry) throw new Error(t('{path}: Home Assistant does not have this file', { path }));
      try {
        const bytes = await store.read(at, entry);
        this.failed.delete(at);
        return bytes;
      } catch (e) {
        if (!this.failed.has(at)) { this.failed.add(at); this.onFailed(); }
        throw e;
      }
    };
  }

  known(path: string): FileEntry | undefined { return this.list[path]; }
}
const houses = new WeakMap<Source, HouseInHa>();

/** The fields a source of the panel has for its files. */
function inHa(house: HouseInHa, now: () => Source | null): Pick<Source, 'readFile' | 'probe'> {
  return { readFile: house.reader(), probe: (path) => (house.known(path) && !house.failed.has(path) ? Promise.resolve() : now()!.readFile(path)) };
}

interface Studio { ed: any; open?: (text: string, source: Source) => boolean; showDrafts?: () => Promise<void>; missingFiles?: () => Promise<void>; files?: HostFiles; autoSave?: { running: Promise<void> | null } }

async function studioReady(): Promise<Studio> {
  for (let i = 0; i < 600; i++) {
    const s = (window as any).studio as Studio | undefined;
    if (s?.ed) return s;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(t('the editor did not start'));
}

const HA_HOME = { file: 'house.yaml', kind: 'ha' } as const;

/** `stored`: Home Assistant holds it as a draft; else it is the published house. */
function open(studio: Studio, text: string, handle: HaDraftHandle, stored: boolean, house: HouseInHa): void {
  contextRead = null;
  const source: Source = { name: 'house.yaml', label: 'Home Assistant', handle: handle as unknown as FileSystemFileHandle, ...inHa(house, () => source),
    absent: (path) => !house.known(path), ...(stored ? { home: HA_HOME } : {}) };
  houses.set(source, house);
  // studio.open is main.ts's loadText (resets the tool, the floor and the panel); older editors: load directly
  if (studio.open) { studio.open(text, source); return; }
  studio.ed.load(text, source);
  document.getElementById('restore')?.classList.add('hidden');
}

/** "Villa · 2 floors, 9 rooms" */
const counted = (c: HouseCounts) => `${c.name || t('House')} · ${tn(c.floors, '{n} floor', '{n} floors')}, ${tn(c.rooms, '{n} room', '{n} rooms')}`;

/** What a successful publish still did not do, in the user's words. */
async function publishNotes(version: string, sent: string[], extras: HaExtraFiles): Promise<string[]> {
  const notes: string[] = [];
  // an integration (or its panel) that does not pass a file on would drop it without a word: ask what it stored
  try {
    const v = await ws<{ versions: { version: string; files?: Record<string, unknown> }[] }>({ type: 'home_studio/studio/versions' });
    const stored = v.versions.find((x) => x.version === version)?.files;
    const lost = stored ? sent.filter((name) => !(name in stored)) : [];
    if (lost.length) notes.push(t('Home Assistant did not store {files}; update the Home Studio integration.', { files: lost.join(', ') }));
  } catch { /* published all the same; the Versions button says more */ }
  if (extras.sunUnavailable) notes.push(t('Sun sensors stay unavailable until the house has a location.'));
  if (extras.unresolved.length) notes.push(t('No sun sensor for {names}: no outer window or terrace is called that.', { names: extras.unresolved.join(', ') }));
  if (extras.contextLeftOut) notes.push(t('The sun sensors do not count the shade of the neighbours: {path} was not read.', { path: extras.contextLeftOut }));
  return notes;
}

// --- the bar: where the draft is, Publish and Versions ---------------------------------------------

// The panel's own look, here so it never waits on the editor's stylesheet. Phones and narrow tablets (the editor's
// toolbar does not wrap there, #219): the status and Versions go to the File menu, and Home Assistant's menu button
// takes the place of the logo, so the panel needs no bar of its own above the editor.
const STYLE = `
.ha-host { display: inline-flex; align-items: center; gap: 6px; margin-left: 8px; font-size: 12px; opacity: .9; min-width: 0; flex: 0 1 auto; }
.ha-host-status { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; max-width: 32ch; }
#file-menu .ha-menu-status { white-space: normal; max-width: 260px; }
#ha-menu { display: none; flex: none; }
#ha-menu svg { width: 22px; height: 22px; fill: currentColor; }
html.ha-narrow #ha-menu { display: inline-flex; align-items: center; justify-content: center; min-width: 40px; min-height: 40px; padding: 0; }
html.ha-narrow #toolbar .brand { display: none; }
.ha-publish svg { display: none; width: 20px; height: 20px; }
html.ha-blank #empty .start-card > h2:not(.ha-no-house-head), html.ha-blank #empty .start-card > h2:not(.ha-no-house-head) + p { display: none; }
/* 360 px phones: File and Publish as icons, so the gear stays in sight */
@media (max-width: 400px) {
  html.ha-narrow #file-button .txt, html.ha-narrow .ha-publish .txt { display: none; }
  html.ha-narrow .ha-publish { min-width: 40px; min-height: 40px; padding: 0; justify-content: center; }
  html.ha-narrow .ha-publish svg { display: block; }
}
@media (max-width: 820px) {
  .ha-host { margin-left: 0; gap: 2px; }
  .ha-host-status, .ha-host .ha-versions { display: none; }
}
/* #665: where the status line is hidden, a publish shows its step and its outcome here, until it is dismissed */
.ha-progress { display: none; }
@media (max-width: 820px) {
  .ha-progress:not([hidden]) { display: flex; align-items: center; gap: 8px; position: fixed; z-index: 11; top: 56px; left: 8px; right: 8px; box-sizing: border-box; padding: 8px 10px; border-radius: 10px; background: #202823; color: #fff; font-size: 14px; box-shadow: 0 2px 10px #0004; }
  .ha-progress .ha-progress-text { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
  .ha-progress button { flex: none; min-height: 36px; padding: 2px 12px; color: #fff; background: transparent; border: 1px solid #ffffff80; border-radius: 6px; }
  .ha-progress .ha-progress-x { min-width: 36px; padding: 0; border-color: transparent; font-size: 18px; }
  .ha-progress.fail { background: #8c1d18; }
  .ha-progress.ok { background: #1f5a36; }
}
.ha-spin { display: none; width: 14px; height: 14px; flex: none; box-sizing: border-box; border: 2px solid #ffffff55; border-top-color: #fff; border-radius: 50%; animation: ha-spin .8s linear infinite; }
.ha-progress.busy .ha-spin { display: inline-block; }
.ha-publish.busy .ha-spin { display: inline-block; border-color: #0003; border-top-color: currentColor; }
@keyframes ha-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .ha-spin { animation-duration: 3s; } }
/* #666: the versions dialog (the app's .sheet-dialog look) */
.ha-versions-dialog { width: min(30em, 94vw); box-sizing: border-box; max-height: calc(100dvh - 24px); overflow: auto; }
.ha-versions-dialog h3 { margin: 0 0 10px; font-size: 16px; }
.ha-versions-dialog ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.ha-versions-dialog li { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border: 1px solid var(--line); border-radius: 8px; }
.ha-versions-dialog li.current { border-color: var(--btn-on); background: var(--soft); }
.ha-versions-dialog .ha-v-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.ha-versions-dialog .ha-v-sub { color: var(--muted); overflow-wrap: anywhere; }
.ha-versions-dialog .ha-v-id { color: var(--muted); font-size: 11px; overflow-wrap: anywhere; }
.ha-versions-dialog .ha-v-editor { margin: 0 0 8px; color: var(--muted); font-size: 13px; }
.ha-versions-dialog .ha-v-badge { flex: none; font-size: 12px; font-weight: 600; }
.ha-versions-dialog button { min-height: 36px; }
.ha-versions-dialog .actions { display: flex; justify-content: flex-end; margin-top: 16px; }
`;
const MENU_ICON = 'M3,6H21V8H3V6M3,11H21V13H3V11M3,16H21V18H3V16Z';
const PUBLISH_ICON = 'M8 18H6.5a4.5 4.5 0 0 1-.4-9A6 6 0 0 1 17.6 9.6 4.2 4.2 0 0 1 17 18h-1M12 20v-8M9 15l3-3 3 3';   // a cloud with an arrow up, drawn like the editor's icons (svg.i)

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}

export async function startPanelHost(): Promise<void> {
  onPush((m) => { if (m?.hs === 'host') onHost(m); });
  const studio = await studioReady();
  const ed = studio.ed;
  const status = el('span', { className: 'ha-host-status' });
  const publishBtn = el('button', { className: 'ghost ha-publish', title: t('Save, build and show this house on the dashboards') }, el('span', { className: 'txt' }, t('Publish')));
  publishBtn.setAttribute('aria-label', t('Publish'));
  publishBtn.insertAdjacentHTML('afterbegin', `<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="${PUBLISH_ICON}"/></svg>`);
  const versionsBtn = el('button', { className: 'ghost ha-versions', title: t('Published versions; go back to an earlier one') }, t('Versions'));
  const spin = () => el('span', { className: 'ha-spin' });
  publishBtn.prepend(spin());
  const reloadBtn = el('button', { className: 'ghost', hidden: true, title: t('Open the draft as it is in Home Assistant now') }, t('Reload draft'));
  const retryBtn = el('button', { className: 'ghost ha-retry', hidden: true, title: t('Try to reach Home Assistant again') }, t('Retry'));
  const bar = el('span', { className: 'ha-host' }, status, retryBtn, reloadBtn, publishBtn, versionsBtn);
  document.head.append(el('style', { id: 'ha-host-style', textContent: STYLE }));
  (document.getElementById('host-actions') ?? document.getElementById('toolbar') ?? document.body).append(bar);
  // narrow: the same status and Versions in the File menu
  const menuStatus = el('div', { className: 'head ha-menu-status' });
  const menuVersions = el('button', { title: t('Published versions; go back to an earlier one') }, t('Published versions'));
  menuVersions.setAttribute('role', 'menuitem');
  const narrowOnly = [menuStatus, menuVersions, el('hr')];
  document.getElementById('file-menu')?.prepend(...narrowOnly);
  const narrowWindow = matchMedia('(max-width: 820px)');    // where the editor's toolbar does not wrap (src/app/style.css)
  let connected = false;         // has Home Assistant answered (#661)? Until then nothing is read from it or sent to it
  const syncMenu = () => {
    for (const x of narrowOnly) x.hidden = !narrowWindow.matches;
    versionsBtn.hidden = !connected;
    menuVersions.hidden ||= !connected;
  };
  narrowWindow.addEventListener('change', syncMenu);
  syncMenu();
  // Home Assistant's menu button (its sidebar is hidden when narrow); the panel answers 'menu' by opening it
  const menuBtn = el('button', { id: 'ha-menu', className: 'ghost icon-btn', title: t('Home Assistant') });
  menuBtn.setAttribute('aria-label', t('Home Assistant'));
  menuBtn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${MENU_ICON}"/></svg>`;
  menuBtn.onclick = () => void request('menu').catch(() => {});
  document.getElementById('toolbar')?.prepend(menuBtn);
  onHost = (m) => document.documentElement.classList.toggle('ha-narrow', !!m.narrow);
  // a panel that knows 'hello' hides its own bar and says when Home Assistant is narrow; an older one keeps its bar
  void request<{ narrow?: boolean }>('hello', { features: ['menu'] }, 10_000).then(onHost, () => {});

  let handle = new HaDraftHandle(0, false);       // Home Assistant's draft; one that says "not connected" until it answers
  let stored = false;            // is the open house the draft kept in Home Assistant (not a starter or the published copy)?
  const say = (t: string) => { status.textContent = t; status.title = t; menuStatus.textContent = t; };
  // #665: the publish's step and outcome where the status line is hidden (a phone): a bar that stays until dismissed
  const bannerText = el('span', { className: 'ha-progress-text' });
  const bannerAct = el('button', { type: 'button', hidden: true });
  const bannerX = el('button', { type: 'button', className: 'ha-progress-x', title: t('Dismiss') }, '×');
  bannerX.setAttribute('aria-label', t('Dismiss'));
  const banner = el('div', { className: 'ha-progress', hidden: true }, spin(), bannerText, bannerAct, bannerX);
  banner.setAttribute('role', 'status');
  document.body.append(banner);
  const hideBanner = () => { banner.hidden = true; };
  bannerX.onclick = hideBanner;
  const show = (kind: 'busy' | 'ok' | 'fail', text: string, action?: { label: string; run: () => void }) => {
    say(text);
    banner.className = `ha-progress ${kind}`;
    bannerText.textContent = text;
    bannerAct.hidden = !action;
    if (action) { bannerAct.textContent = action.label; bannerAct.onclick = () => { hideBanner(); action.run(); }; }
    banner.hidden = false;
  };
  let publishing = false;
  addEventListener('beforeunload', (e) => { if (publishing) e.preventDefault(); });     // leaving drops the upload
  // #646: Home Assistant has no house. Its start card says so and offers the choices; until one is made (a house
  // opened in this tab) nothing is open, so there is nothing to save or publish.
  let blank = false;
  const noHouse = el('div', { className: 'ha-no-house', hidden: true },
    el('h2', { className: 'ha-no-house-head' }, t('No editable house in Home Assistant yet')),
    el('p', { className: 'muted' }, t('Import a house file, open an example or start a new house.')),
    el('p', { className: 'muted' }, t('The dashboard keeps its current model until you Publish.')));
  document.querySelector('#empty .start-card')?.prepend(noHouse);
  const showBlank = (on: boolean) => {
    blank = on;
    noHouse.hidden = !on;
    document.documentElement.classList.toggle('ha-blank', on);
  };
  // #660: another house opened in this tab (a new house, an example, a file, a browser draft) is the one Save and
  // Publish keep in Home Assistant from now on: its source is the draft there, and it is not stored yet. Saving it over
  // a draft that holds another house asks first. Its own models stay where they were read from.
  let draftHouse: HouseCounts | null = null;      // the house the draft in Home Assistant holds, as read or saved here
  const countsOf = (text: string): HouseCounts | null => { try { return houseCounts(HouseDocument.parse(text).house({ dir: '.' })); } catch { return null; } };
  const askReplace = async (): Promise<boolean> => {
    const now = countsOf(ed.fileDoc?.toString() ?? '');
    if (!now || !replacesOther(draftHouse, now)) return true;
    return askCareful(t('Replace the draft in Home Assistant?'), [
      t('The draft in Home Assistant is another house: {house}', { house: counted(draftHouse!) }),
      t('This house: {house}', { house: counted(now) }),
      t('Replace puts this house in its place; the dashboards keep the published one until you Publish.')], t('Replace the draft'));
  };
  const adopt = () => {
    if (!ed.source) return;
    // a list of its own (#813): the files of the house the draft had are no part of it
    const was: Source = ed.source, house = new HouseInHa({}, was.readFile, filesFailed);
    const source: Source = { ...was, handle: handle as unknown as FileSystemFileHandle, name: 'house.yaml', label: 'Home Assistant', home: undefined, lost: undefined, ...inHa(house, () => source) };
    carryFiles(was, source);
    houses.set(source, house);
    ed.source = source;
    stored = false;
    handle.confirm = askReplace;
  };
  // files that did not come are said together, by the editor's own card for missing files
  let failing: ReturnType<typeof setTimeout> | undefined;
  const filesFailed = () => { clearTimeout(failing); failing = setTimeout(() => void studio.missingFiles?.(), 300); };
  /** Before the text is saved: the files it refers to go to Home Assistant (#813). */
  const filesFor = async (text: string, source: Source | null): Promise<FileList | undefined> => {
    let paths: string[] = [];
    sent = undefined;
    lacking = [];
    try { paths = wantedFiles(HouseDocument.parse(text).raw()); } catch { /* the text is saved as it is */ }
    const house = source && houses.get(source);
    let can: Support;
    try { can = await support(); } catch (e) {
      if (!paths.length && !Object.keys(house?.list ?? {}).length) return undefined;
      throw e;
    }
    if (!can.files || !source || !house) return undefined;
    const { files, missing } = await sendFiles(store, { paths, limits: can.limits,
      known: (path) => (inMemory(source, path) ? undefined : house.known(path) ?? (house.draft ? theirs?.files[path] : undefined)), read: (path) => source.readFile(path),
      progress: (n, of) => source !== ed.source ? undefined : (publishing ? (x: string) => show('busy', x) : say)(t('Sending files to Home Assistant: {n} of {of}', { n, of })) });
    lacking = missing;
    return sent = files;
  };
  let sent: FileList | undefined, lacking: string[] = [];       // by the save under way
  /** Has the open house a file that Home Assistant's list lacks and this page can read? Then Publish saves first. */
  const unsent = async (): Promise<boolean> => {
    const source: Source = ed.source, house = houses.get(source);
    if (!house || !(await support()).files) return false;
    for (const path of wantedFiles(ed.fileDoc.raw())) {
      if (inMemory(source, path)) return true;
      if (!house.known(path) && await source.readFile(path).then(() => true, () => false)) return true;
    }
    return false;
  };
  let told = false;
  let keeps = false;             // Home Assistant keeps files, as far as is known
  const hostFiles: HostFiles = { get sent() { return keeps && ed.source?.handle === handle; }, get publishing() { return publishing; }, mayAdd: async () => {
    const can = await Promise.race([support().catch(() => null), new Promise<null>((done) => setTimeout(done, 3000, null))]);
    if (!can || can.files || told) return true;       // no answer now: Save says it, if it is still so
    return told = await askConfirm(t('Home Assistant cannot keep pictures and models yet'),
      t('It needs a newer Home Studio integration. Update it in Home Assistant and open this page again. If you go on now, the file is only in this browser, and it is missing when the house is opened from Home Assistant again.'), t('Go on anyway'));
  } };
  studio.files = hostFiles;
  let theirs: { text: string; files: FileList } | null = null;       // the draft as it was read again
  let session = -1;               // the editor's house (ed.session) last seen here
  ed.on((what: string) => {
    if (what !== 'doc' || !ed.doc || ed.session === session) return;
    session = ed.session;
    if (ed.source?.handle === handle) {      // the draft opened here, a browser draft of it restored into it, or the draft read again
      const house = houses.get(ed.source);
      if (house && theirs && theirs.text === ed.baseText && !ed.dirty && JSON.stringify(house.list) !== JSON.stringify(theirs.files)) {
        house.list = theirs.files;
        house.failed.clear();
        ed.source.readFile = house.reader();       // a new one: what was made of the files before is not used again
        ed.builder.newFiles();
        ed.rebuild(true);
        void studio.missingFiles?.();
      }
      return;
    }
    showBlank(false);           // a house was chosen: imported, an example, a browser draft or a new one
    adopt();
    reloadBtn.hidden = true;
    say(connected ? t('Not in Home Assistant yet: Save or Publish keeps it there') : t('Not connected to Home Assistant'));
  });
  /** Read the draft and open it. `recovering`: Home Assistant answers after it did not (#661); a house opened in this tab
   *  meanwhile stays open, kept for Home Assistant, and the draft there is offered (Reload draft), never laid over it. */
  const load = async (recovering = false) => {
    const d = await ws<Draft>({ type: 'home_studio/studio/draft' });
    const was = handle;
    handle = new HaDraftHandle(d.revision);
    if (!connected) { connected = true; retryBtn.hidden = true; syncMenu(); }
    stored = d.source === 'draft';
    draftHouse = stored ? countsOf(d.text ?? '') : null;
    handle.files = filesFor;
    handle.onRead = (now) => {
      if (now.text !== null) theirs = { text: now.text, files: cleanList(now.files) };
    };
    handle.onSaved = (r, text, source) => {
      draftHouse = countsOf(text);
      const house = source && houses.get(source);
      if (house && sent) {        // read from there from now on, and no longer only in this page
        house.list = { ...house.list, ...sent };       // one the house no longer names comes back with Undo
        house.draft = true;
        for (const path of Object.keys(sent)) letGo(source, path);
      }
      sent = undefined;
      theirs = null;
      if (source && source !== ed.source) return;       // another house was opened meanwhile: it is not the one saved
      stored = true;
      if (ed.source?.handle === handle) ed.source.home = HA_HOME;       // said beside the house's name
      handle.confirm = null;
      say([t('Saved in Home Assistant · revision {r}', { r }), ...(lacking.length ? [t('without {files}, which could not be found', { files: lacking.join(', ') })] : [])].join(' · '));
      reloadBtn.hidden = true;
    };
    handle.onStale = () => { say(t('Saved elsewhere since you opened it')); reloadBtn.hidden = false; };
    handle.onFailed = () => say(t('Not saved in Home Assistant'));
    void support().then((can) => { keeps = can.files; }, () => {});
    if (recovering && ed.doc) {
      if (!ed.source?.handle || ed.source.handle === was) adopt();
      reloadBtn.hidden = !hasHouse(d);
      say(hasHouse(d) ? t('Connected. Home Assistant has a draft too: Reload draft opens it') : t('Not in Home Assistant yet: Save or Publish keeps it there'));
      return;
    }
    if (!hasHouse(d)) {
      if (ed.doc) return;       // a house already chosen in this tab stays
      showBlank(true);
      say(t('No editable house in Home Assistant yet'));
      void studio.showDrafts?.();     // a house left in this browser is offered, never opened by itself
      return;
    }
    showBlank(false);
    open(studio, d.text!, handle, stored, new HouseInHa(cleanList(d.files), null, filesFailed));
    say(d.source === 'draft' ? t('Draft in Home Assistant · revision {r}', { r: d.revision }) : t('Opened the published house'));
  };
  // #661: Home Assistant did not answer (the phone app reconnecting, the panel without hass yet): try again, sooner
  // first, at once when the page is shown again or the panel says something, and when Retry is pressed
  let failures = 0, timer: ReturnType<typeof setTimeout> | undefined, connecting = false;
  const connect = async () => {
    clearTimeout(timer);
    if (connected || connecting) return;
    connecting = true;
    try { await load(failures > 0); } catch (e) {
      failures++;
      say(t('Not connected to Home Assistant'));
      retryBtn.hidden = false;
      if (failures === 1) ed.toast(t('Could not read the draft from Home Assistant: {message}', { message: (e as Error).message }));
      timer = setTimeout(() => void connect(), retryDelay(failures));
    } finally { connecting = false; }
  };
  retryBtn.onclick = () => { say(t('Connecting to Home Assistant…')); void connect(); };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void connect(); });
  onPush(() => { if (!connected) void connect(); });
  const notConnected = (): boolean => {
    if (connected) return false;
    ed.toast(t('Not connected to Home Assistant: nothing was sent. Retry when it answers.'));
    void connect();
    return true;
  };

  reloadBtn.onclick = async () => {
    if (ed.dirty && !await askYes(t('Discard the edits in this tab and open the draft from Home Assistant?'), t('Discard'), true)) return;
    void load().catch((e) => ed.toast(t('Could not read the draft: {message}', { message: (e as Error).message })));
  };

  const builder = new PairBuilder('build-worker.js');
  publishBtn.onclick = async () => {
    if (notConnected()) return;
    if (!ed.doc) {        // #646: no house chosen yet; a blank one is never published
      ed.toast(t('Nothing to publish yet: import a house file, open an example or start a new house.'));
      return;
    }
    if (publishing) return;
    publishing = true;
    publishBtn.disabled = true;
    publishBtn.classList.add('busy');
    try {
      await studio.autoSave?.running;        // one that has begun (#806); none starts while this goes on
      // a house saved elsewhere (Save as) since it was opened here is kept in Home Assistant again (its models stay in this tab)
      if (ed.source && ed.source.handle !== handle) adopt();
      if (ed.dirty || !stored || await unsent().catch(() => false)) {
        show('busy', t('Saving draft…'));
        const outcome = await ed.save();
        if (outcome !== 'written') throw new Error(outcome === 'busy' ? t('a save is running, try again') : t('the draft was not saved ({outcome})', { outcome }));
      }
      // published right after opening, before the editor's first build: it is built below, from its text
      if (ed.error) throw new Error(t('the house file has an error: {error}', { error: ed.error }));
      show('busy', t('Building…'));
      // one house, its text and its revision, all taken now: an edit while it builds is not half published
      // (the house comes from the text: ed.house is the last one built, and lags behind an edit by a moment)
      const text: string = ed.fileDoc.toString(), house = ed.fileDoc.house({ dir: '.' }), revision = handle.revision;
      // library models are served with the editor (as the editor's own build reads them); the rest from Home Assistant, or
      // from where the house was opened
      const own: Source['readFile'] = ed.source.readFile, library = new HouseInHa({}, null, () => {}).reader();
      builder.newFiles();       // the same path may be another file than in the last publish
      const pair = await builder.build(house, (p) => (p.startsWith('library:') ? library(p) : own(p)), { text, now: new Date().toISOString() });
      show('busy', t('Publishing…'));
      const files: Record<string, Blob> = {
        'house.glb': new Blob([pair.glb as BlobPart], { type: 'model/gltf-binary' }),
        'twin.json': new Blob([JSON.stringify(pair.twin)], { type: 'application/json' }),
        'house.yaml': new Blob([withoutViewPhotos(text)], { type: 'text/yaml' }),      // #934
      };
      // building.json, and derived-entities.json and sun.json when the house opts in (the files `home-studio publish`
      // sends). Inventory records next to the house are not read here, so twin.json has no public `records` (#497).
      for (const [name, bytes] of pair.ha!.files) files[name] = new Blob([bytes as BlobPart], { type: 'application/json' });
      const can = await support().catch(() => NO_SUPPORT), by = can.builtBy ? panelBuiltBy(can.editor) : null;
      const fields = { revision: String(revision), ...(by ? { built_by: JSON.stringify(by) } : {}) };
      let r: { version: string };
      try { r = await request<{ version: string }>('publish', { files, fields }, 300_000); } catch (e) {
        // #647: Home Assistant refused a house very different from the published one: say why, and offer to send the
        // same files again with force, Cancel being the default; never for an empty house
        if (!isRefusal(e)) throw e;
        show('fail', t('Home Assistant refused the publish'));
        const ask = refusal(e.message, houseCounts(house));
        const go = await askCareful(t('Home Assistant did not publish this house'), [ask.reason, t('This house: {house}', { house: counted(ask.house) }),
          ask.anyway ? t('Publish anyway replaces the house the dashboards show.') : t('An empty house (no rooms and no walls) is never published over another.')],
          ask.anyway ? t('Publish anyway') : null);
        if (!go) { show('fail', t('Not published; the last published house stays'), { label: t('Retry'), run: () => publishBtn.click() }); return; }
        show('busy', t('Publishing…'));
        r = await request<{ version: string }>('publish', { files, fields: { ...fields, force: 'true' } }, 300_000);
      }
      const notes = await publishNotes(r.version, Object.keys(files), pair.ha!);
      show('ok', [t('Published {version}', { version: r.version }), ...notes].join(' · '));
      ed.toast([t('Published: open dashboards show this house within seconds.'), ...notes].join(' '));
    } catch (e) {
      // the owner kept the draft in Home Assistant (another house): nothing was saved or published
      if ((e as HostError).code === 'kept') { show('ok', t('Not published; the last published house stays')); return; }
      const why = t('Could not publish: {message}', { message: (e as Error).message });
      if ((e as HostError).code === 'stale') {      // saved elsewhere since: reload, then publish
        reloadBtn.hidden = false;
        show('fail', why, { label: t('Reload draft'), run: () => reloadBtn.click() });
      } else show('fail', why, { label: t('Retry'), run: () => publishBtn.click() });
      say(t('Publish failed; the last published house stays'));
      status.title = why;
      ed.toast(why);
    } finally { publishing = false; publishBtn.disabled = false; publishBtn.classList.remove('busy'); }
  };

  menuVersions.onclick = () => versionsBtn.click();      // the File menu closes itself on a click
  type Versions = { active: string | null; previous: string | null; versions: { version: string; at: string; revision: number | null; by?: string; summary?: string; built_by?: unknown }[] };
  const when = (iso: string) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }), day = (x: Date) => x.toDateString();
    if (day(d) === day(new Date())) return t('today {time}', { time });
    if (day(d) === day(new Date(Date.now() - 86_400_000))) return t('yesterday {time}', { time });
    return `${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })} ${time}`;
  };
  versionsBtn.onclick = async () => {
    let dialog: HTMLDialogElement | undefined;
    const fill = (v: Versions, editor: Support['editor']) => {
      const list = el('ul');
      const shown = cleanBuiltBy(v.versions.find((x) => x.version === v.active)?.built_by);
      const about = editor ? [el('p', { className: 'ha-v-editor' }, t('This editor is {what}.', { what: buildWords(editor) }))] : [];
      if (editor && shown && !sameBuild(editor, shown)) about.push(el('p', { className: 'ha-v-editor ha-v-other' }, t('The house on the dashboards was built by another version, {what}. Publish builds it with this one.', { what: buildWords(shown) })));
      for (const x of v.versions) {
        const current = x.version === v.active, by = cleanBuiltBy(x.built_by);
        const sub = [x.by, x.summary, x.revision != null ? t('draft {r}', { r: x.revision }) : ''].filter(Boolean).join(' · ');
        const main = el('span', { className: 'ha-v-main' }, el('strong', {}, when(x.at)), ...(sub ? [el('span', { className: 'ha-v-sub' }, sub)] : []), ...(by ? [el('span', { className: 'ha-v-id ha-v-built' }, t('Built by {what}', { what: buildWords(by) }))] : []), el('span', { className: 'ha-v-id' }, x.version));
        const li = el('li', { className: current ? 'current' : '' }, main);
        if (current) li.append(el('span', { className: 'ha-v-badge' }, t('Showing now')));
        else {
          const use = el('button', { type: 'button' }, t('Use'));
          use.onclick = async () => {
            if (!await askConfirm(t('Show the house from {when} on the dashboards?', { when: when(x.at) }),
              t('The dashboards will show this earlier house. Your draft stays as it is.'), t('Use'))) return;
            try {
              await ws({ type: 'home_studio/studio/activate', version: x.version });
              show('ok', t('The dashboards now show the version from {when}. Your draft may be newer: Publish shows it.', { when: when(x.at) }));
              dialog?.close();
            } catch (e) { alert.textContent = (e as Error).message; }
          };
          li.append(use);
        }
        list.append(li);
      }
      body.replaceChildren(...about, v.versions.length ? list : el('p', {}, t('Nothing published yet.')));
    };
    const alert = el('p', { className: 'ha-v-alert' });
    alert.setAttribute('role', 'alert');
    const body = el('div');
    try {
      const [v, can] = await Promise.all([ws<Versions>({ type: 'home_studio/studio/versions' }), support().catch(() => NO_SUPPORT)]);
      const close = el('button', { type: 'button', className: 'primary' }, t('Close'));
      dialog = el('dialog', { className: 'sheet-dialog ask-dialog ha-versions-dialog' });
      dialog.setAttribute('aria-label', t('Published versions'));
      dialog.append(el('h3', {}, t('Published versions')), body, alert, el('div', { className: 'actions' }, close));
      close.onclick = () => dialog!.close();
      dialog.onkeydown = (e) => e.stopPropagation();
      dialog.onclose = () => dialog!.remove();
      fill(v, can.editor);
      document.body.append(dialog);
      dialog.showModal();
    } catch (e) { show('fail', (e as Error).message, { label: t('Retry'), run: () => versionsBtn.click() }); }
  };

  await connect();
}

if (inPanel()) void startPanelHost();
