// "Base units" of a kitchen run or an island in Properties (#860): a count of equal fronts, or each front with its
// width and kind, with the controls a component's units have (panel-components.ts). The caller writes the value.
import { showLength } from '../core/display-units.ts';
import { unitsValue, type UnitRow } from './component-logic.ts';
import type { Editor } from './editor.ts';
import type { Refusal } from './controls.ts';
import { t } from './i18n.ts';
import { addUnit, equalUnits, LEAST_UNIT, runLength } from './kitchen-units-logic.ts';
import { h } from './panel.ts';
import { keyEditor } from './panel-components.ts';

export interface UnitsUi {
  ed: Editor;
  /** The field for the count, as the other options have. */
  count: () => HTMLElement;
  set: (units: unknown[] | number | null) => Refusal | undefined | void;
}

export function unitsRows(ui: UnitsUi, v: any): HTMLElement {
  const button = (text: string, act: string, run: () => void) => {
    const b = h('button', { type: 'button', 'data-act': act }, text) as HTMLButtonElement;
    b.onclick = run;
    return b;
  };
  if (!Array.isArray(v.units)) return h('div', {}, ui.count(), h('div', { class: 'actions' },
    button(t('Set each unit'), 'units-list', () => ui.set(equalUnits(runLength(String(v.type), v.size), v.units)))));
  const add = (rows: UnitRow[]) => {
    const next = addUnit(rows, runLength(String(v.type), v.size));
    if (next) ui.set(unitsValue(next));
    else ui.ed.toast(t('No room for another unit: each would be narrower than {width}.', { width: showLength(LEAST_UNIT) }));
  };
  const els = keyEditor(ui.ed, { kind: 'units' }, 'units', v.units, t('Base units'), (value) => ui.set(value as unknown[] | null), { lib: 'component', type: String(v.type), addUnit: add });
  return h('div', { class: 'f' }, h('span', {}, t('Base units')), h('div', { class: 'vals' }, ...els,
    button(t('Equal widths'), 'units-equal', () => ui.set(v.units.length))));
}
