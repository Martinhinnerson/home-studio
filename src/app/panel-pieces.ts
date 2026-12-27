// Properties of the ready-made pieces (#797): a balcony (its size, slab, railing and material; balcony.set) and a
// canopy, a roof on posts (a porch roof, a carport: its size, posts and roof material; roof.set and canopy.set),
// below the roof's own section (tool-roof.ts roofSection: type, pitch, eaves height). Each change is one command and
// one undo step. Placed with the Doors & windows tool's Balcony and Porch roof and the Building tool's Carport
// (tool-pieces.ts, tool-building.ts).
import type { Rect } from '../core/spec.ts';
import { rawRoofs, roofRef } from '../core/roof-level.ts';
import { fieldUnit } from '../core/display-units.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { editRefusal, numberField, type Refusal } from './controls.ts';
import type { Editor, Selection } from './editor.ts';
import { fmt } from './inspector.ts';
import { h } from './panel.ts';
import { makeRailingEditable } from './railing-actions.ts';
import { rectSize, resizeRect, type Side } from './piece-logic.ts';
import { docHouse, roofOfSelection } from './tool-roof.ts';
import { t } from './i18n.ts';

export interface PieceUi {
  ed: Editor;
  add: (title: string, ...rows: (HTMLElement | null | false)[]) => void;
  row: (label: string, ...controls: (Node | string)[]) => HTMLElement;
  seg: (options: [string, string][], current: string, pick: (k: string) => void) => HTMLElement;
  /** A material picker whose choice (null: none) goes to `onSet`. */
  material: (value: string, placeholder: string, onSet: (m: string | null) => void) => HTMLElement[];
}

const STYLES: [string, string][] = [['glass', t('Glass')], ['bars', t('Bars')], ['panel', t('Panel|fence')], ['board', t('Board')], ['picket', t('Picket')], ['mesh', t('Mesh')]];
const r3 = (v: number) => Math.round(v * 1000) / 1000;

const run = (ed: Editor, cmd: Record<string, unknown>): Refusal | undefined =>
  editRefusal(ed, ed.edit((d) => { applyCommands(d, [cmd as EditCommand]); }));

/** A metres field committing through `apply` when the number changed. */
function metres(id: string, label: string, value: number | undefined, apply: (n: number) => Refusal | undefined, placeholder = ''): HTMLElement {
  const field = numberField({ unit: 'm', id, label, value: value === undefined ? '' : fmt(value), placeholder, required: !placeholder,
    commit: (v) => { if (v === null) return; const n = r3(v); return n === value ? undefined : apply(n); } });
  field.input.style.width = '4.2em';
  return h('span', { class: 'unit' }, field.input, h('i', {}, fieldUnit()), field.nodes[field.nodes.length - 1]!);
}

export const isBalconyPath = (p: readonly (string | number)[]): boolean => p[0] === 'floors' && p[2] === 'balconies' && p.length === 4;

