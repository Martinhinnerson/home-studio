// Wishes (#396): what people in the house wrote about a room or a thing, in the register `home-studio notes` works
// through (wishes-api.ts, core/notes.ts). A section of the task drawer: the open wishes, each with what it is about;
// show it, tick it off, answer, undo, and add one for the selected room or thing. Never edits the house. All text is
// set as textContent. Wishes in a Home Assistant to-do list the person picks are listed with them, read only
// (/api/ha/wishes), and asked for only while the section is open.
import { Box3, Vector3 } from 'three';
import { twinElements } from '../build.ts';
import { selectionTarget, wishTarget, type Lookup, type Target, type TwinElement } from '../core/wish-targets.ts';
import type { Editor } from './editor.ts';
import { elementName, floorName, hooks, showRef } from './find-select.ts';
import { fetchFeatures } from './hosted.ts';
import { byRef } from './selection-actions.ts';
import { docHouse } from './tool-roof.ts';
import type { HaWishes } from './ha-api.ts';
import type { ListedWish } from './wishes-api.ts';
import { t } from './i18n.ts';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (k === 'class') e.className = String(v); else (e as any)[k] = v;
  e.append(...kids);
  return e;
};
const button = (text: string, onclick: () => void, cls = '') => el('button', { type: 'button', textContent: text, onclick, ...(cls ? { class: cls } : {}) });

type Undo = { el: string; before: unknown; after: unknown };
interface State { wishes: ListedWish[]; file: string; exists: boolean }
type Place = { el: string; floor: string; at: number[] | null };
type HaNote = NonNullable<HaWishes['notes']>[number];

/** Where a to-do item's machine line says it is: the element, else the room. */
function placeOf(meta: Record<string, string>): Place {
  const at = meta.at?.split(',').map(Number) ?? [];
  const el = meta.el ?? (meta.floor && meta.room ? `floor:${meta.floor}:${meta.room}` : '');
  return { el, floor: meta.floor ?? el.split(':')[1] ?? '', at: at.length === 3 && at.every(Number.isFinite) ? at : null };
}

const OPEN = 'home-studio:wishes-open';
const remembered = () => { try { return localStorage.getItem(OPEN) === '1'; } catch { return false; } };

