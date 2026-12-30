// A searchable picker for the paint maker palettes the user imported (task #188, docs/paint-palettes.md §3).
// Reusable: the Paint tool uses it now, the Materials tab next (#189). It fetches /api/palettes once, searches by name,
// code or NCS (accents ignored, `searchPalettes`), lists swatches with name and code, and a "This house" row of the
// house's materials that carry a `paint:` record. Choosing a colour reuses the house material of that vendor and code,
// or makes one with `material.add` ({color, paint}) as one undo step, then calls `onPick(materialId)`.
import { applyCommands } from './commands.ts';
import type { Editor } from './editor.ts';
import { paletteDrift, searchPalettes, type Palette, type PaletteColour } from '../core/palette.ts';
import { LIBRARY } from '../geom/materials.ts';
import { PALETTE_FILE, PALETTES_CHANGED, houseQuery, importPaletteFiles } from './palette-import.ts';
import { t, tn } from './i18n.ts';

const SHOWN = 60;
const FILTER_KEY = 'home-studio.palette-filter';
const CODE = /[^a-z0-9]+/g;

export interface PalettePickerOptions {
  /** Called with the house material id after a colour was chosen (made or reused). */
  onPick: (materialId: string, colour: PaletteColour, vendor: string) => void;
  /** Where the palettes come from. Default: GET /api/palettes. */
  load?: () => Promise<Palette[]>;
  /** Vendors that come from the open house's own palettes folder (marked "house" on their chip). Default: from /api/palettes. */
  own?: () => string[];
}

interface Filter { vendors: string[]; collections: string[] }
const readFilter = (): Filter => {
  try {
    const f = JSON.parse(localStorage.getItem(FILTER_KEY) ?? '{}');
    const strs = (v: unknown) => Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
    return { vendors: strs(f.vendors), collections: strs(f.collections) };
  } catch { return { vendors: [], collections: [] }; }
};
const saveFilter = (f: Filter) => { try { localStorage.setItem(FILTER_KEY, JSON.stringify(f)); } catch { /* private mode: not remembered */ } };

export interface PalettePicker { el: HTMLElement; refresh(): void }

let lastOwn: string[] = [];
let readOnly = false;      // a static site (tools/site.ts) has nowhere to import a palette to
async function fetchPalettes(house = ''): Promise<Palette[]> {
  const r = await fetch('api/palettes' + (house ? `?${house}` : ''));
  if (!r.ok) throw new Error(`palettes: HTTP ${r.status}`);
  const body = await r.json();
  lastOwn = Array.isArray(body?.own) ? body.own : [];
  readOnly = body?.readOnly === true;
  return Array.isArray(body?.palettes) ? body.palettes : [];
}

/** The palettes this house can use: the house's own and the person's. */
export const loadPalettes = (ed: Editor): Promise<Palette[]> => fetchPalettes(houseQuery(ed));

export const paintLabel = (c: PaletteColour) => c.name ?? c.names?.sv ?? c.names?.en ?? Object.values(c.names ?? {})[0] ?? c.code;

/** The house material standing for this paint colour, if there is one (same vendor and code). */
export function paintMaterialId(house: any, vendor: string, code: string): string | null {
  for (const [id, m] of Object.entries<any>(house?.materials ?? {})) {
    if (m?.paint?.vendor === vendor && String(m.paint.code) === code) return id;
  }
  return null;
}

/** A free material id for a paint: vendor_code, or with a number when that is taken by something else. */
function freeId(house: any, vendor: string, code: string): string {
  const base = `${vendor}_${code.toLowerCase().replace(CODE, '_').replace(/^_+|_+$/g, '') || 'colour'}`;
  const taken = (id: string) => !!LIBRARY[id] || !!house?.materials?.[id];
  let id = base, n = 2;
  while (taken(id)) id = `${base}_${n++}`;
  return id;
}

