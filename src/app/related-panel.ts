// The inspector's "Related" list (#316): what is connected to the selected thing, grouped in plain words. Choosing one
// shows its floor, selects it and frames it. Never edits the house.
import type { Editor, Selection } from './editor.ts';
import { collectionsOf } from '../core/collections.ts';
import { elements, haStates, showMany, showOne, usesStates } from './find-select.ts';
import { ruleWords } from './panel-rules.ts';
import { GROUPS, relatedGroups, type Target } from './related-rows.ts';
import { twinSnapshot } from './twin-data.ts';
import { h } from './panel.ts';
import { t } from './i18n.ts';

const SHOWN = 5;

export function relatedSection(ed: Editor, s: Selection, show: (s: Selection) => void, rerender: () => void): HTMLElement | null {
  const now = elements(ed);
  if (!now) return null;
  let needStates = false;
  try { needStates = collectionsOf(ed.raw).some((c) => usesStates(c.filter)); } catch { /* reported in House */ }
  const groups = relatedGroups(s, { house: now.house, raw: ed.raw, snapshot: twinSnapshot(), states: needStates ? haStates(rerender) : undefined, ruleWords: (c) => ruleWords(ed, c) });
  if (!groups.length) return null;
  const go = (target: Target) => {
    const els = elements(ed)?.els ?? [];
    if (target.to === 'many') return showMany(ed, els.filter((e) => target.ids.includes(e.id)));
    if (target.to === 'element') { const e = els.find((x) => x.id === target.id); if (e) showOne(ed, e); return; }
    const sel = ed.selectionFrom({ src: target.src });
    if (sel) show(sel);
  };
  const box = h('div', { class: 'sec related' }, h('h4', {}, t('Related')));
  for (const g of groups) {
    const list = h('div', { class: 'rel-list' });
    const rows = g.rows.map((r) => {
      const body = [h('span', {}, r.name), ...(r.where ? [h('small', {}, r.where)] : [])];
      if (!r.target) return h('div', { class: 'rel-row' }, ...body);
      const b = h('button', { type: 'button', class: 'rel-row' }, ...body);
      b.onclick = () => go(r.target!);
      return b;
    });
    list.append(...rows.slice(0, SHOWN));
    if (rows.length > SHOWN) {
      const more = h('button', { type: 'button', class: 'link rel-more' }, t('Show all {n}', { n: rows.length }));
      more.onclick = () => { more.remove(); list.append(...rows.slice(SHOWN)); };
      list.append(more);
    }
    box.append(h('div', { class: 'rel-group', 'data-group': g.key }, h('span', { class: 'rel-kind' }, t(GROUPS[g.key])), list));
  }
  return box;
}
