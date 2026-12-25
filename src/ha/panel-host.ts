// Studio inside Home Assistant (#409): the editor runs in an iframe of the integration's admin-only
// "Home Studio" panel (ha-house3d: custom_components/home_studio/frontend/home-studio-panel.js). This
// script is loaded next to the editor's bundle when it is served by the integration (?host=ha). It talks
// to Home Assistant only through the panel, which answers with the signed-in user's session: no token.
//
// - Open: the draft kept in Home Assistant (home_studio/studio/draft), else the published house.yaml,
//   else a starter house.
// - Save (the editor's own Save, Ctrl+S): the draft goes to Home Assistant with the revision it was read
//   at (home_studio/studio/save); a save from a stale tab is refused and says so.
// - Narrow (Home Assistant's sidebar hidden): the panel tells this page so ({hs: 'host', narrow}, after a 'hello'),
//   and the editor's toolbar gets Home Assistant's menu button in place of its logo ('menu' asks the panel to open
//   the sidebar); a panel too old for 'hello' keeps its own bar with the button. On phones and narrow tablets
//   the draft's status and Versions move into the File menu.
// - Publish: saves, builds house.glb, twin.json, building.json and, when the house opts in, derived-entities.json
//   and sun.json in the browser (the editor's build worker; src/export/ha-files.ts) and posts them with house.yaml and the
//   draft revision; the integration switches to the new version only when
//   everything was stored, so a failed publish keeps the last good one. Versions lists them, with Use to
//   go back to an earlier one.
//
// The editor is reached through `window.studio` (src/app/main.ts). The source's `handle` is a small
// stand-in for a FileSystemFileHandle, so the editor's save path (src/app/files.ts save) writes to Home
// Assistant without knowing about it.

import { PairBuilder } from '../app/render-build.ts';
import type { Source } from '../app/files.ts';
import type { HaExtraFiles } from '../export/ha-files.ts';
import { t } from '../app/i18n.ts';
import { askYes } from '../app/ask-dialog.ts';

type Reply = { hs: 'res'; id: number; ok: boolean; result?: any; error?: { code: string; message: string } };

const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
let nextId = 1;

export class HostError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

/** One request to the panel (the parent window), answered with the HA session. */
export function request<T = any>(op: 'ws' | 'publish' | 'user' | 'hello' | 'menu', body: Record<string, unknown> = {}, timeoutMs = 120_000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => { pending.delete(id); reject(new HostError('timeout', t('Home Assistant did not answer ({op})', { op }))); }, timeoutMs);
    pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
    parent.postMessage({ hs: 'req', id, op, ...body }, location.origin);
  });
}

/** The panel says whether Home Assistant is narrow (its sidebar hidden): {hs: 'host', narrow}. */
let onHost: (m: { narrow?: boolean }) => void = () => {};

function onReply(e: MessageEvent<Reply | { hs: 'host'; narrow?: boolean }>): void {
  const m = e.data;
  if (e.source !== parent || e.origin !== location.origin || !m) return;
  if (m.hs === 'host') { onHost(m); return; }
  if (m.hs !== 'res') return;
  const p = pending.get(m.id);
  if (!p) return;
  pending.delete(m.id);
  if (m.ok) p.resolve(m.result);
  else p.reject(new HostError(m.error?.code ?? 'error', m.error?.message ?? 'failed'));
}

const ws = <T = any>(msg: Record<string, unknown>) => request<T>('ws', { msg });

export interface Draft { text: string | null; revision: number; saved_at: string | null; source: 'draft' | 'published' | 'none' }

/** The draft in Home Assistant, shaped like the FileSystemFileHandle the editor saves to. */
export class HaDraftHandle {
  readonly kind = 'file';
  readonly name = 'house.yaml';
  /** The revision this tab last read or wrote; a save names it, and Home Assistant refuses it when stale. */
  revision: number;
  private seen: number | null = null;
  onSaved: (revision: number) => void = () => {};
  onStale: (message: string) => void = () => {};

  constructor(revision: number) { this.revision = revision; }

  /** The draft as it is in Home Assistant now. files.save compares it with what was opened; when they
   *  match (or the owner chose Overwrite), the write below uses the revision read here. */
  async getFile(): Promise<File> {
    const d = await ws<Draft>({ type: 'home_studio/studio/draft' });
    this.seen = d.revision;
    return new File([d.text ?? ''], this.name, { type: 'text/yaml' });
  }

  async isSameEntry(other: unknown): Promise<boolean> { return other === this; }

  async createWritable(): Promise<{ write(text: string): Promise<void>; close(): Promise<void> }> {
    let text = '';
    const base = this.seen ?? this.revision;
    this.seen = null;
    return {
      write: async (t: string) => { text += t; },
      close: async () => {
        try {
          const r = await ws<{ revision: number }>({ type: 'home_studio/studio/save', text, revision: base });
          this.revision = r.revision;
          this.onSaved(r.revision);
        } catch (e) {
          if ((e as HostError).code === 'stale') this.onStale((e as Error).message);
          throw e;
        }
      },
    };
  }
}

