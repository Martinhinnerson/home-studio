// The Stairs section of a selected stair (#733): kind, turn, direction, width, start height, railing, what is under the steps (#893) and
// steps per flight, and as read-only figures the steps, the rise per step and the tread depth with their
// warnings. Every change is one stair.set, one undo step.
import { fieldUnit, showLength } from '../core/display-units.ts';
import { floorAbove } from '../core/ops/stair.ts';
import type { Side, Stair } from '../core/spec.ts';
import { stairLayout, stairProblems } from '../geom/stair-layout.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { componentFields, mergedThing } from './component-logic.ts';
import { editRefusal, numberField, textField, type Refusal } from './controls.ts';
import type { Editor, Selection } from './editor.ts';
import { fmt } from './inspector.ts';
import { flightCounts, flightFields, kindFields, railingFields, treadText, turnFields, upFields, widthFields, widthLimit } from './stair-section.ts';
import { problemText, stepSize } from './stair-words.ts';
import { docHouse } from './tool-roof.ts';
import { SPIRAL_POLE } from '../geom/stair-wedges.ts';
import { flightList, frameOf, leastSpiral, plainKind, wedged, type StairKind } from './tool-stair.ts';
import { underRow } from './stair-under.ts';
import { t } from './i18n.ts';
import { makeRailingEditable } from './railing-actions.ts';

interface StairUi {
  ed: Editor;
  add(title: string, ...rows: (HTMLElement | null | false)[]): void;
  row(label: string, ...controls: (Node | string)[]): HTMLElement;
  seg(options: [string, string][], current: string, pick: (k: string) => void): HTMLElement;
}

