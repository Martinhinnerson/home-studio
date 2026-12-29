// Contents ▸ Collections (#427, #868): the saved sets of things. Select its members, rename, delete, and for a fixed set add
// or remove the selection. A saved search follows the house and says so; members that are gone are said.
import { collectionsOf, type Collection } from '../core/collections.ts';
import { addCollection, confirmMembers, deleteCollection, fixedCollection, membership, newId, renameCollection, setMembers, type Membership } from './collection-data.ts';
import type { Element } from '../core/spatial-filter.ts';
import { docHouse } from './tool-roof.ts';
import { elements, haStates, selectedIds, showMany, usesStates } from './find-select.ts';
import { openFind } from './find.ts';
import type { Editor } from './editor.ts';
import { h } from './panel.ts';
import { t, tn } from './i18n.ts';

let renaming: string | null = null;

export function collectionsSection(ed: Editor): HTMLElement {
  const root = h('section', { class: 'room-list collections', 'aria-label': t('Collections') });
  const draw = (): void => root.replaceChildren(...content(ed, draw));
  draw();
  return root;
}

function button(label: string, fn: () => void, attrs: Record<string, string> = {}): HTMLButtonElement {
  const b = h('button', { type: 'button', ...attrs }, label) as HTMLButtonElement;
  b.onclick = fn;
  return b;
}
const note = (text: string): HTMLElement => h('p', { class: 'sub collection-note' }, text);

function content(ed: Editor, draw: () => void): HTMLElement[] {
  let list: Collection[];
  try { list = collectionsOf(ed.raw); } catch (e) { return [h('h4', {}, t('Collections')), h('div', { class: 'err' }, (e as Error).message)]; }
  const out: HTMLElement[] = [h('h4', {}, t('Collections · {n}', { n: list.length }))];
  const house = docHouse(ed);
  if (!house) return out;
  const raw = ed.raw, els = list.length || ed.selected.length ? elements(ed)?.els ?? [] : [];   // reading them takes a while (#561)
  if (!list.length) out.push(note(t('Save a selection or a search to come back to it.')));
  const picked = selectedIds(ed, els);
  for (const c of list) out.push(entry(ed, draw, c, membership(c, house, raw, usesStates(c.filter) ? haStates(draw) : undefined, els), els, picked.ids));

  if (picked.ids.length) {
    const name = h('input', { type: 'text', id: 'collection-name', placeholder: t('Name'), 'aria-label': t('Collection name') }) as HTMLInputElement;
    const form = h('form', { class: 'collection-new' }, name, h('button', { type: 'submit' }, t('Save selection ({n})', { n: picked.ids.length })));
    form.onsubmit = (ev) => {
      ev.preventDefault();
      const n = name.value.trim();
      if (!n) return name.focus();
      name.blur();
      change(ed, (d) => addCollection(d, fixedCollection(newId(n, list.map((c) => c.id)), n, picked.ids)), t('Saved “{name}”', { name: n }));
    };
    out.push(form);
    if (picked.other) out.push(note(tn(picked.other, '{n} selected thing cannot be in a collection (walls, stairs, roofs, garden areas).', '{n} selected things cannot be in a collection (walls, stairs, roofs, garden areas).')));
  }
  out.push(button(t('Search the house…'), () => openFind(), { id: 'collection-find' }));
  return out;
}

/** One undo step; a refusal is already said by the editor. */
function change(ed: Editor, fn: Parameters<Editor['edit']>[0], done?: string): void {
  if (ed.edit(fn) && done) ed.toast(done);
}

function entry(ed: Editor, draw: () => void, c: Collection, m: Membership, els: Element[], picked: string[]): HTMLElement {
  const name = c.name || c.id;
  const box = h('div', { class: 'collection', 'data-collection': c.id });
  if (renaming === c.id) {
    const input = h('input', { type: 'text', id: 'collection-rename', class: 'collection-rename', 'aria-label': t('New name of {name}', { name }) }) as HTMLInputElement;
    input.value = name;
    const form = h('form', { class: 'collection-new' }, input, h('button', { type: 'submit' }, t('Save|collection')));
    form.onsubmit = (ev) => {
      ev.preventDefault();
      const n = input.value.trim();
      renaming = null;
      input.blur();                      // the panel is drawn again: Undo must reach the editor
      if (n && n !== name) change(ed, (d) => renameCollection(d, c.id, n));
      else draw();
    };
    input.onkeydown = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); renaming = null; draw(); } };
    box.append(form);
    requestAnimationFrame(() => input.select());
  } else {
    box.append(h('div', { class: 'collection-head' }, h('b', {}, name), h('span', {}, tn(m.members.length, '{n} thing', '{n} things'))));
  }
  box.append(note(m.fixed ? t('A fixed list') : c.text ? t('Follows the search “{text}”', { text: c.text }) : t('Follows a search')));
  if (m.gone.length) box.append(note(tn(m.gone.length, '{n} member is no longer in the house: {ids}', '{n} members are no longer in the house: {ids}', { ids: m.gone.join(', ') })));
  if (m.left.length) box.append(note(tn(m.left.length, '{n} saved member no longer matches.', '{n} saved members no longer match.')));
  if (m.pending.length) box.append(note(tn(m.pending.length, '{n} new match is not confirmed for actions.', '{n} new matches are not confirmed for actions.')));
  if (usesStates(c.filter)) box.append(note(t('Uses Home Assistant states')));

  const members = els.filter((e) => m.members.includes(e.id));
  const acts = h('div', { class: 'collection-acts' },
    button(t('Select'), () => showMany(ed, members), { 'data-act': 'select' }),
    button(t('Rename'), () => { renaming = c.id; draw(); }, { 'data-act': 'rename' }));
  const saved = m.fixed ? c.filter.ids! : c.members ?? [];
  if (m.fixed) {
    const add = picked.filter((id) => !saved.includes(id)), drop = picked.filter((id) => saved.includes(id));
    const addB = button(t('Add selection'), () => change(ed, (d) => setMembers(d, c.id, [...saved, ...add])), { 'data-act': 'add' });
    const dropB = button(t('Remove selection'), () => {
      const rest = saved.filter((id) => !drop.includes(id));
      if (!rest.length) return ed.toast(t('A collection needs at least one member. Delete it instead.'));
      change(ed, (d) => setMembers(d, c.id, rest));
    }, { 'data-act': 'remove' });
    addB.disabled = !add.length;
    dropB.disabled = !drop.length;
    acts.append(addB, dropB);
    const present = saved.filter((id) => !m.gone.includes(id));
    if (m.gone.length && present.length) acts.append(button(t('Forget the missing'), () => change(ed, (d) => setMembers(d, c.id, present)), { 'data-act': 'forget' }));
  } else if (!c.authorized && (m.gone.length || m.left.length)) {
    // what an authorized collection may act on is confirmed with the `collection` command, not here
    acts.append(button(t('Update the saved list'), () => change(ed, (d) => confirmMembers(d, c.id, m.members)), { 'data-act': 'update' }));
  }
  acts.append(button(t('Delete'), () => change(ed, (d) => deleteCollection(d, c.id), t('Deleted “{name}”. Undo brings it back.', { name })), { 'data-act': 'delete', class: 'danger' }));
  box.append(acts);
  return box;
}
