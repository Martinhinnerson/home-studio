// The Materials tab (#50): a picture grid of the builder's materials and the house's own, with search and
// categories. A card's picture is a swatch drawn by the same code as the views (patterns.ts). Choosing one
// arms the Paint tool. "New material…" writes the house file's `materials:` section.

import { LIBRARY, type MaterialSpec } from '../geom/materials.ts';
import { PATTERN_DEFS, patternCanvas, patternDef, patternFor } from './patterns.ts';
import type { Doc } from './edits.ts';
import type { Editor } from './editor.ts';
import { icon } from './icons.ts';

export const MATERIAL_CATEGORIES = ['floor', 'wall', 'façade', 'roof', 'outdoor'] as const;
export type MaterialCategory = (typeof MATERIAL_CATEGORIES)[number];

export interface MaterialEntry {
  id: string; name: string; color: string; category: MaterialCategory;
  pattern?: string; scale?: number; source: 'library' | 'house';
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
      id, name, color: c.color ?? LIBRARY[like]?.[1] ?? '#cccccc', pattern, scale: c.scale, source: 'house' as const,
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
    const hay = `${e.id} ${e.name} ${e.pattern ?? ''} ${e.category} ${e.color}`.toLowerCase().replaceAll('_', ' ');
    return words.every(w => hay.includes(w));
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

/** Write it to the house file (the section is made when there is none). */
export function addMaterial(doc: Doc, id: string, spec: MaterialSpec): void {
  if (doc.get(['materials']) && typeof doc.get(['materials']) === 'object') doc.set(['materials', id], spec);
  else doc.set(['materials'], { [id]: spec });
}

// --- the picture grid ----------------------------------------------------------------------------------
function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const x = document.createElement(tag);
  if (cls) x.className = cls;
  if (text) x.textContent = text;
  return x;
}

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
  b.append(img, el('b', '', e.name), el('small', '', e.pattern ? PATTERN_DEFS[e.pattern]?.name ?? e.pattern : 'Plain colour'));
  b.title = `${e.name} · ${e.pattern ?? 'plain'} · ${e.color}`;
  b.onclick = () => { hideHover(); choose(e.id); };
  const show = () => {
    hideHover();
    const box = el('div', 'lib-preview');
    box.setAttribute('role', 'tooltip');
    const big = el('img', 'big'); big.src = swatchUrl(e); big.alt = '';
    const dl = el('dl');
    const row = (k: string, v: string) => dl.append(el('dt', '', k), el('dd', '', v));
    row('Pattern', e.pattern ? PATTERN_DEFS[e.pattern]?.name ?? e.pattern : 'none');
    row('Colour', e.color);
    row('Category', e.category);
    if (e.scale) row('Scale', '× ' + e.scale);
    box.append(big, el('h4', '', e.name), dl, el('p', 'muted', 'Click to paint with it, then click a wall, floor or item.'));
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
  search.type = 'search'; search.placeholder = 'Search materials, e.g. herringbone, brick, grey';
  search.setAttribute('aria-label', 'Search materials');
  search.value = query;
  searchBox.append(icon('search'), search);
  const add = el('button', 'new-material', 'New material…');
  add.type = 'button';
  add.onclick = () => newMaterialDialog(ed, changed);
  const chips = el('div', 'chips');
  chips.setAttribute('role', 'group'); chips.setAttribute('aria-label', 'Categories');
  const results = el('div', 'lib-results');
  const cats = ['All', ...MATERIAL_CATEGORIES];
  const drawChips = () => {
    chips.replaceChildren();
    for (const c of cats) {
      const b = el('button', c === category ? 'on' : '', c[0].toUpperCase() + c.slice(1));
      b.type = 'button'; b.setAttribute('aria-pressed', String(c === category)); b.dataset.category = c;
      b.onclick = () => { category = c; drawChips(); update(); };
      chips.append(b);
    }
  };
  const grid = (items: MaterialEntry[]) => {
    const g = el('div', 'grid');
    for (const e of items) g.append(card(e, armed(), arm));
    return g;
  };
  const head = (t: string) => { const x = el('div', 'lib-h'); x.append(el('h4', '', t)); return x; };
  const update = () => {
    hideHover();
    query = search.value;
    results.replaceChildren();
    const found = searchMaterials(materialEntries(ed.raw?.materials ?? {}), query).filter(e => category === 'All' || e.category === category);
    if (!found.length) { results.append(el('p', 'muted', 'No matching materials')); return; }
    const own = found.filter(e => e.source === 'house');
    if (own.length) results.append(head(`This house · ${own.length}`), grid(own));
    for (const c of MATERIAL_CATEGORIES) {
      const items = found.filter(e => e.source === 'library' && e.category === c);
      if (items.length) results.append(head(`${c[0].toUpperCase() + c.slice(1)} · ${items.length}`), grid(items));
    }
  };
  search.oninput = update;
  drawChips(); update();
  root.append(searchBox, add, chips, results);
  return root;
}

// --- New material… ------------------------------------------------------------------------------------
export function newMaterialDialog(ed: Editor, done: () => void): void {
  const dialog = el('dialog', 'sheet-dialog');
  dialog.id = 'new-material';
  const patterns = Object.values(PATTERN_DEFS);
  dialog.innerHTML = `<form method="dialog"><h3>New material</h3>
    <label>Name <input name="name" required placeholder="Red brick"></label>
    <label>Base colour <input name="color" type="color" value="#b0634c"></label>
    <label>Pattern <select name="pattern"><option value="">None (plain colour)</option>${patterns.map(p => `<option value="${p.id}">${p.name}</option>`).join('')}</select></label>
    <label>Scale <input name="scale" type="number" min="0.1" max="10" step="0.1" value="1"></label>
    <div class="preview"><img alt="preview" width="96" height="96"></div>
    <p role="alert"></p>
    <div class="actions"><button type="button" data-cancel>Cancel</button><button type="submit" class="primary">Add to library</button></div></form>`;
  const q = <T extends HTMLElement>(s: string) => dialog.querySelector<T>(s)!;
  const form = q<HTMLFormElement>('form'), preview = q<HTMLImageElement>('.preview img'), alert = q('[role=alert]');
  const values = () => {
    const f = new FormData(form);
    return { name: String(f.get('name') ?? ''), color: String(f.get('color')), pattern: String(f.get('pattern') ?? ''), scale: Number(f.get('scale')) || 1 };
  };
  const refresh = () => { const v = values(); preview.src = swatchUrl({ color: v.color, pattern: v.pattern || undefined }); };
  form.oninput = refresh; refresh();
  q('[data-cancel]').onclick = () => dialog.close();
  form.onsubmit = ev => {
    ev.preventDefault();
    const v = values();
    if (!v.name.trim()) { alert.textContent = 'Give the material a name.'; return; }
    const taken = [...Object.keys(ed.raw?.materials ?? {}), ...Object.keys(LIBRARY)];
    const { id, spec } = newMaterial(v, taken);
    if (ed.edit(d => addMaterial(d, id, spec))) { dialog.close(); done(); ed.toast(`Added material ${id} to This house`); }
    else alert.textContent = 'The material could not be added.';
  };
  dialog.onkeydown = e => e.stopPropagation();
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
  q<HTMLInputElement>('[name=name]').focus();
}
