// "Designs" of a detached building (#688, docs/design/building-designs.md), in the House tab: at the Site level for
// every building, on a building's floor for that one. The present and each design, which is shown, their figures and
// the owner's limits; show, compare two, choose, make, rename, duplicate and delete. Showing changes nothing in the
// house: designs-view.ts and design-session.ts.
import { ROOF_PITCH_LIMIT, ROOF_TYPES } from '../core/ops/roof.ts';
import { loadHouse } from '../core/index.ts';
import { composeDesigns } from '../core/designs.ts';
import { fittingTemplate, sizeFor, templates } from '../core/templates.ts';
import type { House } from '../core/spec.ts';
import { checkLimits } from '../geom/building-figures.ts';
import { altNameFor } from '../core/adopt.ts';
import { altTitle } from './alternatives-logic.ts';
import { chooseDesign } from './alternatives-panel.ts';
import type { AltEntry, Alternatives } from './alternatives-store.ts';
import { askConfirm, askText } from './ask-dialog.ts';
import { designList, designsHost, designsKept, readDesigns, showDesign, shownFiles } from './designs-view.ts';
import { buildingPrint, buildingSize, designBuildings, houseWith as designHouse, figuresOf, newDesign, type DesignFigures, type NewKind } from './designs-logic.ts';
import { templateSay } from './template-say.ts';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';
import { lengthInput } from './length-input.ts';
import { area, distanceWords, findingWords, footprintWords, heightWords, length, otherName, statusWords } from './limit-words.ts';
import { collapsible } from './panel-layout.ts';
import { altHouseText } from './renovation-logic.ts';
import { h } from './panel.ts';

const button = (label: string, act: string, run: () => void, cls = '', title = ''): HTMLButtonElement => {
  const b = h('button', { type: 'button', 'data-act': act, ...(cls ? { class: cls } : {}), ...(title ? { 'aria-label': `${label} · ${title}` } : {}) }, label) as HTMLButtonElement;
  b.onclick = run;
  return b;
};

/** The two being compared, per building: 'present' or a design's file. */
const comparing = new Map<string, string[]>();
/** The building whose section was asked for: opened and scrolled to when it is drawn. */
let wanted: string | null = null;

/** Show the section of this building (the site bar's and the Alternatives list's "Designs"). */
export function openDesigns(ed: Editor, building: string, show: () => void): void {
  wanted = building;
  show();
  const section = document.querySelector<HTMLDetailsElement>(`#properties details.designs[data-designs="${CSS.escape(building)}"]`);
  if (!section) return;
  const round = section.parentElement!.closest<HTMLDetailsElement>('details:not([open])');
  round?.querySelector<HTMLElement>(':scope > summary')!.click();      // Alternatives and designs, folded (#868)
  if (!section.open) section.querySelector('summary')!.click();
  section.scrollIntoView({ block: 'start' });
  section.querySelector('summary')!.focus({ preventScroll: true });
}

// ---- the houses figures are taken from -----------------------------------------------------------------------

const houses = new Map<string, House | null>();
/** The present house with these designs on it; null when one of them cannot be shown. */
function houseWith(ed: Editor, designs: AltEntry[]): House | null {
  const real = ed.fileDoc!.toString(), key = `${ed.session}|${ed.revision}|${designs.map((d) => d.raw.length + ':' + d.file + ':' + d.alt.base.revision + ':' + (d.alt.text?.length ?? d.alt.ops?.length)).join('|')}`;
  if (houses.has(key)) return houses.get(key)!;
  let out: House | null = null;
  try {
    const r = composeDesigns(real, designs.map((d) => ({ alt: d.alt, text: altHouseText(d.alt) })));
    if (r.applied.length === designs.length) out = loadHouse(r.text, { lenient: true }).house;
  } catch { out = null; }
  if (houses.size > 40) houses.clear();
  houses.set(key, out);
  return out;
}
/** The designs shown for the other buildings, with this one (null: the present) for `building`. */
function combination(ed: Editor, building: string, e: AltEntry | null): AltEntry[] {
  const others = [...(ed.designs?.shown ?? [])].filter(([b]) => b !== building).map(([, d]) => d);
  return e ? [...others, e] : others;
}
const figures = (ed: Editor, building: string, e: AltEntry | null): DesignFigures | null => {
  const house = houseWith(ed, combination(ed, building, e));
  return house && figuresOf(house, building);
};
const short = (f: DesignFigures | null): string => (!f ? t('Cannot be shown: the house has changed in the same places.')
  : !f.built ? t('Left out: not built') : t('Floor area {area} · Footprint {footprint}', { area: area(f.built.floorArea), footprint: footprintWords(f.built) }));

