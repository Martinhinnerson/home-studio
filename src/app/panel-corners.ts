// Corner boards (#885) in Properties: a folded block beside the floor's settings in the House tab, where the façade is
// chosen, for this floor, its building or everything; and rows under a wall's Façade. One change is one undo step.
import { CORNER_MATERIAL, CORNER_WIDTH, CORNER_WIDTHS } from '../core/corner-boards.ts';
import type { House } from '../core/spec.ts';
import { buildingName } from './building-view.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { editRefusal, numberField, type Refusal } from './controls.ts';
import type { Editor } from './editor.ts';
import { h } from './panel.ts';
import { collapsible } from './panel-layout.ts';
import { docHouse } from './tool-roof.ts';
import { t } from './i18n.ts';

export interface CornerUi {
  ed: Editor;
  row: (label: string, ...controls: (Node | string)[]) => HTMLElement;
  material: (value: string, placeholder: string, onSet: (m: string | null) => void) => HTMLElement[];
}
export type CornerScope = 'floor' | 'building' | 'house';
type Value = boolean | { material?: string; width?: number } | null;

const floorsOf = (raw: any): any[] => (Array.isArray(raw?.floors) ? raw.floors : []).filter((f: any) => f && f.kind !== 'roof');
const valueOf = (o: any): Value => o?.corner_boards ?? null;
const stackOf = (raw: any, fi: number) => floorsOf(raw).filter((f) => (f.building ?? null) === (raw.floors[fi]?.building ?? null));

/** The scopes a floor offers, and the one its corner boards come from now. */
export function cornerScopes(raw: any, fi: number): { offers: CornerScope[]; now: CornerScope } {
  const all = floorsOf(raw), stack = stackOf(raw, fi), own = valueOf(raw.floors[fi]), others = stack.length < all.length;
  const same = stack.every((f) => JSON.stringify(valueOf(f)) === JSON.stringify(own));
  const now = own === null ? 'house' : others && same ? 'building' : 'floor';
  return { now, offers: [...(stack.length > 1 || now === 'floor' ? ['floor' as const] : []), ...(others ? ['building' as const] : []), 'house'] };
}

/** The commands that give `value` to a scope. For the house they take the floors' own away, so that all are alike. */
export function cornerCommands(raw: any, fi: number, scope: CornerScope, value: Value): Record<string, unknown>[] {
  const set = (f: any, v: Value) => ({ op: 'floor.set', floor: String(f.id), corner_boards: v });
  if (scope === 'floor') return [set(raw.floors[fi], value)];
  if (scope === 'building') return stackOf(raw, fi).map((f) => set(f, value));
  return [{ op: 'house.set', corner_boards: value || null }, ...floorsOf(raw).filter((f) => valueOf(f) !== null).map((f) => set(f, null))];
}

/** The floors with a façade that the house's boards pass over, as it is of another material than boards. */
export function passedOver(raw: any, house: House | null): string[] {
  if (!valueOf(raw) || !house) return [];
  return house.floors.filter((f) => f.facade && valueOf(floorsOf(raw).find((x) => String(x.id) === f.id)) === null
    && f.walls.some((w) => w.outer) && !f.walls.some((w) => w.corners)).map((f) => f.name || f.id);
}

const run = (ed: Editor, commands: Record<string, unknown>[]): Refusal | undefined =>
  editRefusal(ed, ed.edit((d) => { applyCommands(d, commands as unknown as EditCommand[]); }));

function choice(id: string, label: string, options: [string, string][], value: string, pick: (v: string) => void): HTMLSelectElement {
  const s = h('select', { id, 'aria-label': label }) as HTMLSelectElement;
  for (const [v, text] of options) s.append(h('option', { value: v }, text));
  s.value = value;
  s.onchange = () => pick(s.value);
  return s;
}

