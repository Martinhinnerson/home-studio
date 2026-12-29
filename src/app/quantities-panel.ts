// Quantities (in Studies, #795): areas and materials per room, and a shopping list. Beside the drawing and
// not in the way of it: a row selects what it counts, and the list follows the house. It is worked out only while
// open, after a change has been drawn, so editing is not slowed. The model of the list: quantities-list.ts.
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';
import { h } from './panel.ts';
import { listCsv, listText, quantitiesList, roomChoices, type Part, type Pick, type QList } from './quantities-list.ts';
import { designNames } from './designs-view.ts';
import { plannedHouse } from '../core/part-states.ts';

export interface QuantitiesHost { pick: (p: Pick) => void }
let open: { show: (part?: Part) => void } | null = null;

/** Open the panel, or bring the open one forward. `part`: which of the two to show. */
export function openQuantities(ed: Editor, host: QuantitiesHost, part?: Part): void {
  if (open) return open.show(part);
  if (!ed.doc) return;
  const opener = document.activeElement as HTMLElement | null;
  let current: Part = part ?? 'rooms', room = '', source = ed.source;
  const selectedRoom = (): string => {
    const s = ed.selection;
    if (s?.kind !== 'room' || s.path[0] !== 'floors') return '';
    const floor = ed.house?.floors[Number(s.path[1])];
    const key = (ed.doc?.get(s.path) as { key?: string } | undefined)?.key;
    return floor && key ? `${floor.id}/${key}` : '';
  };
  room = selectedRoom();

  const button = (label: string, act: string, run: () => void, attrs: Record<string, string> = {}) => {
    const b = h('button', { type: 'button', 'data-act': act, ...attrs }, label);
    b.onclick = run;
    return b;
  };
  const close = () => {
    root.remove();
    open = null;
    ed.off(onEvent);
    (opener?.getClientRects().length ? opener : document.querySelector<HTMLElement>('#studies-button'))?.focus();
  };
  const parts = ([['rooms', t('By room')], ['shopping', t('Shopping list')]] as const).map(([id, label]) =>
    button(label, `part-${id}`, () => { current = id; render(); }, { 'aria-pressed': 'false' }));
  const filter = h('select', { 'aria-label': t('Room') }) as HTMLSelectElement;
  filter.onchange = () => { room = filter.value; render(); };
  const what = h('p', { class: 'q-what', role: 'status' });
  const body = h('div', { class: 'q-body' });
  const copy = button(t('Copy as text'), 'copy', () => {
    const s = shown();
    if (!s || !list) return;
    const text = listText(list, [t('Quantities'), ed.raw?.house, s.title && whatText(s.title)].filter(Boolean).join(' · '));
    const failed = () => ed.toast(t('The browser did not allow copying.'));
    try { navigator.clipboard.writeText(text).then(() => ed.toast(t('Copied.')), failed); } catch { failed(); }
  });
  const csv = button(t('Save as CSV'), 'csv', () => {
    const s = shown();
    if (!s) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([listCsv(s.raw, s.house, current, room, s.title || 'base') + '\n'], { type: 'text/csv' }));
    const name = String(ed.raw?.house || 'house').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-');
    a.download = `${name}-${current === 'shopping' ? 'shopping' : 'quantities'}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  });
  const x = button('×', 'close', close, { 'aria-label': t('Close'), class: 'q-close' });
  const root = h('section', { id: 'quantities-panel', 'aria-label': t('Quantities') },
    h('header', {}, h('h2', {}, t('Quantities')), x),
    h('div', { class: 'q-controls' }, h('div', { class: 'q-parts', role: 'group', 'aria-label': t('Show as') }, ...parts), filter),
    what, body, h('footer', {}, copy, csv));
  // the editor's one-key shortcuts and its own copy and paste stay out
  for (const type of ['keydown', 'keyup', 'paste', 'copy', 'cut']) root.addEventListener(type, (e) => {
    e.stopPropagation();
    if (type === 'keydown' && (e as KeyboardEvent).key === 'Escape') close();
  });

  /** The house on screen: an alternative (#388) shown instead of the open one, or the open one. */
  const shown = () => {
    const alt = ed.shownAlternative;
    if (alt) return { title: alt.title, raw: alt.raw, house: plannedHouse(alt.house) };
    return ed.stateHouse && ed.doc ? { title: '', raw: ed.raw, house: ed.stateHouse } : null;
  };
  const whatText = (alternative: string) => t('Alternative shown: {name}', { name: alternative });
  const refOf = (p: Pick) => JSON.stringify(p);
  let list: QList | null = null;

  function render(): void {
    const s = shown();
    if (!s) return;
    const choices = roomChoices(s.house);
    if (room && !choices.some((c) => c.id === room)) room = '';
    filter.replaceChildren(h('option', { value: '' }, t('All rooms')), ...choices.map((c) => h('option', { value: c.id }, c.name)));
    filter.value = room;
    filter.hidden = current === 'shopping';
    for (const b of parts) b.setAttribute('aria-pressed', String(b.dataset.act === `part-${current}`));
    const designs = ed.designs ? designNames(ed) : '';
    what.textContent = s.title ? whatText(s.title) : designs ? t('Designs shown: {list}', { list: designs }) : '';
    const made = list = quantitiesList(s.raw, s.house, current, room);
    // the things of the open house are not the ones drawn while an alternative is shown
    const can = !s.title;
    const focused = (document.activeElement as HTMLElement | null)?.dataset.pick, top = body.scrollTop;
    const head = (tag: 'button' | 'div', cls: string, p: Pick | undefined, ...kids: (Node | string)[]) => {
      if (!p || !can) return h('div', { class: cls }, ...kids);
      const b = h('button', { type: 'button', class: cls, 'data-pick': refOf(p) }, ...kids);
      b.onclick = () => host.pick(p);
      return b;
    };
    const span = (cls: string, text: string) => h('span', { class: cls }, text);
    body.replaceChildren(
      ...made.notes.map((n) => h('p', { class: 'q-note' }, n)),
      ...made.sections.map((sec) => h('section', { class: 'q-section' },
        ...(sec.title ? [h('h3', {}, head('button', 'q-room', sec.pick, span('q-label', sec.title), span('q-where', sec.where), span('q-cost', sec.cost))),
          ...(sec.summary.length ? [h('p', { class: 'q-summary' }, ...sec.summary.map((x) => span('', x)))] : [])] : []),
        h('ul', {}, ...sec.rows.map((r) => h('li', {}, head('div', 'q-row', r.pick,
          span('q-label', r.label), span('q-value', r.value),
          ...(r.details.length ? [span('q-details', r.details.join(' · '))] : []),
          ...(r.cost ? [span('q-cost', r.cost)] : []))))))),
      ...(made.sections.some((sec) => sec.title || sec.rows.length) ? [h('div', { class: 'q-total' }, h('strong', {}, t('Total|sum')),
        ...made.total.summary.map((x) => span('', x)), span('q-cost', made.total.cost))] : [h('p', { class: 'q-note' }, t('Nothing to count yet. Draw a room first.'))]));
    body.scrollTop = top;
    if (focused) [...body.querySelectorAll<HTMLElement>('[data-pick]')].find((b) => b.dataset.pick === focused)?.focus({ preventScroll: true });
  }

  // After a change is drawn: the model is built, so the normalized house is this one's, and a frame has been painted.
  let queued = 0;
  const later = () => {
    if (queued) return;
    queued = requestAnimationFrame(() => setTimeout(() => {
      queued = 0;
      if (!root.isConnected) return;
      if (!ed.doc) return close();
      if (!ed.ready && !ed.shownAlternative) return;      // the model of a newer change is still to come
      if (ed.source !== source) { source = ed.source; room = ''; }
      const s = shown(), key = s && [s.title, ed.revision, ed.designs ? designNames(ed) : ''].join('|');
      if (s && (key !== drawn || s.house !== drawnHouse)) { drawn = key!; drawnHouse = s.house; render(); }
    }, 0));
  };
  let drawn = '', drawnHouse: unknown = null;
  const onEvent = (e: string) => { if (e !== 'selection') later(); };
  ed.on(onEvent);
  document.body.append(root);
  render();
  drawnHouse = shown()?.house;
  drawn = [shown()?.title, ed.revision, ed.designs ? designNames(ed) : ''].join('|');
  if (!ed.ready) later();
  open = {
    show: (next) => {
      if (next) current = next;
      const picked = selectedRoom();
      if (picked) room = picked;
      render();
      parts.find((b) => b.getAttribute('aria-pressed') === 'true')?.focus();
    },
  };
  parts.find((b) => b.getAttribute('aria-pressed') === 'true')?.focus();
}
