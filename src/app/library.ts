// The Furniture tab (#19): search, category chips, recently placed, and a grid of picture cards from
// the catalogue. A card's picture comes from thumbs.ts (or the item's plan symbol when it has none).
// Click a card, then click in the view; or drag the card onto the view. Arrows move through the grid.

import { fetchFeatures } from './hosted.ts';
import { displayUnits, showLength } from '../core/display-units.ts';
import { CATALOGUE, LIBRARY_MODELS, placeable, searchCatalogue, searchLibraryModels, libraryPlacement, type LibraryModel } from './catalogue.ts';
import { canPickModel, pickModel } from './own-model-ui.ts';
import { thumbUrl } from './thumbs.ts';
import { GARDEN_THINGS, gardenThing, searchGarden } from './garden-things.ts';
import { KITCHEN_THINGS, searchKitchenThings } from './kitchen-things.ts';
import { byGroup, libraryGroup } from './library-groups.ts';
import { swedishComing } from './lang/pack.ts';
import { modelName, modelWords } from './model-names.ts';
import { icon } from './icons.ts';
import { t } from './i18n.ts';
import type { LibraryEntry } from '../agent/task-protocol.ts';
import { HOUSE_MODEL, type ModelSpec } from '../core/model-spec.ts';
import { parseModelSpec } from '../core/model-spec-parse.ts';
import { taskProviders } from './ai-task.ts';
import { openFurnitureAI } from './ai-furniture.ts';
import { withPieceEdit } from './piece-open.ts';
import { modelPicture } from './model-view.ts';
import { categoryName, hasLibrary, loadMyModels, myModels, onMyModels } from './my-models.ts';
import { addRecent, availableRecent, parseRecent, recentKey, type Recent } from './recent-furniture.ts';
import { isPinned, parsePinned, pinnedRows, pinOf, togglePin, type Pin } from './pinned-furniture.ts';

export type PlaceItem = (type: string, extra?: Record<string, unknown>, piece?: { id: string; spec: ModelSpec }) => void;
let canCreate = false;
let refreshTab = () => {};
/** An AI that can make furniture is connected (#418). */
export const canCreateFurniture = (): boolean => canCreate;
/** Ask once what this server offers: the person's own pieces, and an AI to make them (#418). */
export function startMyFurniture(): void {
  onMyModels(() => refreshTab());
  void fetchFeatures().then(r => r.ok ? r.json() : null).then(async f => {
    if (f?.library !== true) return;
    await loadMyModels();
    canCreate = (await taskProviders()).length > 0;
    refreshTab();
  }).catch(e => console.warn('Your furniture could not be read', e));
}

export const DRAG_TYPE = 'application/x-home-studio-furniture';
type Entry = (typeof CATALOGUE)[number] | (typeof GARDEN_THINGS)[number] | (typeof KITCHEN_THINGS)[number];

const RECENT_KEY = 'home-studio:recent-furniture';
let query = '';
let category = 'All';
let replacesNow = false;
/** The Furniture tab opens on its Outdoors group (the command box, #853). */
export function showGarden(): void { category = 'Outdoors'; query = ''; }

const PINNED_KEY = 'home-studio:pinned-furniture';

// The lists this browser keeps. No storage (private mode) or a broken value reads as empty.
function stored<T>(key: string, parse: (text: string | null) => T): T {
  try { return parse(localStorage.getItem(key)); } catch { return parse(null); }
}
function store(key: string, value: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ }
}
const recent = (): Recent[] => stored(RECENT_KEY, parseRecent);
const pinned = (): Pin[] => stored(PINNED_KEY, parsePinned);

/** Remember a finished placement for the "Recently placed" row (#341): the type, its model and size, or the own piece. */
export function rememberPlaced(type: string, extra?: Record<string, unknown>, piece?: string): void {
  store(RECENT_KEY, addRecent(recent(), type, extra, piece));
}

const m = (n: number) => String(Math.round(n * 100) / 100);
/** Sizes side by side, the unit once in metres. */
const sizes = (v: number[]) => (displayUnits() === 'm' ? v.map(m).join(' × ') + ' m' : v.map((x) => showLength(x)).join(' × '));
const sizeText = (e: Entry) => sizes(e.size.slice(0, 2));

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const x = document.createElement(tag);
  if (cls) x.className = cls;
  if (text) x.textContent = text;
  return x;
}

