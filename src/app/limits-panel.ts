// The owner's limits on what may be built on the plot (`site.limits`, #687), at the Site level next to the property
// line: each limit with whether it is met as shown, and a form to add, change and remove one (limit.set and
// limit.delete). Limits belong to the house, so while a building design is shown they cannot be changed.
import type { SiteLimit } from '../core/limits.ts';
import { showLength } from '../core/display-units.ts';
import { checkLimits } from '../geom/building-figures.ts';
import { askConfirm } from './ask-dialog.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';
import { lengthInput } from './length-input.ts';
import { findingWords, ruleWords, statusWords } from './limit-words.ts';
import { collapsible } from './panel-layout.ts';
import { h } from './panel.ts';

const limitsOf = (ed: Editor): SiteLimit[] => { const v = ed.raw?.site?.limits; return Array.isArray(v) ? v : []; };
const detached = (ed: Editor): string[] => [...new Set<string>((ed.fileDoc?.raw() as any)?.floors?.map((f: any) => f?.building).filter((b: unknown): b is string => typeof b === 'string' && !!b) ?? [])];

/** Null for a house with no detached building and no limit. */
export function limitsSection(ed: Editor): HTMLElement | null {
  const limits = limitsOf(ed);
  if (!limits.length && !detached(ed).length) return null;
  const locked = !!ed.designs;
  const fold = collapsible(h('details', { class: 'house-more site-limits' }) as HTMLDetailsElement, 'site:limits', limits.length > 0);
  fold.append(h('summary', {}, t('Limits on what may be built')));
  fold.append(h('p', { class: 'sub' }, t('Your own rules for the detached buildings, checked against what is shown.')));
  if (locked) fold.append(h('p', { class: 'alt-why' }, t('Limits belong to the house. Go back to the present to change them.')));
  const house = ed.house, results = house ? checkLimits(house) : [];
  const leftOut = new Set((ed.designs?.buildings ?? []).filter((b) => !house?.floors.some((f) => f.building === b)));
  const button = (label: string, act: string, run: () => void, cls = '') => {
    const b = h('button', { type: 'button', 'data-act': act, ...(cls ? { class: cls } : {}) }, label) as HTMLButtonElement;
    b.disabled = locked;
    b.onclick = run;
    return b;
  };
  if (limits.length) {
    fold.append(h('ul', { class: 'design-limits' }, ...limits.map((l) => {
      const r = results.find((x) => x.name === String(l.name).trim());
      return h('li', { 'data-limit': l.name, ...(r ? { 'data-status': r.status } : {}) },
        h('strong', {}, l.name), ' ', r ? h('span', { class: `limit-${r.status}` }, statusWords(r.status)) : '',
        h('small', {}, l.buildings.join(', ')), ...ruleWords(l).map((w) => h('small', {}, w)),
        ...(r && house ? findingWords(house, l, r, leftOut).map((w) => h('small', { class: 'limit-why' }, w)) : []),
        h('div', { class: 'actions' }, button(t('Edit…'), 'limit-edit', () => form(ed, l)), button(t('Delete…'), 'limit-delete', () => void remove(ed, l.name), 'danger')));
    })));
  }
  fold.append(h('div', { class: 'actions' }, button(t('Add a limit…'), 'limit-add', () => form(ed, null))));
  return fold;
}

async function remove(ed: Editor, name: string): Promise<void> {
  if (!await askConfirm(t('Delete “{name}”?', { name }), t('The limit is removed. Undo takes it back.'), t('Delete'), true)) return;
  run(ed, { op: 'limit.delete', name } as unknown as EditCommand);
}

function run(ed: Editor, command: EditCommand): string {
  let why = '';
  const ok = ed.edit((doc) => { try { applyCommands(doc, [command]); } catch (e) { why = (e as Error).message; throw e; } });
  return ok ? '' : why || ed.refusal;
}

