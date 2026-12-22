// The "House & site" group at the top of the House tab (#129): the house's name, language and defaults through
// house.set, and the site's grade, plot, centre and location through site.set. Each edit is one command, one undo step.
// Nothing here writes the file directly; an empty field removes the setting (null).
import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';
import { numberField, textField, type Field } from './controls.ts';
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
  /** Run one command; why it was refused, or nothing. */
  const refusal = (c: Record<string, unknown>): string | undefined => {
    let why = 'The change was not applied';
    const ok = ed.edit((d) => { try { applyCommands(d, [c as EditCommand]); } catch (e) { why = (e as Error).message; throw e; } });
    return ok ? undefined : why;
  };
  const run = (c: Record<string, unknown>): boolean => refusal(c) === undefined;
  const root = h('details', { class: 'room-list house-site', 'data-house-site': '', open: '' });
  root.append(h('summary', {}, 'House & site'));
  const row = (label: string, ...c: Node[]) => { const r = h('div', { class: 'row' }); const l = h('label', {}, label); const v = h('div', { class: 'vals' }); v.append(...c); r.append(l, v); return { r, l }; };
  const fieldRow = (label: string, f: Field) => { const { r, l } = row(label, ...f.nodes); l.setAttribute('for', f.input.id); return r; };
  const opts = (label: string, name: string, value: unknown, placeholder = '') =>
    ({ label, name, id: `hs-${name}`, placeholder, value: value === undefined || value === null ? undefined : String(value) });
  const num = (label: string, name: string, value: unknown, unit: string, apply: (v: number | null) => string | undefined, placeholder = '') =>
    fieldRow(label, numberField({ ...opts(label, name, value, placeholder), unit, commit: apply }));

  const hs = h('fieldset'); hs.append(h('legend', {}, 'house'));
  hs.append(fieldRow('Name', textField<string>({
    ...opts('Name', 'house-name', raw.house, 'House name'),
    parse: (t) => (t.trim() ? { ok: true, value: t } : { ok: false, message: 'The house needs a name' }),
    commit: (name) => refusal({ op: 'house.set', name }),
  })));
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
    ds.append(num(LABELS[k] ?? k, `default-${k}`, defs[k], 'm', (v) => refusal({ op: 'house.set', defaults: { [k]: v } }), eff?.[k] !== undefined ? String(eff[k]) : ''));
  }
  root.append(ds);

  const ss = h('fieldset'); ss.append(h('legend', {}, 'site'));
  ss.append(num('Grade', 'site-grade', site.grade, 'm', (v) => refusal({ op: 'site.set', grade: v }), '0'));
  const coord = (label: string, name: string, key: 'plot' | 'center', size: number, i: number, placeholder = '') =>
    num(label, name, Array.isArray(site[key]) ? site[key][i] : undefined, 'm', (v) => {
      const c = listCommand(key, site[key], size, i, v === null ? '' : String(v));
      return c ? refusal(c as any) : undefined;
    }, placeholder);
  ['x0', 'y0', 'x1', 'y1'].forEach((a, i) => ss.append(coord(`Plot ${a}`, `site-plot-${a}`, 'plot', 4, i)));
  ['x', 'y'].forEach((a, i) => ss.append(coord(`Centre ${a}`, `site-center-${a}`, 'center', 2, i, '0')));
  ss.append(num('Latitude', 'site-latitude', site.latitude, '°', (v) => refusal({ op: 'site.set', latitude: v }), '°N'));
  ss.append(num('Longitude', 'site-longitude', site.longitude, '°', (v) => refusal({ op: 'site.set', longitude: v }), '°E'));
  root.append(ss);
  return root;
}
