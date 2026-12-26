// Rooms follow walls in the editor (#421): a clear split or merge is made with the wall, in the same undo
// step, and said in a toast; an unclear one is asked in a small card that leaves the plan usable. Undo,
// drawing on or Escape close the card and the rooms stay as they are.
import { showArea } from '../core/display-units.ts';
import { insideOrNull } from '../geom/room-inside.ts';
import type { P2 } from '../core/spec.ts';
import { h } from './panel.ts';
import type { Editor } from './editor.ts';
import type { RoomChange, RoomMerge, RoomSplit } from '../core/room-repair.ts';
import { neighbourRooms } from '../core/room-repair.ts';
import { applyMerge, applySplit, mergeLosses, mergeNeedsAsk, mergePlan, roomsByKey, type Loss } from './room-choices.ts';
import { polyline } from './overlay.ts';
import * as THREE from 'three';
import { t } from './i18n.ts';

let card: { el: HTMLElement; close: () => void; text: string; floor: number } | null = null;
const watched = new WeakSet<Editor>();

/** Closes the question, if one is open; the rooms stay as they are. */
export function closeRoomAsk(): void { card?.close(); }

function open(ed: Editor, title: string, body: (Node | string)[], outlines: { at: [number, number]; text: string; ring: [number, number][] }[] = []): HTMLElement {
  closeRoomAsk();
  if (!watched.has(ed)) {
    watched.add(ed);
    ed.on(() => { if (card && (ed.doc?.toString() !== card.text || ed.vp.floor !== card.floor)) card.close(); });
  }
  const el = h('div', { id: 'room-ask', role: 'dialog', 'aria-labelledby': 'room-ask-title' }, h('h3', { id: 'room-ask-title' }, title), ...body);
  const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeRoomAsk(); (el as any).left?.(); } };
  const z = ed.vp.floorZ();
  if (outlines.length) {
    const g = new THREE.Group();
    outlines.forEach((o, i) => {
      g.add(polyline(o.ring.map((p) => [p[0], p[1], z + 0.05]), '#0b9b6a', true));
      ed.overlay.label(`room-ask-${i}`, o.text, [o.at[0], o.at[1], z + 0.05]);
    });
    ed.overlay.set('room-ask', g);
  }
  document.addEventListener('keydown', escape, true);
  card = { el, text: ed.doc!.toString(), floor: ed.vp.floor, close: () => {
    card = null;
    document.removeEventListener('keydown', escape, true);
    ed.overlay.set('room-ask', null);
    outlines.forEach((_, i) => ed.overlay.label(`room-ask-${i}`, null));
    el.remove();
  } };
  document.body.append(el);
  return el;
}

function actions(leave: string, onLeave: () => void, go?: string, onGo?: () => void): HTMLElement {
  const row = h('div', { class: 'acts' });
  const no = h('button', { type: 'button', 'data-act': 'leave' }, leave) as HTMLButtonElement;
  no.onclick = () => { closeRoomAsk(); onLeave(); };
  row.append(no);
  if (go) {
    const yes = h('button', { type: 'button', class: 'primary', 'data-act': 'apply' }, go) as HTMLButtonElement;
    yes.onclick = () => onGo!();
    row.append(yes);
  }
  return row;
}
/** The safe button has the focus: Enter leaves the rooms, and Ctrl+Z still undoes. */
function focusLeave(el: HTMLElement, onLeave: () => void): void {
  (el as any).left = onLeave;
  el.querySelector<HTMLElement>('[data-act=leave]')?.focus({ preventScroll: true });
}

function choice(name: string, value: string, checked: boolean, text: string): HTMLElement {
  const input = h('input', { type: 'radio', name, value }) as HTMLInputElement;
  input.checked = checked;
  return h('label', { class: 'choice' }, input, h('span', {}, text));
}

const roomName = (ed: Editor, floor: string, key: string) => String(roomsByKey(ed.doc!, floor).get(key)?.name ?? key);
const fieldName = (field: string) => ({ name: t('name'), floor: t('floor finish'), buildup: t('floor build-up'), area: t('Home Assistant area'),
  temperature: t('temperature sensor'), humidity: t('humidity sensor') } as Record<string, string>)[field] ?? field;
/** A material's id as words. */
const plain = (v: unknown) => String(v).replace(/_/g, ' ');
const lossText = (l: Loss) => `${l.name}: ${fieldName(l.field)}${typeof l.value === 'string' ? ` “${l.field === 'floor' ? plain(l.value) : l.value}”` : ''}`;
export const droppedText = (losses: Loss[]) => (losses.length ? t('Dropped: {list}', { list: losses.map(lossText).join('; ') }) : t('Nothing is dropped.'));