function picture(e: Entry, cls: string): HTMLElement {
  const url = thumbUrl(e.type);
  if (!url) return el('div', cls + ' noimg', t('no picture'));
  const img = el('img', cls);
  img.src = url;
  img.alt = '';
  img.loading = 'lazy';
  img.draggable = false;
  img.onerror = () => img.replaceWith(el('div', cls + ' noimg', t('no picture')));
  return img;
}

// --- the hover preview: a large picture and the sizes, beside the panel ----------------------------
let preview: HTMLElement | null = null;
let previewTimer: ReturnType<typeof setTimeout> | undefined;

function hidePreview(): void {
  clearTimeout(previewTimer);
  preview?.remove();
  preview = null;
}

function showPreview(card: HTMLElement, e: Entry): void {
  hidePreview();
  const box = el('div', 'lib-preview');
  box.id = 'lib-preview';
  box.setAttribute('role', 'tooltip');
  const dl = el('dl');
  const row = (k: string, v: string) => dl.append(el('dt', '', k), el('dd', '', v));
  row(t('Size'), sizes(e.size));
  row(t('Category'), t(e.category));
  row(t('Model'), e.kit ? t('Kit (simple shape)') : t('Built-in model'));
  box.append(picture(e, 'big'), el('h4', '', t(e.name)), dl, el('p', 'muted', replacesNow ? t('Click to put it where the selected piece stands.') : t('Click, then click in the view to place it. Or drag it onto the view.')));
  document.body.append(box);
  const r = card.getBoundingClientRect(), panel = card.closest('#panel')?.getBoundingClientRect() ?? r;
  const h = box.offsetHeight;
  box.style.left = Math.max(8, panel.left - box.offsetWidth - 8) + 'px';
  box.style.top = Math.max(8, Math.min(innerHeight - h - 8, r.top + r.height / 2 - h / 2)) + 'px';
  preview = box;
}

function card(e: Entry, place: (type: string) => void): HTMLButtonElement {
  const b = el('button', 'card');
  b.type = 'button';
  b.dataset.place = e.type;
  b.title = `${t(e.name)} · ${t(e.category)} · ${sizes(e.size)}`;
  b.append(picture(e, 'pic'), el('b', '', t(e.name)), el('small', '', sizeText(e)));
  b.onclick = () => { hidePreview(); place(e.type); };
  b.draggable = true;
  b.ondragstart = ev => {
    hidePreview();
    ev.dataTransfer?.setData(DRAG_TYPE, e.type);
    ev.dataTransfer?.setData('text/plain', e.type);
    if (ev.dataTransfer) ev.dataTransfer.effectAllowed = 'copy';
  };
  const later = () => { clearTimeout(previewTimer); previewTimer = setTimeout(() => { if (b.isConnected) showPreview(b, e); }, 300); };
  b.onmouseenter = later;
  b.onfocus = later;
  b.onmouseleave = hidePreview;
  b.onblur = hidePreview;
  return b;
}

const size = m;   // houseCard's own `m` is the model
function houseCard(m: ReturnType<typeof houseModels>[number], place: (type: string, extra?: Record<string, unknown>) => void, raw?: any): HTMLButtonElement {
  const own = m.model.startsWith(HOUSE_MODEL) ? parseModelSpec(raw?.models?.[m.model.slice(HOUSE_MODEL.length)]) : null;
  const e = CATALOGUE.find(c => c.type === m.type);
  const b = el('button', 'card');
  b.type = 'button';
  b.dataset.model = m.model;
  b.title = t('{name} · {model} · used {count}×', { name: m.name, model: m.model, count: m.count });
  const url = own?.ok ? modelPicture(own.spec) : thumbUrl('kenney:' + m.model);
  const img = el('img', 'pic');
  if (url) { img.src = url; img.alt = ''; img.loading = 'lazy'; img.draggable = false; }
  b.append(url ? img : e ? picture(e, 'pic') : el('div', 'pic noimg', t('model')), el('b', '', m.name), el('small', '', own?.ok ? sizes(own.spec.size.slice(0, 2)) : m.model.startsWith('lib:') ? t('Library model') : m.model.endsWith('.glb') ? t('Own model file') : t('Kit model')));
  b.onclick = () => place(m.type, { model: m.model, ...(m.size ? { size: m.size } : {}) });
  return b;
}

