// Which plant a growing thing is (#1014): the plant, its variety and when it was planted, in the Properties of trees,
// bushes, hedges, flowerbeds, planters and plantings, and the list of what grows in a drawn bed. Each change is one
// command (item.set, feature.set, planting.set), so one undo step. The plant is typed for now.
import { isPlantType, plantedProblem, plantIdProblem, type BedPlant } from '../core/plant-identity.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { textField } from './controls.ts';
import type { Editor, Selection } from './editor.ts';
import { t } from './i18n.ts';

type Row = (label: string, ...controls: (Node | string)[]) => HTMLElement;
type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };
type Fields = Record<string, unknown>;

/** "Syringa vulgaris" as its id, syringa-vulgaris; empty is null. */
export function parsePlant(typed: string): Parsed<string | null> {
  const id = typed.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f'’"]/g, '').replace(/×/g, ' ').trim().replace(/[\s_-]+/g, '-');
  if (!id) return { ok: true, value: null };
  return plantIdProblem(id) ? { ok: false, message: t('The plant\'s name in letters a-z, like syringa vulgaris') } : { ok: true, value: id };
}
/** A year is a number in the file, as people write it; a date is text. */
export function parsePlanted(typed: string): Parsed<string | number | null> {
  const s = typed.trim();
  if (!s) return { ok: true, value: null };
  return plantedProblem(s) ? { ok: false, message: t('A year, or a date like 2024-05-01') } : { ok: true, value: /^\d{4}$/.test(s) ? Number(s) : s };
}
const parseText = (typed: string): Parsed<string | null> => ({ ok: true, value: typed.trim() || null });
const parseCount = (typed: string): Parsed<number | null> => {
  const s = typed.trim(), n = Number(s);
  return !s ? { ok: true, value: null } : Number.isInteger(n) && n >= 1 ? { ok: true, value: n } : { ok: false, message: t('A whole number from 1') };
};

const field = <T>(id: string, label: string, value: unknown, placeholder: string, parse: (typed: string) => Parsed<T>, commit: (v: T) => void) =>
  textField<T>({ id, label, value: value === undefined || value === null ? '' : String(value), placeholder, parse, commit: (v) => { commit(v); return undefined; } }).nodes;

/** Plant, variety and planting date of one thing; `set` writes the keys it is given (null: removed). */
export function plantRows(row: Row, id: string, v: Fields, set: (fields: Fields) => void): HTMLElement[] {
  return [
    row(t('Plant'), ...field(`${id}-plant`, t('Plant'), v.plant, 'syringa-vulgaris', parsePlant, (plant) => set({ plant }))),
    row(t('Variety|plant'), ...field(`${id}-cultivar`, t('Variety|plant'), v.cultivar, '', parseText, (cultivar) => set({ cultivar }))),
    row(t('Planted|date'), ...field(`${id}-planted`, t('Planted|date'), v.planted, t('year or date'), parsePlanted, (planted) => set({ planted }))),
  ];
}

/** The rows of a placed garden thing that grows; null for anything else. */
export function itemPlantRows(ed: Editor, s: Selection, v: Fields, row: Row): HTMLElement[] | null {
  if (s.path[0] !== 'site' || s.path[1] !== 'outdoor' || !s.uid || !isPlantType(v.type)) return null;
  const id = s.uid;
  return plantRows(row, 'item', v, (fields) => void ed.edit((d) => { applyCommands(d, [{ op: 'item.set', id, ...fields } as EditCommand]); }));
}

/** What grows in a drawn bed: three rows a plant, and a field that adds one. `set` writes the whole list (null: none). */
export function bedPlantRows(row: Row, plants: unknown, set: (plants: BedPlant[] | null) => void): HTMLElement[] {
  const list = (Array.isArray(plants) ? plants : []) as BedPlant[];
  const change = (i: number, k: string, value: unknown) => set(list.map((p, j) => {
    if (j !== i) return p;
    const next: Fields = { ...p, [k]: value };
    if (value === null) delete next[k];
    return next as unknown as BedPlant;
  }));
  const named = (typed: string): Parsed<string> => {
    const r = parsePlant(typed);
    return r.ok ? (r.value === null ? { ok: false, message: t('Remove the plant with the cross') } : { ok: true, value: r.value }) : r;
  };
  const rows = list.flatMap((p, i) => {
    const x = document.createElement('button'), label = t('Plant {n}', { n: i + 1 });
    x.type = 'button';
    x.textContent = '×';
    x.title = t('Remove this plant');
    x.setAttribute('aria-label', `${t('Remove this plant')}: ${p.plant}`);
    x.onclick = () => set(list.length > 1 ? list.filter((_, j) => j !== i) : null);
    return [
      row(label, ...field(`bed-plant-${i}`, label, p.plant, '', named, (v) => change(i, 'plant', v)), x),
      row(t('Variety|plant'), ...field(`bed-cultivar-${i}`, `${label}: ${t('Variety|plant')}`, p.cultivar, '', parseText, (v) => change(i, 'cultivar', v))),
      row(t('Count, planted'), ...field(`bed-count-${i}`, `${label}: ${t('Number of plants')}`, p.count, t('Count'), parseCount, (v) => change(i, 'count', v)),
        ...field(`bed-planted-${i}`, `${label}: ${t('Planted|date')}`, p.planted, t('year or date'), parsePlanted, (v) => change(i, 'planted', v))),
    ];
  });
  return [...rows, row(t('Add a plant'), ...field('bed-plant-add', t('Add a plant'), '', 'salvia-nemorosa', parsePlant, (plant) => { if (plant) set([...list, { plant }]); }))];
}
