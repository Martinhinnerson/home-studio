// Properties of a presence radar (#967): the sensors that say where each person is, and its zones; and in House settings
// who is followed to a room by Bluetooth. Every change is one undo step (sensor.set, people.set). Only names of sensors are
// written; where anybody is is not known here.
import { MAX_TARGETS, MAX_ZONES, type RadarTarget, type RadarZone, type Rect } from '../core/radar.ts';
import { MAX_PEOPLE, peopleOf, type Followed } from '../core/whereabouts.ts';
import { ENTITY_ID, type HaKind } from '../ha/match.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { numberField } from './controls.ts';
import type { Editor, Selection } from './editor.ts';
import { mountEntityPicker } from './ha-picker.ts';
import { t } from './i18n.ts';
import { h } from './panel.ts';

type Path = (string | number)[];

function entityInput(ed: Editor, path: Path, kind: HaKind, o: { id: string; label: string; value: string; placeholder: string }, commit: (id: string) => void): HTMLInputElement {
  const input = h('input', { type: 'text', id: o.id, class: 'ha-field', 'aria-label': o.label, placeholder: o.placeholder }) as HTMLInputElement;
  input.value = o.value;
  input.addEventListener('focus', () => { mountEntityPicker(input, { kind, house: () => ed.raw, path }); input.dispatchEvent(new FocusEvent('focus')); }, { once: true });
  input.onchange = () => { const id = input.value.trim(); if (id !== o.value && (!id || ENTITY_ID.test(id))) commit(id); };      // the picker marks what is no entity id
  return input;
}
const remove = (label: string, act: () => void): HTMLElement => { const b = h('button', { type: 'button', 'aria-label': label, title: t('Remove') }, '×') as HTMLButtonElement; b.onclick = act; return b; };
const line = (label: string, ...nodes: HTMLElement[]) => h('div', { class: 'f' }, h('label', nodes[0]!.id ? { for: nodes[0]!.id } : {}, label), h('div', { class: 'vals' }, ...nodes));

/** The other sensor of a pair, by its name: …_x and …_y. */
export const pairOf = (id: string, to: 'x' | 'y'): string => { const from = to === 'y' ? 'x' : 'y', other = id.replace(new RegExp(`_${from}(?=_|$)(?!.*_${from}(?=_|$))`), `_${to}`); return other === id ? '' : other; };

