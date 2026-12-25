// Components and the house's door and window styles in the panel (#547, on #222). In the inspector: the component a
// thing follows (a picker), the keys it takes from it ("from <component>") or overrides ("over <component>", with a
// reset), and "Make a component from this…" for the selection; on an opening, its style from the built-in and the
// house's own styles. In the House tab: the definitions with their use counts, each key editable, rename and delete
// (with detach while used). Every change is one command of the shared layer (commands.ts), so each is one undo step.

import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor, Selection } from './editor.ts';
import { h } from './panel.ts';
import { collapsible } from './panel-layout.ts';
import { icon } from './icons.ts';
import { t, tn } from './i18n.ts';
import {
  componentChoices, componentFields, componentId, componentUseCounts, isHolderPath, makeComponentCommands, parseValue, showValue,
  styleChoices, styleUseCounts, uidAt,
} from './component-logic.ts';

type Obj = Record<string, any>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** Run commands as one edit; false (and the refusal told) when refused. */
const run = (ed: Editor, cmds: EditCommand[]): boolean => ed.edit((d) => { applyCommands(d, cmds); });

let fid = 0;
function row(label: string, ...controls: (Node | string)[]): HTMLElement {
  const vals = h('div', { class: 'vals' }, ...controls);
  const input = vals.querySelector('input, select');
  if (!input) return h('div', { class: 'f' }, h('span', {}, label), vals);
  if (!input.id) input.id = `comp-field-${++fid}`;
  return h('div', { class: 'f' }, h('label', { for: input.id }, label), vals);
}
function button(text: string, fn: () => void, attrs: Record<string, string> = {}): HTMLButtonElement {
  const b = h('button', { type: 'button', ...attrs }, text) as HTMLButtonElement;
  b.onclick = fn;
  return b;
}
function textInput(value: string, label: string, commit: (text: string) => void, id?: string): HTMLInputElement {
  const i = h('input', { type: 'text', value, 'aria-label': label, ...(id ? { id } : {}) }) as HTMLInputElement;
  i.onchange = () => { if (i.value !== value) commit(i.value); };
  return i;
}

/** The command that sets one key on a thing (furniture and garden things: item.set; site features: feature.set). */
function setOnThing(path: readonly (string | number)[], uid: string, key: string, value: unknown): EditCommand {
  return (path[1] === 'features' ? { op: 'feature.set', feature: `site.features[${path[2]}]`, [key]: value } : { op: 'item.set', id: uid, [key]: value }) as unknown as EditCommand;
}

/** The inspector's Component section for furniture, a garden thing or a site feature; null for anything else. */
export function componentSection(ed: Editor, s: Selection, confirmName: (q: string, d: string) => string | null = (q, d) => prompt(q, d)): HTMLElement | null {
  if (s.kind !== 'item' || !isHolderPath(s.path) || !ed.doc) return null;
  const raw = ed.raw, item = ed.doc.get(s.path) as Obj;
  if (!isObj(item)) return null;
  const uid = uidAt(raw, s.path);
  const peers = ed.selected.filter((x) => isHolderPath(x.path));
  const peerIds = peers.map((x) => uidAt(raw, x.path)).filter((x): x is string => !!x);
  const sec = h('div', { class: 'sec comp-sec', 'data-components': '' }, h('h4', {}, t('Component')));
  const current = typeof item.component === 'string' ? item.component : '';
  const choices = componentChoices(raw, item.type);
  const pick = h('select', { 'aria-label': t('Component'), 'data-component-pick': '' }) as HTMLSelectElement;
  pick.append(new Option(t('None|component'), ''), ...choices.map((c) => new Option(c.id, c.id)));
  if (current && !choices.some((c) => c.id === current)) pick.append(new Option(current, current));
  pick.value = current;
  pick.onchange = () => { if (peerIds.length) run(ed, [{ op: 'component.use', id: pick.value || null, items: peerIds } as unknown as EditCommand]); };
  sec.append(row(t('Follows'), pick));
  if (!choices.length && !current) sec.append(h('small', { class: 'sub' }, t('No component fits a {type} yet.', { type: String(item.type ?? 'box') })));
  if (current && uid) {
    const fields = componentFields(raw, item);
    const list = h('div', { class: 'comp-fields' });
    for (const f of fields) {
      const input = textInput(showValue(f.value), f.key, (text) => run(ed, [setOnThing(s.path, uid, f.key, parseValue(text))]));
      const tag = h('small', { class: 'comp-tag' }, f.own ? t('over {component}', { component: current }) : t('from {component}', { component: current }));
      const r = row(f.key, input);
      r.dataset.componentKey = f.key;
      r.dataset.own = String(f.own);
      r.classList.add(f.own ? 'comp-own' : 'comp-inherited');
      r.querySelector('label, span')?.append(' ', tag);
      if (f.own) {
        const reset = h('button', { type: 'button', class: 'comp-reset', title: t("Back to component {component}'s value", { component: current }), 'aria-label': t('Reset {key}', { key: f.key }) }) as HTMLButtonElement;
        reset.append(icon('undo'));
        reset.onclick = () => run(ed, [{ op: 'component.use', id: current, items: [uid], reset: [f.key] } as unknown as EditCommand]);
        r.querySelector('.vals')!.append(reset);
      }
      list.append(r);
    }
    if (!fields.length) list.append(h('small', { class: 'sub' }, t('The component gives no keys yet.')));
    sec.append(list);
  }
  const act = h('div', { class: 'actions' });
  act.append(button(t('Make a component from this…'), () => {
    const name = confirmName(t('Name of the new component'), String(item.name ?? item.type ?? ''));
    if (!name || !name.trim()) return;
    const id = componentId(name, Object.keys(isObj(raw.components) ? raw.components : {}));
    const cmds = makeComponentCommands(raw, peers.map((x) => x.path), id);
    if (!cmds) return ed.toast(t('These have no keys in common to share.'));
    if (run(ed, cmds)) ed.toast(t('Component {id} made; {n} follow it.', { id, n: peerIds.length }));
  }, { 'data-act': 'make-component' }));
  sec.append(act);
  return sec;
}