/** False when the stair cannot be read: the file's keys under Advanced are then all there is. */
export function stairSections(ui: StairUi, s: Selection): boolean {
  const { ed } = ui, [, fi, , k] = s.path as [string, number, string, number];
  const raw = ed.raw?.floors?.[fi], house = docHouse(ed);     // of the file as it is now: ed.house follows only when rebuilt
  const floor = house?.floors.find((x) => x.id === raw?.id), st: Stair | undefined = floor?.stairs[k], own = raw?.stairs?.[k];
  if (!house || !floor || !st || !own) return false;
  const L = stairLayout(st, floor.height), f = frameOf(st), above = floorAbove(house, house.floors.indexOf(floor));

  const set = (fields: Record<string, unknown>): Refusal | undefined => (Object.keys(fields).length
    ? editRefusal(ed, ed.edit((d) => { applyCommands(d, [{ op: 'stair.set', stair: s.src!, ...fields } as unknown as EditCommand]); })) : undefined);
  const setWell = (shape: string) => void ed.edit((d) => { applyCommands(d, [{ op: 'stairwell.set', stair: s.src!, shape } as unknown as EditCommand]); });
  const select = (id: string, label: string, options: [string, string][], value: string, pick: (k: string) => void) => {
    const el = document.createElement('select');
    el.id = id;
    el.append(...options.map(([v, text]) => new Option(text, v)));
    el.value = value;
    el.onchange = () => pick(el.value);
    return ui.row(label, el);
  };
  const metres = (id: string, label: string, value: number, min: number, max: number | undefined, commit: (n: number) => Record<string, unknown>) => {
    const field = numberField({ unit: 'm', id, label, value: fmt(value), required: true, min, max,
      commit: (n) => (n === null || Math.abs(n - value) < 5e-4 ? undefined : set(commit(n))) });
    const unit = document.createElement('span'), i = document.createElement('i');
    unit.className = 'unit';
    i.textContent = fieldUnit();
    unit.append(field.input, i);
    const out = document.createDocumentFragment();
    out.append(unit, field.nodes.at(-1)!);
    return ui.row(label, out);
  };
  const figure = (id: string, label: string, text: string) => {
    const el = document.createElement('span');
    el.className = 'ro';
    el.id = id;
    el.textContent = text;
    return ui.row(label, el);
  };
  const note = (kind: string, cls: string, text: string) => {
    const el = document.createElement('div');
    el.className = cls;
    el.dataset[kind] = '';
    el.textContent = text;
    return el;
  };

  const merged = mergedThing(ed.raw, own, 'stair');
  const componentRails = componentFields(ed.raw, own, 'stair').some((c) => c.key === 'railing');   // "no rail" would only bring the component's back
  const round = f.kind === 'spiral', wedges = wedged(f.kind), turns = round || plainKind(f.kind) === 'l' || plainKind(f.kind) === 'u';
  const rails: [string, string][] = round ? [['none', t('No rail')], [f.turn === 'left' ? 'right' : 'left', t('Outer edge')]] : [['none', t('No rail')], ['left', t('Left')], ['right', t('Right')], ['both', t('Both')]];
  const flights = textField<number[] | undefined | null>({ id: 'stair-own-flights', label: round ? t('Steps') : wedges ? t('Straight steps') : t('Steps per flight'), value: round ? String(st.steps ?? '') : st.flights?.join(', ') ?? '',
    placeholder: flightCounts(L).join(', '),
    parse: (text) => {
      const list = flightList(text, wedges ? 0 : 1), got = flightFields(st, L, list);
      return typeof got === 'string' ? { ok: false, message: got } : { ok: true, value: list };
    },
    commit: (list) => { const got = flightFields(st, L, list); return typeof got === 'string' ? got : set(got); } });
  const limit = widthLimit(st), degrees = f.degrees ?? 360, pole = f.pole ?? SPIRAL_POLE;
  const turnBy = numberField({ unit: '°', id: 'stair-own-degrees', label: t('Turns by'), value: String(degrees), required: true, min: 90, max: 1080,
    commit: (n) => (n === null || n === degrees ? undefined : set({ degrees: n === 360 ? null : n })) });
  const degreeUnit = Object.assign(document.createElement('span'), { className: 'unit' });
  degreeUnit.append(turnBy.input, Object.assign(document.createElement('i'), { textContent: '°' }));

  ui.add(t('Stairs'),
    select('stair-own-kind', t('Kind'), [['straight', t('Straight')], ['landing', t('Straight, landing halfway')], ['l', t('L (quarter turn)')], ['u', t('U (half turn)')],
      ['lw', t('L with wedge steps')], ['uw', t('U with wedge steps')], ['spiral', t('Spiral stair')]],
      f.kind, (kind) => set(kindFields(st, L, kind as StairKind))),
    turns && ui.row(t('Turns'), ui.seg([['right', t('Right')], ['left', t('Left')]], f.turn, (turn) => set(turnFields(st, turn as 'left' | 'right')))),
    select('stair-own-up', t('Climbs towards'), [['n', t('North')], ['e', t('East')], ['s', t('South')], ['w', t('West')]], f.up, (up) => set(upFields(st, up as Side))),
    wedges && select('stair-own-winders', t('Wedge steps'), (st.shape === 'l' ? [2, 3, 4, 5, 6] : [4, 6, 8, 10, 12]).map((n): [string, string] => [String(n), String(n)]), String(st.winders), (n) => set({ winders: Number(n), ...(st.steps ? { steps: st.steps } : {}) })),
    round && ui.row(t('Turns by'), degreeUnit, turnBy.nodes.at(-1)!),
    round ? metres('stair-own-width', t('Diameter'), f.across, Math.min(leastSpiral(pole), f.across), undefined, (n) => widthFields(st, n)) : metres('stair-own-width', t('Width'), f.width, Math.min(0.5, f.width), limit === undefined ? undefined : Math.max(limit, f.width), (n) => widthFields(st, n)),
    round && metres('stair-own-pole', t('Pole'), pole, 0.02, Math.max(pole, f.across - 0.8), (n) => ({ pole: n })),
    metres('stair-own-z', t('Starts at'), st.z ?? 0, Math.min(0, st.z ?? 0), undefined, (n) => ({ z: n })),
    select('stair-own-railing', t('Railing sides'), rails.filter(([v]) => v !== 'none' || !componentRails), st.railing ?? 'none', (v) => set(railingFields(merged.railing, v))),
    !!st.railing && st.railing !== 'none' && ui.row('', editableButton(ed, s.src!)),
    underRow(ed, [s], (l, ...c) => ui.row(l, ...c)),
    round && !!above && select('stair-own-well', t('Opening above'), [['round', t('Round')], ['square', t('Square')]], st.well_shape ?? 'round', setWell),
    ui.row(round ? t('Steps') : wedges ? t('Straight steps') : t('Steps per flight'), ...flights.nodes),
    !round && figure('stair-own-steps', t('Steps'), String(L.steps)),
    figure('stair-own-riser', t('Rise per step'), stepSize(L.riser)),
    figure('stair-own-going', round || wedges ? t('Depth on the walking line') : t('Tread depth'), treadText(L)),
    ...stairProblems(st, floor.height, above).map((p) => note('stairWarning', 'err', problemText(p))),
    !above && st.rise === undefined && note('stairTop', 'sub', t('There is no floor above: it climbs {rise}.', { rise: showLength(L.rise) })));
  return true;
}

/** #764: the stair's railing as railings of their own that follow the flight, to drag along it and restyle. */
function editableButton(ed: Editor, from: string): HTMLElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.dataset.makeEditable = '';
  b.textContent = t('Make railing editable');
  b.title = t('Turn the stair\'s railing into railings of their own that follow the flight, to drag their ends along it and change their style, height and material (one undo step)');
  b.onclick = () => makeRailingEditable(ed, from);
  return b;
}