// ---- the section ---------------------------------------------------------------------------------------------

/** The Designs of one building, or (none given) of every detached building. Null when the house has none. */
export function designsSection(ed: Editor, building?: string): HTMLElement | null {
  if (!ed.fileDoc || !ed.source) return null;
  const raw = ed.fileDoc.raw(), { list, error } = designList(ed);
  const all = designBuildings(raw, (list?.entries ?? []).map((e) => e.alt)).filter((b) => (building === undefined ? b.inHouse : b.name === building));      // a spot being tried has its own list (tryout-panel.ts)
  if (!all.length) return null;
  const out = h('div', { class: 'designs-all' });
  for (const b of all) out.append(one(ed, b.name, b.inHouse, list, error));
  return out;
}

function one(ed: Editor, building: string, inHouse: boolean, list: Alternatives | null, error: string): HTMLElement {
  const shown = shownFiles(ed)[building];
  const fold = collapsible(h('details', { class: 'house-more designs' }) as HTMLDetailsElement, `house:designs:${building}`, !!shown);
  fold.dataset.designs = building;
  if (wanted === building) { fold.open = true; wanted = null; }
  fold.append(h('summary', {}, t('Designs · {building}', { building })));
  const fill = () => {
    if (fold.childElementCount > 1) return;
    fold.append(...body(ed, building, inHouse, list, error));
  };
  if (fold.open) fill();
  fold.addEventListener('toggle', () => { if (fold.open) fill(); });
  return fold;
}

function body(ed: Editor, building: string, inHouse: boolean, list: Alternatives | null, error: string): HTMLElement[] {
  if (error) return [h('p', { class: 'err', role: 'alert' }, error)];
  if (!list) return [h('p', { class: 'sub' }, t('Reading…'))];
  const { write, why } = list, entries = list.entries.filter((e) => e.alt.building === building);
  const shown = shownFiles(ed)[building];
  const out: HTMLElement[] = [h('p', { class: 'sub' }, t('Click one to see it on the plot. Only this building changes, and the house file stays as it is.'))];
  if (!write) out.push(h('p', { class: 'alt-why' }, why));
  if (!inHouse) out.push(h('p', { class: 'sub' }, t('The house as it is has no {building}.', { building })));
  const picked = comparing.get(building) ?? [];
  const compareBox = (key: string, title: string) => {
    const box = h('input', { type: 'checkbox', 'data-act': 'compare', 'aria-label': `${t('Compare')} · ${title}` }) as HTMLInputElement;
    box.checked = picked.includes(key);
    box.onchange = () => {
      const now = (comparing.get(building) ?? []).filter((k) => k !== key);
      comparing.set(building, box.checked ? [...now, key].slice(-2) : now);
      designsHost()?.redraw();
    };
    return h('label', { class: 'design-compare' }, box, t('Compare'));
  };
  const row = (key: string, title: string, e: AltEntry | null) => {
    const on = (shown ?? 'present') === key;
    const name = h('button', { type: 'button', class: 'design-name', 'data-act': 'show', 'aria-pressed': String(on) }, h('strong', {}, title), ...(on ? [h('span', { class: 'design-on' }, t('Shown'))] : [])) as HTMLButtonElement;
    name.onclick = () => void showDesign(ed, building, e?.file ?? null);
    const acts: HTMLElement[] = [compareBox(key, title)];
    if (e && write) {
      acts.push(button(t('Choose…'), 'choose', () => void choose(ed, e), '', title), button(t('Rename…'), 'rename', () => void rename(ed, e), '', title),
        button(t('Duplicate'), 'duplicate', () => void duplicate(ed, e), '', title), button(t('Delete…'), 'delete', () => void remove(ed, e), 'danger', title));
    }
    return h('li', { 'data-design': key, ...(on ? { class: 'shown' } : {}) }, name, h('small', {}, short(figures(ed, building, e))), h('div', { class: 'actions' }, ...acts));
  };
  out.push(h('ul', { class: 'design-list' }, row('present', t('Present'), null), ...entries.map((e) => row(e.file, altTitle(e.alt), e))));
  if (write) out.push(h('div', { class: 'actions' }, button(t('New design…'), 'new', () => void create(ed, building, inHouse, entries))));
  const two = picked.map((k) => (k === 'present' ? { title: t('Present'), e: null } : (() => { const e = entries.find((x) => x.file === k); return e ? { title: altTitle(e.alt), e } : null; })()));
  if (two.length === 2 && two[0] && two[1]) out.push(table(ed, building, two[0], two[1]));
  else if (picked.length === 1) out.push(h('p', { class: 'sub' }, t('Tick one more to compare.')));
  out.push(detail(ed, building, entries.find((e) => e.file === shown) ?? null));
  return out;
}

