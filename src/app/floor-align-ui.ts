// Lining a floor's walls up with the floor above or below (#774): the line in a wall's properties with Align, the
// check and "Align outer walls with …" in the House tab, and the same as a command of Search.
import { perState } from './per-state.ts';
import { askTicks } from './ask-dialog.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { refusalWords, type Editor, type Selection } from './editor.ts';
import { msg, t, tn } from './i18n.ts';
import { capital } from './link-words.ts';
import { h } from './panel.ts';
import { named } from './rule-words.ts';
import { docHouse } from './tool-roof.ts';
import { assertCertainty, CertaintyError } from '../core/certainty.ts';
import { constraintSnap, enforceConstraints, releaseGone } from '../core/constraints.ts';
import { showLength } from '../core/display-units.ts';
import { moveWall, parseWallRef } from '../core/edit-ops.ts';
import { floorAlignCommand } from '../core/ops/floor-align.ts';
import { FLOOR_TICK, IN_LINE, outerWallsCompared, outerWallsOff, wallAgainst, type OffWall } from '../core/floor-align.ts';
import { referenceFloor } from '../core/overlay.ts';
import type { Floor } from '../core/spec.ts';

export const SIDES = ['above', 'below'] as const;
type Which = (typeof SIDES)[number];

/** The floor on show and the floors above and below it in its building. */
function around(ed: Editor) {
  const house = docHouse(ed), id = String(ed.raw?.floors?.[ed.floorIndex]?.id);
  const floor = house?.floors.find((f) => f.id === id);
  if (!house || !floor) return null;
  return { house, floor, refs: SIDES.flatMap((which) => { const ref = referenceFloor(house, id, which); return ref ? [{ which, ref }] : []; }) };
}

const nameOf = (f: Floor) => f.name || f.id;
const run = (ed: Editor, c: unknown): boolean => ed.edit((d) => { applyCommands(d, [c as EditCommand]); });

/** The move on a copy, past the same guards as the edit itself; throws what would refuse it. */
function tryMove(ed: Editor, c: Move): void {
  const doc = ed.doc!.clone(), rules = constraintSnap(doc);
  if (c.op === 'wall.move') moveWall(doc, parseWallRef(doc.raw(), c.wall), c.by);
  else floorAlignCommand(doc, c);
  if (rules) { releaseGone(doc, rules); enforceConstraints(doc, rules); }
  ed.states.guard(doc.raw());
  assertCertainty(ed.doc!.raw(), doc.raw(), []);
}

type Move = { op: 'wall.move'; wall: string; by: [number, number] } | { op: 'wall.align-floor'; floor: string; with: string; walls: string[] };

/** Why the command would be refused (a confirmed measurement, something locked); '' when it can be done. A trial on
 *  a copy, only where the house has such marks: else nothing can refuse it for them. */
let tried = { text: '', answers: new Map<string, string>() };
function refusal(ed: Editor, c: Move): string {
  const text = ed.doc!.toString();
  if (!ed.states.locked && !text.includes('confirmed')) return '';
  if (tried.text !== text) tried = { text, answers: new Map() };
  const key = `${ed.states.locked} ${JSON.stringify(c)}`;
  let why = tried.answers.get(key);
  if (why === undefined) {
    try { tryMove(ed, c); why = ''; } catch (e) {
      why = e instanceof CertaintyError ? t('{what} is confirmed. Unlock its measurement to change it.', { what: capital(named(ed.raw, e.result.violations[0]?.id ?? '')) }) : refusalWords(e);
    }
    tried.answers.set(key, why);
  }
  return why;
}

const distance = (off: number) => showLength(Math.abs(off));

/** Properties of one straight wall: how it lies against the floor above and below, and Align. */
export function wallFloorRows(ed: Editor, s: Selection): HTMLElement[] {
  const a = around(ed), index = a?.floor.walls.findIndex((w) => w.src === s.src) ?? -1;
  if (!a || index < 0 || ed.alternative) return [];
  return a.refs.flatMap(({ which, ref }) => {
    const m = wallAgainst(a.house, a.floor.id, index, ref.id);
    if (!m) return [];
    const floor = nameOf(ref), straight = Math.abs(m.off) <= IN_LINE;
    const text = straight ? t('In line with {floor}', { floor })
      : m.how === 'centre' ? t('{distance} from {floor}’s wall', { distance: distance(m.off), floor })
        : m.off > 0 ? t('{distance} outside {floor}’s wall', { distance: distance(m.off), floor })
          : t('{distance} inside {floor}’s wall', { distance: distance(m.off), floor });
    const box = h('div', { class: 'floor-align', 'data-floor-align': which }, h('span', { class: 'ro' }, text));
    box.append(h('div', { class: 'sub' }, m.how === 'face' ? t('Outer faces compared.') : t('Centre lines compared.')));
    if (!straight) {
      const move: Move = { op: 'wall.move', wall: s.src!, by: m.by }, why = refusal(ed, move);
      const b = h('button', { type: 'button', 'data-act': `align-${which}`, title: why || t('Move this wall into line with {floor}. Joined walls and rooms follow.', { floor }) }, t('Align|wall')) as HTMLButtonElement;
      b.disabled = !!why;
      b.onclick = () => { if (run(ed, move)) ed.select(ed.selectionFrom({ src: s.src! })); };   // the wall stays selected
      box.append(b);
      if (why) box.append(h('div', { class: 'sub' }, why));
    }
    return [box];
  });
}