function form(ed: Editor, limit: SiteLimit | null): void {
  const text = (id: string, value: string, mode = 'text') => { const i = h('input', { type: 'text', inputmode: mode, 'data-limit-field': id }) as HTMLInputElement; i.value = value; return i; };
  const metres = (v: number | undefined) => (v === undefined ? '' : showLength(v, (m) => `${m} m`));
  const name = text('name', limit?.name ?? '');
  const names = [...new Set([...detached(ed), ...(limit?.buildings ?? [])])];
  const checks = names.map((b) => {
    const c = h('input', { type: 'checkbox', value: b }) as HTMLInputElement;
    c.checked = limit ? limit.buildings.includes(b) : true;
    return h('label', {}, c, b);
  });
  const more = text('more', '');
  const options = h('div', { class: 'limit-options' });
  const option = (count: string, size: string) => {
    const c = text('count', count, 'numeric'), s = text('footprint', size, 'decimal');
    const x = h('button', { type: 'button', 'aria-label': t('Remove this option') }, '×') as HTMLButtonElement;
    const row = h('div', { class: 'limit-option' }, h('label', {}, t('Buildings at most'), c), h('label', {}, t('Each covers at most (m²)'), s), x);
    x.onclick = () => row.remove();
    options.append(row);
  };
  for (const o of limit?.options ?? []) option(String(o.count), String(o.footprint_each));
  if (!limit) option('', '');
  const add = h('button', { type: 'button', 'data-act': 'option-add' }, t('Or another option')) as HTMLButtonElement;
  add.onclick = () => option('', '');
  const height = text('height', metres(limit?.height_max), 'decimal'), from = text('from', metres(limit?.height_from), 'decimal'), distance = text('distance', metres(limit?.distance_min), 'decimal');
  const alert = h('p', { role: 'alert', class: 'err' });
  const cancel = h('button', { type: 'button' }, t('Cancel')) as HTMLButtonElement;
  const el = h('form', {}, h('h3', { id: 'limit-title' }, limit ? t('Change the limit') : t('New limit')),
    h('label', {}, t('Name'), name),
    h('fieldset', {}, h('legend', {}, t('Buildings it is about')), ...checks, h('label', {}, t('Buildings not drawn yet, separated by commas'), more)),
    h('fieldset', {}, h('legend', {}, t('Size: one of these must hold')), options, add),
    h('label', {}, t('Highest point above the ground'), height),
    h('label', {}, t('Measure the height from this level (empty: the average ground)'), from),
    h('label', {}, t('Smallest distance to other buildings'), distance),
    alert, h('div', { class: 'actions' }, cancel, h('button', { type: 'submit', class: 'primary', 'data-act': 'limit-save' }, t('Save the limit')))) as HTMLFormElement;
  const dialog = h('dialog', { class: 'sheet-dialog ask-dialog design-dialog', 'aria-labelledby': 'limit-title' }, el) as HTMLDialogElement;
  cancel.onclick = () => dialog.close();
  el.onsubmit = (ev) => {
    ev.preventDefault();
    const title = name.value.trim();
    if (!title) return name.focus();
    const buildings = [...checks.map((l) => l.querySelector('input')!).filter((c) => c.checked).map((c) => c.value), ...more.value.split(',').map((s) => s.trim()).filter(Boolean)];
    if (!buildings.length) return void (alert.textContent = t('Choose at least one building.'));
    const list: { count: number; footprint_each: number }[] = [];
    for (const row of options.children) {
      const [c, s] = [...row.querySelectorAll('input')].map((i) => i.value.trim().replace(',', '.'));
      if (!c && !s) continue;
      const count = Number(c), size = Number(s);
      if (!Number.isInteger(count) || count < 1 || !(size > 0)) return void (alert.textContent = t('Each option needs a number of buildings and an area in m².'));
      list.push({ count, footprint_each: size });
    }
    const values: Record<string, number | null> = {};
    for (const [key, input] of [['height_max', height], ['height_from', from], ['distance_min', distance]] as const) {
      if (!input.value.trim()) { values[key] = null; continue; }
      const r = lengthInput(input.value, { signed: key === 'height_from', min: key === 'height_from' ? -1000 : 0 });
      if (!r.ok) return void (alert.textContent = r.message);
      values[key] = r.metres;
    }
    if (!list.length && values.height_max === null && values.distance_min === null) return void (alert.textContent = t('Give a size, a height or a distance.'));
    if ((!limit || limit.name !== title) && limitsOf(ed).some((l) => String(l.name).trim() === title)) return void (alert.textContent = t('There is already a limit called {name}.', { name: title }));
    const command = {
      op: 'limit.set', name: limit?.name ?? title, ...(limit && limit.name !== title ? { to: title } : {}), buildings, options: list.length ? list : null,
      ...(limit ? values : Object.fromEntries(Object.entries(values).filter(([, v]) => v !== null))),
    };
    if (!limit && !list.length) delete (command as Record<string, unknown>).options;
    const why = run(ed, command as unknown as EditCommand);
    if (why) return void (alert.textContent = t('The limit was not saved: {n}', { n: why }));
    dialog.close();
  };
  dialog.onkeydown = (ev) => ev.stopPropagation();
  dialog.onkeyup = (ev) => ev.stopPropagation();
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
  name.focus();
}
