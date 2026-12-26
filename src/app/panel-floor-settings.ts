// Move a floor up or down, or delete it (#754): the buttons under "Settings for this floor" in the House tab, and
// the same three as commands of Search. Each is one floor.move or floor.delete and one step of undo.
import { askCareful } from './ask-dialog.ts';
import { buildingName } from './building-view.ts';
import { manyBuildings } from './building-floors.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { refusalWords, type Editor } from './editor.ts';
import { deleteLosses, floorAfterDelete, floorBlock, stackFloors, tryFloor, type FloorAct, type Losses } from './floor-change.ts';
import { h } from './panel.ts';
import { docHouse } from './tool-roof.ts';
import { rawRoofs } from '../core/roof-level.ts';
import { showLength } from '../core/display-units.ts';
import { msg, t, tn } from './i18n.ts';

export interface FloorAction {
  act: FloorAct;
  id: string;
  label: string;
  /** what pressing it does */ tip: string;
  /** why it cannot be pressed; '' when it can */ reason: string;
  run: () => void;
}

/** The floor on show and its building, or null where there is none (no house). */
function shownFloor(ed: Editor) {
  const house = docHouse(ed), id = String(ed.raw?.floors?.[ed.floorIndex]?.id);
  const floor = house?.floors.find((f) => f.id === id);
  return house && floor ? { house, floor, stack: stackFloors(house, id) } : null;
}

type Shown = NonNullable<ReturnType<typeof shownFloor>>;

const floorName = (s: Shown, id: string): string => {
  const f = s.house.floors.find((x) => x.id === id);
  if (!f) return id;
  return manyBuildings(s.house.floors as any) && (f.building ?? f.name) !== f.name ? `${buildingName(f.building ?? null)} · ${f.name}` : f.name;
};

const commandFor = (act: FloorAct, floor: string, force = false): EditCommand =>
  (act === 'delete' ? { op: 'floor.delete', floor, ...(force ? { force: true } : {}) } : { op: 'floor.move', floor, to: act }) as unknown as EditCommand;

function reasonFor(ed: Editor, s: Shown, act: FloorAct): string {
  const b = floorBlock(s.house, s.floor.id, act);
  if (b === 'only-floor') return t('It is the only floor of the house, and a house needs one.');
  if (b === 'only-to-move') return t('There is no other floor to change places with.');
  if (b === 'top') return t('It is already the top floor.');
  if (b === 'bottom') return t('It is already the lowest floor.');
  if (b) return t('Stairs on {floor} lead up to this floor. Delete the stairs first.', { floor: floorName(s, b.stairsOn) });
  return guardReason(ed, s.floor.id, act);
}

// The command's own refusals (a confirmed measurement that would change, something locked) take a trial on a copy,
// some 100 ms. Only a house with such marks needs it before the press, and one answer serves until the house changes.
let tried = { text: '', answers: new Map<string, string>() };
function guardReason(ed: Editor, id: string, act: FloorAct): string {
  const text = ed.doc!.toString();
  if (!ed.states.locked && !text.includes('confirmed')) return '';
  if (tried.text !== text) tried = { text, answers: new Map() };
  const key = `${act} ${id} ${ed.states.locked}`;
  let why = tried.answers.get(key);
  if (why === undefined) {
    try { tryFloor(ed as any, commandFor(act, id, act === 'delete')); why = ''; } catch (e) { why = refusalWords(e); }
    tried.answers.set(key, why);
  }
  return why;
}

/** Put the floor with this id on show: the list of floors follows when the model is drawn again. */
function show(ed: Editor, id: string | undefined, rerender: () => void): void {
  const i = (ed.raw?.floors ?? []).findIndex((f: any) => String(f?.id) === id);
  if (i >= 0) ed.vp.floor = i;
  rerender();
}

const OTHER: Record<string, string> = {
  'saved view': msg('saved views'), sheet: msg('drawing sheets'), 'sheet view': msg('drawing sheets'), constraint: msg('rules'),
  collection: msg('collections'), circuit: msg('circuits'), 'spatial sensor': msg('sensor settings'), 'garden thing': msg('things in the garden'),
  'garden thing on its level': msg('things in the garden'), grid: msg('the electricity meter’s place'),
};

/** The dialog's paragraphs: what goes with the floor. */
function lossText(s: Shown, l: Losses): string[] {
  const parts = [
    l.walls ? tn(l.walls, '{n} wall', '{n} walls') : '',
    l.rooms ? tn(l.rooms, '{n} room', '{n} rooms') : '',
    l.stairs ? tn(l.stairs, '{n} stair', '{n} stairs') : '',
    l.things ? tn(l.things, '{n} thing', '{n} things') : '',
  ].filter(Boolean);
  const other = [...new Set(l.other.map((w) => t(OTHER[w] ?? msg('other parts of the house file'))))];
  const building = s.floor.building && s.stack.length === 1;
  return [
    parts.length ? t('Goes with it: {list}.', { list: parts.join(', ') }) : t('The floor is empty.'),
    l.links ? tn(l.links, '{n} Home Assistant link is removed from the house file. Home Assistant itself is not changed.', '{n} Home Assistant links are removed from the house file. Home Assistant itself is not changed.') : '',
    l.confirmed ? tn(l.confirmed, '{n} confirmed measurement goes with it.', '{n} confirmed measurements go with it.') : '',
    l.roofsMoved && l.roofTo ? tn(l.roofsMoved, 'The roof moves to {floor}.', '{n} roofs move to {floor}.', { floor: floorName(s, l.roofTo) }) : '',
    l.roofsGone ? tn(l.roofsGone, '{n} roof is removed.', '{n} roofs are removed.') : '',
    other.length ? t('Also changed or removed: {list}.', { list: other.join(', ') }) : '',
    building ? t('It is the only floor of {building}, so the building goes too.', { building: buildingName(s.floor.building!) }) : '',
    l.down > 0.0005 ? t('The floors above come down {length}.', { length: showLength(l.down) })
      : l.floorsAbove ? t('The floors above stay at their height.') : '',
    t('Undo brings it back.'),
  ].filter(Boolean);
}