/** The figures of what is shown of this building, and the owner's limits that name it: the one place for both. */
function detail(ed: Editor, building: string, e: AltEntry | null): HTMLElement {
  const box = h('div', { class: 'design-figures' });
  const house = houseWith(ed, combination(ed, building, e));
  if (!house) return box;
  const f = figuresOf(house, building);
  box.append(h('h4', {}, t('Figures as shown')));
  if (!f.built) box.append(h('p', {}, t('{name} is left out: not built.', { name: building })));
  else {
    const rows: [string, string][] = [
      [t('Footprint'), footprintWords(f.built)], [t('Highest point'), heightWords(f.built)],
      ...f.built.distances.map((d): [string, string] => [t('To {name}', { name: otherName(d.building) }), distanceWords(d)]),
    ];
    box.append(h('dl', {}, ...rows.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])));
  }
  const limits = house.site.limits ?? [], results = checkLimits(house);
  const leftOut = new Set([...(ed.designs?.buildings ?? []), building].filter((b) => !house.floors.some((x) => x.building === b)));
  const mine = results.map((r, i) => ({ r, l: limits[i]! })).filter((x) => x.l.buildings.includes(building));
  if (!mine.length) return box;
  box.append(h('h4', {}, t('Limits')));
  box.append(h('ul', { class: 'design-limits' }, ...mine.map(({ r, l }) => h('li', { 'data-limit': l.name, 'data-status': r.status },
    h('strong', {}, l.name), ' ', h('span', { class: `limit-${r.status}` }, statusWords(r.status)),
    ...findingWords(house, l, r, leftOut).map((w) => h('small', {}, w))))));
  return box;
}

function table(ed: Editor, building: string, a: { title: string; e: AltEntry | null }, b: { title: string; e: AltEntry | null }): HTMLElement {
  const x = figures(ed, building, a.e), y = figures(ed, building, b.e);
  if (!x || !y) return h('p', { class: 'err' }, t('Cannot be shown: the house has changed in the same places.'));
  const rows: HTMLElement[] = [];
  const row = (label: string, value: (f: DesignFigures) => string) => rows.push(h('tr', {}, h('th', { scope: 'row' }, label), h('td', {}, value(x)), h('td', {}, value(y))));
  const built = (value: (f: NonNullable<DesignFigures['built']>) => string) => (f: DesignFigures) => (f.built ? value(f.built) : t('Left out'));
  row(t('Floor area'), built((f) => area(f.floorArea)));
  row(t('Gross area'), built((f) => (f.grossArea === null ? t('cannot be worked out') : area(f.grossArea))));
  row(t('Footprint'), built(footprintWords));
  row(t('Highest point'), built(heightWords));
  row(t('Eaves height'), built((f) => (f.eavesHeight === null ? t('cannot be worked out') : length(f.eavesHeight))));
  row(t('Rooms'), (f) => String(f.rooms));
  row(t('Wall length|sum'), (f) => length(f.wallLength));
  row(t('Doors and windows'), (f) => String(f.openings));
  for (const name of new Set([...(x.built?.distances ?? []), ...(y.built?.distances ?? [])].map((d) => d.building))) {
    row(t('To {name}', { name: otherName(name) }), built((f) => { const d = f.distances.find((v) => v.building === name); return d ? distanceWords(d) : t('Left out'); }));
  }
  return h('div', { class: 'design-table' }, h('table', {},
    h('thead', {}, h('tr', {}, h('th', {}), h('th', { scope: 'col' }, a.title), h('th', { scope: 'col' }, b.title))), h('tbody', {}, ...rows)));
}