/** Reuse or make the house material for a palette colour. One undo step. Returns its id, or null when refused. */
export function usePaintColour(ed: Editor, vendor: string, colour: PaletteColour): string | null {
  const existing = paintMaterialId(ed.raw, vendor, colour.code);
  if (existing) return existing;
  const id = freeId(ed.raw, vendor, colour.code);
  const name = paintLabel(colour);
  const paint = { vendor, code: colour.code, ...(colour.name ? { name: colour.name } : {}), ...(colour.ncs ? { ncs: colour.ncs } : {}) };
  const ok = ed.edit((d) => { applyCommands(d, [{ op: 'material.add', id, name, color: colour.hex, paint }]); });
  return ok ? id : null;
}

export function palettePicker(ed: Editor, opts: PalettePickerOptions): PalettePicker {
  const el = document.createElement('section');
  el.className = 'palette-picker';
  el.innerHTML = `<h4>${t('Paint colours')}</h4>
    <div class="pp-house" hidden><span class="pp-sub">${t('This house')}</span><div class="pp-row"></div></div>
    <div class="pp-drift" hidden></div>
    <div class="pp-import"><button type="button" class="pp-import-btn">${t('Import file…')}</button>
      <input type="file" class="pp-file" accept=".csv,.tsv,.json,.ase,.gpl" multiple hidden>
      <a class="pp-template" href="/api/palettes/template.csv" download="palette-template.csv">${t('CSV template')}</a></div>
    <div class="pp-filter" hidden>
      <div class="pp-chips pp-vendors" role="group" aria-label="${t('Palettes')}"></div>
      <div class="pp-chips pp-collections" role="group" aria-label="${t('Collections')}" hidden></div>
    </div>
    <input type="search" class="pp-search" placeholder="${t('Search name, code or NCS')}" aria-label="${t('Search paint colours')}" autocomplete="off" spellcheck="false">
    <div class="pp-grid" role="list"></div>
    <p class="pp-note"></p>
    <p class="pp-diff">${t('The 3D colour will differ from the swatch: lighting and tone mapping (ACES) change how it looks. A physical sample is the reference.')}</p>`;
  const search = el.querySelector<HTMLInputElement>('.pp-search')!;
  const grid = el.querySelector<HTMLElement>('.pp-grid')!;
  const note = el.querySelector<HTMLElement>('.pp-note')!;
  const houseBox = el.querySelector<HTMLElement>('.pp-house')!;
  const houseRow = el.querySelector<HTMLElement>('.pp-row')!;
  const diff = el.querySelector<HTMLElement>('.pp-diff')!;
  const fileInput = el.querySelector<HTMLInputElement>('.pp-file')!;
  el.querySelector<HTMLButtonElement>('.pp-import-btn')!.onclick = () => fileInput.click();
  fileInput.onchange = () => {
    const list = [...(fileInput.files ?? [])];
    fileInput.value = '';
    const ok = list.filter((f) => PALETTE_FILE.test(f.name));
    if (list.length > ok.length) ed.toast(t('Only .csv, .json, .ase and .gpl files can be imported.'));
    if (ok.length) void importPaletteFiles(ed, ok);
  };
  const driftBox = el.querySelector<HTMLElement>('.pp-drift')!;
  let palettes: Palette[] | null = null;
  let failed = false;
  const filter = readFilter();
  let limit = SHOWN;
  const filterBox = el.querySelector<HTMLElement>('.pp-filter')!;
  const vendorChips = el.querySelector<HTMLElement>('.pp-vendors')!;
  const collChips = el.querySelector<HTMLElement>('.pp-collections')!;
  const ownVendors = () => new Set(opts.own ? opts.own() : lastOwn);
  const chip = (text: string, on: boolean, onclick: () => void, data: string) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pp-chip' + (on ? ' on' : '');
    b.setAttribute('aria-pressed', String(on));
    b.dataset.chip = data;
    b.textContent = text;
    b.onclick = onclick;
    return b;
  };
  const toggle = (list: string[], v: string) => { const i = list.indexOf(v); if (i >= 0) list.splice(i, 1); else list.push(v); };
  /** Palettes the chips select (none selected = all), narrowed to the chosen collections. Copies a palette only when it is narrowed. */
  const scoped = (all: Palette[]): Palette[] => {
    const pick = filter.vendors.length ? all.filter(p => filter.vendors.includes(p.vendor)) : all;
    if (!filter.collections.length) return pick;
    return pick.map(p => ({ ...p, colours: p.colours.filter(c => c.collection !== undefined && filter.collections.includes(c.collection)) }));
  };

  const swatch = (hex: string, title: string, code: string, lrv: number | undefined, onclick: () => void, id?: string) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pp-swatch';
    b.setAttribute('role', 'listitem');
    if (id) b.dataset.material = id;
    b.title = `${title} ${code}${lrv !== undefined ? ` · LRV ${lrv}` : ''} ${hex}`;
    b.innerHTML = '<i></i><b></b><small></small>';
    b.querySelector<HTMLElement>('i')!.style.background = hex;
    b.querySelector('b')!.textContent = title;
    b.querySelector('small')!.textContent = code + (lrv !== undefined ? ` · LRV ${lrv}` : '');
    b.onclick = onclick;
    return b;
  };

  const pick = (vendor: string, colour: PaletteColour) => {
    const id = usePaintColour(ed, vendor, colour);
    if (!id) return;
    renderHouse();
    opts.onPick(id, colour, vendor);
  };

  const renderHouse = () => {
    const rows = Object.entries<any>(ed.raw.materials ?? {}).filter(([, m]) => m?.paint?.vendor && m?.paint?.code !== undefined);
    houseBox.hidden = !rows.length;
    houseRow.replaceChildren(...rows.map(([id, m]) => swatch(m.color, m.paint.name ?? m.name ?? id, `${m.paint.vendor} ${m.paint.code}`, undefined, () => opts.onPick(id, { code: String(m.paint.code), hex: m.color, name: m.paint.name }, m.paint.vendor), id)));
  };

  /** Materials whose colour no longer matches their palette entry: offer the palette colour, never apply it silently. */
  const renderDrift = () => {
    const drift = palettes ? paletteDrift(ed.raw.materials, palettes) : [];
    driftBox.hidden = !drift.length;
    driftBox.replaceChildren(...drift.map((d) => {
      const row = document.createElement('p');
      row.className = 'pp-drift-row';
      row.dataset.material = d.id;
      const text = document.createElement('span');
      text.textContent = t('{name}: the palette ({vendor} {code}) now says {hex}, the house has {color}.', { name: ed.raw.materials[d.id]?.paint?.name ?? ed.raw.materials[d.id]?.name ?? d.id, vendor: d.vendor, code: d.code, hex: d.hex, color: d.color }) + ' ';
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pp-update';
      b.textContent = t('Update colour');
      b.onclick = () => { ed.edit((doc) => { applyCommands(doc, [{ op: 'material.set', id: d.id, color: d.hex }]); }); };
      row.append(text, b);
      return row;
    }));
  };
  let placed = false;                                 // no more listening once the picker has left the page
  const onDoc = (what: string) => {
    if (el.isConnected) placed = true; else if (placed) return ed.off(onDoc);
    if (what === 'doc') renderDrift();
  };
  ed.on(onDoc);

  const render = () => {
    renderDrift();
    el.querySelector<HTMLElement>('.pp-import')!.hidden = readOnly;
    grid.replaceChildren();
    diff.hidden = true;
    search.hidden = false;
    if (failed) { search.hidden = true; note.textContent = t('The palettes could not be loaded (is the dev server running?).'); return; }
    if (!palettes) { note.textContent = t('Loading palettes…'); return; }
    if (!palettes.some(p => p.colours.length)) {
      search.hidden = true;
      if (readOnly) { note.textContent = t('Importing paint colours needs Home Studio running on your own computer.'); return; }
      note.innerHTML = t('No paint colours yet. Use {button} (or drop a .csv, .ase or .gpl file on the editor) to add colours you own to this house. Start from the CSV template.', { button: `<b>${t('Import file…')}</b>` });
      return;
    }
    diff.hidden = false;
    renderChips();
    const q = search.value.trim();
    const from = scoped(palettes);
    const all = q
      ? searchPalettes(from, q).map(m => ({ vendor: m.vendor, colour: m.colour }))
      : from.flatMap(p => p.colours.map(colour => ({ vendor: p.vendor, colour })));
    const shown = all.slice(0, limit);
    const frag = document.createDocumentFragment();
    for (const { vendor, colour } of shown) frag.append(swatch(colour.hex, paintLabel(colour), `${vendor} ${colour.code}`, colour.lrv, () => pick(vendor, colour)));
    grid.replaceChildren(frag);
    const more = all.length - shown.length;
    if (more > 0) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pp-more';
      b.textContent = t('{n} more…', { n: more });
      b.onclick = () => { limit += SHOWN * 4; render(); };
      grid.append(b);
    }
    const chosen = filter.vendors.length > 0 || filter.collections.length > 0;
    const counts = { n: shown.length, total: all.length };
    note.textContent = !all.length
      ? (q ? (chosen ? t('No colour matches “{q}” in the chosen palettes.', { q }) : t('No colour matches “{q}”.', { q })) : chosen ? t('No colours in the chosen palettes.') : t('No colours.'))
      : more > 0 ? (q ? t('Showing {n} of {total}.', counts) : t('Showing {n} of {total}: search or pick a palette to narrow.', counts)) : tn(all.length, '{n} colour.', '{n} colours.');
  };

  /** "All" plus a chip per palette (count, "house" for the open house's own) and per collection of the chosen palettes. */
  const renderChips = () => {
    const ps = palettes ?? [];
    const present = new Set(ps.map(p => p.vendor));
    filter.vendors = filter.vendors.filter(v => present.has(v));       // a palette that is gone is not remembered
    const own = ownVendors();
    const reset = () => { limit = SHOWN; saveFilter(filter); render(); };
    filterBox.hidden = ps.filter(p => p.colours.length).length < 2 && !filter.vendors.length;
    vendorChips.replaceChildren(
      chip(t('All'), !filter.vendors.length, () => { filter.vendors = []; filter.collections = []; reset(); }, 'all'),
      ...ps.map(p => chip(`${p.label ?? p.vendor} · ${p.colours.length}${own.has(p.vendor) ? ' · ' + t('house|palette') : ''}`, filter.vendors.includes(p.vendor), () => { toggle(filter.vendors, p.vendor); reset(); }, p.vendor)));
    const chosen = filter.vendors.length ? ps.filter(p => filter.vendors.includes(p.vendor)) : ps;
    const colls = [...new Set(chosen.flatMap(p => p.colours.map(c => c.collection).filter((c): c is string => !!c)))].sort();
    filter.collections = filter.collections.filter(c => colls.includes(c));
    collChips.hidden = !colls.length;
    collChips.replaceChildren(...colls.map(c => chip(c, filter.collections.includes(c), () => { toggle(filter.collections, c); reset(); }, c)));
  };

  search.oninput = () => { limit = SHOWN; render(); };
  search.onkeydown = ev => ev.stopPropagation();       // typing must not trigger the editor's key shortcuts
  const refresh = () => {
    renderHouse();
    (opts.load ?? (() => loadPalettes(ed)))().then(p => { palettes = p; failed = false; render(); }, () => { failed = true; render(); });
  };
  render();
  refresh();
  let seen = false;                                   // drop the listener once the picker has left the page
  const onChanged = () => { if (el.isConnected) { seen = true; refresh(); } else if (seen) document.removeEventListener(PALETTES_CHANGED, onChanged); };
  document.addEventListener(PALETTES_CHANGED, onChanged);
  return { el, refresh };
}
