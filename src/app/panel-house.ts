// The top of the House tab (#129): the house's name and next steps, then folded groups (#572) for language, defaults,
// rules, the site and its place on the map. The house's name, language and defaults are written through
// house.set, and the site's grade, plot, centre and location through site.set. Each edit is one command, one undo step.
// Nothing here writes the file directly; an empty field removes the setting (null).
import { askYes } from './ask-dialog.ts';
import { inherited, summarize } from '../core/inherit.ts';
import { mark } from './inherited-field.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';
import { editRefusal, numberField, textField, type Field, type Refusal } from './controls.ts';
import { h } from './panel.ts';
import { collapsible } from './panel-layout.ts';
import { placeSection } from './panel-place.ts';
import { rulesSection } from './panel-rules.ts';
import { DEFAULT_KEYS, LANGUAGE_WARNING } from '../core/ops/settings.ts';
import { lang, msg, t } from './i18n.ts';

/** A group folded until opened; how it was left is remembered (#336). */
function folded(id: string, title: string): HTMLDetailsElement {
  const el = collapsible(h('details', { class: 'house-more', 'data-house-more': id }) as HTMLDetailsElement, `house:${id}`);
  el.append(h('summary', {}, title));
  return el;
}

export const DEFAULT_LENGTHS = DEFAULT_KEYS.filter((k) => k !== 'furniture');
export const SIZE_LABELS: Record<string, string> = { wall: t('Inner wall'), outer_wall: t('Outer wall'), sill: t('Window sill'), head: t('Head height'), door_height: t('Door height'), door_width: t('Door width'), window_width: t('Window width'), height: t('Ceiling height'), cut: t('Plan cut height') };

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
  return t('Change the language to {to}?\n\nWarning: {warning}.', { to: to || t('the default (en)'), warning: t(LANGUAGE_WARNING) });
}

/** What a house still lacks, in the order one would add it: the tool to take up, or the map position. */
export function nextSteps(raw: any): ('rooms' | 'openings' | 'furniture' | 'place')[] {
  const floors: any[] = Array.isArray(raw?.floors) ? raw.floors : [];
  const any = (key: string) => floors.some((f) => Array.isArray(f?.[key]) && f[key].length > 0);
  const openings = floors.some((f) => Array.isArray(f?.walls) && f.walls.some((w: any) => Array.isArray(w?.openings) && w.openings.length));
  const out: ReturnType<typeof nextSteps> = [];
  if (!any('rooms')) out.push('rooms');
  else {
    if (!openings) out.push('openings');
    if (!any('furniture')) out.push('furniture');
  }
  if (typeof (raw?.site?.geo?.lat ?? raw?.site?.latitude) !== 'number') out.push('place');
  return out;
}

const STEP_NAMES = { rooms: msg('Draw the first room'), openings: msg('Add doors and windows'), furniture: msg('Add furniture'), place: msg('Set where the house is') };

function stepsSection(raw: any): HTMLElement | null {
  const steps = nextSteps(raw);
  if (!steps.length) return null;
  const buttons = steps.map((step) => {
    const b = h('button', { type: 'button', 'data-next-step': step }, t(STEP_NAMES[step])) as HTMLButtonElement;
    b.onclick = () => {
      if (step !== 'place') return document.querySelector<HTMLButtonElement>(`#tools [data-tool=${step}]`)?.click();
      const fold = document.querySelector<HTMLDetailsElement>('#properties [data-house-more=place]')!;      // in This house (#757)
      for (const d of [fold.closest<HTMLDetailsElement>('.this-house'), fold]) if (d && !d.open) d.querySelector('summary')!.click();       // a click, so that it stays open (#416)
      const field = fold.querySelector<HTMLInputElement>('#hs-site-latitude');
      field?.focus({ preventScroll: true });
      field?.scrollIntoView({ block: 'center' });
    };
    return b;
  });
  return h('section', { class: 'next-steps', 'data-next-steps': '', 'aria-label': t('Next steps') }, h('h4', {}, t('Next steps')), h('div', { class: 'actions' }, ...buttons));
}