/** The Style row of a door or window: none, the house's own styles, the built-in ones. Null for others. */
export function openingStyleRow(ed: Editor, s: Selection, v: Obj): HTMLElement | null {
  const kind = v?.type ?? 'window';
  if (s.kind !== 'opening' || (kind !== 'door' && kind !== 'window') || (v.shape && v.shape !== 'rect')) return null;
  const choices = styleChoices(ed.raw, kind);
  const pick = h('select', { 'aria-label': t('Style'), 'data-style-pick': '' }) as HTMLSelectElement;
  pick.append(new Option(t('Plain|style'), ''));
  const mine = choices.filter((c) => c.house), built = choices.filter((c) => !c.house);
  for (const [label, list] of [[t('This house'), mine], [t('Built in|styles'), built]] as const) {
    if (!list.length) continue;
    const g = document.createElement('optgroup');
    g.label = label;
    g.append(...list.map((c) => new Option(c.house ? c.id : t(c.label), c.id)));
    pick.append(g);
  }
  const now = typeof v.style === 'string' ? v.style : '';
  if (now && !choices.some((c) => c.id === now)) pick.append(new Option(now, now));
  pick.value = now;
  pick.onchange = () => {
    // the opening stays selected, as the presets keep it (tool-opening-presets.ts)
    if (run(ed, [{ op: 'opening.set', opening: `${s.wall}.openings[${s.index}]`, style: pick.value || null } as unknown as EditCommand]) && s.wall && s.index !== undefined) ed.select(ed.openingSel(s.wall, s.index));
  };
  return row(t('Style'), pick);
}