// ---- making, renaming, deleting, choosing --------------------------------------------------------------------

/** Run a change of the design files, say what went wrong, read the list again. */
async function files(ed: Editor, run: (write: NonNullable<Alternatives['write']>, list: Alternatives) => Promise<void>): Promise<void> {
  try {
    await designsKept();
    const list = await readDesigns(ed);
    if (!list?.write) return ed.toast(list?.why ?? t('Open a house first.'));
    await run(list.write, list);
  } catch (e) { ed.toast(t('Could not change the design: {n}', { n: (e as Error).message })); }
  await readDesigns(ed);
}
const free = (list: Alternatives, building: string, title: string): string => {
  const taken = new Set(list.entries.map((e) => e.file.toLowerCase())), stem = altNameFor(`${building} ${title}`);
  let name = stem;
  for (let n = 2; taken.has(name); n++) name = `${stem}-${n}`;
  return name;
};

async function rename(ed: Editor, e: AltEntry): Promise<void> {
  const title = await askText(t('Rename the design'), t('Name'), altTitle(e.alt), t('Rename'));
  if (title === null) return;
  const building = e.alt.building!, on = shownFiles(ed)[building] === e.file;
  await files(ed, async (write, list) => {
    const now = list.entries.find((x) => x.file === e.file);
    if (!now) return;
    await write.put(now, { ...now.alt, title: title.slice(0, 80) });
  });
  if (on) await showDesign(ed, building, e.file);
}

async function duplicate(ed: Editor, e: AltEntry): Promise<void> {
  const building = e.alt.building!;
  await files(ed, async (write, list) => {
    const now = list.entries.find((x) => x.file === e.file) ?? e;
    const title = t('{name}, copy', { name: altTitle(now.alt) }).slice(0, 80);
    const { adopted: _a, ...alt } = now.alt;
    const made = await write.add({ ...alt, name: free(list, building, title), title, created: new Date().toISOString() });
    ed.toast(t('Made “{name}”.', { name: altTitle(made.alt) }));
  });
}

async function remove(ed: Editor, e: AltEntry): Promise<void> {
  const building = e.alt.building!, list = await readDesigns(ed);
  if (!list) return;
  // is what this design holds anywhere else: in the present, or in another design?
  const print = (d: AltEntry | null) => { try { const r = composeDesigns(ed.fileDoc!.toString(), d ? [{ alt: d.alt, text: altHouseText(d.alt) }] : []); return !d || r.applied.length ? buildingPrint(r.text, building) : null; } catch { return null; } };
  const mine = print(e);
  const twin = mine === null ? null : print(null) === mine ? t('Present') : list.entries.filter((x) => x.alt.building === building && x.file !== e.file && print(x) === mine).map((x) => altTitle(x.alt))[0] ?? null;
  const text = twin ? t('The same building is also in “{name}”. The house is not changed.', { name: twin }) : t('It is the only copy of what is in it. The house is not changed.');
  if (!await askConfirm(t('Delete “{name}”?', { name: altTitle(e.alt) }), text, t('Delete'), true)) return;
  if (shownFiles(ed)[building] === e.file) await showDesign(ed, building, null);
  await files(ed, async (write, now) => {
    const entry = now.entries.find((x) => x.file === e.file);
    if (entry) await write.remove(entry);
    comparing.delete(building);
    ed.toast(t('Deleted “{name}”.', { name: altTitle(e.alt) }));
  });
}

