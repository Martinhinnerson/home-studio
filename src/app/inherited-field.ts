// How the Properties and House panels show a value that is inherited or set here (#346): words for where it
// comes from, a dot and a reset button when it is set over something, a button to where it is set when it
// is not. The rules are core/inherit.ts; this only draws them. The slot for the button is always there, so
// nothing moves when a marker appears.

import { showLength, displayUnits } from '../core/display-units.ts';
import { DEFAULTS } from '../core/normalize.ts';
import type { Fallback, Summary, Value } from '../core/inherit.ts';
import { icon } from './icons.ts';
import { fmt } from './inspector.ts';
import { materialEntries } from './materials-library.ts';
import { builtInName } from './material-names.ts';
import { t } from './i18n.ts';

const MATERIAL_KEYS = new Set(['material', 'facade', 'floor', 'ceiling']);

/** What a material is called: the house's own name for it, else the built-in one in the editor's language. */
export function materialName(raw: any, id: string): string {
  return materialEntries(raw?.materials ?? {}).find((m) => m.id === id)?.name ?? builtInName(id) ?? id;     // built-in: furniture materials too
}

/** A value of property `key` as people read it. */
export function shownValue(raw: any, key: string, v: Value): string {
  if (v === null) return t('its own material');
  if (Array.isArray(v)) return v.map((x) => showLength(x, (m) => fmt(Math.round(m * 1000) / 1000))).join(' × ') + (displayUnits() === 'm' ? ' m' : '');
  if (typeof v === 'string') return MATERIAL_KEYS.has(key) ? materialName(raw, v) : v === 'warm' ? t('warm white') : v === 'all round' ? t('all round') : v;
  if (key === 'lumens') return `${v} lm`;
  if (key === 'kelvin') return `${v} K`;
  if (key === 'beam' || key === 'pitch') return `${v}°`;
  return showLength(v, (m) => `${fmt(m)} m`);
}

export function sourceText(from: Fallback['from'], value: string, ref = ''): string {
  switch (from) {
    case 'component': return t('From component {component}: {value}', { component: ref, value });
    case 'floor': return t('From the floor: {value}', { value });
    case 'house': return t('From the house: {value}', { value });
    case 'catalogue': return t('From the catalogue: {value}', { value });
    case 'model': return t('From the model: {value}', { value });
    case 'watts': return t('From its watts: {value}', { value });
    case 'built-in': return t('Built in: {value}', { value });
  }
}

export function resetText(from: Fallback['from'], value: string, ref = ''): string {
  switch (from) {
    case 'component': return t("Back to component {component}'s {value}", { component: ref, value });
    case 'floor': return t("Back to the floor's {value}", { value });
    case 'house': return t("Back to the house's {value}", { value });
    case 'catalogue': return t("Back to the catalogue's {value}", { value });
    case 'model': return t("Back to the model's {value}", { value });
    case 'watts': return t('Back to {value} from its watts', { value });
    case 'built-in': return t('Back to the built-in {value}', { value });
  }
}

/** Whether the app has a field where this comes from: a floor's sizes, or the house's usual ones. */
export const reachable = (f: Fallback): boolean => (f.from === 'floor' || f.from === 'house') && !!f.key && f.key in DEFAULTS;

export interface Mark {
  row: HTMLElement;
  /** where the button and a note go */
  vals: HTMLElement;
  inputs: Element[];
  summary: Summary;
  label: string;
  key: string;
  raw: any;
  reset: (button: HTMLButtonElement) => void;
  go?: (to: Fallback) => void;
}

function button(cls: string, name: string, title: string, label: string, run: (b: HTMLButtonElement) => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.title = title;
  b.setAttribute('aria-label', `${label}: ${title}`);
  b.append(icon(name));
  b.onclick = () => run(b);
  return b;
}

/** Mark a field's row. Returns what is said about its value. */
export function mark(m: Mark): string {
  const s = m.summary, text = (f: Fallback) => shownValue(m.raw, m.key, f.value);
  m.row.classList.add('inh', s.set === 'none' ? 'inh-inherited' : 'inh-set');
  m.row.dataset.inherit = m.key;
  const comp = s.set === 'none' ? s.from : s.back;
  if (comp?.from === 'component' && comp.key) {           // a small tag: which component it follows (#547)
    m.row.dataset.component = comp.key;
    const tag = document.createElement('small');
    tag.className = 'comp-tag';
    tag.textContent = s.set === 'none' ? t('from {component}', { component: comp.key }) : t('over {component}', { component: comp.key });
    m.row.querySelector('label')?.append(' ', tag);
  }
  const slot = document.createElement('span');
  slot.className = 'inh-slot';
  let said: string;
  if (s.set === 'none') {
    said = s.from ? sourceText(s.from.from, text(s.from), s.from.key) : t('From different places');
    const to = s.from;
    if (to && m.go && reachable(to)) slot.append(button('inh-go', 'up', t('{source}. Show where it is set', { source: said }), m.label, () => m.go!(to)));
  } else {
    const back = s.back ? resetText(s.back.from, text(s.back), s.back.key) : t('Back to what each inherits');
    said = `${s.set === 'some' ? t('Some set here') : t('Set here')}. ${back}`;
    slot.append(button('inh-reset', 'undo', back, m.label, m.reset));
  }
  for (const i of m.inputs) {
    i.setAttribute('aria-description', said);
    if (s.set === 'none') (i as HTMLElement).title = said;
  }
  const error = m.vals.querySelector(':scope > .ctl-error');     // a refusal goes under the field and its button
  m.vals.insertBefore(slot, error);
  if (s.set === 'some') {
    const note = document.createElement('small');
    note.className = 'inh-note';
    note.textContent = t('Some set here');
    m.vals.insertBefore(note, error);
  }
  return said;
}