/** The House tab's "Components & styles": every definition, its uses, its keys, rename and delete. */
export function definitionsSection(ed: Editor, ask: { prompt: (q: string, d: string) => string | null; confirm: (q: string) => boolean } = { prompt: (q, d) => prompt(q, d), confirm: (q) => confirm(q) }): HTMLElement {
  const raw = ed.raw ?? {};
  const comps: Obj = isObj(raw.components) ? raw.components : {}, styles: Obj = isObj(raw.opening_styles) ? raw.opening_styles : {};
  const root = collapsible(h('details', { class: 'house-more comp-defs', 'data-house-more': 'components' }) as HTMLDetailsElement, 'house:components');
  root.append(h('summary', {}, t('Components & styles · {n}', { n: Object.keys(comps).length + Object.keys(styles).length })));
  const block = (lib: 'component' | 'opening_style', id: string, entry: Obj, count: { uses: number; likes: number }) => {
    const el = h('div', { class: 'comp-def', [lib === 'component' ? 'data-component-def' : 'data-style-def']: id });
    const uses = lib === 'component' ? tn(count.uses, '{n} thing uses it', '{n} things use it') : tn(count.uses, '{n} opening uses it', '{n} openings use it');
    const sub = [entry.type && t('for {type}', { type: entry.type }), entry.kind && String(entry.kind), entry.like && t('like {id}', { id: entry.like }), uses, count.likes && tn(count.likes, '{n} like it', '{n} like it')].filter(Boolean).join(' · ');
    el.append(h('div', { class: 'comp-head' }, h('strong', {}, id), h('small', { class: 'sub', 'data-uses': String(count.uses) }, sub)));
    const set = (key: string, value: unknown): EditCommand => (lib === 'component' && key !== 'type' && key !== 'like'
      ? { op: 'component.set', id, keys: { [key]: value } } : { op: `${lib}.set`, id, [key]: value }) as unknown as EditCommand;
    for (const [k, v] of Object.entries(entry)) {
      const r = row(k, textInput(showValue(v), `${id} ${k}`, (text) => run(ed, [set(k, parseValue(text))])));
      r.dataset.defKey = k;
      el.append(r);
    }
    const key = h('input', { type: 'text', placeholder: t('key'), 'aria-label': t('New key for {id}', { id }), 'data-new-key': '' }) as HTMLInputElement;
    const value = h('input', { type: 'text', placeholder: t('value'), 'aria-label': t('Its value'), 'data-new-value': '' }) as HTMLInputElement;
    const add = () => { const k = key.value.trim(); if (k && value.value.trim()) run(ed, [set(k, parseValue(value.value))]); };
    value.onkeydown = (e) => { if (e.key === 'Enter') add(); };
    el.append(h('div', { class: 'f comp-add' }, h('span', {}, t('Add')), h('div', { class: 'vals' }, key, value, button(t('Add'), add))));
    const act = h('div', { class: 'actions' });
    act.append(button(t('Rename…'), () => {
      const to = ask.prompt(t('New id for {id}', { id }), id)?.trim();
      if (to && to !== id) run(ed, [{ op: `${lib}.rename`, id, to } as unknown as EditCommand]);
    }, { 'data-act': 'rename-def' }), button(t('Delete'), () => {
      const n = count.uses + count.likes;
      const ok = n ? ask.confirm(t('{id} is used in {n} places. Delete it and detach them? They keep their look.', { id, n })) : ask.confirm(t('Delete {id}?', { id }));
      if (ok) run(ed, [{ op: `${lib}.delete`, id, ...(n ? { detach: true } : {}) } as unknown as EditCommand]);
    }, { 'data-act': 'delete-def', class: 'danger' }));
    el.append(act);
    return el;
  };
  const cc = componentUseCounts(raw), sc = styleUseCounts(raw);
  root.append(h('h4', {}, t('Components · {n}', { n: Object.keys(comps).length })));
  if (!Object.keys(comps).length) root.append(h('div', { class: 'sub' }, t('None yet. Select furniture or a garden thing and use Make a component from this.')));
  for (const [id, e] of Object.entries(comps)) if (isObj(e)) root.append(block('component', id, e, cc.get(id)!));
  root.append(h('h4', {}, t('Door and window styles · {n}', { n: Object.keys(styles).length })));
  for (const [id, e] of Object.entries(styles)) if (isObj(e)) root.append(block('opening_style', id, e, sc.get(id)!));
  const act = h('div', { class: 'actions' });
  act.append(button(t('New component…'), () => {
    const name = ask.prompt(t('Name of the new component'), '');
    if (name?.trim()) run(ed, [{ op: 'component.add', id: componentId(name, Object.keys(comps)), keys: {} } as unknown as EditCommand]);
  }, { 'data-act': 'new-component' }), button(t('New door or window style…'), () => {
    const like = ask.prompt(t('Start from which style? (for example flush, casement)'), 'flush')?.trim();
    if (!like) return;
    const name = ask.prompt(t('Name of the new style'), `my-${like}`);
    if (name?.trim()) run(ed, [{ op: 'opening_style.add', id: componentId(name, Object.keys(styles)).replaceAll('_', '-'), like } as unknown as EditCommand]);
  }, { 'data-act': 'new-style' }));
  root.append(act);
  return root;
}
