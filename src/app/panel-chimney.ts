// The inspector of a chimney through the floors (#859, core/chimneys.ts): its size and place, the floors it goes
// through, how far over the roof, its material, and a fireplace opening for any floor. Every change is one command, one
// undo step. Also the button that makes one chimney of a roof's own chimney and the solid blocks under it, which nothing
// else does by itself.
import { chimneyAt, chimneyPart, chimneyRect, type Chimney } from '../core/chimneys.ts';
import { fieldUnit, showLength } from '../core/display-units.ts';
import { chimneyEnds, openingDefaults, openingFits } from '../core/ops/chimney.ts';
import { floorTitle, stackOf } from '../core/outbuild.ts';
import type { House, Rect, Side } from '../core/spec.ts';
import { CAP, chimneyStack } from '../geom/chimney.ts';
import { roofFloor } from '../geom/site.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { editRefusal, numberField, textField } from './controls.ts';
import type { Editor, Selection } from './editor.ts';
import { fmt } from './inspector.ts';
import { t } from './i18n.ts';
import { inGroup } from './panel-sections.ts';
import { plainRefusal } from './refusals.ts';
import { docHouse } from './tool-roof.ts';

interface ChimneyUi {
  ed: Editor;
  add(title: string, ...rows: (HTMLElement | null | false)[]): void;
  row(label: string, ...controls: (Node | string)[]): HTMLElement;
  material(): HTMLElement;
}
const SIDES: Side[] = ['s', 'e', 'n', 'w'];
const sideName = (s: Side): string => ({ n: t('North side'), s: t('South side'), e: t('East side'), w: t('West side') })[s];

function choice(label: string, id: string, options: [string, string][], value: string, on: (v: string) => string | undefined): HTMLSelectElement {
  const el = document.createElement('select');
  el.id = id;
  el.setAttribute('aria-label', label);
  for (const [v, text] of options) el.append(new Option(text, v, false, v === value));
  el.addEventListener('change', () => { if (on(el.value)) el.value = value; });
  return el;
}
function button(text: string, act: string, on: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.dataset.act = act;
  b.textContent = text;
  b.addEventListener('click', on);
  return b;
}

/** Where a new opening on the floor fits: the side facing down the plan first; null when no side has room. */
export function freeOpening(c: Chimney, floor: string, height: number): Side | null {
  return SIDES.find((side) => openingFits(c, height, { floor, side, ...openingDefaults(c, side, height) })) ?? null;
}

