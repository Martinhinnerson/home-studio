// The House tab's folded "Foundation" block (#379): how the house meets the ground. Every change is one
// foundation.set command, so one undo step. The body, with the report, is built only while the block is open.
import { applyCommands, type EditCommand } from './commands.ts';
import { editRefusal, inlineError, numberField, type Refusal } from './controls.ts';
import type { Editor } from './editor.ts';
import { h } from './panel.ts';
import { collapsible } from './panel-layout.ts';
import { docHouse } from './tool-roof.ts';
import { t } from './i18n.ts';
import { analyseFoundation, baseFootprint, FOUNDATION_TYPES, type FoundationType } from '../geom/foundation.ts';
import { addStep, defaultOf, editStep, FIELD_NAMES, fieldsFor, removeStep, summaryOf, TYPE_LINES, TYPE_NAMES, type Step } from './foundation-logic.ts';

export function foundationBlock(ed: Editor): HTMLElement {
  const el = collapsible(h('details', { class: 'house-more foundation', 'data-house-more': 'foundation' }) as HTMLDetailsElement, 'house:foundation');
  el.append(h('summary', {}, t('Foundation')));
  const fill = () => { if (el.open && el.children.length === 1) el.append(body(ed)); };
  el.addEventListener('toggle', fill);
  fill();
  return el;
}

function body(ed: Editor): HTMLElement {
  const root = h('div', { class: 'foundation-body' });
  const house = docHouse(ed);                 // of the file as it is now: ed.house follows only when rebuilt
  const base = house && baseFootprint(house);
  if (!house || !base) {
    root.append(h('div', { class: 'sub' }, t('Draw the outer walls of the house first.')));
    return root;
  }
  const f = house.foundation, type: FoundationType = f?.type ?? 'slab';
  const send = (fields: Record<string, unknown>): Refusal | undefined =>
    editRefusal(ed, ed.edit((d) => { applyCommands(d, [{ op: 'foundation.set', ...fields } as EditCommand]); }));
  const row = (label: string, id: string, ...nodes: Node[]) => h('div', { class: 'row' }, h('label', { for: id }, label), h('div', { class: 'vals' }, ...nodes));

  if (house.floors.some((x) => x.building)) root.append(h('div', { class: 'sub', 'data-foundation-main-only': '' }, t('For the main house only. The other buildings are not changed.')));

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
  try { report = analyseFoundation(house); } catch (e) { failed = e instanceof Error ? e.message : String(e); }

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
    axis.append(h('option', { value: 'x' }, t('West to east (x)')), h('option', { value: 'y' }, t('South to north (y)')));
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
    ? t('3D draws the slab and the wall round the house at the floor\'s own height. Levels, steps and piers show only in the figures.')
    : t('Nothing is written in the file yet: a slab is assumed, and 3D draws no foundation until you set something here.')));

  if (failed) root.append(h('div', { class: 'err' }, failed));
  if (report) {
    const s = summaryOf(report, base.floor.name, f);
    const list = h('dl', { class: 'foundation-figures', 'data-foundation-figures': '' });
    for (const [name, value] of s.figures) list.append(h('dt', {}, name), h('dd', {}, value));
    root.append(list);
    if (!s.problems.length) root.append(h('div', { class: 'sub', 'data-foundation-ok': '' }, t('No problems found.')));
    for (const p of s.problems) root.append(h('div', { class: 'err', 'data-foundation-problem': '' }, p));
  }
  return root;
}