export const STARTER = `# A new house. Metres; x east, y north, origin at the south-west corner.
house: New house
defaults: {outer_wall: 0.3, wall: 0.12}
site: {ground: grass, grade: -0.3, plot: [-12, -10, 12, 10]}
floors:
  - id: ground
    name: Ground floor
    z: 0
`;

/** Models and images next to the house file are not kept in Home Assistant yet; library models are served with the editor. */
const readFile = async (path: string): Promise<Uint8Array> => {
  if (path.startsWith('library:')) {
    const r = await fetch(new URL('library/' + path.slice('library:'.length), location.href));
    if (r.ok) return new Uint8Array(await r.arrayBuffer());
  }
  throw new Error(t('{path}: files next to the house are not kept in Home Assistant yet', { path }));
};

interface Studio { ed: any; open?: (text: string, source: Source) => boolean }

async function studioReady(): Promise<Studio> {
  for (let i = 0; i < 600; i++) {
    const s = (window as any).studio as Studio | undefined;
    if (s?.ed) return s;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(t('the editor did not start'));
}

function open(studio: Studio, text: string, handle: HaDraftHandle): void {
  const source: Source = { name: 'house.yaml', label: 'Home Assistant', handle: handle as unknown as FileSystemFileHandle, readFile };
  // studio.open is main.ts's loadText (resets the tool, the floor and the panel); older editors: load directly
  if (studio.open) { studio.open(text, source); return; }
  studio.ed.load(text, source);
  document.getElementById('restore')?.classList.add('hidden');
}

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
`;
const MENU_ICON = 'M3,6H21V8H3V6M3,11H21V13H3V11M3,16H21V18H3V16Z';
const PUBLISH_ICON = 'M8 18H6.5a4.5 4.5 0 0 1-.4-9A6 6 0 0 1 17.6 9.6 4.2 4.2 0 0 1 17 18h-1M12 20v-8M9 15l3-3 3 3';   // a cloud with an arrow up, drawn like the editor's icons (svg.i)

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}

export async function startPanelHost(): Promise<void> {
  window.addEventListener('message', onReply);
  const studio = await studioReady();
  const ed = studio.ed;
  const status = el('span', { className: 'ha-host-status' });
  const publishBtn = el('button', { className: 'ghost ha-publish', title: t('Save, build and show this house on the dashboards') }, el('span', { className: 'txt' }, t('Publish')));
  publishBtn.setAttribute('aria-label', t('Publish'));
  publishBtn.insertAdjacentHTML('afterbegin', `<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="${PUBLISH_ICON}"/></svg>`);
  const versionsBtn = el('button', { className: 'ghost ha-versions', title: t('Published versions; go back to an earlier one') }, t('Versions'));
  const reloadBtn = el('button', { className: 'ghost', hidden: true, title: t('Open the draft as it is in Home Assistant now') }, t('Reload draft'));
  const bar = el('span', { className: 'ha-host' }, status, reloadBtn, publishBtn, versionsBtn);
  document.head.append(el('style', { id: 'ha-host-style', textContent: STYLE }));
  (document.getElementById('host-actions') ?? document.getElementById('toolbar') ?? document.body).append(bar);
  // narrow: the same status and Versions in the File menu
  const menuStatus = el('div', { className: 'head ha-menu-status' });
  const menuVersions = el('button', { title: t('Published versions; go back to an earlier one') }, t('Published versions'));
  menuVersions.setAttribute('role', 'menuitem');
  const narrowOnly = [menuStatus, menuVersions, el('hr')];
  document.getElementById('file-menu')?.prepend(...narrowOnly);
  const narrowWindow = matchMedia('(max-width: 820px)');    // where the editor's toolbar does not wrap (src/app/style.css)
  const syncMenu = () => { for (const x of narrowOnly) x.hidden = !narrowWindow.matches; };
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

  let handle: HaDraftHandle;
  let stored = false;            // is the open house the draft kept in Home Assistant (not a starter or the published copy)?
  const say = (t: string) => { status.textContent = t; status.title = t; menuStatus.textContent = t; };
  const load = async () => {
    const d = await ws<Draft>({ type: 'home_studio/studio/draft' });
    handle = new HaDraftHandle(d.revision);
    stored = d.source === 'draft';
    handle.onSaved = (r) => { stored = true; say(t('Saved in Home Assistant · revision {r}', { r })); reloadBtn.hidden = true; };
    handle.onStale = () => { say(t('Saved elsewhere since you opened it')); reloadBtn.hidden = false; };
    open(studio, d.text ?? STARTER, handle);
    say(d.source === 'draft' ? t('Draft in Home Assistant · revision {r}', { r: d.revision }) : d.source === 'published' ? t('Opened the published house') : t('New house'));
  };
  reloadBtn.onclick = async () => {
    if (ed.dirty && !await askYes(t('Discard the edits in this tab and open the draft from Home Assistant?'), t('Discard'), true)) return;
    void load().catch((e) => ed.toast(t('Could not read the draft: {message}', { message: (e as Error).message })));
  };

  const builder = new PairBuilder('build-worker.js');
  publishBtn.onclick = async () => {
    publishBtn.disabled = true;
    try {
      // a house opened from a file in this tab becomes the draft in Home Assistant (its models stay in this tab)
      if (ed.source && ed.source.handle !== handle) ed.source = { ...ed.source, handle, name: 'house.yaml', label: 'Home Assistant' };
      if (ed.dirty || !stored) {
        say(t('Saving…'));
        const outcome = await ed.save();
        if (outcome !== 'written') throw new Error(outcome === 'busy' ? t('a save is running, try again') : t('the draft was not saved ({outcome})', { outcome }));
      }
      // published right after opening, before the editor's first build: it is built below, from its text
      if (ed.error) throw new Error(t('the house file has an error: {error}', { error: ed.error }));
      say(t('Building…'));
      // one house, its text and its revision, all taken now: an edit while it builds is not half published
      // (the house comes from the text: ed.house is the last one built, and lags behind an edit by a moment)
      const text: string = ed.doc.toString(), house = ed.doc.house({ dir: '.' }), revision = handle.revision;
      const pair = await builder.build(house, ed.source?.readFile ?? readFile, { text, now: new Date().toISOString() });
      say(t('Publishing…'));
      const files: Record<string, Blob> = {
        'house.glb': new Blob([pair.glb as BlobPart], { type: 'model/gltf-binary' }),
        'twin.json': new Blob([JSON.stringify(pair.twin)], { type: 'application/json' }),
        'house.yaml': new Blob([text], { type: 'text/yaml' }),
      };
      // building.json, and derived-entities.json and sun.json when the house opts in (the files `home-studio publish`
      // sends). Inventory records next to the house are not read here, so twin.json has no public `records` (#497).
      for (const [name, bytes] of pair.ha!.files) files[name] = new Blob([bytes as BlobPart], { type: 'application/json' });
      const r = await request<{ version: string }>('publish', { files, fields: { revision: String(revision) } }, 300_000);
      const notes = await publishNotes(r.version, Object.keys(files), pair.ha!);
      say([t('Published {version}', { version: r.version }), ...notes].join(' · '));
      ed.toast([t('Published: the dashboards show this house on their next load.'), ...notes].join(' '));
    } catch (e) {
      say(t('Publish failed; the last published house stays'));
      ed.toast(t('Could not publish: {message}', { message: (e as Error).message }));
    } finally { publishBtn.disabled = false; }
  };

  menuVersions.onclick = () => versionsBtn.click();      // the File menu closes itself on a click
  versionsBtn.onclick = async () => {
    try {
      const v = await ws<{ active: string | null; previous: string | null; versions: { version: string; at: string; revision: number | null }[] }>({ type: 'home_studio/studio/versions' });
      const dialog = el('dialog');
      dialog.setAttribute('aria-label', t('Published versions'));
      dialog.append(el('h3', {}, t('Published versions')));
      if (!v.versions.length) dialog.append(el('p', {}, t('Nothing published yet.')));
      for (const x of v.versions) {
        const row = el('div', {}, `${new Date(x.at).toLocaleString()} · ${x.version}${x.revision != null ? ` · ${t('draft {r}', { r: x.revision })}` : ''} `);
        if (x.version === v.active) row.append(el('strong', {}, t('active')));
        else {
          const use = el('button', {}, t('Use'));
          use.onclick = async () => {
            try { await ws({ type: 'home_studio/studio/activate', version: x.version }); ed.toast(t('Now showing {version}', { version: x.version })); dialog.close(); }
            catch (e) { ed.toast((e as Error).message); }
          };
          row.append(use);
        }
        dialog.append(row);
      }
      const close = el('button', {}, t('Close'));
      close.onclick = () => dialog.close();
      dialog.append(close);
      dialog.onclose = () => dialog.remove();
      document.body.append(dialog);
      dialog.showModal();
    } catch (e) { ed.toast((e as Error).message); }
  };

  try { await load(); } catch (e) {
    say(t('Not connected to Home Assistant'));
    ed.toast(t('Could not read the draft from Home Assistant: {message}', { message: (e as Error).message }));
  }
}

if (typeof window !== 'undefined' && window.parent !== window && new URLSearchParams(location.search).get('host') === 'ha') void startPanelHost();