/** Material and width of boards that are set where `write` writes them. */
function looks(ui: CornerUi, id: string, v: Value, write: (v: Value) => Refusal | undefined): HTMLElement[] {
  const o = v && typeof v === 'object' ? v : {};
  const put = (part: { material?: string | null; width?: number | null }) => {
    const next = Object.fromEntries(Object.entries({ ...o, ...part }).filter(([, x]) => x !== null && x !== undefined));
    return write(Object.keys(next).length ? next : true);
  };
  const width = numberField({ id: `${id}-width`, label: t('Width of the corner boards'), unit: 'm', value: o.width, placeholder: String(CORNER_WIDTH), min: CORNER_WIDTHS[0], max: CORNER_WIDTHS[1], commit: (n) => put({ width: n }) });
  const row = ui.row(t('Width'), ...width.nodes);
  row.querySelector('label')?.setAttribute('for', width.input.id);
  return [ui.row(t('Material'), ...ui.material(o.material ?? '', CORNER_MATERIAL, (m) => { put({ material: m }); })), row];
}

/** The House tab's block for the floor on show; null where it has no outer walls. */
export function cornerBlock(ui: CornerUi, fi: number): HTMLElement | null {
  const { ed } = ui, raw = ed.raw, f = raw?.floors?.[fi];
  if (!f || !Array.isArray(f.walls) || !f.walls.some((w: any) => w?.outer)) return null;
  const el = collapsible(h('details', { class: 'house-more', 'data-house-more': 'corner-boards' }) as HTMLDetailsElement, 'house:corner-boards');
  const body = h('div', { class: 'corner-boards' });
  el.append(h('summary', {}, t('Corner boards')), body);
  const { offers, now } = cornerScopes(raw, fi);
  const draw = (scope: CornerScope) => {
    const v = valueOf(scope === 'house' ? raw : f), others = offers.includes('building');
    const write = (x: Value) => run(ed, cornerCommands(raw, fi, scope, x));
    const name = { floor: t('This floor'), building: f.building ? buildingName(f.building) : t('The house'), house: others ? t('All buildings') : t('Whole house') };
    const on = v === null ? (scope === 'house' ? 'off' : 'inherit') : v ? 'on' : 'off';
    body.replaceChildren(
      ...(offers.length > 1 ? [ui.row(t('Where'), choice('corners-where', t('Where'), offers.map((x) => [x, name[x]]), scope, (x) => {
        draw(x as CornerScope);
        body.querySelector<HTMLElement>('#corners-where')?.focus();
      }))] : []),
      ui.row(t('Corners'), choice('corners-on', t('Corner boards'), [
        ...(scope === 'house' ? [] : [['inherit', others ? t('As all buildings') : t('As the whole house')] as [string, string]]),
        ['on', t('Boards|corners')], ['off', t('No boards')]], on, (x) => { write(x === 'on' ? true : x === 'off' ? false : null); })),
      ...(v ? looks(ui, 'corners', v, write) : []));
    if (scope === 'house' && v) {
      const not = passedOver(raw, docHouse(ed));
      if (not.length) body.append(h('p', { class: 'sub', 'data-corners-passed': '' }, t('Not on {floors}, where the façade is not boards. Show that floor and choose it under Where to put them there too.', { floors: not.join(', ') })));
    }
    if (!f.building && Number(f.z) < 0 && f.facade === undefined) body.append(h('p', { class: 'sub' }, t('This floor has no façade, so it gets no corner boards.')));
  };
  draw(now);
  return el;
}

/** Under a wall's Façade, for one wall or several: as its floor, boards of its own, or none. */
export function cornerWallRows(ui: CornerUi, walls: { src?: string | null; v: any }[]): HTMLElement[] {
  const { ed } = ui;
  if (!walls.length || !walls.every((w) => w.src && w.v?.outer)) return [];
  const own = walls.map((w) => valueOf(w.v)), kind = (v: Value) => (v === null ? 'inherit' : v ? 'on' : 'off');
  const first = own[0]!, mixed = own.some((v) => kind(v) !== kind(first)), alike = own.every((v) => JSON.stringify(v) === JSON.stringify(first));
  const write = (x: Value) => run(ed, walls.map((w) => ({ op: 'wall.set', wall: w.src, corner_boards: x })));
  return [
    ui.row(t('Corner boards'), choice('wall-corners', t('Corner boards'), [
      ...(mixed ? [['', t('Mixed')] as [string, string]] : []),
      ['inherit', t('As the floor')], ['on', t('Boards|corners')], ['off', t('No boards')]], mixed ? '' : kind(first), (x) => { if (x) write(x === 'on' ? true : x === 'off' ? false : null); })),
    ...(first && alike ? looks(ui, 'wall-corners', first, write) : []),
  ];
}
