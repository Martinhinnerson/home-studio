// The Properties panel's Coverage section for a motion sensor or a camera (#392): type, field of view, range and
// direction, and the switch for the plan's coverage overlay. Written through sensor.set / device.set.
import { numberField, type Field } from './controls.ts';
import { SENSOR_DEFAULTS } from '../core/coverage.ts';
import { coverageView, isCoverageSensor } from './coverage-overlay.ts';
import type { Editor, Selection } from './editor.ts';
import { t } from './i18n.ts';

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
  const hint = document.createElement('small');
  hint.textContent = t('Direction: 0° is east, 90° north. Empty fields use the usual values shown.');
  sec.append(hint, coverageView(ed).toggle(t('Show coverage on the plan')));
  return sec;
}
