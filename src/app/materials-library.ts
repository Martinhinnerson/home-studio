// The Materials tab (#50): a picture grid of the builder's materials and the house's own, with search and
// categories. A card's picture is a swatch drawn by the same code as the views (patterns.ts). Choosing one
// arms the Paint tool. "New material…" writes the house file's `materials:` section. Stars, "Used in this house",
// the where-used page and Replace (#449) come from the catalogue (core) and material-uses.ts.

import { LIBRARY, type MaterialSpec, type PaintRef } from '../geom/materials.ts';
import { aiReady } from './ai-task.ts';
import { openMaterialAI } from './ai-material.ts';
import { favourites, catalogue, colourDistance, kindOf, type CatalogueEntry } from '../core/material-catalogue.ts';
import { swatchSvg } from '../core/material-swatch.ts';
import { materialPlaces, placeList, replaceDialog, selectionAt } from './material-uses.ts';
import { PATTERN_DEFS, patternCanvas, patternDef, patternFor } from './patterns.ts';
import type { Doc } from './edits.ts';
import type { Editor, Selection } from './editor.ts';
import { swedishComing } from './lang/pack.ts';
import { hasWord, searchMenu, type Field, type MenuItem, type Refusal } from './controls.ts';
import { icon } from './icons.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { MATERIAL_COVERS, materialUses } from '../core/ops/material.ts';
import type { HouseDocument } from '../core/document.ts';
import { bothNames, builtInName, patternName, searchWords } from './material-names.ts';
import { msg, t, tn } from './i18n.ts';

export const MATERIAL_CATEGORIES = ['floor', 'wall', 'façade', 'roof', 'outdoor'] as const;
export type MaterialCategory = (typeof MATERIAL_CATEGORIES)[number];

export interface MaterialEntry {
  id: string; name: string; color: string;
  /** Missing on what only the house's use of it brings in (a plain colour, a furniture material). */
  category?: MaterialCategory;
  pattern?: string; scale?: number; paint?: PaintRef; source: 'library' | 'house' | 'colour';
  kind?: string; tags?: string[]; rough?: number; metal?: number; favourite?: boolean; used?: boolean;
}

// which library materials belong where (plain colours for furniture, plants and the like are left out)
const CATEGORY: Record<string, MaterialCategory> = {
  wood_floor: 'floor', herringbone: 'floor', floor_tiles: 'floor', stone_tiles: 'floor', carpet: 'floor', concrete: 'floor',
  wall: 'wall', wall_tiles: 'wall', panel_white: 'wall', ceiling: 'wall', trim: 'wall',
  brick: 'façade', render: 'façade', boards: 'façade', boards_black: 'façade', garage_panel: 'façade', plinth: 'façade', chimney: 'façade',
  roof_tiles: 'roof', roof_metal: 'roof', roof_seam: 'roof',
  decking: 'outdoor', decking_grey: 'outdoor', grass: 'outdoor', lawn: 'outdoor', slabs: 'outdoor', pavers: 'outdoor', gravel: 'outdoor',
  fence: 'outdoor', lattice: 'outdoor', asphalt: 'outdoor', stone: 'outdoor', timber: 'outdoor', soil: 'outdoor', bark_mulch: 'outdoor', ground: 'outdoor',
};

/** The house's own materials first, then the builder's library. */
export function materialEntries(custom: Record<string, MaterialSpec> = {}): MaterialEntry[] {
  const own: MaterialEntry[] = Object.entries(custom).map(([id, c]) => {
    const like = c.like ?? id, pattern = c.pattern ?? (patternDef(like) ? like : undefined);
    const name = c.name ?? (LIBRARY[like] && !c.color ? builtInName(like)! : id.replace(/_/g, ' ').replace(/^./, s => s.toUpperCase()));
    return {
      id, name, color: c.color ?? LIBRARY[like]?.[1] ?? '#cccccc', pattern, scale: c.scale, paint: c.paint, source: 'house' as const,
      category: (pattern && patternDef(pattern)?.category) || CATEGORY[like] || 'floor',
    };
  });
  const lib: MaterialEntry[] = Object.entries(LIBRARY).filter(([id]) => CATEGORY[id]).map(([id, e]) => ({
    id, name: builtInName(id)!, color: e[1], category: CATEGORY[id], pattern: patternDef(id) ? id : undefined, source: 'library' as const,
  }));
  return [...own, ...lib.filter(e => !custom[e.id])];
}

