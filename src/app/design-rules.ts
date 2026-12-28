// The design rules of the house (#827): how serious each is (error, warning, off) and the number it goes by. Kept in the
// house file (`inspect: {rules: ...}`), one undo step. A choice of this browser's below: hints while one works.
import { showLength } from '../core/display-units.ts';
import { RULE_LEVELS, RULES, type RuleDef, type RuleGroup, type RuleId, type RuleLevel } from '../core/rules.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';
import { GROUP_NAMES, LEVEL_NAMES, RULE_NAMES } from './house-check-words.ts';
import { t } from './i18n.ts';
import { lengthInput } from './length-input.ts';
import { h } from './panel.ts';
import { hintsWhileWorking, setHintsWhileWorking } from './work-hints.ts';

const shown = (def: RuleDef, v: number): string => (def.limit!.unit === 'share' ? String(Math.round(v * 100)) : showLength(v, (m) => `${Math.round(m * 1000) / 10} cm`));

/** The number typed for a rule, or what is wrong with it. */
export function readLimit(def: RuleDef, text: string): { ok: true; value: number } | { ok: false; message: string } {
  const { min, max, unit } = def.limit!, range = t('From {min} to {max}', { min: shown(def, min), max: shown(def, max) });
  let v: number;
  if (unit === 'share') v = Number(text.replace('%', '').replace(',', '.').trim() || NaN) / 100;
  else {
    const r = lengthInput(text, /^\s*[\d.,]+\s*$/.test(text) && !/["']/.test(text) ? { defaultUnit: 'cm' } : {});      // shown in cm, so a bare number is cm
    if (!r.ok) return { ok: false, message: r.message };
    v = r.metres;
  }
  return Number.isFinite(v) && v >= min - 1e-9 && v <= max + 1e-9 ? { ok: true, value: Math.round(v * 1e4) / 1e4 } : { ok: false, message: range };
}

/** The commands that make the house's rules as asked: only what differs, and nothing written that is as usual. */
export function ruleCommands(have: Record<string, { level?: RuleLevel; limit?: number }>, want: ReadonlyMap<RuleId, { level: RuleLevel; limit?: number }>): EditCommand[] {
  return (RULES as readonly RuleDef[]).flatMap((def) => {
    const w = want.get(def.id as RuleId), old = have[def.id] ?? {};
    if (!w) return [];
    const level = w.level === def.level ? null : w.level, limit = !def.limit || w.limit === undefined || Math.abs(w.limit - def.limit.usual) < 1e-6 ? null : w.limit;
    const c: Record<string, unknown> = {};
    if ((old.level ?? null) !== level) c.level = level;
    if ((old.limit ?? null) !== limit) c.limit = limit;
    return Object.keys(c).length ? [{ op: 'rule.set', rule: def.id, ...c } as unknown as EditCommand] : [];
  });
}

export function openDesignRules(ed: Editor, saved: () => void): void {
  const have = (ed.raw?.inspect?.rules ?? {}) as Record<string, { level?: RuleLevel; limit?: number }>;
  const rows = (RULES as readonly RuleDef[]).map((def) => {
    const words = RULE_NAMES[def.id as RuleId], name = t(words.name);
    const level = h('select', { 'aria-label': t('{rule}: how serious', { rule: name }), 'data-rule-level': def.id }, ...RULE_LEVELS.map((l) => h('option', { value: l }, t(LEVEL_NAMES[l])))) as HTMLSelectElement;
    level.value = have[def.id]?.level ?? def.level;
    const limit = def.limit ? h('input', { type: 'text', inputmode: 'decimal', 'data-rule-limit': def.id, 'aria-label': `${name}: ${t(words.limit!)}` }) as HTMLInputElement : null;
    if (limit) limit.value = shown(def, have[def.id]?.limit ?? def.limit!.usual);
    const why = h('small', { class: 'err', role: 'alert' });
    const el = h('div', { class: 'rule-row', 'data-rule': def.id }, h('span', { class: 'rule-name' }, name, ...(words.note ? [h('small', {}, t(words.note))] : [])), level,
      ...(limit ? [h('label', { class: 'rule-limit' }, h('span', {}, t(words.limit!)), limit)] : []), why);
    const usual = () => { level.value = def.level; if (limit) limit.value = shown(def, def.limit!.usual); why.textContent = ''; dim(); };
    const dim = () => { el.classList.toggle('is-off', level.value === 'off'); };
    level.onchange = dim;
    dim();
    return { def, el, level, limit, why, usual };
  });
  const groups = (Object.keys(GROUP_NAMES) as RuleGroup[]).map((g) => h('fieldset', {}, h('legend', {}, t(GROUP_NAMES[g])), ...rows.filter((r) => r.def.group === g).map((r) => r.el)));
  const hints = h('input', { type: 'checkbox', name: 'work-hints' }) as HTMLInputElement;
  hints.checked = hintsWhileWorking();
  const cancel = h('button', { type: 'button' }, t('Cancel')) as HTMLButtonElement, usual = h('button', { type: 'button', 'data-act': 'rules-usual' }, t('Back to the usual rules')) as HTMLButtonElement;
  usual.onclick = () => { for (const r of rows) r.usual(); };
  const alert = h('p', { role: 'alert', class: 'err' });
  const form = h('form', {}, h('h3', { id: 'design-rules-title' }, t('Design rules')),
    h('p', { class: 'sub' }, t('What Check the house looks for. They are kept with this house.')), ...groups,
    h('fieldset', {}, h('legend', {}, t('While you work')), h('label', { class: 'check' }, hints, ' ' + t('Say so when something is dragged into a wall, or a replaced piece does not fit (in this browser)'))),
    alert, h('div', { class: 'actions' }, usual, cancel, h('button', { type: 'submit', class: 'primary', 'data-act': 'rules-save' }, t('Save the rules')))) as HTMLFormElement;
  const dialog = h('dialog', { class: 'sheet-dialog design-rules', 'aria-labelledby': 'design-rules-title' }, form) as HTMLDialogElement;
  cancel.onclick = () => dialog.close();
  form.onsubmit = (e) => {
    e.preventDefault();
    const want = new Map<RuleId, { level: RuleLevel; limit?: number }>();
    let wrong: HTMLInputElement | null = null;
    for (const r of rows) {
      r.why.textContent = '';
      let limit: number | undefined;
      if (r.limit) {
        const x = readLimit(r.def, r.limit.value);
        if (x.ok) limit = x.value; else { r.why.textContent = x.message; wrong ??= r.limit; }
      }
      want.set(r.def.id as RuleId, { level: r.level.value as RuleLevel, ...(limit === undefined ? {} : { limit }) });
    }
    if (wrong) return wrong.focus();
    setHintsWhileWorking(hints.checked);
    const list = ruleCommands(have, want);
    if (list.length && !ed.edit((d) => { applyCommands(d, list); })) return void (alert.textContent = ed.refusal || t('The rules could not be saved.'));
    dialog.close();
    if (list.length) saved();
  };
  dialog.onkeydown = (e) => e.stopPropagation();
  dialog.onkeyup = (e) => e.stopPropagation();
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}