async function choose(ed: Editor, e: AltEntry): Promise<void> {
  await designsKept();
  const list = await readDesigns(ed);
  const now = list?.entries.find((x) => x.file === e.file);
  if (!list || !now) return;
  await chooseDesign(ed, now, list, () => void readDesigns(ed));
}

interface Asked { title: string; kind: NewKind; template?: string; params?: Record<string, number>; box?: [number, number]; height?: number; roof?: { type: string; pitch?: number } }

/** A new design: its name and what it starts as. Null when cancelled. */
function askNew(building: string, inHouse: boolean, shownTitle: string, suggested: string, size: [number, number] | null): Promise<Asked | null> {
  return new Promise((resolve) => {
    const name = h('input', { type: 'text', 'data-new': 'name', maxlength: '80' }) as HTMLInputElement;
    name.value = suggested;
    const kinds: [NewKind, string][] = [['copy', t('A copy of what is shown ({name})', { name: shownTitle })], ['template', t('From a template')], ['box', t('An empty box of a size')], ['out', t('Leave it out: the building is not built')]];
    const radios = kinds.map(([k, label], i) => {
      const r = h('input', { type: 'radio', name: 'design-kind', value: k }) as HTMLInputElement;
      r.checked = i === 0;
      r.disabled = !inHouse && k !== 'copy';        // there is no building to stand in the place of
      r.onchange = () => sync();
      return h('label', {}, r, label);
    });
    const kind = () => radios.map((l) => l.querySelector('input')!).find((r) => r.checked)!.value as NewKind;
    const all = templates().filter((x) => x.id !== 'empty' && x.id !== 'apartment');
    const template = h('select', { 'data-new': 'template' }, ...all.map((x) => h('option', { value: x.id }, t(x.name)))) as HTMLSelectElement;
    template.value = (size && fittingTemplate(...size)?.id) ?? 'cottage';      // one that can be made about the building's size
    const field = (id: string, label: string, value: string) => {
      const input = h('input', { type: 'text', inputmode: 'decimal', 'data-new': id }) as HTMLInputElement;
      input.value = value;
      return h('label', {}, label, input);
    };
    const width = field('width', t('Width'), length(6)), depth = field('depth', t('Depth'), length(6)), height = field('height', t('Wall height'), length(2.4));
    const roof = h('select', { 'data-new': 'roof' }, ...ROOF_TYPES.map((x) => h('option', { value: x }, t(x))), h('option', { value: '' }, t('No roof'))) as HTMLSelectElement;
    const pitch = field('pitch', t('Pitch (degrees)'), '30'), roofBox = h('div', { class: 'design-new-size' }, h('label', {}, t('Roof'), roof), pitch);
    roof.onchange = () => sync();
    template.onchange = () => sync();
    // the size fields start at the present building's size, as the choice measures it, until something is typed
    let typed = false;
    for (const f of [width, depth]) f.querySelector('input')!.oninput = () => { typed = true; };
    const sizeFields = () => {
      const box = kind() === 'box', outside = box || !!all.find((x) => x.id === template.value)?.params.some((p) => p.outside);
      width.firstChild!.textContent = outside ? t('Width, outside') : t('Width');
      depth.firstChild!.textContent = outside ? t('Depth, outside') : t('Depth');
      if (typed) return;
      const at = !size ? null : box ? { width: size[0], depth: size[1] } : sizeFor(template.value, ...size);
      width.querySelector('input')!.value = length(at?.width ?? 6);
      depth.querySelector('input')!.value = length(at?.depth ?? 6);
    };
    const templateBox = h('div', { class: 'design-new-size' }, h('label', {}, t('Template'), template));
    const sizes = h('div', { class: 'design-new-size' }, width, depth, height);
    const alert = h('p', { role: 'alert', class: 'err' });
    const sync = () => {
      templateBox.hidden = kind() !== 'template';
      sizes.hidden = kind() !== 'template' && kind() !== 'box';
      height.hidden = roofBox.hidden = kind() !== 'box';
      pitch.hidden = !roof.value || roof.value === 'flat';
      sizeFields();
    };
    let result: Asked | null = null;
    const cancel = button(t('Cancel'), 'cancel', () => dialog.close());
    const form = h('form', {}, h('h3', { id: 'design-new-title' }, t('New design of {building}', { building })),
      h('label', {}, t('Name'), name), h('fieldset', {}, h('legend', {}, t('Start from')), ...radios), templateBox, sizes, roofBox, alert,
      h('div', { class: 'actions' }, cancel, h('button', { type: 'submit', class: 'primary', 'data-act': 'create' }, t('Create')))) as HTMLFormElement;
    const dialog = h('dialog', { class: 'sheet-dialog ask-dialog design-dialog', 'aria-labelledby': 'design-new-title' }, form) as HTMLDialogElement;
    form.onsubmit = (ev) => {
      ev.preventDefault();
      const title = name.value.trim(), k = kind();
      if (!title) return name.focus();
      const sizeOf = (l: HTMLElement) => lengthInput(l.querySelector('input')!.value, { min: 1, max: 60 });
      const asked: Asked = { title, kind: k };
      if (k === 'template' || k === 'box') {
        const w = sizeOf(width), d = sizeOf(depth), hi = k === 'box' ? sizeOf(height) : null;
        const bad = [w, d, hi].find((r) => r && !r.ok);
        if (bad && !bad.ok) return void (alert.textContent = bad.message);
        const m = (r: typeof w) => (r.ok ? r.metres : 0);
        if (k === 'box') {
          asked.box = [m(w), m(d)]; asked.height = m(hi!);
          const deg = Number(pitch.querySelector('input')!.value.trim().replace(',', '.') || NaN);
          if (roof.value && roof.value !== 'flat' && !(deg > 0 && deg < ROOF_PITCH_LIMIT)) return void (alert.textContent = t('Write the pitch as degrees between 0 and {n}.', { n: ROOF_PITCH_LIMIT }));
          if (roof.value) asked.roof = { type: roof.value, ...(roof.value === 'flat' ? {} : { pitch: deg }) };
        }
        else { asked.template = template.value; asked.params = { width: m(w), depth: m(d) }; }
      }
      result = asked;
      dialog.close();
    };
    dialog.onkeydown = (ev) => ev.stopPropagation();
    dialog.onkeyup = (ev) => ev.stopPropagation();
    dialog.onclose = () => { dialog.remove(); resolve(result); };
    sync();
    document.body.append(dialog);
    dialog.showModal();
    name.focus();
    name.select();
  });
}

async function create(ed: Editor, building: string, inHouse: boolean, entries: AltEntry[]): Promise<void> {
  const current = entries.find((e) => e.file === shownFiles(ed)[building]);
  let n = entries.length + 1;
  while (entries.some((e) => altTitle(e.alt) === t('Design {n}', { n }))) n++;
  const shown = designHouse(ed.fileDoc!.toString(), current?.alt ?? null);
  const asked = await askNew(building, inHouse || !!current, current ? altTitle(current.alt) : t('Present'), t('Design {n}', { n }), shown && buildingSize(shown, building));
  if (!asked) return;
  let made: AltEntry | null = null;
  await files(ed, async (write, list) => {
    const from = list.entries.find((x) => x.file === current?.file)?.alt ?? null;
    let alt;
    try { alt = newDesign(ed.fileDoc!.toString(), building, { ...asked, name: free(list, building, asked.title), from, say: templateSay() }); }
    catch (e) { return ed.toast(t('This design cannot be made: {n}', { n: (e as Error).message })); }
    made = await write.add(alt);
  });
  if (made) await showDesign(ed, building, (made as AltEntry).file);
}