const KINDS: Record<string, string> = {
  paint: msg('paint|kind'), tile: msg('tile|kind'), wood: msg('wood|kind'), laminate: msg('laminate|kind'), stone: msg('stone|kind'),
  brick: msg('brick|kind'), concrete: msg('concrete|kind'), plaster: msg('plaster|kind'), metal: msg('metal|kind'), glass: msg('glass|kind'),
  fabric: msg('fabric|kind'), carpet: msg('carpet|kind'), roofing: msg('roofing|kind'), cladding: msg('cladding|kind'),
  ground: msg('ground|kind'), plant: msg('plant|kind'), colour: msg('colour|kind'),
};

/** The tab's list for a house: materialEntries with the catalogue's kind, tags, star and use, and after them whatever
 *  else the house uses or has starred (plain colours, furniture materials). */
export function houseEntries(raw: any): MaterialEntry[] {
  const known = new Map<string, CatalogueEntry>(catalogue(raw).map((c) => [c.id, c]));
  // walls without a material of their own show the builder's `wall`
  const plain = (raw?.floors ?? []).some((f: any) => (f.walls ?? []).some((w: any) => Array.isArray(w) || !w?.material));
  const extend = (e: MaterialEntry): MaterialEntry => {
    const c = known.get(e.id);
    return c ? { ...e, kind: c.kind, tags: c.tags, rough: c.rough, metal: c.metal, favourite: c.favourite, used: c.uses > 0 || (e.id === 'wall' && plain) } : e;
  };
  const listed = materialEntries(raw?.materials ?? {});
  const ids = new Set(listed.map((e) => e.id));
  const rest: MaterialEntry[] = [...known.values()].filter((c) => !ids.has(c.id) && (c.uses > 0 || c.favourite)).map((c) => ({
    id: c.id, name: c.source === 'colour' ? t('Colour {hex}', { hex: c.color }) : c.source === 'library' ? builtInName(c.id) ?? c.name : c.name, color: c.color, pattern: c.pattern, source: c.source,
  }));
  return [...listed, ...rest].map(extend);
}

