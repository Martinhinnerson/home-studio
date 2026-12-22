// The "House & site" group at the top of the House tab (#129): the house's name, language and defaults through
// house.set, and the site's grade, plot, centre and location through site.set. Each edit is one command, one undo step.
// Nothing here writes the file directly; an empty field removes the setting (null).
import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';
import { h } from './panel.ts';
import { DEFAULT_KEYS, LANGUAGE_WARNING } from '../core/ops/settings.ts';

export const DEFAULT_LENGTHS = DEFAULT_KEYS.filter((k) => k !== 'furniture');
const LABELS: Record<string, string> = { wall: 'Inner wall', outer_wall: 'Outer wall', sill: 'Window sill', head: 'Head height', door_height: 'Door height', door_width: 'Door width', window_width: 'Window width', height: 'Ceiling height', cut: 'Plan cut height' };

/** A field's text as a command value: empty removes (null), a number stays a number, other text goes through as typed ("1.2 m"). */
export function fieldValue(text: string): unknown {
  const t = text.trim();
  if (t === '') return null;
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : t;
}

/** The command for editing one coordinate of a list setting (plot, centre): the other coordinates stay as they are. */
export function listCommand(key: string, cur: unknown, size: number, index: number, text: string): EditCommand | null {
  const v = fieldValue(text);
  const list: unknown[] = Array.isArray(cur) && cur.length === size ? [...cur] : new Array(size).fill(0);
  if (v === null) return Array.isArray(cur) ? ({ op: 'site.set', [key]: null } as EditCommand) : null;
  list[index] = v;
  return { op: 'site.set', [key]: list } as EditCommand;
}

export function languageMessage(to: string): string {
  return `Change the language to ${to || 'the default (en)'}?\n\nWarning: ${LANGUAGE_WARNING}.`;
}

/** The group: house fields, defaults, site scalars. `confirmFn` is injectable for tests. */
export function houseSection(ed: Editor, confirmFn: (m: string) => boolean = (m) => confirm(m)): HTMLElement {
  const raw = ed.raw ?? {};
  const site = raw.site && typeof raw.site === 'object' ? raw.site : {};
  const eff = ed.house?.defaults as Record<string, unknown> | undefined;
  const run = (c: Record<string, unknown>): boolean => ed.edit((d) => { applyCommands(d, [c as EditCommand]); });
  const root = h('details', { class: 'room-list house-site', 'data-house-site': '', open: '' });
  root.append(h('summary', {}, 'House & site'));
  const row = (label: string, ...c: Node[]) => { const r = h('div', { class: 'row' }); const l = h('label', {}, label); const v = h('div', { class: 'vals' }); v.append(...c); r.append(l, v); return { r, l }; };
  let n = 0;
  const text = (label: string, name: string, value: unknown, placeholder: string, apply: (t: string) => void, unit = '') => {
    const i = h('input', { type: 'text', name, id: `hs-${name}`, 'aria-label': label, placeholder }) as HTMLInputElement;
    i.value = value === undefined || value === null ? '' : String(value);
    i.onchange = () => apply(i.value);
    const { r, l } = row(label, i, ...(unit ? [h('span', { class: 'unit' }, unit)] : []));
    l.setAttribute('for', i.id);
    void n++;
    return r;
  };

  const hs = h('fieldset'); hs.append(h('legend', {}, 'house'));
  hs.append(text('Name', 'house-name', raw.house, 'House name', (t) => { if (t.trim()) run({ op: 'house.set', name: t }); }));
  const lang = h('select', { name: 'house-language', id: 'hs-house-language', 'aria-label': 'Language' }) as HTMLSelectElement;
  for (const [v, t] of [['', 'Default (en)'], ['en', 'English'], ['sv', 'Svenska']]) lang.append(h('option', { value: v }, t));
  const lang0 = raw.language === 'en' || raw.language === 'sv' ? raw.language : '';
  lang.value = lang0;
  lang.onchange = () => {
    const to = lang.value;
    if (!confirmFn(languageMessage(to))) { lang.value = lang0; return; }
    if (!run({ op: 'house.set', language: to || null })) lang.value = lang0;
  };
  const lr = row('Language', lang); lr.l.setAttribute('for', lang.id);
  hs.append(lr.r, h('div', { class: 'sub', 'data-language-warning': '' }, 'Changing the language renames ids made from names.'));
  root.append(hs);

  const defs = raw.defaults && typeof raw.defaults === 'object' ? raw.defaults : {};
  const ds = h('fieldset'); ds.append(h('legend', {}, 'defaults'));
  const furn = h('select', { name: 'default-furniture', id: 'hs-default-furniture', 'aria-label': 'Furniture' }) as HTMLSelectElement;
  for (const [v, t] of [['', 'Default'], ['library', 'Library'], ['simple', 'Simple']]) furn.append(h('option', { value: v }, t));
  furn.value = defs.furniture === 'library' || defs.furniture === 'simple' ? defs.furniture : '';
  furn.onchange = () => { if (!run({ op: 'house.set', defaults: { furniture: furn.value || null } })) furn.value = String(defs.furniture ?? ''); };
  const fr = row('Furniture', furn); fr.l.setAttribute('for', furn.id);
  ds.append(fr.r);
  for (const k of DEFAULT_LENGTHS) {
    ds.append(text(LABELS[k] ?? k, `default-${k}`, defs[k], eff?.[k] !== undefined ? String(eff[k]) : '', (t) => { run({ op: 'house.set', defaults: { [k]: fieldValue(t) } }); }, 'm'));
  }
  root.append(ds);

  const ss = h('fieldset'); ss.append(h('legend', {}, 'site'));
  ss.append(text('Grade', 'site-grade', site.grade, '0', (t) => { run({ op: 'site.set', grade: fieldValue(t) }); }, 'm'));
  const axes = ['x0', 'y0', 'x1', 'y1'];
  axes.forEach((a, i) => ss.append(text(`Plot ${a}`, `site-plot-${a}`, Array.isArray(site.plot) ? site.plot[i] : undefined, '', (t) => { const c = listCommand('plot', site.plot, 4, i, t); if (c) run(c as any); }, 'm')));
  ['x', 'y'].forEach((a, i) => ss.append(text(`Centre ${a}`, `site-center-${a}`, Array.isArray(site.center) ? site.center[i] : undefined, '0', (t) => { const c = listCommand('center', site.center, 2, i, t); if (c) run(c as any); }, 'm')));
  ss.append(text('Latitude', 'site-latitude', site.latitude, '°N', (t) => { run({ op: 'site.set', latitude: fieldValue(t) }); }, '°'));
  ss.append(text('Longitude', 'site-longitude', site.longitude, '°E', (t) => { run({ op: 'site.set', longitude: fieldValue(t) }); }, '°'));
  root.append(ss);
  return root;
}
