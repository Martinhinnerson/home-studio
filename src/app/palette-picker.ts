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

const SHOWN = 60;
const CODE = /[^a-z0-9]+/g;

export interface PalettePickerOptions {
  /** Called with the house material id after a colour was chosen (made or reused). */
  onPick: (materialId: string, colour: PaletteColour, vendor: string) => void;
  /** Where the palettes come from. Default: GET /api/palettes. */
  load?: () => Promise<Palette[]>;
}

export interface PalettePicker { el: HTMLElement; refresh(): void }

async function fetchPalettes(house = ''): Promise<Palette[]> {
  const r = await fetch('/api/palettes' + (house ? `?${house}` : ''));
  if (!r.ok) throw new Error(`palettes: HTTP ${r.status}`);
  const body = await r.json();
  return Array.isArray(body?.palettes) ? body.palettes : [];
}

const label = (c: PaletteColour) => c.name ?? c.names?.sv ?? c.names?.en ?? Object.values(c.names ?? {})[0] ?? c.code;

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
  const name = label(colour);
  const paint = { vendor, code: colour.code, ...(colour.name ? { name: colour.name } : {}), ...(colour.ncs ? { ncs: colour.ncs } : {}) };
  const ok = ed.edit((d) => { applyCommands(d, [{ op: 'material.add', id, name, color: colour.hex, paint }]); });
  return ok ? id : null;
}

export function palettePicker(ed: Editor, opts: PalettePickerOptions): PalettePicker {
  const el = document.createElement('section');
  el.className = 'palette-picker';
  el.innerHTML = `<h4>Paint colours</h4>
    <div class="pp-house" hidden><span class="pp-sub">This house</span><div class="pp-row"></div></div>
    <div class="pp-drift" hidden></div>
    <div class="pp-import"><button type="button" class="pp-import-btn">Import file…</button>
      <input type="file" class="pp-file" accept=".csv,.tsv,.json,.ase,.gpl" multiple hidden>
      <a class="pp-template" href="/api/palettes/template.csv" download="palette-template.csv">CSV template</a></div>
    <input type="search" class="pp-search" placeholder="Search name, code or NCS" aria-label="Search paint colours" autocomplete="off" spellcheck="false">
    <div class="pp-grid" role="list"></div>
    <p class="pp-note"></p>
    <p class="pp-diff">The 3D colour will differ from the swatch: lighting and tone mapping (ACES) change how it looks. A physical sample is the reference.</p>`;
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
    if (list.length > ok.length) ed.toast('Only .csv, .json, .ase and .gpl files can be imported.');
    if (ok.length) void importPaletteFiles(ed, ok);
  };
  const driftBox = el.querySelector<HTMLElement>('.pp-drift')!;
  let palettes: Palette[] | null = null;
  let failed = false;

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
      text.textContent = `${ed.raw.materials[d.id]?.paint?.name ?? ed.raw.materials[d.id]?.name ?? d.id}: the palette (${d.vendor} ${d.code}) now says ${d.hex}, the house has ${d.color}. `;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pp-update';
      b.textContent = 'Update colour';
      b.onclick = () => { ed.edit((doc) => { applyCommands(doc, [{ op: 'material.set', id: d.id, color: d.hex }]); }); };
      row.append(text, b);
      return row;
    }));
  };
  ed.on((what) => { if (what === 'doc') renderDrift(); });

  const render = () => {
    renderDrift();
    grid.replaceChildren();
    diff.hidden = true;
    search.hidden = false;
    if (failed) { search.hidden = true; note.textContent = 'The palettes could not be loaded (is the dev server running?).'; return; }
    if (!palettes) { note.textContent = 'Loading palettes…'; return; }
    if (!palettes.some(p => p.colours.length)) {
      search.hidden = true;
      note.innerHTML = 'No paint colours yet. Use <b>Import file…</b> (or drop a .csv, .ase or .gpl file on the editor) to add colours you own to this house. Start from the CSV template.';
      return;
    }
    diff.hidden = false;
    const q = search.value.trim();
    const all = q
      ? searchPalettes(palettes, q).map(m => ({ vendor: m.vendor, colour: m.colour }))
      : palettes.flatMap(p => p.colours.map(colour => ({ vendor: p.vendor, colour })));
    const shown = all.slice(0, SHOWN);
    grid.replaceChildren(...shown.map(({ vendor, colour }) => swatch(colour.hex, label(colour), `${vendor} ${colour.code}`, colour.lrv, () => pick(vendor, colour))));
    note.textContent = !all.length ? `No colour matches “${q}”.` : all.length > shown.length ? `Showing ${shown.length} of ${all.length}: type to narrow.` : `${all.length} colour${all.length === 1 ? '' : 's'}.`;
  };

  search.oninput = render;
  search.onkeydown = ev => ev.stopPropagation();       // typing must not trigger the editor's key shortcuts
  const refresh = () => {
    renderHouse();
    (opts.load ?? (() => fetchPalettes(houseQuery(ed))))().then(p => { palettes = p; failed = false; render(); }, () => { failed = true; render(); });
  };
  render();
  refresh();
  let seen = false;                                   // drop the listener once the picker has left the page
  const onChanged = () => { if (el.isConnected) { seen = true; refresh(); } else if (seen) document.removeEventListener(PALETTES_CHANGED, onChanged); };
  document.addEventListener(PALETTES_CHANGED, onChanged);
  return { el, refresh };
}