/** Starred materials the house and the library no longer have (#342): shown as missing until removed. */
export function missingFavourites(raw: any): string[] {
  return favourites(raw).filter(id => !/^#[0-9a-f]{6}$/i.test(id) && !Object.hasOwn(LIBRARY, id) && !Object.hasOwn(raw?.materials ?? {}, id));
}

/** All words must appear (id, name in either language, kind, category, colour, paint maker and code, tags); a #rrggbb also finds
 *  materials of nearly that colour. */
export function searchMaterials(all: MaterialEntry[], query: string): MaterialEntry[] {
  const q = query.toLowerCase().trim();
  if (/^#[0-9a-f]{6}$/.test(q)) return all.filter(e => colourDistance(e.color, q) <= 0.08).sort((a, b) => colourDistance(a.color, q) - colourDistance(b.color, q));
  const words = q.split(/\s+/).filter(Boolean);
  return all.filter(e => {
    const kind = e.kind && KINDS[e.kind] ? `${e.kind} ${t(KINDS[e.kind]!)}` : '';
    const hay = `${e.id} ${e.name} ${e.pattern ?? ''} ${e.category ? `${e.category} ${t(e.category)}` : ''} ${kind} ${e.tags?.join(' ') ?? ''} ${e.color} ${e.paint ? `paint ${e.paint.vendor} ${e.paint.code} ${e.paint.name ?? ''} ${e.paint.ncs ?? ''}` : ''} ${searchWords(e.source === 'library' ? e.id : '', e.color, e.kind)}`.toLowerCase().replaceAll('_', ' ');
    return words.every(w => hasWord(hay, w));
  });
}

/** Every material a field can name (#356): the house's own first, then the whole library. */
export function materialItems(custom: Record<string, MaterialSpec> = {}): MenuItem[] {
  const own = materialEntries(custom).filter(e => e.source === 'house').map(e => ({ id: e.id, name: e.name, color: e.color, aka: [] as string[], keywords: searchWords('', e.color, kindOf(e.id, custom[e.id])) }));
  const lib = Object.entries(LIBRARY).filter(([id]) => !custom[id]).map(([id, e]) => ({ id, name: builtInName(id)!, color: e[1], aka: bothNames(id), keywords: searchWords(id, e[1], kindOf(id)) }));
  return [...own, ...lib].map(({ id, name, color, keywords, aka }) => ({ value: id, label: name, color, keywords, aka, ...(name === id ? {} : { hint: id }) }));
}

export interface MaterialFieldOptions { id: string; label: string; value: string; size?: number; placeholder?: string; commit: (value: string) => Refusal | void }

/** A material field: the searchable menu of every material, or a typed #rrggbb. Empty is committed as ''. */
export function materialField(ed: Editor, o: MaterialFieldOptions): Field {
  const field = searchMenu({
    ...o,
    named: true,
    coming: swedishComing,
    items: () => materialItems(ed.raw?.materials ?? {}),
    check: (typed) => (!typed || /^#[0-9a-f]{6}$/i.test(typed) ? '' : t('No material "{name}": pick one or type #rrggbb', { name: typed })),
  });
  field.input.dataset.copy = 'material';                 // copy and paste its value (#335)
  field.input.dataset.copyValue = o.value;
  field.input.dataset.copyShown = field.input.value;
  return field;
}

/** A new material from the dialog: a free id from its name, and the spec for `materials:`. */
export function newMaterial(f: { name: string; color: string; pattern: string; scale: number }, taken: string[]): { id: string; spec: MaterialSpec } {
  const base = f.name.trim().toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'material';
  let id = base, n = 2;
  while (taken.includes(id)) id = `${base}_${n++}`;
  const spec: MaterialSpec = { name: f.name.trim() || id, color: f.color.toLowerCase() };
  if (f.pattern) { spec.pattern = f.pattern; if (f.scale > 0 && f.scale !== 1) spec.scale = f.scale; }
  return { id, spec };
}

/** Write it to the house file through material.add (the section is made when there is none). */
export function addMaterial(doc: Doc, id: string, spec: MaterialSpec): void {
  applyCommands(doc as unknown as HouseDocument, [{ op: 'material.add', id, ...spec } as EditCommand]);
}

/** A free id for a copy of `id`: `<id>_copy`, `<id>_copy_2` … */
export function copyId(id: string, taken: string[]): string {
  let n = 1, out = `${id}_copy`;
  while (taken.includes(out)) out = `${id}_copy_${++n}`;
  return out;
}

// --- the picture grid ----------------------------------------------------------------------------------
function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const x = document.createElement(tag);
  if (cls) x.className = cls;
  if (text) x.textContent = text;
  return x;
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const swatches = new Map<string, string>();
/** A swatch picture (data URL): the pattern in the material's colour, or the plain colour. */
export function swatchUrl(e: Pick<MaterialEntry, 'color' | 'pattern'>): string {
  const k = `${e.pattern ?? ''}|${e.color}`;
  let url = swatches.get(k);
  if (!url) {
    const def = patternFor(e.pattern, e.color);
    const c = def ? patternCanvas(def, false, 160) : document.createElement('canvas');
    if (!def) { c.width = c.height = 8; const g = c.getContext('2d')!; g.fillStyle = e.color; g.fillRect(0, 0, 8, 8); }
    url = c.toDataURL('image/png');
    swatches.set(k, url);
  }
  return url;
}

/** A piece of the surface, 1 × 1 m, drawn at true scale: every card shows the same size, so tiles and boards compare. */
function trueSwatch(e: MaterialEntry, pxPerM: number, bar = false): string {
  const k = `true|${pxPerM}|${bar}|${e.pattern ?? ''}|${e.color}|${e.scale ?? 1}|${e.rough}|${e.metal}`;
  let url = swatches.get(k);
  if (!url) {
    const { svg } = swatchSvg({ color: e.color, pattern: patternFor(e.pattern, e.color) ?? undefined, scale: e.scale, rough: e.rough, metal: e.metal, pxPerM, bar });
    url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    swatches.set(k, url);
  }
  return url;
}

let query = '';
let category = 'All';
let usedOnly = false;
/** The material whose where-used page is open. */
let detail: string | null = null;
let hover: HTMLElement | null = null;
const hideHover = () => { hover?.remove(); hover = null; };

function card(e: MaterialEntry, armed: string, choose: (id: string) => void): HTMLButtonElement {
  const b = el('button', 'card' + (e.id === armed ? ' armed' : ''));
  b.type = 'button';
  b.dataset.material = e.id;
  b.setAttribute('aria-pressed', String(e.id === armed));
  const img = el('img', 'pic');
  img.src = trueSwatch(e, 160); img.alt = ''; img.draggable = false;
  b.append(img, el('b', '', e.name), el('small', '', e.paint ? `${e.paint.vendor} ${e.paint.code}` : e.pattern ? patternName(e.pattern) : t('Plain colour')));
  b.title = `${e.name} · ${e.paint ? `${e.paint.vendor} ${e.paint.code}` : e.pattern ? patternName(e.pattern) : t('plain')} · ${e.color}`;
  b.onclick = () => { hideHover(); choose(e.id); };
  const show = () => {
    hideHover();
    const box = el('div', 'lib-preview');
    box.setAttribute('role', 'tooltip');
    const big = el('img', 'big'); big.src = trueSwatch(e, 256, true); big.alt = '';
    const dl = el('dl');
    const row = (k: string, v: string) => dl.append(el('dt', '', k), el('dd', '', v));
    row(t('Pattern'), e.pattern ? patternName(e.pattern) : t('none'));
    row(t('Colour'), e.color);
    if (e.category) row(t('Category'), t(e.category));
    if (e.paint) {
      row(t('Paint|colour'), `${e.paint.vendor} ${e.paint.code}`);
      if (e.paint.name) row(t('Paint name'), e.paint.name);
      if (e.paint.ncs) row('NCS', e.paint.ncs);
    }
    if (e.scale) row(t('Scale'), '× ' + e.scale);
    box.append(big, el('h4', '', e.name), dl, el('p', 'muted', t('Click to paint with it, then click a wall, floor or item.')));
    document.body.append(box);
    const r = b.getBoundingClientRect(), panel = b.closest('#panel')?.getBoundingClientRect() ?? r, h = box.offsetHeight;
    box.style.left = Math.max(8, panel.left - box.offsetWidth - 8) + 'px';
    box.style.top = Math.max(8, Math.min(innerHeight - h - 8, r.top + r.height / 2 - h / 2)) + 'px';
    hover = box;
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const later = () => { clearTimeout(timer); timer = setTimeout(() => { if (b.isConnected) show(); }, 250); };
  b.onmouseenter = later; b.onfocus = later;
  b.onmouseleave = b.onblur = () => { clearTimeout(timer); hideHover(); };
  return b;
}

/** The star on a card or the where-used page: kept in the house file (material.favourite). */
function star(ed: Editor, e: MaterialEntry, changed: () => void): HTMLButtonElement {
  const b = el('button', 'star', e.favourite ? '★' : '☆');
  b.type = 'button';
  b.dataset.star = e.id;
  b.title = e.favourite ? t('Remove from favourites') : t('Add to favourites');
  b.setAttribute('aria-label', `${t('Favourite')} ${e.name}`);
  b.setAttribute('aria-pressed', String(!!e.favourite));
  b.onclick = () => { hideHover(); if (ed.edit(d => { applyCommands(d, [{ op: 'material.favourite', id: e.id, on: !e.favourite }]); })) changed(); };
  return b;
}

/** Where one material is used: each place selects it in the house; Replace puts another there. */
function usesPage(ed: Editor, e: MaterialEntry, arm: (id: string) => void, armed: () => string, show: (s: Selection) => void, changed: () => void): HTMLElement {
  const root = el('section', 'catalogue library materials material-uses');
  root.dataset.uses = e.id;
  const back = el('button', 'link back', t('← All materials'));
  back.type = 'button';
  back.onclick = () => { detail = null; changed(); };
  const head = el('div', 'uses-head');
  const img = el('img', 'pic');
  img.src = trueSwatch(e, 160); img.alt = '';
  const title = el('div');
  title.append(el('h4', '', e.name), el('small', 'muted', [e.kind && KINDS[e.kind] ? capital(t(KINDS[e.kind]!)) : '', e.paint ? `${e.paint.vendor} ${e.paint.code}` : '', e.color].filter(Boolean).join(' · ')));
  head.append(img, title, star(ed, e, changed));
  const { surfaces, others } = materialPlaces(ed.doc!, e.id);
  const paint = el('button', armed() === e.id ? 'on' : '', t('Paint with it'));
  paint.type = 'button';
  paint.onclick = () => arm(e.id);
  const replace = el('button', 'replace', t('Replace…'));
  replace.type = 'button';
  replace.disabled = !surfaces.length;
  replace.onclick = () => replaceDialog(ed, e.id, e.name, changed);
  const adds = el('div', 'add-row');
  adds.append(paint, replace);
  const n = surfaces.length + others.length;
  root.append(back, head, adds, el('p', 'muted count', n ? tn(n, 'Used in {n} place. Choose it to select it.', 'Used in {n} places. Choose one to select it.') : t('Not used in this house.')));
  const choose = (p: Parameters<typeof selectionAt>[1]) => {
    const s = selectionAt(ed, p);
    return s ? () => show(s) : null;
  };
  if (surfaces.length) root.append(placeList(surfaces, choose));
  if (others.length) {
    root.append(el('h4', 'also', t('Also used by (Replace leaves these)')), placeList(others, choose));
  }
  return root;
}

/** The Materials tab: `arm(id)` arms the Paint tool; `armed()` is the material it paints with; `show` selects a place. */
/** The next drawing of the Materials tab shows where `id` is used. */
export const showUses = (id: string): void => { detail = id; };

export function materialsLibrary(ed: Editor, arm: (id: string) => void, armed: () => string, changed: () => void, show: (s: Selection) => void): HTMLElement {
  hideHover();
  const all = houseEntries(ed.raw);
  const open = detail && all.find(e => e.id === detail);
  if (open) return usesPage(ed, open, arm, armed, show, changed);
  detail = null;
  const root = el('section', 'catalogue library materials');
  const searchBox = el('div', 'search');
  const search = el('input');
  search.type = 'search'; search.placeholder = t('Search materials, e.g. herringbone, brick, grey');
  search.setAttribute('aria-label', t('Search materials'));
  search.value = query;
  searchBox.append(icon('search'), search);
  const add = el('button', 'new-material', t('New material…'));
  add.type = 'button';
  add.onclick = () => materialDialog(ed, {}, changed);
  const withAI = el('button', 'new-material ai-material', t('New with AI…'));   // #419: only when an AI can be asked
  withAI.type = 'button';
  withAI.hidden = !aiReady();
  withAI.onclick = () => void openMaterialAI(ed, changed);
  const chips = el('div', 'chips');
  const fromPalette = el('button', 'from-palette', t('From palette…'));
  fromPalette.type = 'button';
  fromPalette.onclick = () => paletteDialog(ed, changed);
  chips.setAttribute('role', 'group'); chips.setAttribute('aria-label', t('Categories'));
  const results = el('div', 'lib-results');
  const cats = ['All', ...MATERIAL_CATEGORIES, 'paint'];
  const drawChips = () => {
    chips.replaceChildren();
    for (const c of cats) {
      const b = el('button', c === category ? 'on' : '', capital(t(c)));
      b.type = 'button'; b.setAttribute('aria-pressed', String(c === category)); b.dataset.category = c;
      b.onclick = () => { category = c; drawChips(); update(); };
      chips.append(b);
    }
    const used = el('button', usedOnly ? 'on' : '', t('Used in this house'));
    used.type = 'button'; used.setAttribute('aria-pressed', String(usedOnly)); used.dataset.filter = 'used';
    used.onclick = () => { usedOnly = !usedOnly; drawChips(); update(); };
    chips.append(used);
  };
  const grid = (items: MaterialEntry[]) => {
    const g = el('div', 'grid');
    for (const e of items) {
      const wrap = el('div', 'card-wrap');
      wrap.append(card(e, armed(), arm), star(ed, e, changed));
      if (e.used) {
        const b = el('button', 'uses', t('Where used'));
        b.type = 'button'; b.dataset.where = e.id; b.setAttribute('aria-label', `${t('Where used')} ${e.name}`);
        b.onclick = () => { hideHover(); detail = e.id; changed(); };
        wrap.append(b);
      }
      if (e.source === 'house') {
        wrap.dataset.own = e.id;
        const bar = el('div', 'mat-actions');
        const act = (label: string, key: string, fn: () => void) => {
          const b = el('button', '', label); b.type = 'button'; b.dataset.act = key; b.setAttribute('aria-label', `${label} ${e.name}`);
          b.onclick = fn; return b;
        };
        bar.append(act(t('Edit'), 'edit', () => materialDialog(ed, { id: e.id }, changed)),
          act(t('Copy'), 'copy', () => materialDialog(ed, { copyOf: e.id }, changed)),
          act(t('Delete'), 'delete', () => deleteDialog(ed, e.id, changed)));
        wrap.append(bar);
      }
      g.append(wrap);
    }
    return g;
  };
  const goneCard = (id: string) => {
    const box = el('div', 'card missing');
    box.dataset.missing = id;
    box.title = t('{name} is not in the library or this house now', { name: id });
    const remove = el('button', 'remove', t('Remove'));
    remove.type = 'button';
    remove.setAttribute('aria-label', t('Remove {name} from favourites', { name: id }));
    remove.onclick = () => { if (ed.edit(d => { applyCommands(d, [{ op: 'material.favourite', id, on: false }]); })) changed(); };
    box.append(el('div', 'pic noimg', t('Missing')), el('b', '', id), remove);
    return box;
  };
  const head = (t: string) => { const x = el('div', 'lib-h'); x.append(el('h4', '', t)); return x; };
  const section = (title: string, items: MaterialEntry[]) => { if (items.length) results.append(head(`${title} · ${items.length}`), grid(items)); };
  const update = () => {
    hideHover();
    query = search.value;
    results.replaceChildren();
    const waits = !!query.trim() && swedishComing(results, () => { if (results.isConnected) update(); });
    const found = searchMaterials(all, query).filter(e => (category === 'All' || (category === 'paint' ? !!e.paint : e.category === category))
      && (usedOnly ? e.used : e.category || e.favourite));
    const gone = !query.trim() && category === 'All' && !usedOnly ? missingFavourites(ed.raw) : [];
    if (!found.length && !gone.length) { results.append(el('p', 'muted', waits ? t('Searching…') : t('No matching materials'))); return; }
    const starredHere = found.filter(e => e.favourite);
    if (starredHere.length + gone.length) {
      const g = grid(starredHere);
      for (const id of gone) g.append(goneCard(id));
      results.append(head(`${t('Favourites')} · ${starredHere.length + gone.length}`), g);
    }
    const rest = found.filter(e => !e.favourite);
    if (usedOnly) return section(t('Used in this house'), rest);
    section(category === 'paint' ? t('Paint|colour') : t('This house'), rest.filter(e => e.source === 'house'));
    if (category === 'paint') return;   // the "This house" group above is the Paint list
    for (const c of MATERIAL_CATEGORIES) section(capital(t(c)), rest.filter(e => e.source === 'library' && e.category === c));
  };
  search.oninput = update;
  drawChips(); update();
  const adds = el('div', 'add-row');
  adds.append(add, fromPalette, withAI);
  root.append(searchBox, adds, chips, el('p', 'muted scale-note', t('Each swatch shows 1 × 1 m.')), results);
  return root;
}

/** "From palette…": the reusable picker (#188) in a dialog; choosing a colour adds (or reuses) its house material. */
export async function paletteDialog(ed: Editor, done: () => void): Promise<void> {
  const it = await import('./palette-picker.ts').catch(() => null);
  if (!it) return ed.toast(t('This part could not be loaded. Reload the page.'));
  const dialog = el('dialog', 'sheet-dialog');
  dialog.id = 'palette-dialog';
  const form = el('form'); form.method = 'dialog';
  const picker = it.palettePicker(ed, { onPick: (id, colour) => { dialog.close(); done(); ed.toast(t('Added {n} ({id}) to This house', { n: colour.name ?? colour.code, id })); } });
  const actions = el('div', 'actions');
  const cancel = el('button', '', t('Cancel')); cancel.type = 'button'; cancel.onclick = () => dialog.close();
  actions.append(cancel);
  form.append(picker.el, actions);
  dialog.append(form);
  dialog.onkeydown = e => e.stopPropagation();
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}

// --- New / edit / copy material… ---------------------------------------------------------------------
const NUM = ['rough', 'metal', 'alpha'] as const;

/** A sphere-ish preview: the colour with a highlight that is tight when smooth, dull when rough, dark when metal. */
export function sheen(color: string, rough: number, metal: number, alpha: number): string {
  const hi = Math.round(70 - rough * 55), glow = Math.round((1 - rough) * 70 * (1 - metal * 0.4));
  return `radial-gradient(circle at 32% 28%, rgba(255,255,255,${glow / 100}) 0, rgba(255,255,255,0) ${hi}%), radial-gradient(circle at 50% 50%, ${color} ${Math.round(55 - metal * 25)}%, #000000${Math.round(30 + metal * 120).toString(16).padStart(2, '0')} 130%)`
    + (alpha < 1 ? `, repeating-conic-gradient(#ddd 0 25%, #fff 0 50%) 0 0 / 12px 12px` : '');
}

/** The dialog for one house material: new, `id` (edit) or `copyOf` (a copy of it). Saving is one undo step. */
export function materialDialog(ed: Editor, o: { id?: string; copyOf?: string }, done: () => void): void {
  const src = o.id ?? o.copyOf;
  const cur: MaterialSpec = src ? { ...(ed.raw?.materials?.[src] ?? {}) } : {};
  const dialog = el('dialog', 'sheet-dialog');
  dialog.id = 'new-material';
  const patterns = Object.values(PATTERN_DEFS);
  const title = o.id ? t('Edit material') : o.copyOf ? t('Copy material') : t('New material');
  const own = Object.keys(ed.raw?.materials ?? {}).filter(k => k !== o.id);
  dialog.innerHTML = `<form method="dialog"><h3>${title}</h3>
    <label>${t('Name')} <input name="name" required placeholder="${t('Red brick')}" value=""></label>
    <label>${t('Base colour')} <input name="color" type="color" value="#b0634c"></label>
    <label>${t('Pattern')} <select name="pattern"><option value="">${t('None (plain colour)')}</option>${patterns.map(p => `<option value="${p.id}">${patternName(p.id)}</option>`).join('')}</select></label>
    <label>${t('Scale')} <input name="scale" type="number" min="0.1" max="10" step="0.1" value="1"></label>
    <label>${t('Roughness')} <input name="rough" type="range" min="0" max="1" step="0.05" value="0.8"><output></output></label>
    <label>${t('Metalness')} <input name="metal" type="range" min="0" max="1" step="0.05" value="0"><output></output></label>
    <label>${t('Opacity')} <input name="alpha" type="range" min="0.05" max="1" step="0.05" value="1"><output></output></label>
    <label>${t('Weathers like')} <select name="cover"><option value="">${t('Automatic')}</option>${MATERIAL_COVERS.map(c => `<option value="${c}">${t(c)}</option>`).join('')}</select></label>
    ${own.length ? `<label>${t('Based on')} <select name="like"><option value="">${t('Nothing')}</option></select></label>` : ''}
    <div class="preview"><img alt="${t('preview')}" width="96" height="96"><span class="ball" aria-hidden="true"></span></div>
    <p role="alert"></p>
    <div class="actions"><button type="button" data-cancel>${t('Cancel')}</button><button type="submit" class="primary">${o.id ? t('Save') : t('Add to This house')}</button></div></form>`;
  const q = <T extends HTMLElement>(s: string) => dialog.querySelector<T>(s)!;
  const form = q<HTMLFormElement>('form'), preview = q<HTMLImageElement>('.preview img'), ball = q('.ball'), alert = q('[role=alert]');
  const field = (n: string) => form.elements.namedItem(n) as HTMLInputElement | HTMLSelectElement | null;
  (field('like') as HTMLSelectElement | null)?.append(...own.map(k => new Option(k, k)));      // ids are the house file's own text: never markup (#564)
  const put = (n: string, v: unknown) => { const f = field(n); if (f && v !== undefined) f.value = String(v); };
  put('name', o.copyOf ? `${cur.name ?? src} copy` : cur.name ?? (o.id ? o.id : undefined));
  put('color', cur.color); put('pattern', cur.pattern); put('scale', cur.scale); put('rough', cur.rough);
  put('metal', cur.metal); put('alpha', cur.alpha); put('cover', cur.cover); put('like', cur.like);
  const values = () => {
    const f = new FormData(form);
    return { name: String(f.get('name') ?? ''), color: String(f.get('color')), pattern: String(f.get('pattern') ?? ''), scale: Number(f.get('scale')) || 1,
      rough: Number(f.get('rough')), metal: Number(f.get('metal')), alpha: Number(f.get('alpha')), cover: String(f.get('cover') ?? ''), like: String(f.get('like') ?? '') };
  };
  const refresh = () => {
    const v = values();
    preview.src = swatchUrl({ color: v.color, pattern: v.pattern || undefined });
    preview.style.opacity = String(v.alpha);
    ball.style.background = sheen(v.color, v.rough, v.metal, v.alpha);
    for (const n of NUM) { const out = field(n)?.nextElementSibling; if (out) out.textContent = String(v[n]); }
  };
  form.oninput = refresh; refresh();
  q('[data-cancel]').onclick = () => dialog.close();
  form.onsubmit = ev => {
    ev.preventDefault();
    const v = values();
    if (!v.name.trim()) { alert.textContent = t('Give the material a name.'); return; }
    // only what differs from the defaults is written
    const extra: Record<string, unknown> = {};
    if (v.rough !== 0.8 || cur.rough !== undefined) extra.rough = v.rough;
    if (v.metal !== 0 || cur.metal !== undefined) extra.metal = v.metal;
    if (v.alpha !== 1 || cur.alpha !== undefined) extra.alpha = v.alpha;
    const scale = v.pattern && v.scale !== 1 ? v.scale : (v.pattern && cur.scale !== undefined ? v.scale : null);
    let ok: boolean;
    if (o.id) {
      const fields: Record<string, unknown> = { name: v.name.trim(), color: v.color, ...extra, pattern: v.pattern || null, scale, cover: v.cover || null, like: v.like || null };
      if (!own.length) delete fields.like;
      ok = ed.edit(d => { applyCommands(d, [{ op: 'material.set', id: o.id!, ...fields } as EditCommand]); });
      if (ok) { done(); ed.toast(t('Saved material {id}', { id: o.id })); dialog.close(); return; }
    } else {
      const taken = [...Object.keys(ed.raw?.materials ?? {}), ...Object.keys(LIBRARY)];
      const { id, spec } = o.copyOf ? { id: copyId(o.copyOf, taken), spec: {} as MaterialSpec } : newMaterial(v, taken);
      Object.assign(spec, { name: v.name.trim(), color: v.color.toLowerCase(), ...extra });
      if (v.pattern) { spec.pattern = v.pattern; if (scale) spec.scale = scale; }
      if (v.cover) spec.cover = v.cover;
      if (v.like) spec.like = v.like;
      ok = ed.edit(d => { applyCommands(d, [{ op: 'material.add', id, ...spec } as EditCommand]); });
      if (ok) { dialog.close(); done(); ed.toast(t('Added material {id} to This house', { id })); return; }
    }
    alert.textContent = t('The material could not be saved.');
  };
  dialog.onkeydown = e => e.stopPropagation();
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
  q<HTMLInputElement>('[name=name]').focus();
}

/** Kept for callers of the old name. */
export const newMaterialDialog = (ed: Editor, done: () => void) => materialDialog(ed, {}, done);

/** Delete one: straight away when unused, otherwise a dialog that asks what takes its place. */
export function deleteDialog(ed: Editor, id: string, done: () => void): void {
  const uses = materialUses(ed.raw, id).length;
  if (!uses) {
    if (ed.edit(d => { applyCommands(d, [{ op: 'material.delete', id }]); })) { done(); ed.toast(t('Deleted material {id}', { id })); }
    return;
  }
  const dialog = el('dialog', 'sheet-dialog');
  dialog.id = 'delete-material';
  const options = [...Object.keys(ed.raw?.materials ?? {}).filter(k => k !== id), ...Object.keys(LIBRARY)];
  const custom = ed.raw?.materials ?? {}, nameOf = (k: string) => (Object.hasOwn(custom, k) ? custom[k]?.name ?? k : builtInName(k) ?? k);
  dialog.innerHTML = `<form method="dialog"><h3></h3>
    <p>${tn(uses, '{n} place uses it. Choose what takes its place.', '{n} places use it. Choose what takes its place.')}</p>
    <label>${t('Replace with')} <select name="with"></select></label>
    <p role="alert"></p>
    <div class="actions"><button type="button" data-cancel>${t('Cancel')}</button><button type="submit" class="primary">${t('Replace and delete')}</button></div></form>`;
  const form = dialog.querySelector('form')!;
  dialog.querySelector('h3')!.textContent = t('Delete {id}?', { id });                          // ids as text, never markup (#564)
  dialog.querySelector('select')!.append(...[...new Set(options)].map(k => new Option(nameOf(k), k)));
  dialog.querySelector<HTMLElement>('[data-cancel]')!.onclick = () => dialog.close();
  form.onsubmit = ev => {
    ev.preventDefault();
    const w = (form.elements.namedItem('with') as HTMLSelectElement).value;
    if (ed.edit(d => { applyCommands(d, [{ op: 'material.delete', id, replace_with: w }]); })) { dialog.close(); done(); ed.toast(tn(uses, 'Deleted {id}; {n} use now {w}', 'Deleted {id}; {n} uses now {w}', { id, w: nameOf(w) })); }
    else dialog.querySelector('[role=alert]')!.textContent = t('It could not be deleted.');
  };
  dialog.onkeydown = e => e.stopPropagation();
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}