/** A selected balcony's sections; false when it is not one the built house has. */
export function balconySections(ui: PieceUi, s: Selection, v: any, railingFrom: string | null): boolean {
  const ed = ui.ed, fi = Number(s.path[1]), k = Number(s.path[3]);
  const b = docHouse(ed)?.floors[fi]?.balconies?.[k];
  if (!b) return false;
  const ref = b.src, set = (f: Record<string, unknown>) => run(ed, { op: 'balcony.set', balcony: ref, ...f });
  const { width, depth } = rectSize(b.rect, b.against as Side);
  const size = (w: number, d: number) => set({ rect: resizeRect(b.rect, b.against as Side, w, d) });
  ui.add(t('Size'),
    ui.row(t('Width'), metres('balcony-width', t('Width'), width, (n) => size(n, depth))),
    ui.row(t('Depth'), metres('balcony-depth', t('Depth'), depth, (n) => size(width, n))),
    ui.row(t('Slab thickness'), metres('balcony-thickness', t('Slab thickness'), typeof v.thickness === 'number' ? v.thickness : undefined, (n) => set({ thickness: n }), fmt(b.thickness))));
  const rail = b.railing === false ? null : b.railing === true ? { style: 'glass', height: 1, material: 'glass' } : b.railing;
  const own = v.railing && typeof v.railing === 'object' ? v.railing : {};
  const rows: (HTMLElement | false)[] = [ui.row(t('Railing'), ui.seg([['', t('None')], ['on', t('On')]], rail ? 'on' : '', (on) => set({ railing: on ? true : false })))];
  if (rail && !own.component) {
    rows.push(ui.row(t('Style'), wrap(ui.seg(STYLES, rail.style, (style) => set({ railing: style === 'glass' && !own.height && !own.material ? true : { ...own, style } })))),
      ui.row(t('Railing height'), metres('balcony-railing-height', t('Railing height'), rail.height, (n) => set({ railing: { style: rail.style, ...own, height: n } }))),
      ui.row(t('Railing material'), ...ui.material(typeof own.material === 'string' ? own.material : '', rail.material, (m) => set({ railing: { style: rail.style, ...withKey(own, 'material', m) } }))));
  }
  if (railingFrom) {
    const e = h('button', { type: 'button', 'data-make-editable': '', title: t('Turn this railing into railings of their own at the same place and height, to drag, split and change like walls (one undo step)') }, t('Make railing editable')) as HTMLButtonElement;
    e.onclick = () => makeRailingEditable(ed, railingFrom);
    rows.push(e);
  }
  ui.add(t('Railing'), ...rows);
  ui.add(t('Look'), ui.row(t('Material'), ...ui.material(typeof v.material === 'string' ? v.material : '', b.material, (m) => set({ material: m }))));
  return true;
}

const withKey = (o: Record<string, unknown>, k: string, v: unknown): Record<string, unknown> => {
  const out = { ...o };
  if (v === null || v === undefined) delete out[k]; else out[k] = v;
  return out;
};
const wrap = (el: HTMLElement): HTMLElement => { el.style.flexWrap = 'wrap'; return el; };

/** A selected roof on posts (a porch roof, a carport): its size, its posts and the roof's material; [] for another roof. */
export function canopySections(ui: PieceUi, s: Selection): HTMLElement[] {
  const ed = ui.ed, target = roofOfSelection(s), house = docHouse(ed);
  if (!target || target.k !== undefined || target.w !== undefined || !house) return [];
  const roof = house.site.roofs[target.i], raw = rawRoofs(ed.raw)[target.i];
  if (!roof?.posts || !roof.rect || !raw) return [];
  const ref = roofRef(house, target.i);
  const against = (roof.against ?? [])[0] as Side | undefined;
  const { width, depth } = rectSize(roof.rect as Rect, against);
  const size = (w: number, d: number) => run(ed, { op: 'roof.set', roof: ref, rect: resizeRect(roof.rect as Rect, against, w, d) });
  const posts = (f: Record<string, unknown>) => run(ed, { op: 'canopy.set', roof: ref, ...f });
  const ownPosts = raw.posts && typeof raw.posts === 'object' && !Array.isArray(raw.posts) ? raw.posts : {};
  const out = h('div', { class: 'sec', 'data-canopy-section': '' }, h('h4', {}, t('On posts')),
    ui.row(against ? t('Width') : t('Width (x)'), metres('canopy-width', t('Width'), width, (n) => size(n, depth))),
    ui.row(against ? t('Depth') : t('Length (y)'), metres('canopy-depth', t('Depth'), depth, (n) => size(width, n))),
    ui.row(t('Post size'), metres('canopy-post-size', t('Post size'), typeof ownPosts.size === 'number' ? ownPosts.size : undefined, (n) => posts({ post_size: n }), fmt(roof.posts.size))),
    ui.row(t('Post material'), ...ui.material(typeof ownPosts.material === 'string' ? ownPosts.material : '', roof.posts.material, (m) => posts({ post_material: m }))),
    ui.row(t('Roof material'), ...ui.material(typeof raw.material === 'string' ? raw.material : '', roof.material, (m) => run(ed, { op: 'roof.set', roof: ref, material: m }))));
  return [out];
}