async function remove(ed: Editor, id: string, rerender: () => void): Promise<void> {
  const look = () => {
    const s = shownFloor(ed);
    if (!s || s.floor.id !== id || ed.alternative || reasonFor(ed, s, 'delete')) return null;
    const trial = tryFloor(ed as any, commandFor('delete', id, true));
    // force is given only for what the dialog lists
    return { s, force: !!trial.change.refs?.length, text: lossText(s, deleteLosses(s.house, ed.doc!, id, trial)) };
  };
  let plan: ReturnType<typeof look>;
  try { plan = look(); } catch (e) { return void ed.toast(refusalWords(e)); }     // a rule in the way
  if (!plan) return rerender();
  const name = floorName(plan.s, id);
  if (!await askCareful(t('Delete “{name}”?', { name }), plan.text, t('Delete floor'))) return;
  const now = look();
  if (!now || now.text.join('\n') !== plan.text.join('\n')) return void ed.toast(t('The house was changed meanwhile. Nothing was deleted.'));
  const next = floorAfterDelete(now.s.house, id);
  ed.select(null);
  if (!ed.edit((d) => { applyCommands(d, [commandFor('delete', id, now.force)]); })) return;
  show(ed, next, rerender);
  ed.toast(t('Deleted “{name}”. Undo brings it back.', { name }), { label: t('Undo'), run: () => ed.undo() });
}

function move(ed: Editor, id: string, act: 'up' | 'down', rerender: () => void): void {
  const s = shownFloor(ed);
  if (!s || s.floor.id !== id || ed.alternative || reasonFor(ed, s, act)) return rerender();
  const p = s.stack.findIndex((f) => f.id === id), other = s.stack[p + (act === 'up' ? 1 : -1)]!;
  let trial: ReturnType<typeof tryFloor>;
  try { trial = tryFloor(ed as any, commandFor(act, id)); } catch (e) { return void ed.toast(refusalWords(e)); }
  const { change, after } = trial;
  ed.select(null);
  if (!ed.edit((d) => { applyCommands(d, [commandFor(act, id)]); })) return;
  show(ed, id, rerender);
  const roofs = rawRoofs(after.raw()).some((r: any) => r?.floor === id || r?.floor === other.id);
  const words = [
    act === 'up' ? t('{floor} is now above {other}.', { floor: floorName(s, id), other: floorName(s, other.id) })
      : t('{floor} is now below {other}.', { floor: floorName(s, id), other: floorName(s, other.id) }),
    change.stairs?.length ? t('Check the stairs: they lead somewhere else now.') : '',
    roofs ? t('Check the roof: it stays with its floor.') : '',
  ].filter(Boolean).join(' ');
  ed.toast(words, { label: t('Undo'), run: () => ed.undo() });
}

/** Move up, Move down and Delete for the floor on show. */
export function floorActions(ed: Editor, rerender: () => void = () => {}): FloorAction[] {
  const s = ed.doc ? shownFloor(ed) : null;
  const p = s ? s.stack.findIndex((f) => f.id === s.floor.id) : -1;
  const looking = ed.alternative ? t('You are looking at “{name}”. Go back to the house to change it.', { name: ed.alternative }) : '';
  const action = (act: FloorAct, label: string, tip: string, run: () => void): FloorAction =>
    ({ act, id: `floor-${act}`, label, tip, run, reason: looking || (s ? reasonFor(ed, s, act) : t('Open a house first.')) });
  const id = s?.floor.id ?? '';
  const beside = (k: number) => s?.stack[p + k];
  const up = beside(1), down = beside(-1);
  return [
    action('up', t('Move up'), s && up ? t('Changes places with {floor}, above.', { floor: floorName(s, up.id) }) : '', () => move(ed, id, 'up', rerender)),
    action('down', t('Move down'), s && down ? t('Changes places with {floor}, below.', { floor: floorName(s, down.id) }) : '', () => move(ed, id, 'down', rerender)),
    action('delete', t('Delete this floor…'), t('Asks first and says what goes with the floor.'), () => { void remove(ed, id, rerender); }),
  ];
}

/** The buttons and, for what cannot be done, why. */
export function floorButtons(ed: Editor, rerender: () => void): HTMLElement {
  const box = h('div', { 'data-floor-buttons': '' }), row = h('div', { class: 'actions' });
  const actions = floorActions(ed, rerender);
  for (const a of actions) {
    const b = h('button', { type: 'button', 'data-floor-act': a.act, title: a.reason || a.tip }, a.label) as HTMLButtonElement;
    if (a.act === 'delete') b.className = 'danger';
    b.disabled = !!a.reason;
    b.onclick = a.run;
    row.append(b);
  }
  box.append(row);
  // said under the buttons, as a phone has no tooltips; "already the top floor" needs no words
  const plain = [t('It is already the top floor.'), t('It is already the lowest floor.')];
  for (const why of new Set(actions.map((a) => a.reason).filter((r) => r && !plain.includes(r)))) box.append(h('div', { class: 'sub' }, why));
  return box;
}
