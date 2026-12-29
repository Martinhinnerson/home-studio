// The House tab's folded "Foundation" block (#379): how the house meets the ground. Every change is one
// foundation.set command, so one undo step. The body, with the report, is built only while the block is open.
import { applyCommands, type EditCommand } from './commands.ts';
import { editRefusal, inlineError, numberField, type Refusal } from './controls.ts';
import type { Editor } from './editor.ts';
import { h } from './panel.ts';
import { collapsible } from './panel-layout.ts';
import { docHouse } from './tool-roof.ts';
import { t } from './i18n.ts';
import { openingSrc } from '../core/ops/window-well.ts';
import { analyseFoundation, baseFootprint, buildingAlone, FOUNDATION_TYPES, type FoundationType } from '../geom/foundation.ts';
import type { Surface } from '../geom/cut-fill.ts';
import { addStep, defaultOf, editStep, FIELD_NAMES, fieldsFor, removeStep, summaryOf, TYPE_LINES, TYPE_NAMES, type Step } from './foundation-logic.ts';

/** `building`: a detached building's own foundation (#640), null the house's. */
export function foundationBlock(ed: Editor, building: string | null = null): HTMLElement {
  const el = collapsible(h('details', { class: 'house-more foundation', 'data-house-more': 'foundation', 'data-foundation-of': building ?? '' }) as HTMLDetailsElement, 'house:foundation');
  const others = !!ed.house?.floors.some((x) => x.building);
  el.append(h('summary', {}, building ? t('Foundation of {building}', { building }) : others ? t('Foundation of the house') : t('Foundation')));
  const fill = () => { if (el.open && el.children.length === 1) el.append(body(ed, building)); };
  el.addEventListener('toggle', fill);
  fill();
  return el;
}

