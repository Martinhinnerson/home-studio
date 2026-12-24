// The Materials tab (#50): a picture grid of the builder's materials and the house's own, with search and
// categories. A card's picture is a swatch drawn by the same code as the views (patterns.ts). Choosing one
// arms the Paint tool. "New material…" writes the house file's `materials:` section.

import { LIBRARY, type MaterialSpec, type PaintRef } from '../geom/materials.ts';
import { palettePicker } from './palette-picker.ts';
import { PATTERN_DEFS, patternCanvas, patternDef, patternFor } from './patterns.ts';
import type { Doc } from './edits.ts';
import type { Editor } from './editor.ts';
import { searchMenu, type Field, type MenuItem, type Refusal } from './controls.ts';
import { icon } from './icons.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { MATERIAL_COVERS, materialUses } from '../core/ops/material.ts';
import type { HouseDocument } from '../core/document.ts';
import { t, tn } from './i18n.ts';

export const MATERIAL_CATEGORIES = ['floor', 'wall', 'façade', 'roof', 'outdoor'] as const;
export type MaterialCategory = (typeof MATERIAL_CATEGORIES)[number];

export interface MaterialEntry {
  id: string; name: string; color: string; category: MaterialCategory;
  pattern?: string; scale?: number; paint?: PaintRef; source: 'library' | 'house';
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
    const name = c.name ?? (LIBRARY[like] && !c.color ? LIBRARY[like][0] : id.replace(/_/g, ' ').replace(/^./, s => s.toUpperCase()));
    return {
      id, name, color: c.color ?? LIBRARY[like]?.[1] ?? '#cccccc', pattern, scale: c.scale, paint: c.paint, source: 'house' as const,
      category: (pattern && patternDef(pattern)?.category) || CATEGORY[like] || 'floor',
    };
  });
  const lib: MaterialEntry[] = Object.entries(LIBRARY).filter(([id]) => CATEGORY[id]).map(([id, e]) => ({
    id, name: e[0], color: e[1], category: CATEGORY[id], pattern: patternDef(id) ? id : undefined, source: 'library' as const,
  }));
  return [...own, ...lib.filter(e => !custom[e.id])];
}

export function searchMaterials(all: MaterialEntry[], query: string): MaterialEntry[] {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return all.filter(e => {
    const hay = `${e.id} ${e.name} ${e.pattern ?? ''} ${e.category} ${e.color} ${e.paint ? `paint ${e.paint.vendor} ${e.paint.code} ${e.paint.name ?? ''} ${e.paint.ncs ?? ''}` : ''}`.toLowerCase().replaceAll('_', ' ');
    return words.every(w => hay.includes(w));
  });
}

/** Every material a field can name (#356): the house's own first, then the whole library. */
export function materialItems(custom: Record<string, MaterialSpec> = {}): MenuItem[] {
  const own = materialEntries(custom).filter(e => e.source === 'house').map(e => ({ id: e.id, name: e.name, color: e.color }));
  const lib = Object.entries(LIBRARY).filter(([id]) => !custom[id]).map(([id, e]) => ({ id, name: e[0], color: e[1] }));
  return [...own, ...lib].map(({ id, name, color }) => ({ value: id, label: name, color, ...(name === id ? {} : { hint: id }) }));
}

export interface MaterialFieldOptions { id: string; label: string; value: string; size?: number; placeholder?: string; commit: (value: string) => Refusal | void }