/** The name, the next steps and the folded groups. `confirmFn` is injectable for tests. */
export function houseSection(ed: Editor, confirmFn: (m: string) => boolean | Promise<boolean> = (m) => askYes(m)): HTMLElement {
  const raw = ed.raw ?? {};
  const site = raw.site && typeof raw.site === 'object' ? raw.site : {};
  /** Run one command; why it was refused, or nothing. */
  const refusal = (c: Record<string, unknown>) => editRefusal(ed, ed.edit((d) => { applyCommands(d, [c as EditCommand]); }));
  const run = (c: Record<string, unknown>): boolean => refusal(c) === undefined;
  const root = h('div', { class: 'house-site', 'data-house-site': '' });
  const row = (label: string, ...c: Node[]) => { const r = h('div', { class: 'row' }); const l = h('label', {}, label); const v = h('div', { class: 'vals' }); v.append(...c); r.append(l, v); return { r, l }; };
  const fieldRow = (label: string, f: Field) => { const { r, l } = row(label, ...f.nodes); l.setAttribute('for', f.input.id); return r; };
  const opts = (label: string, name: string, value: unknown, placeholder = '') =>
    ({ label, name, id: `hs-${name}`, placeholder, value: value === undefined || value === null ? undefined : String(value) });
  const num = (label: string, name: string, value: unknown, unit: string, apply: (v: number | null) => Refusal | undefined, placeholder = '') =>
    fieldRow(label, numberField({ ...opts(label, name, value, placeholder), unit, commit: apply }));

  root.append(fieldRow(t('Name'), textField<string>({
    ...opts(t('Name'), 'house-name', raw.house, t('House name')),
    parse: (v) => (v.trim() ? { ok: true, value: v } : { ok: false, message: t('The house needs a name') }),
    commit: (name) => refusal({ op: 'house.set', name }),
  })));
  const next = stepsSection(raw);
  if (next) root.append(next);
  const hs = folded('language', t('Language|house'));
  const lang = h('select', { name: 'house-language', id: 'hs-house-language', 'aria-label': t('Language|house') }) as HTMLSelectElement;
  for (const [v, label] of [['', t('Default (en)')], ['en', t('English')], ['sv', t('Svenska')]]) lang.append(h('option', { value: v }, label));
  const lang0 = raw.language === 'en' || raw.language === 'sv' ? raw.language : '';
  lang.value = lang0;
  lang.onchange = async () => {
    const to = lang.value;
    if (!await confirmFn(languageMessage(to))) { lang.value = lang0; return; }
    if (!run({ op: 'house.set', language: to || null })) lang.value = lang0;
  };
  const lr = row(t('Language|house'), lang); lr.l.setAttribute('for', lang.id);
  hs.append(lr.r, h('div', { class: 'sub', 'data-language-warning': '' }, t('Changing the language renames ids made from names.')));
  root.append(hs);

  const defs = raw.defaults && typeof raw.defaults === 'object' ? raw.defaults : {};
  const ds = folded('defaults', t('Usual sizes'));
  const furn = h('select', { name: 'default-furniture', id: 'hs-default-furniture', 'aria-label': t('Furniture') }) as HTMLSelectElement;
  for (const [v, label] of [['', t('Default')], ['library', t('Library')], ['simple', t('Simple')]]) furn.append(h('option', { value: v }, label));
  furn.value = defs.furniture === 'library' || defs.furniture === 'simple' ? defs.furniture : '';
  furn.onchange = () => { if (!run({ op: 'house.set', defaults: { furniture: furn.value || null } })) furn.value = String(defs.furniture ?? ''); };
  const fr = row(t('Furniture'), furn); fr.l.setAttribute('for', furn.id);
  ds.append(fr.r);
  for (const k of DEFAULT_LENGTHS) {
    const label = SIZE_LABELS[k] ?? k, unset = () => refusal({ op: 'house.set', defaults: { [k]: null } });
    const info = inherited(raw, ['defaults'], k);      // from the file as it is now (the built house lags an edit)
    const row = num(label, `default-${k}`, defs[k], 'm', (v) => refusal({ op: 'house.set', defaults: { [k]: v } }), info && !info.set ? String(info.value) : '');
    if (info) {
      const input = row.querySelector('input')!, error = row.querySelector('.ctl-error')!;
      mark({ row, label, key: k, raw, vals: row.querySelector<HTMLElement>('.vals')!, inputs: [input], summary: summarize([info]),
        reset: () => {
          const why = unset();
          if (why) error.textContent = typeof why === 'string' ? why : why.message;
          else document.getElementById(input.id)?.focus();
        } });
    }
    ds.append(row);
  }
  root.append(ds);

  const ss = folded('site', t('Plot and ground'));
  ss.append(num(t('Grade'), 'site-grade', site.grade, 'm', (v) => refusal({ op: 'site.set', grade: v }), '0'));
  const coord = (label: string, name: string, key: 'plot' | 'center', size: number, i: number, placeholder = '') =>
    num(label, name, Array.isArray(site[key]) ? site[key][i] : undefined, 'm', (v) => {
      const c = listCommand(key, site[key], size, i, v === null ? '' : String(v));
      return c ? refusal(c as any) : undefined;
    }, placeholder);
  ['x0', 'y0', 'x1', 'y1'].forEach((a, i) => ss.append(coord(t('Plot {a}', { a }), `site-plot-${a}`, 'plot', 4, i)));
  ['x', 'y'].forEach((a, i) => ss.append(coord(t('Centre {a}', { a }), `site-center-${a}`, 'center', 2, i, '0')));
  const rules = rulesSection(ed);
  if (rules) root.append(rules);
  const at = folded('place', t('Place on map'));
  at.append(placeSection(ed));                              // latitude, longitude, north, the point (#406)
  root.append(ss, at);
  return root;
}
