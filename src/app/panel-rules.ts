// Relationships that hold while editing (#213, #438): "Keep centred on its wall" on a door or window, and the list of
// all of them under House, where each can be removed. Editor.edit keeps them (src/core/constraints.ts).
import { describeConstraint, readConstraints, runConstraintOp, type Constraint } from '../core/constraints.ts';
import { parseOpeningRef } from '../core/edit-ops.ts';
import type { Editor, Selection } from './editor.ts';
import { h } from './panel.ts';
import { t } from './i18n.ts';

const place = (raw: any, ref: string): string | null => { try { const p = parseOpeningRef(raw, ref); return `${p.fi}|${p.wi}|${p.j}`; } catch { return null; } };

const remove = (ed: Editor, id: string) => ed.edit((d) => { runConstraintOp(d, { op: 'constraint.remove', id }); });

/** The checkbox for the selected door or window. */
export function keepCentred(ed: Editor, s: Selection): HTMLElement {
  const ref = `${s.wall}.openings[${s.index}]`, at = place(ed.raw, ref);
  const rule = readConstraints(ed.raw).find((c) => c.kind === 'centre' && at !== null && place(ed.raw, c.opening) === at);
  const box = h('input', { type: 'checkbox', name: 'keep-centred' }) as HTMLInputElement;
  box.checked = !!rule;
  box.onchange = () => {
    const ok = rule ? remove(ed, rule.id) : ed.edit((d) => { runConstraintOp(d, { op: 'constraint.add', kind: 'centre', opening: ref, on: 'wall' }); });
    if (!ok) box.checked = !!rule;
    else ed.select(ed.openingSel(s.wall!, s.index!));   // the rule gives the opening an id: keep it selected
  };
  const label = rule?.kind === 'centre' && rule.on === 'room-side' ? t('Keep centred on the room\'s side') : t('Keep centred on its wall');
  return h('label', { class: 'check keep-centred' }, box, ' ' + label);
}

/** One rule in plain words; one that cannot be read is shown as the core says it. */
function words(ed: Editor, c: Constraint): string {
  const item = (uid: string) => { const it: any = ed.doc?.findItem(uid)?.item; return String(it?.name ?? it?.type ?? uid); };
  const floor = (id: string) => { const f = (ed.raw?.floors ?? []).find((x: any) => String(x?.id) === id); return String(f?.name ?? id); };
  const cm = (v: number) => String(Math.round(v * 1000) / 10);
  if (c.kind === 'centre') {
    let what = c.opening;
    try { const p = parseOpeningRef(ed.raw, c.opening), o = ed.raw.floors[p.fi].walls[p.wi].openings[p.j]; what = String(o.name ?? (o.type === 'door' ? t('A door') : t('A window'))); } catch { /* gone */ }
    return c.on === 'wall' ? t('{what} stays centred on its wall', { what }) : t('{what} stays centred on a side of the room {room}', { what, room: c.room });
  }
  if (c.kind === 'gap') return t('{a} and {b} stay {n} cm apart', { a: item(c.a), b: item(c.b), n: cm(+c.distance) });
  if (c.kind === 'offset') {
    const names = { a: item(c.terrace), b: floor(c.floor), n: cm(Math.abs(+c.dz)) };
    return +c.dz < 0 ? t('{a} stays {n} cm below the floor {b}', names) : t('{a} stays {n} cm above the floor {b}', names);
  }
  return describeConstraint(c);
}

/** The house's rules, or null when it has none. */
export function rulesSection(ed: Editor): HTMLElement | null {
  const rules = readConstraints(ed.raw);
  if (!rules.length) return null;
  const el = h('fieldset', { 'data-rules': '' }, h('legend', {}, t('Rules')));
  for (const c of rules) {
    const text = words(ed, c), b = h('button', { type: 'button', 'aria-label': t('Remove the rule: {rule}', { rule: text }) }, t('Remove')) as HTMLButtonElement;
    b.onclick = () => remove(ed, c.id);
    el.append(h('div', { class: 'rule' }, h('span', {}, text), b));
  }
  return el;
}