/** A material field: the searchable menu of every material, or a typed #rrggbb. Empty is committed as ''. */
export function materialField(ed: Editor, o: MaterialFieldOptions): Field {
  return searchMenu({
    ...o,
    named: true,
    items: () => materialItems(ed.raw?.materials ?? {}),
    check: (t) => (!t || /^#[0-9a-f]{6}$/i.test(t) ? '' : `No material "${t}": pick one or type #rrggbb`),
  });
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

let query = '';
let category = 'All';
let hover: HTMLElement | null = null;
const hideHover = () => { hover?.remove(); hover = null; };

function card(e: MaterialEntry, armed: string, choose: (id: string) => void): HTMLButtonElement {
  const b = el('button', 'card' + (e.id === armed ? ' armed' : ''));
  b.type = 'button';
  b.dataset.material = e.id;
  b.setAttribute('aria-pressed', String(e.id === armed));
  const img = el('img', 'pic');
  img.src = swatchUrl(e); img.alt = ''; img.draggable = false;
  b.append(img, el('b', '', e.name), el('small', '', e.paint ? `${e.paint.vendor} ${e.paint.code}` : e.pattern ? PATTERN_DEFS[e.pattern]?.name ?? e.pattern : t('Plain colour')));
  b.title = `${e.name} · ${e.paint ? `${e.paint.vendor} ${e.paint.code}` : e.pattern ?? t('plain')} · ${e.color}`;
  b.onclick = () => { hideHover(); choose(e.id); };
  const show = () => {
    hideHover();
    const box = el('div', 'lib-preview');
    box.setAttribute('role', 'tooltip');
    const big = el('img', 'big'); big.src = swatchUrl(e); big.alt = '';
    const dl = el('dl');
    const row = (k: string, v: string) => dl.append(el('dt', '', k), el('dd', '', v));
    row(t('Pattern'), e.pattern ? PATTERN_DEFS[e.pattern]?.name ?? e.pattern : t('none'));
    row(t('Colour'), e.color);
    row(t('Category'), t(e.category));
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

/** The Materials tab: `arm(id)` arms the Paint tool; `armed()` is the material it paints with. */
export function materialsLibrary(ed: Editor, arm: (id: string) => void, armed: () => string, changed: () => void): HTMLElement {
  hideHover();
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
  };
  const grid = (items: MaterialEntry[]) => {
    const g = el('div', 'grid');
    for (const e of items) {
      const c = card(e, armed(), arm);
      if (e.source !== 'house') { g.append(c); continue; }
      const wrap = el('div', 'card-wrap');
      wrap.dataset.own = e.id;
      const bar = el('div', 'mat-actions');
      const act = (label: string, key: string, fn: () => void) => {
        const b = el('button', '', label); b.type = 'button'; b.dataset.act = key; b.setAttribute('aria-label', `${label} ${e.name}`);
        b.onclick = fn; return b;
      };
      bar.append(act(t('Edit'), 'edit', () => materialDialog(ed, { id: e.id }, changed)),
        act(t('Copy'), 'copy', () => materialDialog(ed, { copyOf: e.id }, changed)),
        act(t('Delete'), 'delete', () => deleteDialog(ed, e.id, changed)));
      wrap.append(c, bar);
      g.append(wrap);
    }
    return g;
  };
  const head = (t: string) => { const x = el('div', 'lib-h'); x.append(el('h4', '', t)); return x; };
  const update = () => {
    hideHover();
    query = search.value;
    results.replaceChildren();
    const found = searchMaterials(materialEntries(ed.raw?.materials ?? {}), query).filter(e => category === 'All' || (category === 'paint' ? !!e.paint : e.category === category));
    if (!found.length) { results.append(el('p', 'muted', t('No matching materials'))); return; }
    const own = found.filter(e => e.source === 'house');
    if (own.length) results.append(head(`${category === 'paint' ? t('Paint|colour') : t('This house')} · ${own.length}`), grid(own));
    if (category === 'paint') return;   // the "This house" group above is the Paint list
    for (const c of MATERIAL_CATEGORIES) {
      const items = found.filter(e => e.source === 'library' && e.category === c);
      if (items.length) results.append(head(`${capital(t(c))} · ${items.length}`), grid(items));
    }
  };
  search.oninput = update;
  drawChips(); update();
  const adds = el('div', 'add-row');
  adds.append(add, fromPalette);
  root.append(searchBox, adds, chips, results);
  return root;
}

/** "From palette…": the reusable picker (#188) in a dialog; choosing a colour adds (or reuses) its house material. */
export function paletteDialog(ed: Editor, done: () => void): void {
  const dialog = el('dialog', 'sheet-dialog');
  dialog.id = 'palette-dialog';
  const form = el('form'); form.method = 'dialog';
  const picker = palettePicker(ed, { onPick: (id, colour) => { dialog.close(); done(); ed.toast(t('Added {n} ({id}) to This house', { n: colour.name ?? colour.code, id })); } });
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
    <label>${t('Pattern')} <select name="pattern"><option value="">${t('None (plain colour)')}</option>${patterns.map(p => `<option value="${p.id}">${p.name}</option>`).join('')}</select></label>
    <label>${t('Scale')} <input name="scale" type="number" min="0.1" max="10" step="0.1" value="1"></label>
    <label>${t('Roughness')} <input name="rough" type="range" min="0" max="1" step="0.05" value="0.8"><output></output></label>
    <label>${t('Metalness')} <input name="metal" type="range" min="0" max="1" step="0.05" value="0"><output></output></label>
    <label>${t('Opacity')} <input name="alpha" type="range" min="0.05" max="1" step="0.05" value="1"><output></output></label>
    <label>${t('Weathers like')} <select name="cover"><option value="">${t('Automatic')}</option>${MATERIAL_COVERS.map(c => `<option value="${c}">${t(c)}</option>`).join('')}</select></label>
    ${own.length ? `<label>${t('Based on')} <select name="like"><option value="">${t('Nothing')}</option>${own.map(k => `<option value="${k}">${k}</option>`).join('')}</select></label>` : ''}
    <div class="preview"><img alt="${t('preview')}" width="96" height="96"><span class="ball" aria-hidden="true"></span></div>
    <p role="alert"></p>
    <div class="actions"><button type="button" data-cancel>${t('Cancel')}</button><button type="submit" class="primary">${o.id ? t('Save') : t('Add to This house')}</button></div></form>`;
  const q = <T extends HTMLElement>(s: string) => dialog.querySelector<T>(s)!;
  const form = q<HTMLFormElement>('form'), preview = q<HTMLImageElement>('.preview img'), ball = q('.ball'), alert = q('[role=alert]');
  const field = (n: string) => form.elements.namedItem(n) as HTMLInputElement | HTMLSelectElement | null;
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
  dialog.innerHTML = `<form method="dialog"><h3>${t('Delete {id}?', { id })}</h3>
    <p>${tn(uses, '{n} place uses it. Choose what takes its place.', '{n} places use it. Choose what takes its place.')}</p>
    <label>${t('Replace with')} <select name="with">${[...new Set(options)].map(k => `<option value="${k}">${k}</option>`).join('')}</select></label>
    <p role="alert"></p>
    <div class="actions"><button type="button" data-cancel>${t('Cancel')}</button><button type="submit" class="primary">${t('Replace and delete')}</button></div></form>`;
  const form = dialog.querySelector('form')!;
  dialog.querySelector<HTMLElement>('[data-cancel]')!.onclick = () => dialog.close();
  form.onsubmit = ev => {
    ev.preventDefault();
    const w = (form.elements.namedItem('with') as HTMLSelectElement).value;
    if (ed.edit(d => { applyCommands(d, [{ op: 'material.delete', id, replace_with: w }]); })) { dialog.close(); done(); ed.toast(tn(uses, 'Deleted {id}; {n} use now {w}', 'Deleted {id}; {n} uses now {w}', { id, w })); }
    else dialog.querySelector('[role=alert]')!.textContent = t('It could not be deleted.');
  };
  dialog.onkeydown = e => e.stopPropagation();
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}
