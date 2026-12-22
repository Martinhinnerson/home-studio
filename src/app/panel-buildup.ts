// A floor's or room's build-up in Properties (#37): its layers top-down (name, thickness, material),
// the total against the slab between the floors, and a small editable list. Every change is one
// floor.set or room.set command with the whole list (one undo step); the room's list is over the floor's.
import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';
import { h } from './panel.ts';
import { buildupTotal, slabUnder, BUILDUP_TOLERANCE } from '../core/buildup.ts';
import type { BuildupLayer } from '../core/spec.ts';

type Layer = { name: string; thickness: number; material: string };
const cm = (m: number) => `${Math.round(m * 1000) / 10} cm`;

function layersOf(v: unknown): Layer[] {
  if (!Array.isArray(v)) return [];
  return v.filter((l) => l && typeof l === 'object').map((l: any) => ({
    name: String(l.name ?? ''), thickness: typeof l.thickness === 'number' ? l.thickness : Number.parseFloat(String(l.thickness)) || 0,
    material: typeof l.material === 'string' ? l.material : 'concrete',
  }));
}

/** The section for floor `fi` (room `ri` given: that room's own build-up over the floor's). */
export function buildupSection(ed: Editor, fi: number, ri?: number): HTMLElement | null {
  const f = ed.raw?.floors?.[fi];
  if (!f) return null;
  const room = ri === undefined ? null : f.rooms?.[ri];
  if (ri !== undefined && !room) return null;
  const own = layersOf(room ? room.buildup : f.buildup);
  const inherited = room && !own.length ? layersOf(f.buildup) : [];
  const run = (list: Layer[] | null) => ed.edit((d) => {
    const c = room ? { op: 'room.set', room: String(room.key), floor: String(f.id), buildup: list }
                   : { op: 'floor.set', floor: String(f.id), buildup: list };
    applyCommands(d, [c as EditCommand]);
  });
  const sec = h('section', { class: 'room-list buildup', 'aria-label': 'Floor build-up', 'data-buildup': '' });
  sec.append(h('h4', {}, `Floor build-up · ${own.length ? own.length + ' layers' : inherited.length ? 'the floor\'s' : 'none'}`));
  const shown = own.length ? own : inherited;
  const table = h('div', { class: 'buildup-layers' });
  shown.forEach((l, i) => {
    const row = h('div', { class: 'vals', 'data-layer': String(i) });
    if (!own.length) {                                   // the floor's, read-only here
      row.append(h('span', {}, l.name), h('small', {}, `${cm(l.thickness)} · ${l.material}`));
      table.append(row);
      return;
    }
    const edit = (k: keyof Layer, raw: string) => {
      const next = own.map((x) => ({ ...x }));
      if (k === 'thickness') {
        const n = Number.parseFloat(raw.replace(',', '.'));
        if (!(n > 0)) return;
        next[i].thickness = /mm/.test(raw) ? n / 1000 : /cm/.test(raw) || n >= 2 ? n / 100 : n;   // "5 cm", "50 mm", "5" (cm) or "0.05" (m)
      } else if (raw.trim()) (next[i] as any)[k] = raw.trim();
      else return;
      run(next);
    };
    const name = h('input', { type: 'text', value: l.name, 'aria-label': `Layer ${i + 1} name` }) as HTMLInputElement;
    name.onchange = () => edit('name', name.value);
    const th = h('input', { type: 'text', inputmode: 'decimal', value: cm(l.thickness), 'aria-label': `Layer ${i + 1} thickness`, size: '6' }) as HTMLInputElement;
    th.onchange = () => edit('thickness', th.value);
    const mat = h('input', { type: 'text', value: l.material, 'aria-label': `Layer ${i + 1} material`, size: '9' }) as HTMLInputElement;
    mat.onchange = () => edit('material', mat.value);
    const up = h('button', { title: 'Move up', 'aria-label': `Move layer ${i + 1} up` }, '↑') as HTMLButtonElement;
    up.disabled = i === 0;
    up.onclick = () => { const n = own.slice(); [n[i - 1], n[i]] = [n[i], n[i - 1]]; run(n); };
    const del = h('button', { title: 'Remove layer', 'aria-label': `Remove layer ${i + 1}` }, '×') as HTMLButtonElement;
    del.onclick = () => run(own.length > 1 ? own.filter((_, k) => k !== i) : null);
    row.append(name, th, mat, up, del);
    table.append(row);
  });
  sec.append(table);
  // the total against the slab between this floor and the one under it
  if (shown.length) {
    const t = buildupTotal(shown as BuildupLayer[]);
    const fl = ed.house?.floors.find((x) => x.id === String(f.id));
    const slab = fl && ed.house ? slabUnder(ed.house, fl) : null;
    const off = slab && Math.abs(t - slab.thickness) > BUILDUP_TOLERANCE;
    sec.append(h('div', { class: off ? 'err' : 'sub', 'data-buildup-total': '' },
      `Total ${cm(t)}` + (slab ? (off ? ` · the slab under this floor is ${cm(slab.thickness)}` : ' · fills the slab') : '')));
  }
  const add = h('button', { 'data-add-layer': '' }, own.length ? 'Add layer' : room ? 'Own build-up' : 'Add build-up') as HTMLButtonElement;
  add.onclick = () => run(own.length ? [...own, { name: `Layer ${own.length + 1}`, thickness: 0.05, material: 'concrete' }]
    : inherited.length ? inherited : [{ name: 'Screed', thickness: 0.05, material: 'concrete' }]);
  const acts = h('div', { class: 'actions' }, add);
  if (own.length) {
    const clear = h('button', {}, room ? 'Use the floor\'s' : 'Remove build-up') as HTMLButtonElement;
    clear.onclick = () => run(null);
    acts.append(clear);
  }
  sec.append(acts);
  return sec;
}