function body(ed: Editor, building: string | null): HTMLElement {
  const root = h('div', { class: 'foundation-body' });
  const whole = docHouse(ed);                 // of the file as it is now: ed.house follows only when rebuilt
  // a detached building is looked at alone, straight in its own metres, over the ground as it sees it
  const alone = whole && building ? buildingAlone(whole, building) : null;
  const house = alone?.house ?? whole, ground: Surface | undefined = alone?.ground;
  const base = house && baseFootprint(house);
  if (!house || !base) {
    root.append(h('div', { class: 'sub' }, building ? t('Draw the outer walls of the building first.') : t('Draw the outer walls of the house first.')));
    return root;
  }
  const f = house.foundation, type: FoundationType = f?.type ?? 'slab';
  const send = (fields: Record<string, unknown>): Refusal | undefined =>
    editRefusal(ed, ed.edit((d) => { applyCommands(d, [{ op: 'foundation.set', ...(building ? { building } : {}), ...fields } as EditCommand]); }));
  const row = (label: string, id: string, ...nodes: Node[]) => h('div', { class: 'row' }, h('label', { for: id }, label), h('div', { class: 'vals' }, ...nodes));

  if (building) root.append(h('div', { class: 'sub', 'data-foundation-whose': '' }, t('For {building} only. The house and the other buildings are not changed.', { building })));
  else if (house.floors.some((x) => x.building)) root.append(h('div', { class: 'sub', 'data-foundation-whose': '' }, t('For the house only. Each other building has its own: choose its floor.')));

  const select = h('select', { id: 'fnd-type', 'aria-label': t('Foundation type') }) as HTMLSelectElement;
  for (const k of FOUNDATION_TYPES) select.append(h('option', { value: k }, !f && k === 'slab' ? t('Slab (default)') : t(TYPE_NAMES[k])));
  select.value = type;
  const selectError = inlineError(select);
  select.onchange = () => {
    const refused = send({ type: select.value });
    if (refused) selectError.set(typeof refused === 'string' ? refused : refused.message);
  };
  root.append(row(t('Type'), 'fnd-type', select, selectError.el), h('div', { class: 'sub', 'data-foundation-line': '' }, t(TYPE_LINES[type])));

  let report: ReturnType<typeof analyseFoundation> = null, failed = '';
  try { report = analyseFoundation(house, undefined, ground); } catch (e) { failed = e instanceof Error ? e.message : String(e); }

  for (const key of fieldsFor(type)) {
    const field = numberField({
      id: `fnd-${key}`, label: t(FIELD_NAMES[key]), unit: 'm', value: f?.[key], placeholder: String(defaultOf(key, house, report) ?? ''),
      ...(key === 'level' ? { ambiguousAbove: 10000 } : {}),
      commit: (v) => send({ [key]: v }),
    });
    root.append(row(t(FIELD_NAMES[key]), field.input.id, ...field.nodes));
  }
  if (type === 'walkout' && f?.level !== undefined) root.append(h('div', { class: 'sub' }, t('The level is set, so the height above the lowest ground is not used. Empty the level to use it.')));

  if (type === 'stepped') {
    const axis = h('select', { id: 'fnd-axis', 'aria-label': t('Steps run along') }) as HTMLSelectElement;
    // in a building at an angle x and y are its own, not the compass's
    const turned = !!alone?.frame?.rot;
    axis.append(h('option', { value: 'x' }, turned ? t('Along its own x') : t('West to east (x)')), h('option', { value: 'y' }, turned ? t('Along its own y') : t('South to north (y)')));
    axis.value = f?.axis ?? 'x';
    axis.onchange = () => { send({ axis: axis.value }); };
    root.append(row(t('Steps run along'), 'fnd-axis', axis));
    const steps: Step[] = f?.steps ?? [];
    steps.forEach((step, i) => {
      const set = h('fieldset', { 'data-step-row': String(i) }, h('legend', {}, t('Step {n}', { n: i + 1 })));
      for (const [key, label] of [['at', t('Starts at')], ['level', t('Floor offset')]] as const) {
        const field = numberField({
          id: `fnd-step-${i}-${key}`, label: `${t('Step {n}', { n: i + 1 })}: ${label}`, unit: 'm', value: step[key], required: true, ambiguousAbove: 10000,
          commit: (v) => send({ steps: editStep(steps, i, key, v!) }),
        });
        set.append(row(label, field.input.id, ...field.nodes));
      }
      const remove = h('button', { type: 'button', 'data-remove-step': String(i) }, t('Remove step')) as HTMLButtonElement;
      remove.onclick = () => { send({ steps: removeStep(steps, i) }); };
      set.append(h('div', { class: 'actions' }, remove));
      root.append(set);
    });
    const add = h('button', { type: 'button', 'data-add-step': '' }, t('Add a step')) as HTMLButtonElement;
    add.onclick = () => { send({ steps: addStep(steps, f?.axis ?? 'x', base.rect) }); };
    root.append(h('div', { class: 'actions' }, add));
  }

  root.append(h('div', { class: 'sub', 'data-foundation-drawn': '' }, f
    ? t('3D draws the foundation as set: slabs at their levels, walls and piers. Floors keep their own height, so another level shows as a gap. Piers are not counted as concrete.')
    : t('Nothing is written in the file yet: a slab is assumed, and 3D draws no foundation until you set something here.')));

  if (failed) root.append(h('div', { class: 'err' }, failed));
  if (report) {
    const s = summaryOf(report, base.floor.name, f, !!building);
    const list = h('dl', { class: 'foundation-figures', 'data-foundation-figures': '' });
    for (const [name, value] of s.figures) list.append(h('dt', {}, name), h('dd', {}, value));
    root.append(list);
    if (!s.problems.length) root.append(h('div', { class: 'sub', 'data-foundation-ok': '' }, t('No problems found.')));
    for (const p of s.problems) root.append(h('div', { class: 'elec-warn', 'data-foundation-problem': '' }, p));
    // windows and doors under the ground: a window well at each of them, in one step (#890)
    const without = report.doors.filter((d) => d.kind === 'buried' && !d.well).map((d) => d.id).concat((report.windows ?? []).filter((w) => !w.well).map((w) => w.id));
    const refs = without.flatMap((id) => {
      const m = /^(.*)\.ops\[(\d+)\]$/.exec(id), wall = house.floors.flatMap((x) => x.walls).find((w) => w.src === m?.[1]), src = wall && openingSrc(ed.raw, wall, wall.ops[Number(m![2])]!);
      return src ? [src] : [];
    });
    if (refs.length) {
      const add = h('button', { type: 'button', 'data-add-wells': '' }, t('Add window wells')) as HTMLButtonElement;
      add.onclick = () => { ed.edit((d) => { applyCommands(d, refs.map((opening) => ({ op: 'opening.set', opening, window_well: true }) as unknown as EditCommand)); }); };
      root.append(h('div', { class: 'actions' }, add));
    }
  }
  return root;
}
