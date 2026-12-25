// The fields of a run in the walls (#268), for the one being drawn or the one selected, in the plan and the front view.
import { fieldUnit } from '../core/display-units.ts';
import { HIDDEN_KINDS, type HiddenKind } from '../core/hidden.ts';
import { numberField } from './controls.ts';
import type { EditCommand } from './commands.ts';
import { kindName } from './hidden-draw.ts';
import { marksFor, sureOf, type HiddenLayer, type Sure } from './hidden-layer.ts';
import { t, tn } from './i18n.ts';

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: (string | Node)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...kids);
  return e;
}
export function button(text: string, act: string, run: () => void): HTMLButtonElement {
  const b = el('button', { type: 'button', 'data-act': act }, text);
  b.onclick = run;
  return b;
}
function choice(id: string, label: string, options: [string, string][], value: string, set: (v: string) => void): HTMLElement {
  const s = el('select', { id }, ...options.map(([v, name]) => el('option', { value: v }, name)));
  s.value = value;
  s.onchange = () => set(s.value);
  return el('label', {}, el('span', {}, label), s);
}
function length(id: string, label: string, value: number | null, set: (v: number | null) => void, placeholder = ''): HTMLElement {
  const f = numberField({ id, label, unit: 'm', value: value === null ? null : String(value), placeholder, min: 0, max: 100, commit: (v) => { if (v !== value) set(v); } });
  f.input.size = 5;
  return el('label', {}, el('span', {}, label), f.input, el('i', {}, fieldUnit()), f.nodes[f.nodes.length - 1]!);
}

/** `wall`: the depth applies (a run in one wall); `height`: the plan's choice of floor, height or ceiling. */
export function runFields(layer: HiddenLayer, opts: { id: string; wall: boolean; height: boolean; redraw: () => void }): HTMLElement[] {
  const hit = layer.selected ? layer.run(layer.selected) : null;
  const s = layer.settings, p = opts.id;
  const run = hit?.run;
  const kinds = HIDDEN_KINDS.map((k): [string, string] => [k, kindName(k)]);
  const sures: [string, string][] = [['measured', t('Measured')], ['guessed', t('Guessed')], ['unmarked', t('Not noted')]];
  const set = (fields: Record<string, unknown>) => { layer.commit([{ op: 'hidden.set', id: run!.id, ...fields } as EditCommand], run!.id); opts.redraw(); };
  const draft = (patch: Partial<typeof s>) => { Object.assign(s, patch); opts.redraw(); };
  const out: HTMLElement[] = [];
  out.push(choice(`${p}-kind`, t('Kind'), kinds, run?.kind ?? s.kind, (v) => (run ? set({ kind: v }) : draft({ kind: v as HiddenKind }))));
  if (opts.height && !run) {
    out.push(choice(`${p}-where`, t('Where'), [['floor', t('In the floor')], ['height', t('At a height')], ['ceiling', t('In the ceiling')]], s.where, (v) => draft({ where: v as typeof s.where })));
    if (s.where === 'height') out.push(length(`${p}-height`, t('Height above floor'), s.height, (v) => draft({ height: v })));
  }
  if (opts.height && run && !run.in_wall?.points && !Array.isArray(run.z)) out.push(length(`${p}-height`, t('Height above floor'), run.z ?? null, (v) => set({ z: v })));
  if (run ? run.in_wall : opts.wall) out.push(length(`${p}-depth`, t('Depth'), run ? run.in_wall!.depth ?? null : s.depth, (v) => (run ? set({ in_wall: { depth: v } }) : draft({ depth: v }))));
  out.push(length(`${p}-size`, t('Size'), run ? run.size ?? null : s.size, (v) => (run ? set({ size: v }) : draft({ size: v }))));
  out.push(choice(`${p}-sure`, t('How sure'), sures, run ? sureOf(run) : s.sure, (v) => (run
    ? set(marksFor(v as Sure, { depth: run.in_wall?.depth !== undefined, size: run.size !== undefined }))
    : draft({ sure: v as Sure }))));
  if (!run) return out;
  if (run.confirmed?.length) {
    const box = el('input', { type: 'checkbox', id: `${p}-unlock` });
    box.checked = layer.unlock;
    box.onchange = () => { layer.unlock = box.checked; };
    out.push(el('label', { class: 'check' }, box, el('span', {}, t('Unlock the measured values'))));
  }
  const noted = layer.record(run.id);
  if (noted) {
    const photos = noted.record.photos?.length ?? 0, receipts = noted.record.receipts?.length ?? 0;
    const what = [photos ? tn(photos, '1 photo', '{n} photos') : '', receipts ? tn(receipts, '1 receipt', '{n} receipts') : ''].filter(Boolean).join(', ');
    if (what || noted.record.notes) out.push(el('p', { class: 'private-note', 'data-walls': 'records' }, '🔒 ' + [what, noted.record.notes, t('Kept in {file}, not in the house file.', { file: noted.where })].filter(Boolean).join(' · ')));
  }
  if (run.note) out.push(el('p', { class: 'muted', 'data-walls': 'note' }, t('Note in the house file: {note}', { note: run.note })));
  return out;
}