export function radarSection(ed: Editor, s: Selection, v: any, update: (fields: Record<string, unknown>) => void): HTMLElement {
  const targets: RadarTarget[] = Array.isArray(v.targets) ? v.targets : [], zones: RadarZone[] = Array.isArray(v.zones) ? v.zones : [];
  const sec = h('div', { class: 'sec radar-fields' }, h('h4', {}, t('People it sees')));
  const list = <T>(key: 'targets' | 'zones', all: T[], i: number, next: T | null) => { const l = [...all]; if (next) l[i] = next; else l.splice(i, 1); update({ [key]: l.length ? l : null }); };
  for (let i = 0; i < Math.min(targets.length + 1, MAX_TARGETS); i++) {
    const now = targets[i], half: { x: string; y: string } = { x: now?.x ?? '', y: now?.y ?? '' }, inputs = {} as Record<'x' | 'y', HTMLInputElement>;
    const label = (k: 'x' | 'y') => (k === 'x' ? t('Person {n}, to the side', { n: i + 1 }) : t('Person {n}, out', { n: i + 1 }));
    const take = (k: 'x' | 'y', id: string) => {
      const o = k === 'x' ? 'y' : 'x';
      half[k] = id;
      if (!id && now) return list('targets', targets, i, null);
      if (id && (!half[o] || half[o] === pairOf(now?.[k] ?? '', o))) inputs[o].value = half[o] = pairOf(id, o);      // its other half, by the name
      if (half.x && half.y && half.x !== half.y) list('targets', targets, i, { x: half.x, y: half.y });
    };
    for (const k of ['x', 'y'] as const) inputs[k] = entityInput(ed, [...s.path, 'targets', i, k], 'distance', { id: `radar-${i}-${k}`, label: label(k), value: half[k], placeholder: `sensor.…_${k}` }, (id) => take(k, id));
    sec.append(line(label('x'), inputs.x), line(label('y'), inputs.y, ...(now ? [remove(t('Remove person {n}', { n: i + 1 }), () => list('targets', targets, i, null))] : [])));
  }
  zones.forEach((z, i) => {
    const rect = (Array.isArray(z.rect) ? z.rect : [0, 0, 1, 1]) as Rect, box = h('div', { class: 'radar-zone', role: 'group', 'aria-label': t('Zone {n}', { n: i + 1 }) }, h('h5', {}, t('Zone {n}', { n: i + 1 })));
    [t('Side, from'), t('Out, from'), t('Side, to'), t('Out, to')].forEach((label, k) => {
      const f = numberField({ id: `zone-${i}-${k}`, label, unit: 'm', value: rect[k], commit: (n) => {
        if (n === null) return;
        const next = rect.map((x, j) => (j === k ? n : x)) as Rect;
        if (next[0] !== next[2] && next[1] !== next[3]) list('zones', zones, i, { ...z, rect: next });
      } });
      const unit = h('span', { class: 'unit' }, f.input, h('i', {}, f.nodes[1]!.textContent ?? ''));
      box.append(h('div', { class: 'f' }, h('label', { for: `zone-${i}-${k}` }, label), h('div', { class: 'vals' }, unit, ...f.nodes.slice(2))));
    });
    const entity = entityInput(ed, [...s.path, 'zones', i, 'entity'], 'sensor', { id: `zone-${i}-entity`, label: t('Zone {n}, somebody is there', { n: i + 1 }), value: z.entity ?? '', placeholder: 'binary_sensor.…' }, (id) => { const { entity: _e, ...rest } = z; list('zones', zones, i, id ? { ...rest, entity: id } : rest); });
    box.append(line(t('Somebody is there'), entity, remove(t('Remove zone {n}', { n: i + 1 }), () => list('zones', zones, i, null))));
    sec.append(box);
  });
  if (zones.length < MAX_ZONES) {
    const add = h('button', { type: 'button', 'data-act': 'add-zone' }, t('Add a zone')) as HTMLButtonElement;
    add.onclick = () => update({ zones: [...zones, { rect: [-1, 0.5, 1, 2] }] });
    sec.append(add);
  }
  const lacks = (targets.length || zones.length) && (!Array.isArray(v.at) || typeof v.facing !== 'number');
  sec.append(h('p', lacks ? { class: 'sub warn', role: 'note' } : { class: 'sub' }, lacks ? t('Give the sensor a place and a direction above: without them nobody is shown.')
    : t('The two sensors of each person: how far to the side of the radar (minus is to its left) and how far out from it. Zones are measured the same way. Live shows where people are while it happens; it is never saved.')));
  return sec;
}

/** House settings ▸ Home Assistant: who is followed to a room. */
export function peopleSection(ed: Editor): HTMLElement {
  const all = peopleOf(ed.raw?.people), box = h('div', { class: 'people-followed' });
  const write = (next: Followed[]) => { ed.edit((d) => { applyCommands(d, [{ op: 'people.set', people: next.length ? next : null } as EditCommand]); }); };
  box.append(h('p', { class: 'sub' }, t('For a phone, watch or tag followed by Bluetooth (Bermuda, ESPresense): the sensor that says which room it is in. Live shows a badge in that room.')));
  for (let i = 0; i < Math.min(all.length + 1, MAX_PEOPLE); i++) {
    const now = all[i], half: Partial<Followed> = { ...now };
    const save = () => {
      if (!half.where) return;
      const next = [...all];
      next[i] = { ...(half.entity ? { entity: half.entity } : {}), where: half.where };
      write(next);
    };
    const who = entityInput(ed, ['people', i, 'entity'], 'person', { id: `people-${i}-entity`, label: t('Person'), value: now?.entity ?? '', placeholder: 'person.…' }, (id) => { half.entity = id || undefined; save(); });
    const where = entityInput(ed, ['people', i, 'where'], 'where', { id: `people-${i}-where`, label: t('The sensor with the room'), value: now?.where ?? '', placeholder: 'sensor.…' }, (id) => { if (!id && now) return write(all.filter((_, k) => k !== i)); half.where = id; save(); });
    box.append(line(t('Person'), who), line(t('Room, from'), where, ...(now ? [remove(t('Stop following {name}', { name: now.entity ?? now.where }), () => write(all.filter((_, k) => k !== i)))] : [])));
  }
  return box;
}
