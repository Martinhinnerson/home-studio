// A floor's or room's build-up in Properties (#37): its layers top-down (name, thickness, material),
// the total against the slab between the floors, and a small editable list. Every change is one
// floor.set or room.set command with the whole list (one undo step); the room's list is over the floor's.
import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';
import { editRefusal, swatch, textField, type Parsed, type Refusal } from './controls.ts';
import { materialField } from './materials-library.ts';
import { h, swatchColor } from './panel.ts';
import { buildupTotal, slabUnder, BUILDUP_TOLERANCE } from '../core/buildup.ts';
import type { BuildupLayer } from '../core/spec.ts';
import { t } from './i18n.ts';

type Layer = { name: string; thickness: number; material: string };
const cm = (m: number) => `${Math.round(m * 1000) / 10} cm`;

function layersOf(v: unknown): Layer[] {
  if (!Array.isArray(v)) return [];
  return v.filter((l) => l && typeof l === 'object').map((l: any) => ({
    name: String(l.name ?? ''), thickness: typeof l.thickness === 'number' ? l.thickness : Number.parseFloat(String(l.thickness)) || 0,
    material: typeof l.material === 'string' ? l.material : 'concrete',
  }));
}

/** A typed layer thickness in metres: "5 cm", "50 mm", "5" (cm) or "0.05" (m). */
export function readThickness(text: string): Parsed<number> {
  const m = /^\s*(\d+(?:[.,]\d*)?|[.,]\d+)\s*(mm|cm|m)?\s*$/i.exec(text);
  const n = m ? Number(m[1]!.replace(',', '.')) : 0;
  if (!(n > 0)) return { ok: false, message: t('A thickness above 0, like 5 cm or 0.05') };
  const unit = m![2]?.toLowerCase();
  return { ok: true, value: unit === 'mm' ? n / 1000 : unit === 'cm' || (!unit && n >= 2) ? n / 100 : n };
}

/** The section for floor `fi` (room `ri` given: that room's own build-up over the floor's). */
export function buildupSection(ed: Editor, fi: number, ri?: number): HTMLElement | null {
  const f = ed.raw?.floors?.[fi];
  if (!f) return null;
  const room = ri === undefined ? null : f.rooms?.[ri];
  if (ri !== undefined && !room) return null;
  const own = layersOf(room ? room.buildup : f.buildup);
  const inherited = room && !own.length ? layersOf(f.buildup) : [];
  /** One command with the whole list; why it was refused, or nothing. */
  const run = (list: Layer[] | null): Refusal | undefined => {
    const c = room ? { op: 'room.set', room: String(room.key), floor: String(f.id), buildup: list }
                   : { op: 'floor.set', floor: String(f.id), buildup: list };
    return editRefusal(ed, ed.edit((d) => { applyCommands(d, [c as EditCommand]); }));
  };
  const sec = h('section', { class: 'room-list buildup', 'aria-label': t('Floor build-up'), 'data-buildup': '' });
  sec.append(h('h4', {}, t('Floor build-up · {what}', { what: own.length ? t('{n} layers', { n: own.length }) : inherited.length ? t('the floor\'s') : t('none') })));
  const shown = own.length ? own : inherited;
  const table = h('div', { class: 'buildup-layers' });
  shown.forEach((l, i) => {
    const row = h('div', { class: 'vals', 'data-layer': String(i) });
    if (!own.length) {                                   // the floor's, read-only here
      row.append(h('span', {}, l.name), h('small', {}, `${cm(l.thickness)} · ${l.material}`));
      table.append(row);
      return;
    }
    const set = (patch: Partial<Layer>) => run(own.map((x, k) => (k === i ? { ...x, ...patch } : { ...x })));
    const name = textField<string>({
      id: `bu-${i}-name`, label: t('Layer {n} name', { n: i + 1 }), value: l.name,
      parse: (v) => (v.trim() ? { ok: true, value: v.trim() } : { ok: false, message: t('Give the layer a name') }),
      commit: (v) => set({ name: v }),
    });
    const th = textField<number>({ id: `bu-${i}-thickness`, label: t('Layer {n} thickness', { n: i + 1 }), value: cm(l.thickness), inputMode: 'decimal', size: 6, parse: readThickness, commit: (v) => set({ thickness: v }) });
    const mat = materialField(ed, {
      id: `bu-${i}-material`, label: t('Layer {n} material', { n: i + 1 }), value: l.material, size: 9,
      commit: (v) => (v ? set({ material: v }) : t('Choose a material')),
    });
    const up = h('button', { title: t('Move up'), 'aria-label': t('Move layer {n} up', { n: i + 1 }) }, '↑') as HTMLButtonElement;
    up.disabled = i === 0;
    up.onclick = () => { const n = own.slice(); [n[i - 1], n[i]] = [n[i], n[i - 1]]; run(n); };
    const del = h('button', { title: t('Remove layer'), 'aria-label': t('Remove layer {n}', { n: i + 1 }) }, '×') as HTMLButtonElement;
    del.onclick = () => run(own.length > 1 ? own.filter((_, k) => k !== i) : null);
    // the messages go last, so one never pushes a field or button out of its place in the row
    const [nameInput, ...nameError] = name.nodes, [thInput, ...thError] = th.nodes, [matMenu, ...matError] = mat.nodes;
    row.append(nameInput!, thInput!, swatch(swatchColor(ed, l.material)), matMenu!, up, del, ...nameError, ...thError, ...matError);
    table.append(row);
  });
  sec.append(table);
  // the total against the slab between this floor and the one under it
  if (shown.length) {
    const total = buildupTotal(shown as BuildupLayer[]);
    const fl = ed.house?.floors.find((x) => x.id === String(f.id));
    const slab = fl && ed.house ? slabUnder(ed.house, fl) : null;
    const off = slab && Math.abs(total - slab.thickness) > BUILDUP_TOLERANCE;
    sec.append(h('div', { class: off ? 'err' : 'sub', 'data-buildup-total': '' },
      t('Total {cm}', { cm: cm(total) }) + (slab ? (off ? t(' · the slab under this floor is {cm}', { cm: cm(slab.thickness) }) : t(' · fills the slab')) : '')));
  }
  const add = h('button', { 'data-add-layer': '' }, own.length ? t('Add layer') : room ? t('Own build-up') : t('Add build-up')) as HTMLButtonElement;
  add.onclick = () => run(own.length ? [...own, { name: t('Layer {n}', { n: own.length + 1 }), thickness: 0.05, material: 'concrete' }]
    : inherited.length ? inherited : [{ name: t('Screed'), thickness: 0.05, material: 'concrete' }]);
  const acts = h('div', { class: 'actions' }, add);
  if (own.length) {
    const clear = h('button', {}, room ? t('Use the floor\'s') : t('Remove build-up')) as HTMLButtonElement;
    clear.onclick = () => run(null);
    acts.append(clear);
  }
  sec.append(acts);
  return sec;
}
