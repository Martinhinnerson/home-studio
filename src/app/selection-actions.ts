// What can be done with a selection of several things (#209): widen it, hide, isolate or lock it, move it,
// copy it to another floor, delete it. Each change is one command batch, so one undo step. Locked things
// stay where they are, and the message says how many did.
import { applyCommands, type EditCommand } from './commands.ts';
import { HouseDocument } from './document.ts';
import type { Editor, Selection } from './editor.ts';
import { visibleObjects } from './selection-draw.ts';
import { inRoom, insidePoly, refOf, roomUnder, type P, type PlanObject } from './selection-set.ts';

const count = (n: number) => `${n} object${n === 1 ? '' : 's'}`;
/** Things the group commands can name: an item's uid, or a place in one of the lists. */
const nameable = (s: Selection) => !!s.uid || /^[^.\s]+\.\w+\[\d+\](\.openings\[\d+\])?$/.test(refOf(s));

export function selectObjects(ed: Editor, objects: { ref: string }[], add = false): number {
  const sels = objects.map((o) => byRef(ed, o.ref)).filter((s): s is Selection => !!s);
  const all = add ? [...ed.selected, ...sels] : sels;
  if (all.length) ed.select(all[0], all.slice(1));
  return sels.length;
}
export function byRef(ed: Editor, ref: string): Selection | null {
  return /\.\w+\[\d+\]$/.test(ref) ? ed.selectionFrom({ src: ref }) : ed.selectionFrom({ uid: ref });
}

/** Drop from the selection what a plan layer just switched off hides. */
export function keepVisible(ed: Editor): void {
  const refs = new Set(visibleObjects(ed).map((o) => o.ref)), rest = ed.selected.filter((s) => refs.has(refOf(s)));
  ed.select(rest[0] ?? null, rest.slice(1));
}

/** Shift-click: add it, or take it out when it is there already. */
export function toggle(ed: Editor, s: Selection): void {
  const ref = refOf(s), rest = ed.selected.filter((x) => refOf(x) !== ref);
  const next = rest.length < ed.selected.length ? rest : [...rest, s];
  ed.select(next[0] ?? null, next.slice(1));
}

export function selectSameType(ed: Editor): void {
  const refs = new Set(ed.selected.map(refOf)), objects = visibleObjects(ed);
  const types = new Set(objects.filter((o) => refs.has(o.ref)).map((o) => o.type));
  if (!types.size) return ed.toast('Select something on this floor first.');
  ed.toast(`${count(selectObjects(ed, objects.filter((o) => types.has(o.type)), true))} of this type selected`);
}

/** The room the selection names: a selected room, else the one the leading object stands in. */
export function selectionRoom(ed: Editor): PlanObject | null {
  if (ed.vp.site || !ed.selection) return null;
  const objects = visibleObjects(ed);
  return roomUnder(objects, refOf(ed.selection));
}
export function selectInRoom(ed: Editor): void {
  const room = selectionRoom(ed);
  if (!room) return ed.toast('Select a room, or something standing in one, first.');
  const name = ed.house?.floors[ed.vp.floor]?.rooms.find((r) => r.src === room.ref)?.name ?? 'this room';
  const things = inRoom(visibleObjects(ed), room);
  if (!things.length) return ed.toast(`Nothing stands in ${name}.`);
  ed.toast(`${count(selectObjects(ed, things))} in ${name} selected`);
}

export function hideSelection(ed: Editor): void {
  const sels = ed.selected;
  if (!sels.length) return ed.toast('Select something to hide first.');
  const n = ed.states.hide(ed.raw, sels);
  if (!n) return ed.toast('Doors and windows hide with their wall: select the wall.');
  ed.select(null);
  ed.rebuild();
  ed.toast(`${count(n)} hidden. “Show all” brings ${n === 1 ? 'it' : 'them'} back.`);
}
export function isolateSelection(ed: Editor): void {
  const sels = ed.selected;
  if (!sels.length) return ed.toast('Select something to isolate first.');
  ed.states.isolate(ed.raw, sels);
  ed.select(sels[0], sels.slice(1));
  ed.rebuild();
}
export function showAll(ed: Editor): void {
  if (!ed.states.hidden) return;
  ed.states.showAll();
  ed.rebuild();
  ed.emit('selection');
}

export const allLocked = (ed: Editor) => ed.selected.length > 0 && ed.selected.every((s) => ed.states.isLocked(s.path));
/** Lock the selection, or unlock it when all of it is locked. */
export function toggleLock(ed: Editor): void {
  const sels = ed.selected;
  if (!sels.length) return ed.toast('Select something to lock first.');
  if (allLocked(ed)) {
    ed.states.unlock(sels);
    const held = sels.filter((s) => ed.states.isLocked(s.path)).length;
    ed.toast(held ? `${count(held)} still locked with ${held === 1 ? 'its' : 'their'} wall or door.` : `${count(sels.length)} unlocked`);
  } else {
    ed.states.lock(ed.raw, sels);
    ed.toast(`${count(sels.length)} locked: ${sels.length === 1 ? 'it' : 'they'} can’t be moved, edited or deleted.`);
  }
  ed.emit('selection');
}
export function unlockAll(ed: Editor): void { ed.states.unlockAll(); ed.emit('selection'); }

