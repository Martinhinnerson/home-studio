// House settings ▸ Place on map ▸ The building your home is in (#917): `site.within`, one field a key. Every change is one
// `site.set`, so one undo step; an empty field goes back to the usual value. A guess (`guessed`) is marked, until the
// value is set or the person says that it is right. The dialog that chooses and places it is home-building.ts.
import { lenText } from '../core/display-units.ts';
import { sizeOf } from '../core/map-fit.ts';
import { MOST_STOREYS, WITHIN_DEFAULTS } from '../core/within.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { editRefusal, numberField, textField, type Field, type Refusal } from './controls.ts';
import type { Editor } from './editor.ts';
import { lookLinks, openHomeBuilding } from './home-building.ts';
import { floorWords, sidesOf } from './home-building-logic.ts';
import { t, tn } from './i18n.ts';
import { h } from './panel.ts';
import { fileGeo } from './panel-place.ts';

export function homeBuildingSection(ed: Editor): HTMLElement {
  const root = h('div', { class: 'home-building-rows', 'data-home-building': '' });
  const site: Record<string, any> = ed.raw?.site && typeof ed.raw.site === 'object' ? ed.raw.site : {};
  const raw: Record<string, any> | null = site.within && typeof site.within === 'object' ? site.within : null;
  const button = (words: string, act: string, run: () => void, main = false) => {
    const b = h('button', { type: 'button', 'data-building': act, ...(main ? { class: 'primary' } : {}) }, words) as HTMLButtonElement;
    b.onclick = run;
    return b;
  };
  if (!raw) {
    root.append(h('div', { class: 'place-note' }, t('An apartment can stand in the apartment house it is in: the right floor, the right place, and the rest of the building as a plain white model round it.')),
      button(t('Choose the building…'), 'choose', () => openHomeBuilding(ed), true));
    return root;
  }
  const set = (within: Record<string, unknown> | null): Refusal | undefined =>
    editRefusal(ed, ed.edit((d) => { applyCommands(d, [{ op: 'site.set', within } as EditCommand]); }));
  const status = h('div', { class: 'place-note', role: 'status' });
  const tell = (r: Refusal | undefined) => { status.textContent = !r ? '' : typeof r === 'string' ? r : r.message; };
  const guesses: string[] = Array.isArray(raw.guessed) ? raw.guessed : [];

  /** A label, its field and, for a guess, the mark with the button that takes it off. */
  const row = (label: string, id: string, nodes: Node[], key?: string) => {
    const guess = key && guesses.includes(key) ? h('span', { class: 'hb-guess', 'data-guess': key }, h('span', { class: 'hb-mark', title: t('Nobody has said this yet: it is a guess.') }, t('A guess')),
      button(t('It is right'), `right-${key}`, () => tell(set({ guessed: guesses.length > 1 ? guesses.filter((g) => g !== key) : null })))) : null;
    guess?.querySelector('button')!.setAttribute('aria-label', t('{name}: the guess is right', { name: label }));
    return h('div', { class: 'row' }, h('label', { for: id }, label), h('div', { class: 'vals' }, ...nodes, ...(guess ? [guess] : [])));
  };
  const of = (f: Field, label: string, key?: string) => row(label, f.input.id, f.nodes, key);
  const length = (id: string, label: string, value: unknown, usual: number | string, min: number, max: number, change: (v: number | null) => Record<string, unknown>, key?: string) =>
    of(numberField({ id, label, unit: 'm', min, max, value: value as number | undefined, placeholder: String(usual), commit: (v) => set(change(v)) }), label, key);
  const pick = (id: string, label: string, value: string, options: [string, string][], change: (v: string) => Record<string, unknown>, key?: string) => {
    const s = h('select', { id, 'aria-label': label }, ...options.map(([v, l]) => h('option', { value: v }, l))) as HTMLSelectElement;
    s.value = value;
    s.onchange = () => { const no = set(change(s.value)); tell(no); if (no) s.value = value; };
    return row(label, id, [s], key);
  };

  const outline: [number, number][] = Array.isArray(raw.outline) ? raw.outline : [], floors = Number(raw.floors) || 1, on = Number(raw.on_floor) || 0;
  const high = raw.floor_height ?? WITHIN_DEFAULTS.floor_height;
  const [long, wide] = outline.length > 2 ? sizeOf(outline) : [0, 0];
  root.append(h('p', { class: 'hb-summary', 'data-hb': 'summary' }, [floorWords(on, floors), `${lenText(long, 1)} × ${lenText(wide, 1)}`].join(' · ')),
    h('div', { class: 'actions' }, button(t('Change the place…'), 'place', () => openHomeBuilding(ed, 'place'), true), button(t('Another building…'), 'choose', () => openHomeBuilding(ed, 'choose')),
      button(t('Remove'), 'remove', () => { const no = set(null); tell(no); if (!no) ed.toast(t('The home stands by itself again. Undo brings the building back.')); })), status);

  root.append(of(textField<string | null>({ id: 'wb-name', label: t('Name of the building'), value: raw.name, placeholder: t('Not needed'), parse: (v) => ({ ok: true, value: v.trim() || null }), commit: (name) => set({ name }) }), t('Name')),
    of(numberField({ id: 'wb-floors', label: t('Floors above the ground'), value: floors, min: 1, max: MOST_STOREYS, required: true,
      commit: (v) => (!Number.isInteger(v) ? t('Enter a whole number') : v! <= on ? t('Your home is on floor {n}. Change that first.', { n: on + 1 }) : set({ floors: v })) }), t('Floors above the ground'), 'floors'),
    pick('wb-on-floor', t('Your home is on'), String(on), Array.from({ length: Math.max(floors, on + 1) }, (_, i) => [String(i), floorWords(i, floors)] as [string, string]).reverse(), (v) => ({ on_floor: Number(v) }), 'on_floor'),
    length('wb-floor-height', t('Floor to floor'), raw.floor_height, high, 1.8, 12, (v) => ({ floor_height: v }), 'floor_height'),
    length('wb-ground-height', t('Ground floor’s height'), raw.ground_height, high, 1.8, 15, (v) => ({ ground_height: v }), 'ground_height'),
    length('wb-plinth', t('Ground floor above the ground'), raw.plinth, WITHIN_DEFAULTS.plinth, -3, 6, (v) => ({ plinth: v }), 'plinth'));

  // the roof: its type is always written along, as an old file may have only the word
  const roof = typeof raw.roof === 'string' ? { type: raw.roof } : raw.roof ?? {}, type = roof.type ?? 'flat';
  root.append(h('h5', {}, t('Roof')), pick('wb-roof', t('Roof'), type, [['flat', t('Flat')], ['gable', t('Gable')], ['hip', t('Hip')]], (v) => ({ roof: { type: v, ...(v === 'flat' ? { height: null } : {}) } }), 'roof'));
  if (type !== 'flat') root.append(length('wb-roof-height', t('Roof’s height'), roof.height, WITHIN_DEFAULTS.roof_height, 0.2, 40, (v) => ({ roof: { type, height: v } })));

  // the windows
  const w = raw.windows === false ? false : raw.windows && typeof raw.windows === 'object' ? raw.windows : {}, usual = WITHIN_DEFAULTS.windows;
  const tick = (id: string, label: string, checked: boolean, change: (on: boolean) => Record<string, unknown>) => {
    const box = h('input', { type: 'checkbox', id }) as HTMLInputElement;
    box.checked = checked;
    box.onchange = () => { const no = set(change(box.checked)); tell(no); if (no) box.checked = checked; };
    return h('label', { class: 'hb-tick' }, box, label);
  };
  root.append(h('h5', {}, t('Windows')), tick('wb-windows', t('Draw windows on the building'), w !== false, (on) => ({ windows: on ? null : false })));
  if (w !== false) {
    root.append(length('wb-window-spacing', t('Between window centres'), w.spacing, usual.spacing, 0.5, 50, (v) => ({ windows: { spacing: v } })),
      length('wb-window-width', t('The windows’ width'), w.width, usual.width, 0.2, 20, (v) => ({ windows: { width: v } })),
      length('wb-window-height', t('The windows’ height'), w.height, usual.height, 0.2, 10, (v) => ({ windows: { height: v } })),
      length('wb-window-sill', t('Floor to window'), w.sill, usual.sill, 0, 5, (v) => ({ windows: { sill: v } })));
    const geo = fileGeo(site), sides = sidesOf(outline, geo ? geo.north : null), bare = sides.filter((s) => w.sides?.[s.i] === false).length;
    const list = h('details', { class: 'hb-sides', 'data-building-sides': '' }, h('summary', {}, t('Sides with windows') + (bare ? ` (${tn(bare, '{n} without', '{n} without')})` : '')),
      ...sides.map((s) => tick(`wb-side-${s.i}`, t('Side to the {direction}, {length}', { direction: s.faces, length: lenText(s.long, 1) }), w.sides?.[s.i] !== false, (on) => {
        const next = Object.fromEntries(Object.entries({ ...w.sides, [s.i]: on }).filter(([, v]) => v === false));
        return { windows: { sides: Object.keys(next).length ? next : null } };
      })));
    root.append(list);
  }

  const colour = h('input', { type: 'color', id: 'wb-colour', 'aria-label': t('Colour of the building'), value: typeof raw.color === 'string' ? raw.color : WITHIN_DEFAULTS.color }) as HTMLInputElement;
  colour.onchange = () => tell(set({ color: colour.value === WITHIN_DEFAULTS.color ? null : colour.value }));
  root.append(h('h5', {}, t('Look')), row(t('Colour'), 'wb-colour', [colour]));
  const geo = fileGeo(site), look = outline.length ? lookLinks(geo, outline) : null;
  if (look) root.append(look);
  return root;
}