function libraryCard(lm: LibraryModel, place: (type: string, extra?: Record<string, unknown>) => void): HTMLButtonElement {
  const b = el('button', 'card');
  b.type = 'button';
  b.dataset.model = lm.model;
  const name = modelName(lm.model);
  b.title = `${name} · ${t(lm.category)} · ${sizes(lm.size)}`;
  const url = thumbUrl(lm.model);
  let pic: HTMLElement = el('div', 'pic noimg', t('no picture'));
  if (url) {
    const img = el('img', 'pic');
    img.src = url; img.alt = ''; img.loading = 'lazy'; img.draggable = false;
    img.onerror = () => img.replaceWith(el('div', 'pic noimg', t('no picture')));
    pic = img;
  }
  b.append(pic, el('b', '', name), el('small', '', sizes(lm.size.slice(0, 2))));
  b.onclick = () => { const p = libraryPlacement(lm); place(p.type, p.extra); };
  return b;
}

function myButton(e: LibraryEntry, place: PlaceItem): HTMLButtonElement {
  const b = el('button', 'card');
  b.type = 'button';
  b.title = `${e.spec.name} · ${sizes(e.spec.size)}`;
  const url = modelPicture(e.spec);
  let pic: HTMLElement = el('div', 'pic noimg', t('no picture'));
  if (url) { const img = el('img', 'pic'); img.src = url; img.alt = ''; img.draggable = false; pic = img; }
  b.append(pic, el('b', '', e.spec.name), el('small', '', sizes(e.spec.size.slice(0, 2))));
  b.onclick = () => place('box', undefined, { id: e.id, spec: e.spec });
  return b;
}

/** The star that pins a card's thing to the top of the tab (#342). */
function star(e: Recent, name: string, changed: (key: string, from: HTMLElement) => void): HTMLButtonElement {
  const pin = pinOf(e, LIBRARY_MODELS), on = isPinned(pinned(), pin);
  const b = el('button', 'star', on ? '★' : '☆');
  b.type = 'button';
  b.dataset.pin = recentKey(pin);
  b.title = on ? t('Unpin') : t('Pin to the top');
  b.setAttribute('aria-label', t('Pin {name}', { name }));
  b.setAttribute('aria-pressed', String(on));
  b.onclick = () => { hidePreview(); store(PINNED_KEY, togglePin(pinned(), pin, name)); changed(recentKey(pin), b); };
  return b;
}

/** What a card places, for its star. */
const houseEntry = (m: ReturnType<typeof houseModels>[number]): Recent => ({ type: m.type, model: m.model, ...(m.size ? { size: m.size } : {}) });
const libraryEntry = (lm: LibraryModel): Recent => { const p = libraryPlacement(lm); return { type: p.type, ...(p.extra as { model: string; size: number[] }) }; };

/** A pinned thing whose model is gone: greyed, not placeable, until the person removes it or it comes back. */
function missingCard(p: Pin, removed: () => void): HTMLElement {
  const name = p.name ?? (p.model ? modelName(p.model) : p.type);
  const box = el('div', 'card missing');
  box.dataset.missing = recentKey(p);
  box.title = t('{name} is not in the library or this house now', { name });
  const remove = el('button', 'remove', t('Remove'));
  remove.type = 'button';
  remove.setAttribute('aria-label', t('Remove {name} from pinned', { name }));
  remove.onclick = () => { store(PINNED_KEY, togglePin(pinned(), p, name)); removed(); };
  box.append(el('div', 'pic noimg', t('Missing')), el('b', '', name), remove);
  return box;
}