/** The selection without the locked things, and how many those are. */
export function unlocked(ed: Editor, sels = ed.selected): { free: Selection[]; locked: number } {
  const free = sels.filter((s) => !ed.states.isLocked(s.path));
  return { free, locked: sels.length - free.length };
}
/** "3 objects moved. 1 locked object left in place, 1 window ...": what was done and what was not. */
function report(done: number, verb: string, locked: number, skipped: { ref: string; why: string }[]): string {
  const out = [`${count(done)} ${verb}`];
  if (locked) out.push(`${locked} locked, left in place`);
  if (skipped.length) out.push(`${skipped.length} left out (${[...new Set(skipped.map((s) => s.why))].slice(0, 2).join('; ')})`);
  return out.join(' · ');
}

function run(ed: Editor, cmd: EditCommand): Record<string, any> | null {
  let change: Record<string, any> | null = null;
  return ed.edit((d) => { change = applyCommands(d, [cmd])[0] as Record<string, any>; }) ? change : null;
}

/** Move everything selected that may move; the selection stays. */
export function moveSelection(ed: Editor, by: P): boolean {
  const { free, locked } = unlocked(ed), named = free.filter(nameable);
  if (!named.length) { ed.toast(locked ? 'Everything selected is locked.' : 'This selection cannot be moved together.'); return false; }
  const refs = ed.selected.map(refOf);
  const r = run(ed, { op: 'group.move', refs: named.map(refOf), by, fixed: ed.states.fixedWalls(ed.raw) });
  if (!r) return false;
  selectObjects(ed, refs.map((ref) => ({ ref })));       // moving renames nothing, but gives walls their durable ids
  if (locked || r.skipped || !r.moved.length) ed.toast(report(r.moved.length, 'moved', locked, r.skipped ?? []));
  return true;
}

export function copyToFloor(ed: Editor, floor: string): string[] {
  const named = ed.selected.filter(nameable);
  if (!named.length) { ed.toast('Select something to copy first.'); return []; }
  const r = run(ed, { op: 'group.copy', refs: named.map(refOf), floor });
  if (!r) return [];
  const name = ed.raw.floors.find((f: any) => String(f.id) === floor)?.name ?? floor;
  ed.toast(report(r.copies.length, `copied to ${name}`, 0, r.skipped ?? []) + (r.dropped ? ` · ${r.dropped.length} Home Assistant link${r.dropped.length === 1 ? '' : 's'} not copied` : ''));
  return r.copies.map((c: { id: string }) => c.id);
}

export function deleteSelection(ed: Editor): void {
  const { free, locked } = unlocked(ed), refs = free.filter(nameable).map(refOf);
  if (!refs.length) return ed.toast(locked ? 'Everything selected is locked.' : 'This selection cannot be deleted together.');
  // asked on a copy first: links to Home Assistant are lost only after a yes
  let bound = '';
  try { applyCommands(HouseDocument.parse(ed.doc!.toString()), [{ op: 'group.delete', refs }]); } catch (e) {
    bound = /would drop (.*); pass drop_refs/.exec((e as Error).message)?.[1] ?? '';
    if (!bound) return ed.toast((e as Error).message);
  }
  if (bound && !confirm(`Delete ${count(refs.length)} and remove the links to ${bound}?`)) return;
  const r = run(ed, { op: 'group.delete', refs, ...(bound ? { drop_refs: true } : {}) });
  if (!r) return;
  const left = ed.selected.filter((s) => ed.states.isLocked(s.path));
  ed.select(left[0] ?? null, left.slice(1));
  ed.toast(report(refs.length, 'deleted', locked, []));
}

// --- overlapping objects --------------------------------------------------------------------------

/** Everything under the pointer, the one a click takes first. */
export function candidatesAt(ed: Editor, ev: { clientX: number; clientY: number }): Selection[] {
  if (!ed.ready) return [];
  const out: Selection[] = [], seen = new Set<string>();
  const add = (s: Selection | null) => { if (s && !seen.has(refOf(s))) { seen.add(refOf(s)); out.push(s); } };
  if (ed.vp.drafting) {
    const p = ed.vp.floorPoint(ev);
    if (!p) return [];
    add(ed.pickSelection(ev));
    if (ed.vp.site) for (const o of visibleObjects(ed)) { if (o.polys.some((q) => insidePoly(p, q))) add(byRef(ed, o.ref)); }
    else for (const h of ed.planPicksAt(p)) add(ed.selectionFromPlan(h));
    return out;
  }
  // 3D: what the ray meets, one object behind the other
  const passed = new Set<unknown>();
  for (let i = 0; i < 10; i++) {
    const hit = ed.vp.pick(ev, (x) => !passed.has(x));
    if (!hit) break;
    passed.add(hit.extras);
    add(ed.selectionFrom(hit.extras, hit.point));
  }
  return out;
}
/** Select the next object under the pointer, after the one selected now; round again after the last. */
export function cycleAt(ed: Editor, ev: { clientX: number; clientY: number }): void {
  const list = candidatesAt(ed, ev);
  if (!list.length) return ed.select(null);
  const now = ed.selection ? list.findIndex((s) => refOf(s) === refOf(ed.selection!)) : -1;
  const i = (now + 1) % list.length;
  ed.select(list[i]);
  ed.toast(list.length > 1 ? `${i + 1} of ${list.length} here: ${list[i].label}` : 'Nothing else here');
}