/** Selects a room by its key, wherever it now stands in the list. */
export function selectRoomKey(ed: Editor, floor: string, key: string): void {
  const i = [...roomsByKey(ed.doc!, floor).keys()].indexOf(key);
  const sel = i < 0 ? null : ed.selectionFrom({ src: `${floor}.rooms[${i}]` });
  if (sel) ed.select(sel);
}

interface Way { amend: boolean; done(said: string): void; left(): void }

/** Makes the split; the words about it, or null when it was refused (the editor says why). */
export function doSplit(ed: Editor, plan: RoomChange, split: RoomSplit, amend: boolean, pick: { keep?: number; names?: (string | null)[] } = {}): string | null {
  let keys: string[] = [];
  const name = split.name;
  if (!ed.edit((d) => { keys = applySplit(d, plan, split, pick).split[0]!.keys; }, { amend })) return null;
  const made = keys.filter((k) => k !== split.key).map((k) => roomName(ed, split.floor, k));
  return t('{room} is split. New: {names}', { room: name, names: made.join(', ') });
}

export function doMerge(ed: Editor, plan: RoomChange, merge: RoomMerge, amend: boolean, pick: { keep?: string; name?: string } = {}): string | null {
  const keep = pick.keep ?? merge.keep;
  const losses = mergeLosses(ed.doc!, merge, keep, pick.name);
  const names = merge.keys.map((k) => roomName(ed, merge.floor, k));
  if (!ed.edit((d) => { applyMerge(d, plan, merge, pick); }, { amend })) return null;
  return `${t('{rooms} become one room: {into}', { rooms: names.join(' + '), into: roomName(ed, merge.floor, keep) })}${losses.length ? `. ${droppedText(losses)}` : ''}`;
}

/** A part's floor inside the walls (#712). */
const insideArea = (ed: Editor, floor: string, outline: P2[]) => {
  const f = ed.house?.floors.find((x) => x.id === floor);
  return f ? insideOrNull(f, { points: outline })?.area : undefined;
};

export function askSplit(ed: Editor, plan: RoomChange, split: RoomSplit, way: Way): void {
  const linked = split.parts.filter((p) => p.bound.length).length;
  const why = linked > 1 ? t('Sensors or devices of the room are on both sides.') : t('The parts are about the same size and the room is linked to Home Assistant.');
  const parts = split.parts.map((p, i) => choice('room-keep', String(i), i === split.keep,
    `${i + 1} · ${showArea(insideArea(ed, split.floor, p.outline) ?? p.area, (a) => `${a.toFixed(1)} m²`)}${p.bound.length ? ` · ${p.bound.map((b) => b.entity ?? b.ref).join(', ')}` : ''}`));
  const name = h('input', { type: 'text', id: 'room-new-name', maxlength: '80', placeholder: split.parts[split.keep === 0 ? 1 : 0]!.name }) as HTMLInputElement;
  const el = open(ed, t('Split {room}?', { room: split.name }), [
    h('p', {}, why),
    h('fieldset', {}, h('legend', {}, t('This part keeps the name and the Home Assistant links')), ...parts),
    h('label', { class: 'field' }, h('span', {}, t('Name of the new room')), name),
    h('p', { class: 'note' }, t('Motion sensors go with the part they stand in. The floor finish is copied.')),
    actions(way.amend ? t('Keep one room') : t('Cancel'), way.left, t('Split in two'), () => {
      const keep = Number(el.querySelector<HTMLInputElement>('input[name=room-keep]:checked')!.value);
      const names = split.parts.map((_, i) => (i !== keep && name.value.trim() && i === split.parts.findIndex((__, j) => j !== keep) ? name.value.trim() : null));
      closeRoomAsk();
      const said = doSplit(ed, plan, split, way.amend, { keep, names });
      if (said) way.done(said); else way.left();
    }),
  ], split.parts.map((p, i) => ({ at: p.label, text: String(i + 1), ring: p.outline })));
  focusLeave(el, way.left);
}