export function mountWishes(ed: Editor, drawer: HTMLElement, showDrawer: () => void, closeDrawer: () => void) {
  const summary = el('summary', { textContent: t('Wishes') });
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
  const section = el('details', { class: 'wishes', hidden: true }, summary, where, list, hint, addBox, message, haBox) as HTMLDetailsElement;

  let ha: HaWishes | null = null, haGeneration = 0, options = '';
  let served = false, state: State | null = null, house = '', generation = 0, busy = false;
  const undos: Undo[] = [], replying = new Map<string, string>();      // wish key -> the reply being written
  let cache: { text: string; lookup: Lookup } | null = null;

  const example = () => (ed.source?.example && !ed.source.handle ? ed.source.example : '');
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

  /** "Window Kitchen east · Ground floor" */
  function about(target: Target): string {
    const e = target.element;
    // a room's element is its floor ("Floor Kitchen"): the wish is about the room, so just its name
    const room = e?.kind === 'floor' ? (ed.raw?.floors ?? []).find((f: any) => String(f?.id) === e.floor)?.rooms?.find((r: any) => String(r?.key) === e.room) : null;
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
      say(w.el ? t('Not found in the house: {id}', { id: w.el }) : '', !!w.el);
      if (w.at && w.floor && (l.raw?.floors ?? []).some((f: any) => String(f?.id) === w.floor)) {
        hooks.goTo(w.floor); frameAt(w.at);
        if (!w.el && narrow) closeDrawer();                  // a spot with no thing: show the spot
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
    if (narrow) closeDrawer();
  }

  async function call(body?: unknown): Promise<any> {
    const r = await fetch(`api/wishes?house=${encodeURIComponent(house)}`, body === undefined ? { cache: 'no-store' }
      : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(), { status: r.status, data });
    return data;
  }
  const failure = (e: any): string => e?.status === 409 ? t('This was changed somewhere else. The latest is shown now; make your change again.')
    : e?.data?.unreadable ? t('{file} could not be read: it is not valid JSON.', { file: e.data.file }) : t('The wishes could not be read or written.');

  /** One change: the server writes it and answers with the list as it is. */
  async function change(body: Record<string, unknown>, done: string, keep = true): Promise<boolean> {
    if (busy || ed.alternative) return false;
    busy = true;
    const mine = house;
    try {
      const data = await call(body);
      if (mine !== house) return false;
      state = data;
      if (keep) undos.push(data.undo); else undos.pop();
      say(done);
      return true;
    } catch (e: any) {
      if (e?.data?.wishes) state = e.data;
      if (e?.status === 409 && !keep) undos.pop();
      say(failure(e), true);
      return false;
    } finally { busy = false; draw(); }
  }

  async function add(): Promise<void> {
    const l = lookup(), target = l && ed.selection && ed.selected.length === 1 ? selectionTarget(l, ed.selection) : null;
    if (!target) return;
    if (!addText.value.trim()) { say(t('Write the wish first.'), true); addText.focus(); return; }
    if (await change({ op: 'add', el: target.id, text: addText.value, at: target.at }, t('Wish added.'))) addText.value = '';
  }
  async function undo(): Promise<void> {
    const last = undos[undos.length - 1];
    if (last) await change({ op: 'undo', ...last }, t('Undone.'), false);
  }

  function row(w: ListedWish, l: Lookup): HTMLElement {
    const target = wishTarget(l, w.el), key = keyOf(w);
    const meta = [target ? about(target) : t('Not found in the house: {id}', { id: w.el }), w.created?.replace('T', ' ').slice(0, 16), w.by].filter(Boolean).join(' · ');
    const open = button('', () => show({ el: w.el, floor: w.el.split(':')[1] ?? '', at: w.at }), 'wish-what');
    open.append(el('span', { textContent: w.text }), el('small', { textContent: meta }));
    const item = el('li', { class: 'wish' + (target ? '' : ' gone') }, open, ...w.replies.map((r) => el('div', { class: 'wish-reply', textContent: r })));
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
    const place = placeOf(n.meta), target = place.el ? wishTarget(l, place.el) : null;
    const meta = [target ? about(target) : place.el ? t('Not found in the house: {id}', { id: place.el }) : t('No place given'), t('From Home Assistant')];
    const open = button('', () => show(place), 'wish-what');
    open.append(el('span', { textContent: n.summary }), el('small', { textContent: meta.join(' · ') }));
    return el('li', { class: 'wish wish-from-ha' + (target ? '' : ' gone') }, open, ...n.replies.map((r) => el('div', { class: 'wish-reply', textContent: r })));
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

  const shown = () => section.open && !drawer.classList.contains('hidden');

  function draw(): void {
    const notes = ha?.notes ?? [], count = (state?.wishes.length ?? 0) + notes.length;
    summary.textContent = count ? t('Wishes ({n})', { n: count }) : t('Wishes');
    if (!shown()) return;
    const alt = !!ed.alternative, l = !alt && served ? lookup() : null;
    list.hidden = !l || (!state && !notes.length);
    addBox.hidden = where.hidden = !l || !state;
    drawHa();
    if (!l) haBox.hidden = true;
    hint.hidden = false;
    if (alt) { hint.textContent = t('Wishes are not shown while a design alternative is shown.'); return; }
    if (!served) { hint.textContent = t('Wishes are shown for a house this server serves.'); return; }
    if (!l || !state) { hint.hidden = true; if (l) list.replaceChildren(...notes.map((n) => haRow(n, l))); return; }
    where.textContent = state.exists ? t('Kept in {file}', { file: state.file }) : t('A new wish is kept in {file}', { file: state.file });
    const active = list.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
    const writing = active instanceof HTMLTextAreaElement ? { key: active.dataset.key, at: active.selectionStart } : null;
    const rows = [...state.wishes.map((w) => row(w, l)), ...notes.map((n) => haRow(n, l))];
    list.replaceChildren(...(rows.length ? rows : [el('li', { class: 'muted', textContent: t('No open wishes.') })]));
    // the list is made anew: a reply being written keeps the cursor, a pressed button leaves it at the heading
    const box = writing && [...list.querySelectorAll('textarea')].find((x) => x.dataset.key === writing.key);
    if (box) { box.focus(); box.setSelectionRange(writing!.at, writing!.at); } else if (active) summary.focus();
    const target = ed.selection && ed.selected.length === 1 ? selectionTarget(l, ed.selection) : null;
    addBox.hidden = !target;
    hint.hidden = !!target;
    if (target) addLabel.textContent = t('New wish for {what}', { what: about(target) });
    else hint.textContent = t('Select a room, a door, a window or a piece of furniture to add a wish for it.');
  }

  /** Asks Home Assistant, only while the section is on screen. `choose`: remember this list first. */
  async function refreshHa(choose?: string): Promise<void> {
    if (!served || !shown() || ed.alternative) return;
    const mine = ++haGeneration, of = house;
    let data: HaWishes | null = null;
    try {
      const r = await fetch(`api/ha/wishes?house=${encodeURIComponent(of)}`, choose === undefined ? { cache: 'no-store' }
        : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ house: of, list: choose }) });
      if (r.ok) data = await r.json();                       // no such route: the block stays away
      else if (choose !== undefined) say(t('The choice could not be saved.'), true);
    } catch { /* this server is not there: said by the wishes themselves */ }
    if (mine !== haGeneration || of !== house) return;
    ha = data;
    draw();
  }
  pick.onchange = () => void refreshHa(pick.value);

  /** Reads the file again: it may have been changed by the command line or the card. */
  async function refresh(): Promise<void> {
    const now = example(), mine = ++generation;
    if (now !== house) { house = now; state = null; ha = null; haGeneration++; undos.length = 0; replying.clear(); addText.value = ''; say(''); }
    served = !!house;
    if (!served || drawer.classList.contains('hidden')) return draw();
    void refreshHa();
    try {
      const data = await call();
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

  section.addEventListener('toggle', () => {
    try { localStorage.setItem(OPEN, section.open ? '1' : '0'); } catch { /* not kept */ }
    if (section.open) void refresh();
  });
  window.addEventListener('focus', () => { if (shown()) void refresh(); });
  let pending = 0;
  ed.on((what) => {
    if (example() !== house) { if (!section.hidden) void refresh(); return; }
    if (what === 'model') return;
    if (!shown() || pending) return;
    pending = requestAnimationFrame(() => { pending = 0; draw(); });
  });

  void fetchFeatures().then(async (r) => {
    if (!r.ok || (await r.json()).wishes !== true) return;
    section.hidden = false;
    section.open = remembered();
    const menu = document.getElementById('menu-wishes') as HTMLButtonElement | null;
    if (menu) {
      menu.hidden = false;
      menu.onclick = () => { showDrawer(); section.open = true; section.scrollIntoView({ block: 'nearest' }); summary.focus(); };
    }
    void refresh();
  }).catch(() => {});

  return { section, refresh, draw };
}