export function chimneySections(ui: ChimneyUi, s: Selection): boolean {
  const { ed } = ui, house = docHouse(ed), c = house && chimneyAt(house, s.src);
  if (!house || !c) return false;
  const nameOf = (id: string) => { const f = house.floors.find((x) => x.id === id); return f ? floorTitle(f) : id; };
  const run = (op: string, fields: Record<string, unknown>): ReturnType<typeof editRefusal> => {
    let id = s.src!;
    const refusal = editRefusal(ed, ed.edit((d) => { id = String(applyCommands(d, [{ op, chimney: s.src!, ...fields } as unknown as EditCommand])[0]?.id ?? id); }));
    if (!refusal && id !== s.src) ed.select(ed.selectionFrom({ src: id }));       // it starts on another floor: its place in the file is new
    return typeof refusal === 'string' ? plainRefusal(refusal) : refusal;
  };
  const tell = (refusal: ReturnType<typeof run>): string | undefined => {
    if (!refusal) return undefined;
    const text = typeof refusal === 'string' ? refusal : refusal.message;
    ed.toast(text);
    return text;
  };
  const metres = (id: string, label: string, value: number | null, commit: (n: number | null) => ReturnType<typeof run>, placeholder = '') => {
    const f = numberField({ unit: 'm', id, label, value: value === null ? null : fmt(value), placeholder, ambiguousAbove: 1000,
      commit: (n) => (n === value ? undefined : commit(n)) });
    const unit = document.createElement('span');
    unit.className = 'unit';
    unit.append(f.input, Object.assign(document.createElement('i'), { textContent: fieldUnit() }));
    const out = document.createDocumentFragment();
    out.append(unit, f.nodes.at(-1)!);
    return ui.row(label, out);
  };
  const some = (n: number | null, go: (n: number) => ReturnType<typeof run>) => (n === null ? t('Enter a number') : go(n));

  const start = c.floors[0]!, first = house.floors.find((f) => f.id === start)!, stack = chimneyStack(house, c), last = house.floors.find((f) => f.id === c.floors.at(-1))!;
  const starts = [...stackOf(house.floors, first)].sort((a, b) => a.z - b.z), ends = chimneyEnds(house, c);
  const name = textField<string>({ id: 'chimney-name', label: t('Name'), value: c.name ?? '', placeholder: t('Chimney'),
    parse: (text) => ({ ok: true, value: text.trim() }), commit: (x) => (x === (c.name ?? '') ? undefined : run('chimney.set', { name: x || null })) });
  ui.add(t('Chimney'),
    ui.row(t('Name'), ...name.nodes),
    metres('chimney-width', t('Width (x)'), c.size[0], (n) => some(n, (v) => run('chimney.set', { size: [v, c.size[1]] }))),
    metres('chimney-depth', t('Length (y)'), c.size[1], (n) => some(n, (v) => run('chimney.set', { size: [c.size[0], v] }))),
    metres('chimney-x', t('Middle, x'), c.at[0], (n) => some(n, (v) => run('chimney.set', { at: [v, c.at[1]] }))),
    metres('chimney-y', t('Middle, y'), c.at[1], (n) => some(n, (v) => run('chimney.set', { at: [c.at[0], v] }))),
    ui.row(t('Starts on'), choice(t('Starts on'), 'chimney-floor', starts.map((f) => [f.id, floorTitle(f)]), start, (v) => tell(run('chimney.set', { floor: v })))),
    ui.row(t('Goes up to'), choice(t('Goes up to'), 'chimney-to', [['', t('through the roof')], ...ends.slice(0, -1).map((id): [string, string] => [id, nameOf(id)])], c.through ? '' : c.floors.at(-1)!,
      (v) => tell(run('chimney.set', { to: v || null })))),
    c.through && metres('chimney-above', t('Above the roof'), c.above, (n) => run('chimney.set', { above: n }), t('automatic')),
    c.through && ui.row(t('Top'), Object.assign(document.createElement('span'), { className: 'ro',
      textContent: t('{length} above the floor of {floor}', { length: showLength(stack.z1 + CAP.h - last.z), floor: floorTitle(last) }) })),
    inGroup(ui.material(), 'appearance'));

  c.openings.forEach((o, k) => {
    const id = `fireplace-${k}`;
    const set = (fields: Record<string, unknown>) => run('chimney.opening.set', { opening: k, ...fields });
    ui.add(t('Fireplace opening · {floor}', { floor: nameOf(o.floor) }),
      ui.row(t('Floor|storey'), choice(t('Floor|storey'), `${id}-floor`, c.floors.map((f) => [f, nameOf(f)]), o.floor, (v) => tell(set({ floor: v })))),
      ui.row(t('Face'), choice(t('Face'), `${id}-face`, SIDES.map((x) => [x, sideName(x)]), o.side, (v) => {
        const side = v as Side, height = partHeight(house, c, o.floor), moved = { ...o, side }, others = { ...c, openings: c.openings.filter((_, j) => j !== k) };
        return tell(set(openingFits(others, height, moved) ? { side } : { side, ...openingDefaults(c, side, height) }));     // where it was when it fits there too
      })),
      metres(`${id}-width`, t('Width'), o.size[0], (n) => some(n, (v) => set({ size: [v, o.size[1]] }))),
      metres(`${id}-height`, t('Height'), o.size[1], (n) => some(n, (v) => set({ size: [o.size[0], v] }))),
      metres(`${id}-along`, t('From the left'), o.at[0], (n) => some(n, (v) => set({ at: [v, o.at[1]] }))),
      metres(`${id}-up`, t('Above the floor'), o.at[1], (n) => some(n, (v) => set({ at: [o.at[0], v] }))),
      metres(`${id}-depth`, t('Depth'), o.depth, (n) => some(n, (v) => set({ depth: v }))),
      button(t('Delete opening'), 'delete-fireplace', () => { tell(run('chimney.opening.delete', { opening: k })); }));
  });

  // a new opening goes on the floor looked at when the chimney passes it
  const seen = house.floors[ed.floorIndex]?.id, on = seen && c.floors.includes(seen) ? seen : start;
  const actions = document.createElement('div');
  actions.className = 'actions';
  actions.append(button(t('Add a fireplace opening on {floor}', { floor: nameOf(on) }), 'add-fireplace', () => {
    const side = freeOpening(c, on, partHeight(house, c, on));
    if (!side) return ed.toast(t('There is no room for another opening on this floor'));
    tell(run('chimney.opening.add', { floor: on, side }));
  }));
  ui.add(t('Fireplace openings'), actions);
  return true;
}
const partHeight = (house: House, c: Chimney, floor: string): number => chimneyPart(house.floors, c, c.floors.indexOf(floor));