/** One of the person's own pieces: click places it, the pencil changes or deletes it. */
function myCard(e: LibraryEntry, place: PlaceItem): HTMLElement {
  const wrap = el('div', 'my-card card-wrap'), b = myButton(e, place), edit = el('button', 'my-edit');
  b.dataset.mine = e.id;
  edit.type = 'button';
  edit.append(icon('pencil'));
  edit.title = t('Change or delete');
  edit.setAttribute('aria-label', t('Change or delete {name}', { name: e.spec.name }));
  edit.onclick = () => void openFurnitureAI(k => { if (k.place) place('box', undefined, k.entry); }, e);
  wrap.append(b, edit);
  return wrap;
}

/** A "Recently placed" or "Pinned" card: the picture and name of where it comes from; a click places the same model and size. */
function recentCard(r: ReturnType<typeof availableRecent<LibraryModel, ReturnType<typeof houseModels>[number], LibraryEntry>>[number], place: PlaceItem, raw?: any): HTMLButtonElement {
  const { entry } = r;
  const again = () => place(entry.type, entry.model ? { model: entry.model, ...(entry.size ? { size: entry.size } : {}) } : undefined);
  let b: HTMLButtonElement;
  if (r.kind === 'mine') b = myButton(r.piece, place);
  else if (r.kind === 'type') b = card(placeable(entry.type)!, place);
  else {
    if (r.kind === 'library') b = libraryCard(r.model, entry.size ? again : place);
    else {
      const spec = entry.model!.startsWith(HOUSE_MODEL) ? raw?.models?.[entry.model!.slice(HOUSE_MODEL.length)] : null;
      const m = (r.kind === 'house' ? r.used : undefined) ?? { type: entry.type, model: entry.model!, count: 0,
        name: typeof spec?.name === 'string' && spec.name ? spec.name : modelName(entry.model!) };
      b = houseCard(m, again, raw);
    }
    if (r.kind !== 'library' || entry.size) b.onclick = again;   // a Library model without a size keeps its own
    // the size it was placed at, which need not be the model's own
    if (entry.size) b.querySelector('small')!.textContent = sizes(entry.size.slice(0, 2));
  }
  b.dataset.recent = recentKey(entry);
  return b;
}

const sources = (raw?: any, garden = false) => ({
  types: new Set([...CATALOGUE, ...KITCHEN_THINGS, ...(garden ? GARDEN_THINGS : [])].map(c => c.type)), library: LIBRARY_MODELS, models: raw?.models ?? {}, used: houseModels(raw),
  mine: hasLibrary() ? myModels() : [], kit: (model: string) => !!thumbUrl('kenney:' + model),
});

/** The Furniture tab's content. `replaces`: a click puts the piece where the selected one stands (#724).
 *  `site`: the whole plot is shown, so the garden things are offered, and Outdoors comes first (#853). */
