// House's "What is missing from the twin" (#318): what is not linked to Home Assistant, by category. Each entry can be
// chosen; "Not instrumented" writes `ha: none` so it is no longer counted (one undo step), and "Count again" takes it
// back. Works without any Home Assistant connection; with one, it also checks the bindings and what is not placed.
import type { Editor } from './editor.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { elements, showOne } from './find-select.ts';
import { CATEGORY_NAMES, missingFromTwin, type Entry } from './missing-rows.ts';
import { loadTwinSnapshot, onTwinSnapshot, twinSnapshot } from './twin-data.ts';
import { h } from './panel.ts';
import { collapsible } from './panel-layout.ts';
import { t } from './i18n.ts';

let open = false, watching = false;

export function missingSection(ed: Editor, rerender: () => void): HTMLElement | null {
  const now = elements(ed);
  if (!now) return null;
  if (!watching) { watching = true; onTwinSnapshot(() => { if (open) rerender(); }); }
  const m = missingFromTwin(now.house, ed.raw, twinSnapshot());
  const box = h('details', { class: 'missing' }) as HTMLDetailsElement;
  collapsible(box, 'ha-missing');
  if (box.open && !open) void loadTwinSnapshot();
  open = box.open;
  box.append(h('summary', {}, t('Not linked to Home Assistant · {n}', { n: m.missing })));
  box.ontoggle = () => {
    if (box.open === open) return;
    open = box.open;
    if (open) void loadTwinSnapshot();
  };
  const mark = (cmd: EditCommand) => { if (ed.edit((d) => { applyCommands(d, [cmd]); })) rerender(); };
  const row = (e: Entry, action: string, note?: string) => {
    const pick = h('button', { type: 'button', class: 'rel-row' }, h('span', {}, e.name), h('small', {}, [e.where, note].filter(Boolean).join(' · ')));
    pick.onclick = () => { const el = elements(ed)?.els.find((x) => x.id === e.id); if (el) showOne(ed, el); };
    const line = h('div', { class: 'missing-row', 'data-id': e.id }, pick);
    if (e.mark) {
      const b = h('button', { type: 'button', class: 'missing-mark' }, action);
      b.onclick = () => mark(e.mark!);
      line.append(b);
    }
    return line;
  };
  box.append(h('p', { class: 'sub' }, m.connected ? t('Compared with Home Assistant as last read.') : t('Without Home Assistant: only what the house file binds is checked.')));
  const walk = document.getElementById('menu-walk');      // there where Home Assistant can be listened to (#323)
  if (m.missing && walk && !walk.hidden) {
    const go = h('button', { type: 'button', 'data-act': 'walk' }, t('Walk round and link…'));
    go.onclick = () => walk.click();
    box.append(go);
  }
  if (!m.missing && !m.onlyHa) box.append(h('p', { class: 'sub' }, t('Nothing is missing.')));
  for (const c of m.categories) {
    if (!c.missing.length && !c.excluded.length && !c.onlyHa.length) continue;
    const sec = h('div', { class: 'missing-cat', 'data-category': c.category }, h('h5', {}, t(CATEGORY_NAMES[c.category])));
    if (c.category !== 'areas' && c.total) sec.append(h('div', { class: 'sub' }, t('{n} of {total} linked', { n: c.linked, total: c.total })));
    sec.append(...c.missing.map((e) => row(e, t('Not instrumented'), e.dead ? t('its entity is not in Home Assistant') : undefined)));
    if (c.excluded.length) sec.append(h('div', { class: 'sub' }, t('Marked not instrumented:')), ...c.excluded.map((e) => row(e, t('Count again'))));
    if (c.onlyHa.length) sec.append(h('div', { class: 'sub only-ha' }, t('In Home Assistant, not in the house: {list}', { list: c.onlyHa.slice(0, 12).join(', ') + (c.onlyHa.length > 12 ? ' …' : '') })));
    box.append(sec);
  }
  return box;
}
