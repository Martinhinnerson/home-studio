// Wishes (#396): what people in the house wrote about a room or a thing, in the register `home-studio notes` works
// through (wishes-api.ts, core/notes.ts). A drawer of its own (#713, House tab ▸ Wishes…), apart from the developer's task
// drawer: the open wishes, each with what it is about;
// show it, tick it off, answer, undo, and add one for the selected room or thing. Never edits the house. All text is
// set as textContent. Wishes in a Home Assistant to-do list the person picks are listed with them, read only
// (/api/ha/wishes), and asked for only while the drawer is open. The register is read and written by the server for a
// house it serves, and by the browser for a house opened as a folder (wishes-store.ts); HA's lists only when served.
// While a building design is shown the wishes are still the house's: one for a thing only the design has is not added.
import { Box3, Vector3 } from 'three';
import { twinElements } from '../build.ts';
import { newWishTarget, wishTarget, type Lookup, type Target, type TwinElement } from '../core/wish-targets.ts';
import type { Editor } from './editor.ts';
import { elementName, floorName, hooks, showRef } from './find-select.ts';
import { fetchFeatures } from './hosted.ts';
import { servedName } from './server-house.ts';
import { byRef } from './selection-actions.ts';
import { canPickDir, type Source } from './files.ts';
import { docHouse } from './tool-roof.ts';
import type { HaWishes } from './ha-api.ts';
import type { ListedWish } from '../core/notes.ts';
import { folderWishes, serverWishes, type WishState as State, type WishStore } from './wishes-store.ts';
import { inFolder } from './versions-store.ts';
import { t } from './i18n.ts';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (k === 'class') e.className = String(v); else (e as any)[k] = v;
  e.append(...kids);
  return e;
};
const button = (text: string, onclick: () => void, cls = '') => el('button', { type: 'button', textContent: text, onclick, ...(cls ? { class: cls } : {}) });

type Undo = { el: string; before: unknown; after: unknown };
type Place = { el: string; floor: string; at: number[] | null };
type HaNote = NonNullable<HaWishes['notes']>[number];

/** Where a to-do item's machine line says it is: the element, else the room. */
function placeOf(meta: Record<string, string>): Place {
  const at = meta.at?.split(',').map(Number) ?? [];
  const el = meta.el ?? (meta.floor && meta.room ? `floor:${meta.floor}:${meta.room}` : '');
  return { el, floor: meta.floor ?? el.split(':')[1] ?? '', at: at.length === 3 && at.every(Number.isFinite) ? at : null };
}