export function furnitureLibrary(place: PlaceItem, raw?: any, replaces = false, site = false): HTMLElement {
  hidePreview();
  const garden = site && !replaces;
  replacesNow = replaces;
  const root = el('section', 'catalogue library');
  const searchBox = el('div', 'search');
  const search = el('input');
  search.type = 'search';
  search.placeholder = t('Search furniture, e.g. sofa, 2 m, kitchen');
  search.setAttribute('aria-label', t('Search furniture'));
  search.value = query;
  searchBox.append(icon('search'), search);
  const chips = el('div', 'chips');
  chips.setAttribute('role', 'group');
  chips.setAttribute('aria-label', t('Categories'));
  const results = el('div', 'lib-results');
  const cats = ['All', ...new Set([...(garden ? ['Outdoors'] : []), ...CATALOGUE.map(c => c.category), ...byGroup(LIBRARY_MODELS).map(([g]) => g)]), ...(LIBRARY_MODELS.length ? ['Library'] : [])];
  if (!cats.includes(category)) category = 'All';
  const create = el('button', 'ai-create');
  create.type = 'button';
  create.append(icon('sparkle'), el('span', '', t('Create with AI')));
  create.onclick = () => void openFurnitureAI(k => { if (k.place) place('box', undefined, k.entry); });
  const drawChips = () => {
    chips.replaceChildren();
    for (const c of cats) {
      const b = el('button', c === category ? 'on' : '', t(c));
      b.type = 'button';
      b.setAttribute('aria-pressed', String(c === category));
      b.onclick = () => { category = c; drawChips(); update(); };
      chips.append(b);
    }
  };
  // Redraw after a star or "Remove", keeping the keyboard on the same thing.
  const starred = (key: string, from: HTMLElement) => {
    const had = document.activeElement === from, inPinned = !!from.closest('.pinned-grid');
    update();
    if (!had) return;
    const same = [...results.querySelectorAll<HTMLElement>('[data-pin]')].filter(x => x.dataset.pin === key);
    const next = same.find(x => !!x.closest('.pinned-grid') === inPinned) ?? (inPinned ? results.querySelector<HTMLElement>('.pinned-grid [data-pin]') : null) ?? same[0];
    next?.focus();
  };
  const wrap = (b: HTMLButtonElement, e: Recent, name = b.querySelector('b')!.textContent!) => {
    const w = el('div', 'card-wrap');
    w.append(b, star(e, name, starred));
    return w;
  };
  const grid = (items: Entry[]) => {
    const g = el('div', 'grid');
    for (const e of items) g.append(wrap(card(e, place), { type: e.type }));
    return g;
  };
  const head = (title: string, right = '') => {
    const x = el('div', 'lib-h');
    x.append(el('h4', '', title));
    if (right) x.append(el('small', 'muted', right));
    return x;
  };
  const update = () => {
    hidePreview();
    query = search.value;
    results.replaceChildren();
    // things are found by their Swedish names too, once those are here (#910)
    const waits = !!query.trim() && swedishComing(results, () => { if (results.isConnected) update(); });
    const found: Entry[] = [...(garden ? searchGarden(query, t) : []), ...searchCatalogue(query), ...searchKitchenThings(query, t)].filter(e => category === 'All' || e.category === category);
    const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const own = category !== 'All' ? [] : houseModels(raw).filter(m => words.every(w => `${m.name} ${m.type} ${modelWords(m.model)}`.toLowerCase().includes(w)));
    const ownGrid = () => {
      const g = el('div', 'grid');
      for (const m of own) g.append(withPieceEdit(wrap(houseCard(m, place, raw), houseEntry(m)), m));
      return g;
    };
    const libFound = searchLibraryModels(query).filter(m => category === 'All' || category === 'Library' || libraryGroup(m) === category);
    const libGrid = () => {
      // group by group (#937): under one chip, or for a few hits, without the small heads
      const all = document.createDocumentFragment(), groups = byGroup(libFound), heads = groups.length > 1 && libFound.length > 12;
      for (const [name, models] of heads ? groups : [['', groups.flatMap(([, l]) => l)] as const]) {
        if (name) all.append(el('p', 'muted lib-group', t(name)));
        const g = el('div', 'grid');
        for (const lm of models) g.append(wrap(libraryCard(lm, place), libraryEntry(lm)));
        all.append(g);
      }
      return all;
    };
    create.hidden = !canCreate;
    const mine = category !== 'All' || !hasLibrary() ? [] : myModels().filter(e => words.every(w => `${e.spec.name} ${e.spec.category} ${categoryName(e.spec.category)}`.toLowerCase().includes(w)));
    // Pinned comes first of all, when nothing is searched or filtered.
    const pins = query.trim() || category !== 'All' ? [] : pinnedRows(pinned(), sources(raw, garden)).filter(r => garden || !!r.entry.model || !gardenThing(r.entry.type));
    if (pins.length) {
      const g = el('div', 'grid pinned-grid');
      for (const r of pins) {
        if (r.kind === 'missing') g.append(missingCard(r.entry, () => { update(); (results.querySelector<HTMLElement>('.pinned-grid button') ?? search).focus(); }));
        else g.append(wrap(recentCard(r, place, raw), r.entry));
      }
      for (const b of g.querySelectorAll<HTMLElement>('[data-recent]')) { b.dataset.pinned = b.dataset.recent; delete b.dataset.recent; }
      results.append(head(t('Pinned')), g);
    }
    if (mine.length) {
      const g = el('div', 'grid');
      for (const e of mine) {
        const c = myCard(e, place);
        c.append(star({ type: 'box', piece: e.id }, e.spec.name, starred));
        g.append(c);
      }
      results.append(head(t('My furniture · {n}', { n: mine.length })), g);
    }
    if (!site && !found.length && category === 'All' && query.trim() && searchGarden(query, t).length) results.append(el('p', 'muted garden-elsewhere', t('Trees and garden things are placed at Whole plot.')));
    if (!found.length && !own.length && !libFound.length && !mine.length && !pins.length) { if (!results.childElementCount) results.append(el('p', 'muted', waits ? t('Searching…') : t('No matching items'))); return; }
    if (own.length) results.append(head(t('This house · {n}', { n: own.length }), t('own models')), ownGrid());
    if (query.trim() || category !== 'All') {
      if (found.length) results.append(grid(found));
      if (libFound.length) results.append(head(t('Library · {n}', { n: libFound.length }), t('real sizes')), libGrid());
      return;
    }
    const last = availableRecent(recent(), sources(raw, garden));
    if (last.length) {
      const g = el('div', 'grid');
      for (const r of last) g.append(wrap(recentCard(r, place, raw), r.entry));
      results.append(head(t('Recently placed')), g);
    }
    let first = true;
    for (const c of cats.slice(1)) {
      const items = found.filter(e => e.category === c);
      if (!items.length) continue;
      results.append(head(`${t(c)} · ${items.length}`, first ? t('W × D') : ''), grid(items));
      first = false;
    }
    if (libFound.length) results.append(head(t('Library · {n}', { n: libFound.length }), t('real sizes')), libGrid());
  };
  search.oninput = update;
  search.onkeydown = e => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); results.querySelector<HTMLButtonElement>('button.card')?.click(); }
    if (e.key === 'ArrowDown') { e.preventDefault(); results.querySelector<HTMLButtonElement>('button.card')?.focus(); }
  };
  // Arrows move through the cards (three to a row); they never reach the camera keys.
  results.addEventListener('keydown', e => {
    const cards = [...results.querySelectorAll<HTMLButtonElement>('button.card')];
    const at = document.activeElement?.closest('.card-wrap')?.querySelector('button.card') ?? document.activeElement;   // from a star too
    const i = cards.indexOf(at as HTMLButtonElement);
    if (i < 0) return;
    const by = ({ ArrowRight: 1, ArrowLeft: -1, ArrowDown: 3, ArrowUp: -3 } as Record<string, number>)[e.key];
    if (!by) return;
    e.preventDefault();
    e.stopPropagation();
    if (i + by < 0 && e.key === 'ArrowUp') return search.focus();
    cards[Math.max(0, Math.min(cards.length - 1, i + by))]?.focus();
  });
  drawChips();
  update();
  refreshTab = () => { if (root.isConnected) update(); };
  const file = el('button', 'own-model');
  file.type = 'button';
  file.append(icon('file'), el('span', '', t('Model file (.glb, .3mf, .stl)…')));
  file.title = t('Place a 3D model of your own. You can also drop the file on the drawing.');
  file.onclick = pickModel;
  root.append(searchBox, create, ...(canPickModel() ? [file] : []), chips, results);
  return root;
}

/** The house's own furniture models (a `model:` on its items: lib:, a kit name or a .glb), one entry each, for "This house". */
export function houseModels(raw: any): { type: string; model: string; size?: number[]; name: string; count: number }[] {
  const seen = new Map<string, { type: string; model: string; size?: number[]; name: string; count: number }>();
  for (const f of raw?.floors ?? []) for (const it of f?.furniture ?? []) {
    if (!it || typeof it.model !== 'string' || !it.model || typeof it.type !== 'string') continue;
    const k = it.type + '|' + it.model;
    const hit = seen.get(k);
    if (hit) { hit.count++; continue; }
    const own = it.model.startsWith(HOUSE_MODEL) ? raw.models?.[it.model.slice(HOUSE_MODEL.length)]?.name : null;
    const name = typeof own === 'string' && own ? own[0].toUpperCase() + own.slice(1) : modelName(it.model);
    seen.set(k, { type: it.type, model: it.model, size: Array.isArray(it.size) ? it.size : undefined, name, count: 1 });
  }
  return [...seen.values()];
}
