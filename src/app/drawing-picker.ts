// The preset picker of the drawing export, the drawing set and a sheet's plan view: a preset, what it sets,
// and the layers under it for changing details.

import type { DrawingLayer } from '../export/drawing.ts';
import { PRESET_NAMES, type PresetName } from '../export/presets.ts';
import { LAYER_ORDER, LAYER_WORDS, PRESET_WORDS, presetLayers, presetSummary } from './drawing-choices.ts';
import { t } from './i18n.ts';
import { h } from './panel.ts';

export interface PresetPicker {
  el: HTMLElement;
  readonly preset: PresetName | '';
  layers(): DrawingLayer[];
}

export function presetPicker(o: {
  preset: PresetName | ''; layers?: readonly DrawingLayer[];
  /** A first choice for no preset, when the dialog has a look of its own. */
  none?: string;
  hidden?: readonly DrawingLayer[];
  /** Keeps the layers folded away until asked for. */
  fold?: boolean;
  onChange?: () => void;
}): PresetPicker {
  const hidden = o.hidden ?? [];
  const select = h('select', { name: 'preset' }, ...(o.none ? [h('option', { value: '' }, o.none)] : []),
    ...PRESET_NAMES.map((n) => h('option', { value: n }, t(PRESET_WORDS[n])))) as HTMLSelectElement;
  select.value = o.preset;
  const start = new Set(o.layers ?? presetLayers(o.preset));
  const boxes = LAYER_ORDER.filter((l) => !hidden.includes(l)).map((l) => {
    const box = h('input', { type: 'checkbox', 'data-layer': l }) as HTMLInputElement;
    box.checked = start.has(l);
    return { l, box };
  });
  const summary = h('p', { class: 'preset-summary' });
  const rows = boxes.map((b) => h('label', {}, h('span', {}, t(LAYER_WORDS[b.l])), b.box));
  const set = o.fold ? h('details', {}, h('summary', {}, t('Show')), ...rows) : h('fieldset', {}, h('legend', {}, t('Show')), ...rows);
  const chosen = () => [...boxes.filter((b) => b.box.checked).map((b) => b.l), ...presetLayers(select.value as PresetName | '').filter((l) => hidden.includes(l))];
  const say = () => { summary.textContent = presetSummary(select.value as PresetName | '', chosen(), hidden); };
  select.onchange = () => {
    const next = new Set(presetLayers(select.value as PresetName | ''));
    for (const b of boxes) b.box.checked = next.has(b.l);
    say();
    o.onChange?.();
  };
  for (const b of boxes) b.box.onchange = () => { say(); o.onChange?.(); };
  say();
  return {
    el: h('div', { class: 'preset-picker' }, h('label', {}, t('Preset'), select), summary, set),
    get preset() { return select.value as PresetName | ''; },
    layers: chosen,
  };
}