/** `beforeOpen`: closes what else would be in the drawer's place (the task drawer). */
export function mountWishes(ed: Editor, beforeOpen: () => void = () => {}) {
  const title = el('strong', { id: 'wishes-title', textContent: t('Wishes'), tabIndex: -1 });
  const close = button('✕', () => shut(), 'task-close');
  close.title = t('Close (Esc)');
  const where = el('p', { class: 'muted wish-where' });
  const list = el('ul', { class: 'wish-list' });
  const addLabel = el('label', { htmlFor: 'wish-new' });
  const addText = el('textarea', { id: 'wish-new', rows: 2, maxLength: 4000 }) as HTMLTextAreaElement;
  const addButton = button(t('Add wish'), () => void add());
  const addBox = el('div', { class: 'wish-add' }, addLabel, addText, addButton);
  const hint = el('p', { class: 'muted wish-hint' });
  const said = el('span'), undoButton = button(t('Undo'), () => void undo());
  const message = el('div', { class: 'task-message wish-message', role: 'status' }, said, undoButton);
  // the Home Assistant to-do list: picked here, remembered on this computer
  const pick = el('select', { id: 'wish-list-pick' }) as HTMLSelectElement;
  const pickBox = el('div', { class: 'wish-pick' }, el('label', { htmlFor: 'wish-list-pick', textContent: t('To-do list in Home Assistant') }), pick);
  const haSaid = el('p', { class: 'muted wish-ha-said', role: 'status' });
  const haBox = el('div', { class: 'wish-ha' }, pickBox, haSaid);
  // a house with nowhere to keep wishes: the two ways to get there, the same as in the File menu
  const openFolder = button(t('Open house folder…'), () => document.getElementById('open-folder')!.click());
  const saveProject = button(t('Save as project…'), () => document.getElementById('menu-save-project')!.click());
  const ways = el('div', { class: 'wish-actions wish-ways', hidden: true }, openFolder, saveProject);
  const section = el('section', { class: 'wishes' }, where, list, hint, ways, addBox, message, haBox);
  const drawer = el('aside', { id: 'wishes-drawer', class: 'hidden' }, el('div', { class: 'task-head' }, title, close), section);
  drawer.setAttribute('aria-labelledby', title.id);
  document.body.append(drawer);
  let available = false;

  let ha: HaWishes | null = null, haGeneration = 0, options = '';
  let state: State | null = null, generation = 0, finding = 0, busy = false, serverHas = false;
  // where this house's wishes are: undefined while finding out, null when there is nowhere; `served`: the server's name for it
  let store: WishStore | null | undefined, served = '', source: Source | null | undefined;
  const undos: Undo[] = [], replying = new Map<string, string>();      // wish key -> the reply being written
  type Cache = { text: string; lookup: Lookup } | null;
  let cache: Cache = null, realCache: Cache = null;

  const example = () => servedName(ed.source);
  /** Another house, or the same one somewhere else (Save as project, Open house folder). A plain save is neither. */
  const moved = () => source === undefined || ed.source?.handle !== source?.handle || ed.source?.dir !== source?.dir || ed.source?.example !== source?.example;
  const keyOf = (w: ListedWish) => `${w.el}\n${w.created ?? ''}\n${w.text}`;
  const say = (text: string, bad = false) => { said.textContent = text; message.classList.toggle('bad', bad); undoButton.hidden = !undos.length || bad; };
  say('');

  function lookup(): Lookup | null {
    const text = ed.doc?.toString();
    if (text === undefined) return null;
    if (cache?.text !== text) {
      let elements: TwinElement[] = [];
      try { const h = docHouse(ed); if (h) elements = twinElements(h) as unknown as TwinElement[]; } catch { /* a house that does not build: items still resolve */ }
      cache = { text, lookup: { raw: ed.raw, elements, findItem: (uid) => ed.doc?.findItem(uid) ?? null } };
    }
    return cache.lookup;
  }

  /** The house itself while a building design is shown (ed.doc then has the design on it); else null. */
  function real(): Lookup | null {
    const doc = ed.designs?.house;
    if (!doc) return null;
    const text = doc.toString();
    if (realCache?.text !== text) {
      let elements: TwinElement[] = [];
      try { elements = twinElements(doc.house({ dir: '.' })) as unknown as TwinElement[]; } catch { /* as above */ }
      realCache = { text, lookup: { raw: doc.raw(), elements, findItem: (uid) => doc.findItem(uid) } };
    }
    return realCache.lookup;
  }
  /** Where a wish's element is, as words and a row's class: on screen, only outside the design shown, or gone. */
  function placed(id: string, l: Lookup): { words: string; gone: boolean } {
    const here = wishTarget(l, id);
    if (here) return { words: about(here), gone: false };
    const r = real(), there = r && wishTarget(r, id);
    return { words: there ? `${about(there, r!.raw)} · ${t('not in the design shown')}` : t('Not found in the house: {id}', { id }), gone: true };
  }
  /** What a new wish for the selection is filed under (core/wish-targets.ts). */
  const chosen = (l: Lookup) => (ed.selection && ed.selected.length === 1 ? newWishTarget(l, real(), ed.selection) : { target: null, designOnly: false });

  /** "Window Kitchen east · Ground floor" */
  function about(target: Target, raw: any = ed.raw): string {
    const e = target.element;
    // a room's element is its floor ("Floor Kitchen"): the wish is about the room, so just its name
    const room = e?.kind === 'floor' ? (raw?.floors ?? []).find((f: any) => String(f?.id) === e.floor)?.rooms?.find((r: any) => String(r?.key) === e.room) : null;
    const name = room ? String(room.name ?? room.key) : e ? e.name : String(target.item?.name ?? elementName(ed, { id: target.id, kind: 'furniture', name: target.id }));
    return `${name} · ${floorName(ed, target.floor)}`;
  }

  function frameAt(at: number[] | null): void {
    if (!at) return;
    const [x, y] = at as [number, number], z = ed.vp.floorZ();
    ed.vp.frame(new Box3(new Vector3(x - 3, y - 3, z), new Vector3(x + 3, y + 3, z + 1)));
  }

  function show(w: Place): void {
    const l = lookup();
    if (!l) return;
    if (!w.el && !(w.at && w.floor)) return say(t('This wish has no place in the house.'), true);
    const target = w.el ? wishTarget(l, w.el) : null;
    const narrow = matchMedia('(max-width: 700px)').matches;
    if (!target) {
      const r = real();
      if (w.el && r && wishTarget(r, w.el)) return say(t('This is not in the design shown. Go back to the present to see it.'), true);
      say(w.el ? t('Not found in the house: {id}', { id: w.el }) : '', !!w.el);
      if (w.at && w.floor && (l.raw?.floors ?? []).some((f: any) => String(f?.id) === w.floor)) {
        hooks.goTo(w.floor); frameAt(w.at);
        if (!w.el && narrow) shut();                  // a spot with no thing: show the spot
      }
      return;
    }
    hooks.goTo(target.floor);
    const sel = byRef(ed, target.ref);
    if (!sel) return say(t('That cannot be selected on screen.'), true);
    const notes = showRef(ed, sel, target.ref);
    hooks.setTool('select');
    ed.select(sel);
    notes.push(hooks.reveal(sel));
    frameAt(target.at);
    say('');
    const text = notes.filter(Boolean).join(' ');
    if (text) ed.toast(text);
    if (narrow) shut();
  }

  const failure = (e: any): string => e?.status === 409 ? t('This was changed somewhere else. The latest is shown now; make your change again.')
    : e?.data?.unreadable ? t('{file} could not be read: it is not valid JSON.', { file: e.data.file }) : t('The wishes could not be read or written.');

  /** One change: it is written and answered with the list as it is. */
  async function change(body: Record<string, unknown>, done: string, keep = true): Promise<boolean> {
    if (busy || ed.alternative || !store) return false;
    busy = true;
    const mine = store;
    try {
      const data = await mine.change(body);
      if (mine !== store) return false;
      state = data;
      if (keep) undos.push(data.undo); else undos.pop();
      say(done);
      return true;
    } catch (e: any) {
      if (mine !== store) return false;
      if (e?.data?.wishes) state = e.data;
      if (e?.status === 409 && !keep) undos.pop();
      say(failure(e), true);
      return false;
    } finally { busy = false; draw(); }
  }

  async function add(): Promise<void> {
    const l = lookup(), target = l && chosen(l).target;
    if (!target) return;
    if (!addText.value.trim()) { say(t('Write the wish first.'), true); addText.focus(); return; }
    if (await change({ op: 'add', el: target.id, text: addText.value, at: target.at }, t('Wish added.'))) addText.value = '';
  }
  async function undo(): Promise<void> {
    const last = undos[undos.length - 1];
    if (last) await change({ op: 'undo', ...last }, t('Undone.'), false);
  }

  function row(w: ListedWish, l: Lookup): HTMLElement {
    const key = keyOf(w), { words, gone } = placed(w.el, l);
    const meta = [words, w.created?.replace('T', ' ').slice(0, 16), w.by].filter(Boolean).join(' · ');
    const open = button('', () => show({ el: w.el, floor: w.el.split(':')[1] ?? '', at: w.at }), 'wish-what');
    open.append(el('span', { textContent: w.text }), el('small', { textContent: meta }));
    const item = el('li', { class: 'wish' + (gone ? ' gone' : '') }, open, ...w.replies.map((r) => el('div', { class: 'wish-reply', textContent: r })));
    if (replying.has(key)) {
      const box = el('textarea', { rows: 2, maxLength: 4000, value: replying.get(key), ariaLabel: t('Answer or question') }) as HTMLTextAreaElement;
      box.dataset.key = key;
      box.oninput = () => replying.set(key, box.value);
      const send = async () => {
        if (!box.value.trim()) return void box.focus();
        const text = box.value;
        replying.delete(key);
        if (!await change({ op: 'reply', el: w.el, wish: w.wish, text }, t('Reply added.'))) { replying.set(key, text); draw(); }
      };
      item.append(box, el('div', { class: 'wish-actions' }, button(t('Send'), () => void send()), button(t('Cancel'), () => { replying.delete(key); draw(); })));
    } else {
      item.append(el('div', { class: 'wish-actions' },
        button(t('Done|wish'), () => void change({ op: 'done', el: w.el, wish: w.wish }, t('Ticked off.'))),
        button(t('Reply'), () => { replying.set(key, ''); draw(); [...list.querySelectorAll('textarea')].find((x) => x.dataset.key === key)?.focus(); })));
    }
    return item;
  }

  function haRow(n: HaNote, l: Lookup): HTMLElement {
    const place = placeOf(n.meta), at = place.el ? placed(place.el, l) : null;
    const meta = [at ? at.words : t('No place given'), t('From Home Assistant')];
    const open = button('', () => show(place), 'wish-what');
    open.append(el('span', { textContent: n.summary }), el('small', { textContent: meta.join(' · ') }));
    return el('li', { class: 'wish wish-from-ha' + (at && !at.gone ? '' : ' gone') }, open, ...n.replies.map((r) => el('div', { class: 'wish-reply', textContent: r })));
  }

  /** The picker and the one line under it. */
  function drawHa(): void {
    const lists = ha?.lists ?? [];
    haBox.hidden = !ha;
    pickBox.hidden = !lists.length;
    const want = JSON.stringify([lists, ha?.list]);
    if (want !== options) {                                  // made anew only when it differs: an open picker stays open
      options = want;
      pick.replaceChildren(el('option', { value: '', textContent: t('None|to-do list') }), ...lists.map((x) => el('option', { value: x.id, textContent: x.name })));
      pick.value = ha?.list ?? '';
    }
    haSaid.textContent = !ha ? ''
      : ha.problem === 'not-configured' ? t('Home Assistant is not set up, so no to-do list is shown.')
      : ha.problem === 'auth' ? t('Home Assistant refused the access token.')
      : ha.problem ? t('Home Assistant cannot be reached just now.')
      : !lists.length ? t('Home Assistant has no to-do list.')
      : ha.gone ? t('The to-do list {list} is no longer in Home Assistant. Pick another.', { list: ha.gone })
      : !ha.list ? ''
      : ha.notes?.length ? t('Answer and tick off those from Home Assistant there.') : t('No open wishes in this list.');
    haSaid.hidden = !haSaid.textContent;
  }

  const shown = () => !drawer.classList.contains('hidden');

  function draw(): void {
    const notes = ha?.notes ?? [], count = (state?.wishes.length ?? 0) + notes.length;
    title.textContent = count ? t('Wishes ({n})', { n: count }) : t('Wishes');
    if (!shown()) return;
    const alt = !!ed.alternative, l = !alt && store ? lookup() : null;
    list.hidden = !l || (!state && !notes.length);
    addBox.hidden = where.hidden = !l || !state;
    drawHa();
    if (!l) haBox.hidden = true;
    ways.hidden = true;
    hint.hidden = false;
    if (alt) { hint.textContent = t('Wishes are not shown while a design alternative is shown.'); return; }
    if (store === null && ed.doc) return nowhere();
    if (!store) { hint.hidden = true; return; }
    if (!l || !state) { hint.hidden = true; if (l) list.replaceChildren(...notes.map((n) => haRow(n, l))); return; }
    where.textContent = state.exists ? t('Kept in {file}', { file: state.file }) : t('A new wish is kept in {file}', { file: state.file });
    const active = list.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
    const writing = active instanceof HTMLTextAreaElement ? { key: active.dataset.key, at: active.selectionStart } : null;
    const rows = [...state.wishes.map((w) => row(w, l)), ...notes.map((n) => haRow(n, l))];
    list.replaceChildren(...(rows.length ? rows : [el('li', { class: 'muted', textContent: t('No open wishes.') })]));
    // the list is made anew: a reply being written keeps the cursor, a pressed button leaves it at the heading
    const box = writing && [...list.querySelectorAll('textarea')].find((x) => x.dataset.key === writing.key);
    if (box) { box.focus(); box.setSelectionRange(writing!.at, writing!.at); } else if (active) title.focus();
    const { target, designOnly } = chosen(l);
    addBox.hidden = !target;
    hint.hidden = !!target;
    if (target) addLabel.textContent = t('New wish for {what}', { what: about(target) });
    else hint.textContent = designOnly ? t('This is only in the design shown, so no wish can be added to it. Go back to the present to add wishes to the house.')
      : t('Select a room, a door, a window or a piece of furniture to add a wish for it.');
  }

  /** A single file, a new house or the online demo: say so, and offer what there is. */
  function nowhere(): void {
    if (!canPickDir) { hint.textContent = t('This browser cannot write into folders, so it cannot keep wishes. Use Chrome or Edge and open the house folder.'); return; }
    hint.textContent = ed.source?.handle ? t('This house was opened as a single file, so there is nowhere to keep wishes. Open its folder, or save it as a project folder.')
      : t('Wishes are kept in the house’s folder, and this house is not in one. Open its folder, or save it as a project folder.');
    ways.hidden = false;
    saveProject.hidden = (document.getElementById('menu-save-project') as HTMLButtonElement | null)?.hidden ?? true;
  }

  /** Asks Home Assistant, only while the section is on screen. `choose`: remember this list first. */
  async function refreshHa(choose?: string): Promise<void> {
    if (!served || !shown() || ed.alternative) return;
    const mine = ++haGeneration, of = served;
    let data: HaWishes | null = null;
    try {
      const r = await fetch(`api/ha/wishes?house=${encodeURIComponent(of)}`, choose === undefined ? { cache: 'no-store' }
        : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ house: of, list: choose }) });
      if (r.ok) data = await r.json();                       // no such route: the block stays away
      else if (choose !== undefined) say(t('The choice could not be saved.'), true);
    } catch { /* this server is not there: said by the wishes themselves */ }
    if (mine !== haGeneration || of !== served) return;
    ha = data;
    draw();
  }
  pick.onchange = () => void refreshHa(pick.value);

  /** Reads the file again: it may have been changed by the command line or the card. */
  async function refresh(): Promise<void> {
    if (moved()) {
      source = ed.source; store = undefined; served = ''; state = null; ha = null; haGeneration++;
      generation++; undos.length = 0; replying.clear(); addText.value = ''; say(''); list.replaceChildren();   // nothing of the old house
      const mine = ++finding, from = ed.source, here = !!from && await inFolder(from).catch(() => false);
      if (mine !== finding) return;                                      // another house meanwhile
      served = !here && serverHas ? example() : '';
      store = here ? folderWishes(from!) : served ? serverWishes(served) : null;
    }
    if (!store || !shown()) return draw();
    if (served) void refreshHa();
    const mine = ++generation;
    try {
      const data = await store.load();
      if (mine !== generation) return;
      state = data;
      if (message.classList.contains('bad')) say('');
    } catch (e) {
      if (mine !== generation) return;
      state = null;
      say(failure(e), true);
    }
    draw();
  }

  function openDrawer(): void {
    beforeOpen();
    drawer.classList.remove('hidden');
    title.focus();
    void refresh();
  }
  function shut(): void { drawer.classList.add('hidden'); }
  const dismiss = () => {
    shut();
    const wishes = document.getElementById('menu-wishes');      // in the House tab (#757), when that is on screen
    (wishes?.getClientRects().length ? wishes : document.querySelector<HTMLElement>('#panel-tabs [data-tab=house]'))?.focus();
  };
  close.onclick = dismiss;
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && shown()) { ev.stopPropagation(); dismiss(); } }, true);
  // typing here must not trigger the editor's single-key shortcuts
  drawer.addEventListener('keydown', (ev) => { if (ev.key !== 'Escape') ev.stopPropagation(); });
  window.addEventListener('focus', () => { if (shown()) void refresh(); });
  let pending = 0;
  ed.on((what) => {
    if (moved()) { if (available) void refresh(); return; }
    if (what === 'model') return;
    if (!shown() || pending) return;
    pending = requestAnimationFrame(() => { pending = 0; draw(); });
  });

  // Shown everywhere but in the Home Assistant panel, unless its server has them: a folder needs no server
  const inHa = new URLSearchParams(location.search).get('host') === 'ha';
  void fetchFeatures().then(async (r) => r.ok && (await r.json()).wishes === true).catch(() => false).then((has) => {
    serverHas = has;
    if (!has && inHa) return;
    available = true;
    const menu = document.getElementById('menu-wishes') as HTMLButtonElement | null;
    if (menu) {
      menu.hidden = false;
      menu.onclick = openDrawer;
    }
    source = undefined;                                      // found out anew, now that the server has answered
    void refresh();
  });

  return { close: shut };
}