/** Which way a wall faces or lies, for the dialog's rows. */
function side(w: OffWall): string {
  // the outward way: against the move for a wall that stands outside
  const k = w.match.off > 0 ? -1 : 1, x = w.match.by[0] * k, y = w.match.by[1] * k;
  const word = Math.abs(x) > Math.abs(y) ? (x > 0 ? msg('East wall') : msg('West wall')) : y > 0 ? msg('North wall') : msg('South wall');
  return t(word);
}

/** The dialog: the outer walls that are off, a tick box each; what is ticked moves in one step of undo. */
export async function alignFloor(ed: Editor, which: Which): Promise<void> {
  const look = () => {
    const a = around(ed), ref = a?.refs.find((r) => r.which === which)?.ref;
    return a && ref && !ed.alternative ? { a, ref, off: outerWallsOff(a.house, a.floor.id, ref.id) } : null;
  };
  const plan = look();
  if (!plan) return;
  const floor = nameOf(plan.ref);
  if (!plan.off.length) return void ed.toast(t('No outer wall is off {floor}’s by less than {max}.', { floor, max: showLength(0.5) }));
  const command = (walls: string[]) => ({ op: 'wall.align-floor' as const, floor: plan.a.floor.id, with: plan.ref.id, walls });
  const rows = plan.off.map((w) => {
    const why = refusal(ed, command([w.wall])), far = Math.abs(w.match.off) > FLOOR_TICK;
    const words = { wall: side(w), length: showLength(w.length), distance: distance(w.match.off) };
    return {
      value: w.wall, ticked: !far, off: !!why,
      label: w.match.off > 0 ? t('{wall}, {length} long: {distance} outside', words) : t('{wall}, {length} long: {distance} inside', words),
      note: why,
    };
  });
  const walls = await askTicks(t('Align outer walls with {floor}', { floor }), [
    t('{floor} stays as it is. The ticked walls of {own} move so their outer faces line up with it. Joined walls and rooms follow.', { floor, own: nameOf(plan.a.floor) }),
    rows.some((r) => !r.ticked && !r.off) ? t('Walls more than {max} off start unticked: they may stand further out on purpose.', { max: showLength(FLOOR_TICK) }) : '',
  ], rows, t('Apply'));
  if (!walls?.length) return;
  const now = look();
  if (!now || JSON.stringify(now.off) !== JSON.stringify(plan.off)) return void ed.toast(t('The house was changed meanwhile. Nothing was moved.'));
  ed.select(null);
  let left: { wall: string }[] = [];
  if (!ed.edit((d) => { left = (applyCommands(d, [command(walls) as EditCommand])[0] as { left?: typeof left }).left ?? []; })) return;
  // the walls that could not be brought into line, named as the list named them
  const still = left.flatMap((l) => {
    const { wi } = parseWallRef(ed.raw, l.wall), w = plan.off.find((x) => x.index === wi);
    return w ? [t('{wall}, {length} long', { wall: side(w), length: showLength(w.length) })] : [];
  });
  const done = still.length ? t('Still off: {walls}. Walls in one straight line move together.', { walls: still.join('; ') })
    : tn(walls.length, '{n} wall is in line with {floor}.', '{n} walls are in line with {floor}.', { floor });
  ed.toast(done, { label: t('Undo'), run: () => ed.undo() });
}

/** The House tab: the check for the floor on show, and the action, for the floor above and below. */
export function floorAlignSection(ed: Editor): HTMLElement | null {
  const a = around(ed);
  if (!a || ed.alternative) return null;
  const rows = a.refs.flatMap(({ which, ref }) => {
    const floor = nameOf(ref);
    // once per state of the house (#786): the panel is drawn for every change and selection
    const n = perState(a.house, `walls off ${a.floor.id} ${ref.id}`, () => (outerWallsCompared(a.house, a.floor.id, ref.id) ? outerWallsOff(a.house, a.floor.id, ref.id).length : -1));
    if (n < 0) return [];
    const said = h('div', { class: 'sub' }, n ? tn(n, '{n} outer wall is off {floor}’s.', '{n} outer walls are off {floor}’s.', { floor }) : t('Outer walls in line with {floor}.', { floor }));
    if (!n) return [h('div', { 'data-floor-align': which }, said)];
    const b = h('button', { type: 'button', 'data-act': `align-floor-${which}` }, t('Align outer walls with {floor}…', { floor })) as HTMLButtonElement;
    b.onclick = () => { void alignFloor(ed, which); };
    return [h('div', { 'data-floor-align': which }, said, h('div', { class: 'actions' }, b))];
  });
  if (!rows.length) return null;
  return h('section', { class: 'room-list', 'aria-label': t('Walls against other floors') }, h('h4', {}, t('Walls against other floors')), ...rows);
}

/** For Search: a row for the floor above and one for the floor below. */
export function floorAlignCommands(ed: Editor): { id: string; which: Which; name: string; reason: string; run: () => void }[] {
  const a = ed.doc ? around(ed) : null;
  return SIDES.map((which) => {
    const ref = a?.refs.find((r) => r.which === which)?.ref;
    const name = ref ? t('Align outer walls with {floor}…', { floor: nameOf(ref) }) : which === 'above' ? t('Align outer walls with the floor above…') : t('Align outer walls with the floor below…');
    const reason = !a ? t('Open a house first.') : !ref ? (which === 'above' ? t('No floor above') : t('No floor below'))
      : ed.alternative ? t('You are looking at “{name}”. Go back to the house to change it.', { name: ed.alternative }) : '';
    return { id: `align-floor:${which}`, which, name, reason, run: () => { void alignFloor(ed, which); } };
  });
}
