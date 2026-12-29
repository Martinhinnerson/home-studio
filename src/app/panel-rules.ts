// Relationships that hold while editing (#213, #438): "Keep centred on its wall" on a door or window, and the list of
// all of them in House settings, where each can be removed. Editor.edit keeps them (src/core/constraints.ts).
import { ConstraintError, readConstraints, runConstraintOp, type Constraint } from '../core/constraints.ts';
import { parseOpeningRef } from '../core/edit-ops.ts';
import { itemCorners } from '../core/ops/select.ts';
import { HouseDocument } from './document.ts';
import { refusalWords, type Editor, type Selection } from './editor.ts';
import { byRef } from './selection-actions.ts';
import { h } from './panel.ts';
import { t } from './i18n.ts';
import { ruleRow } from './panel-links.ts';
import { lookingElsewhere, wordsOf } from './rule-words.ts';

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

/** The two selected things, when they are two pieces that a distance rule can tie. */
export function gapPair(ed: Editor): [string, string] | null {
  const [a, b, more] = ed.selected;
  return !more && a?.kind === 'item' && b?.kind === 'item' && a.uid && b.uid ? [a.uid, b.uid] : null;
}

/** The axis the two stand apart on: the one with the larger clear gap. Null when they overlap. */
export function gapAxis(a: any, b: any): 'x' | 'y' | null {
  const ca = itemCorners(a), cb = itemCorners(b);
  if (!ca || !cb) return 'x';   // no place of its own: the core says so
  const gap = (k: 0 | 1) => Math.max(Math.min(...cb.map((p) => p[k]!)) - Math.max(...ca.map((p) => p[k]!)), Math.min(...ca.map((p) => p[k]!)) - Math.max(...cb.map((p) => p[k]!)));
  const x = gap(0), y = gap(1);
  return Math.max(x, y) < -0.001 ? null : x >= y ? 'x' : 'y';
}

/** "Keep this distance" (#441): a gap rule between the two selected pieces, as they stand now. One undo step. */
export function keepDistance(ed: Editor): boolean {
  const pair = gapPair(ed);
  if (!pair || !ed.doc) return false;
  const [a, b] = pair, one = ed.doc.findItem(a)?.item, two = ed.doc.findItem(b)?.item;
  const no = (why: string) => { ed.toast(why); return false; };
  const axis = gapAxis(one, two);
  if (!axis) return no(t('These two overlap. Move them apart first.'));
  const cmd = { op: 'constraint.add', kind: 'gap', a, b, axis };
  // tried on a copy, so a refusal is said in plain words
  try { runConstraintOp(HouseDocument.parse(ed.doc.toString()), cmd); } catch (e) {
    const code = e instanceof ConstraintError ? e.code : null;
    return no(code === 'conflict' ? t('These two already keep a distance. To change it, remove the rule in House settings ▸ Rules and limits.')
      : code === 'cycle' ? t('Not added: it would close a loop of distances. Remove one of the rules in House settings ▸ Rules and limits first.')
        : code === 'invalid' || code === 'broken' ? t('One of these has no place of its own.')
          : t('This distance cannot be kept: {why}', { why: refusalWords(e) }));
  }
  let id = '';
  if (!ed.edit((d) => { id = String(runConstraintOp(d, cmd).id); })) return false;
  ed.select(byRef(ed, a), [byRef(ed, b)].filter((s): s is Selection => !!s));
  const rule = readConstraints(ed.raw).find((c) => c.id === id);
  if (rule) ed.toast(t('{rule}. Listed in House settings ▸ Rules and limits.', { rule: ruleWords(ed, rule) }));
  return true;
}

/** One rule in plain words. */
export const ruleWords = (ed: Editor, c: Constraint): string => wordsOf(ed.doc, ed.raw, c);

/** The house's rules, or null when it has none. */
export function rulesSection(ed: Editor): HTMLElement | null {
  const rules = lookingElsewhere(ed) ? [] : readConstraints(ed.raw);
  if (!rules.length) return null;
  const el = h('fieldset', { 'data-rules': '' }, h('legend', {}, t('Kept rules')));
  for (const c of rules) el.append(ruleRow(ed, c));
  return el;
}