export function askMerge(ed: Editor, plan: RoomChange, merge: RoomMerge, way: Way): void {
  const rooms = roomsByKey(ed.doc!, merge.floor);
  const rows = merge.keys.map((k) => {
    const r = rooms.get(k);
    return choice('room-keep', k, k === merge.keep, [r?.name ?? k, r?.floor && plain(r.floor), r?.area ? `HA: ${r.area}` : ''].filter(Boolean).join(' · '));
  });
  const name = h('input', { type: 'text', id: 'room-new-name', maxlength: '80' }) as HTMLInputElement;
  const lost = h('p', { class: 'lost', role: 'status' });
  const kept = () => el.querySelector<HTMLInputElement>('input[name=room-keep]:checked')!.value;
  const show = () => {
    name.placeholder = String(rooms.get(kept())?.name ?? kept());
    lost.textContent = droppedText(mergeLosses(ed.doc!, merge, kept(), name.value.trim() || undefined));
  };
  const el = open(ed, t('Merge {rooms}?', { rooms: merge.keys.map((k) => String(rooms.get(k)?.name ?? k)).join(' + ') }), [
    h('fieldset', {}, h('legend', {}, t('Keep the name and finish of')), ...rows),
    h('label', { class: 'field' }, h('span', {}, t('Name')), name),
    lost,
    actions(way.amend ? t('Keep rooms as they are') : t('Cancel'), way.left, t('Merge rooms'), () => {
      const pick = { keep: kept(), ...(name.value.trim() ? { name: name.value.trim() } : {}) };
      closeRoomAsk();
      const said = doMerge(ed, plan, merge, way.amend, pick);
      if (said) way.done(said); else way.left();
    }),
  ], [{ at: [merge.outline.reduce((a, p) => a + p[0], 0) / merge.outline.length, merge.outline.reduce((a, p) => a + p[1], 0) / merge.outline.length], text: t('Merged'), ring: merge.outline }]);
  el.addEventListener('input', show);
  show();
  focusLeave(el, way.left);
}

/** After a wall was drawn or deleted (its own undo step): the rooms follow into that step. Several deleted walls
 *  give one plan each, worked out when its turn comes, on the rooms as the answers before it left them. */
export function roomsFollow(ed: Editor, plans: RoomChange | null | (() => RoomChange | null)[]): void {
  closeRoomAsk();
  const later = Array.isArray(plans) ? [...plans] : [() => plans];
  type Item = { plan: RoomChange } & ({ split: RoomSplit } | { merge: RoomMerge });
  const queue: Item[] = [], said: string[] = [], left = new Set<string>();
  const tell = () => { if (said.length) ed.toast(said.splice(0).join(' · ')); };
  const next = (): void => {
    let item = queue.shift();
    while (!item) {
      const make = later.shift();
      if (!make) return tell();
      const plan = make();
      if (!plan) continue;
      const apart = t('The rooms make no single outline, so they stay apart.');
      if (plan.notes.some((n) => n.endsWith('they stay apart')) && !said.includes(apart)) said.push(apart);
      queue.push(...plan.split.map((split) => ({ plan, split })), ...plan.merge.map((merge) => ({ plan, merge })));
      item = queue.shift();
    }
    const { plan } = item, way: Way = { amend: true, done: (s) => { said.push(s); next(); }, left: next };
    if ('split' in item) {
      if (item.split.ambiguous) { tell(); return askSplit(ed, plan, item.split, way); }
      const s = doSplit(ed, plan, item.split, true);
      if (s) said.push(s);
    } else {
      const m = item.merge, key = [...m.keys].sort().join('|');
      if (left.has(key)) return next();      // already answered: keep them
      if (mergeNeedsAsk(ed.doc!, m)) { tell(); return askMerge(ed, plan, m, { ...way, left: () => { left.add(key); next(); } }); }
      const s = doMerge(ed, plan, m, true);
      if (s) said.push(s);
    }
    next();
  };
  next();
}

/** The room action "Merge with…": pick a neighbouring room, then confirm what is kept. One undo step. */
export function mergeWith(ed: Editor, floor: string, key: string): void {
  const near = neighbourRooms(ed.doc!, floor, key);
  const name = roomName(ed, floor, key);
  if (!near.length) return ed.toast(t('No room touches {room}. Delete the wall between two rooms to join them.', { room: name }));
  const confirmMerge = (other: string) => {
    const m = mergePlan(ed.doc!, floor, [key, other]);
    if (!m) return;
    askMerge(ed, m.plan, m.merge, { amend: false, left: () => {}, done: (s) => { selectRoomKey(ed, floor, [...roomsByKey(ed.doc!, floor).keys()].find((k) => k === key || k === other)!); ed.toast(s); } });
  };
  if (near.length === 1) return confirmMerge(near[0]!);
  const list = h('div', { class: 'neighbours' }, ...near.map((k) => {
    const b = h('button', { type: 'button', 'data-room': k }, roomName(ed, floor, k)) as HTMLButtonElement;
    b.onclick = () => confirmMerge(k);
    return b;
  }));
  const el = open(ed, t('Merge {room} with…', { room: name }), [list, actions(t('Cancel'), () => {})]);
  focusLeave(el, () => {});
}