// ---- one chimney of the pieces an older house has -------------------------------------------------------------

/** The roof chimney and the solid blocks that stand over each other with what is given, as chimney.from takes them; null
 *  when there is nothing to make a chimney of. A block of another size (a closet core beside it) is left alone. */
export function chimneyPieces(house: House, from: { roof: number } | { block: string }): { op: 'chimney.from'; roof?: string; blocks?: string[] } | null {
  const area = (r: Rect) => (r[2] - r[0]) * (r[3] - r[1]);
  const same = (a: Rect, b: Rect) => {
    const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]), d = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
    return w > 0 && d > 0 && (w * d) / Math.max(area(a), area(b)) > 0.5;
  };
  const ofRoof = (i: number): Rect | null => { const ch = house.site.roofs[i]?.chimney; return ch ? chimneyRect({ at: ch.at, size: ch.size ?? [0.6, 0.6] }) : null; };
  const own = 'block' in from ? house.floors.flatMap((f) => (f.blocks ?? []).map((b) => ({ f, b }))).find((x) => x.b.src === from.block) : null;
  const rect = 'roof' in from ? ofRoof(from.roof) : own?.b.rect ?? null;
  const floor = 'roof' in from ? house.site.roofs[from.roof] && roofFloor(house.site.roofs[from.roof]!, house) : own?.f;
  if (!rect || !floor || own?.b.chimney) return null;
  const stack = stackOf(house.floors, floor);
  const blocks = stack.flatMap((f) => (f.blocks ?? []).filter((b) => b.rect && !b.chimney && (b === own?.b || same(b.rect, rect))).map((b) => b.src));
  const roof = 'roof' in from ? from.roof : house.site.roofs.findIndex((r, i) => { const q = ofRoof(i), on = roofFloor(r, house); return !!q && !!on && stack.includes(on) && same(q, rect); });
  return { op: 'chimney.from', ...(roof >= 0 ? { roof: house.site.roofs[roof]!.src } : {}), ...(blocks.length ? { blocks } : {}) };
}

/** The button for it, for the Properties of a roof with a chimney and of a solid block; null when there is none to make. */
export function oneChimneyButton(ed: Editor, from: { roof: number } | { block: string }): HTMLButtonElement | null {
  const cmd = ed.house && chimneyPieces(ed.house, from);
  if (!cmd) return null;
  const b = button(t('Make one chimney through the floors'), 'one-chimney', () => {
    let id = '';
    const refusal = editRefusal(ed, ed.edit((d) => { id = String(applyCommands(d, [cmd as unknown as EditCommand])[0]?.id ?? ''); }));
    if (refusal) return ed.toast(typeof refusal === 'string' ? plainRefusal(refusal) : refusal.message);
    ed.select(ed.selectionFrom({ src: id }));
    ed.toast(t('It is now one chimney through the floors. Undo puts the parts back.'));
  });
  b.title = t('Replaces the chimney on the roof and the solid blocks under it with one chimney');
  return b;
}
