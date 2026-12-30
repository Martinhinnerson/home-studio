// The Properties panel's Coverage section for a motion sensor or a camera (#392): type, field of view, range and
// direction, and the switch for the plan's coverage overlay. Written through sensor.set / device.set.
import { numberField, type Field } from './controls.ts';
import { SENSOR_DEFAULTS } from '../core/coverage.ts';
import { coverageView, isCoverageSensor } from './coverage-overlay.ts';
import type { Editor, Selection } from './editor.ts';
import { t } from './i18n.ts';
import { detectList, detectValue } from '../core/camera-view.ts';
import { mountEntityPicker } from './ha-picker.ts';
import { radarSection } from './panel-people.ts';

export function sensorViewSection(ed: Editor, s: Selection, v: any, update: (fields: Record<string, unknown>) => void): HTMLElement | null {
  if (!isCoverageSensor(ed, s)) return null;
  const camera = s.path[2] === 'devices';
  const sec = document.createElement('div');
  sec.className = 'sec coverage-fields';
  const title = document.createElement('h4');
  title.textContent = t('Coverage');
  sec.append(title);
  const row = (label: string, id: string, nodes: HTMLElement[]) => {
    const line = document.createElement('div'), name = document.createElement('label'), vals = document.createElement('div');
    line.className = 'f';
    vals.className = 'vals';
    name.htmlFor = id;
    name.textContent = label;
    vals.append(...nodes);
    line.append(name, vals);
    sec.append(line);
  };
  const kind = camera ? 'camera' : v.kind === 'mmwave' || v.kind === 'presence' ? 'mmwave' : 'pir';
  if (!camera) {
    const type = document.createElement('select');
    type.id = 'sensor-type';
    type.append(new Option(t('PIR motion'), 'pir'), new Option('mmWave presence', 'mmwave'));
    type.value = kind;
    type.onchange = () => update({ kind: type.value });
    row(t('Type'), type.id, [type]);
  }
  const number = (key: 'fov' | 'range' | 'facing', label: string, unit: string, placeholder: string, limits: { min?: number; max?: number }) => {
    const id = `sensor-${key}`;
    const field: Field = numberField({ id, label, unit, placeholder, value: typeof v[key] === 'number' ? v[key] : undefined, ...limits,
      commit: (value) => update({ [key]: value }) });
    const box = document.createElement('span');
    box.className = 'unit';
    const mark = field.nodes[1];
    const i = document.createElement('i');
    i.textContent = mark.textContent;
    box.append(field.input, i);
    row(label, id, [box, ...field.nodes.slice(2)]);
  };
  number('fov', t('Field of view'), '°', `${SENSOR_DEFAULTS[kind].fov}`, { min: 1, max: 360 });
  number('range', t('Range'), 'm', `${SENSOR_DEFAULTS[kind].range}`, { min: 0.1, max: 100 });
  number('facing', t('Direction'), '°', camera && typeof v.rot === 'number' ? `${v.rot}` : 'auto', {});
  if (camera) detectRows(ed, s, v, update, row);           // which sensor says that it sees something (#969)
  const hint = document.createElement('small');
  hint.textContent = t('Direction: 0° is east, 90° north. Empty fields use the usual values shown.') + (camera ? ` ${t('Sees: the sensor that is on while the camera sees something. Live then fills what it sees on the ground, with the text.')}` : '');
  sec.append(hint, coverageView(ed).toggle(t('Show coverage on the plan')));
  if (kind !== 'mmwave' && !v.targets && !v.zones) return sec;
  const both = document.createElement('div');              // a presence radar: whom it sees (#967)
  both.append(sec, radarSection(ed, s, v, update));
  return both;
}

/** A camera's `detect`: a row for each sensor with the text it says, and an empty one to add the next. */
function detectRows(ed: Editor, s: Selection, v: any, update: (fields: Record<string, unknown>) => void, row: (label: string, id: string, nodes: HTMLElement[]) => void): void {
  const list = detectList(v.detect), path = [...s.path, 'detect'];
  const write = (i: number, pair: [string, string] | null) => {
    const next = list.filter(([e], k) => k !== i && e !== pair?.[0]);
    if (pair) next.splice(i, 0, pair);
    update({ detect: detectValue(next) });
  };
  [...list, ['', ''] as [string, string]].forEach(([entity, text], i) => {
    const input = document.createElement('input');
    input.id = `sensor-detect-${i}`;
    input.value = entity;
    input.placeholder = 'binary_sensor.…';
    input.className = 'ha-field';
    input.addEventListener('focus', () => { mountEntityPicker(input, { kind: 'motion', house: () => ed.raw, path }); input.dispatchEvent(new FocusEvent('focus')); }, { once: true });
    input.onchange = () => {
      const id = input.value.trim();
      if (id === entity) return;
      if (id && !detectList(id).length) return;             // the picker marks what is no entity id
      write(i, id ? [id, text] : null);
    };
    row(i ? t('Also sees') : t('Sees'), input.id, [input]);
    if (!entity) return;
    const says = document.createElement('input');
    says.id = `sensor-detect-text-${i}`;
    says.value = text;
    says.placeholder = t('Motion');
    says.onchange = () => { if (says.value.trim() !== text) write(i, [entity, says.value.trim()]); };
    row(t('Text'), says.id, [says]);
  });
}
