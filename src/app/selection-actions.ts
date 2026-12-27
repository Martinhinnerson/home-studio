// What can be done with a selection of several things (#209): widen it, hide, isolate or lock it, move it,
// copy it to another floor, delete it. Each change is one command batch, so one undo step. Locked things
// stay where they are, and the message says how many did.
import { askYes } from './ask-dialog.ts';
import { goneWallPlan } from './room-choices.ts';
import { roomsFollow } from './room-ask.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { runNotes } from './run-notes.ts';
import { HouseDocument } from './document.ts';
import { groupTarget } from '../core/ops/group.ts';
import { planSelect, type Edge } from '../core/ops/select.ts';
import { MirrorRefusal, structureOf } from '../core/ops/mirror.ts';
import { showLength } from '../core/display-units.ts';
import type { Editor, Selection } from './editor.ts';
import { copyPoints, isPointSelection, pastePoints, pointPasteCommands, type PointClip } from './electrical-view.ts';
import { visibleObjects } from './selection-draw.ts';
import { inRoom, insidePoly, refOf, roomUnder, type P, type PlanObject } from './selection-set.ts';
import { t, tn } from './i18n.ts';

const count = (n: number) => tn(n, '{n} object', '{n} objects');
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
  if (!types.size) return ed.toast(t('Select something on this floor first.'));
  ed.toast(t('{what} of this type selected', { what: count(selectObjects(ed, objects.filter((o) => types.has(o.type)), true)) }));
}

/** The room the selection names: a selected room, else the one the leading object stands in. */
export function selectionRoom(ed: Editor): PlanObject | null {
  if (ed.vp.site || !ed.selection) return null;
  const objects = visibleObjects(ed);
  return roomUnder(objects, refOf(ed.selection));
}
export function selectInRoom(ed: Editor): void {
  const room = selectionRoom(ed);
  if (!room) return ed.toast(t('Select a room, or something standing in one, first.'));
  const name = ed.house?.floors[ed.vp.floor]?.rooms.find((r) => r.src === room.ref)?.name ?? t('this room');
  const things = inRoom(visibleObjects(ed), room);
  if (!things.length) return ed.toast(t('Nothing stands in {name}.', { name }));
  ed.toast(t('{what} in {name} selected', { what: count(selectObjects(ed, things)), name }));
}

export function hideSelection(ed: Editor): void {
  const sels = ed.selected;
  if (!sels.length) return ed.toast(t('Select something to hide first.'));
  const n = ed.states.hide(ed.raw, sels);
  if (!n) return ed.toast(t('Doors and windows hide with their wall: select the wall.'));
  ed.select(null);
  ed.rebuild();
  ed.toast(tn(n, '{what} hidden. “Show all” brings it back.', '{what} hidden. “Show all” brings them back.', { what: count(n) }));
}
export function isolateSelection(ed: Editor): void {
  const sels = ed.selected;
  if (!sels.length) return ed.toast(t('Select something to isolate first.'));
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
  if (!sels.length) return ed.toast(t('Select something to lock first.'));
  if (allLocked(ed)) {
    ed.states.unlock(sels);
    const held = sels.filter((s) => ed.states.isLocked(s.path)).length;
    ed.toast(held ? tn(held, '{what} still locked with its wall or door.', '{what} still locked with their wall or door.', { what: count(held) }) : t('{what} unlocked', { what: count(sels.length) }));
  } else {
    ed.states.lock(ed.raw, sels);
    ed.toast(tn(sels.length, '{what} locked: it can’t be moved, edited or deleted.', '{what} locked: they can’t be moved, edited or deleted.', { what: count(sels.length) }));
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
function report(done: string, locked: number, skipped: { ref: string; why: string }[]): string {
  const out = [done];
  if (locked) out.push(t('{n} locked, left in place', { n: locked }));
  if (skipped.length) out.push(t('{n} left out ({why})', { n: skipped.length, why: [...new Set(skipped.map((s) => s.why))].slice(0, 2).join('; ') }));
  return out.join(' · ');
}

function run(ed: Editor, cmd: EditCommand): Record<string, any> | null { return runAll(ed, [cmd])?.[0] ?? null; }
function runAll(ed: Editor, cmds: EditCommand[]): Record<string, any>[] | null {
  let changes: Record<string, any>[] | null = null;
  return ed.edit((d) => { changes = applyCommands(d, cmds) as Record<string, any>[]; }) ? changes : null;
}

/** Move everything selected that may move; the selection stays. */
export function moveSelection(ed: Editor, by: P): boolean {
  const { free, locked } = unlocked(ed), named = free.filter(nameable);
  if (!named.length) { ed.toast(locked ? t('Everything selected is locked.') : t('This selection cannot be moved together.')); return false; }
  const refs = ed.selected.map(refOf);
  const r = run(ed, { op: 'group.move', refs: named.map(refOf), by, fixed: ed.states.fixedWalls(ed.raw) });
  if (!r) return false;
  selectObjects(ed, refs.map((ref) => ({ ref })));       // moving renames nothing, but gives walls their durable ids
  const runs = runNotes([r]);
  if (locked || r.skipped || !r.moved.length || runs.length) ed.toast([report(t('{what} moved', { what: count(r.moved.length) }), locked, r.skipped ?? []), ...runs].join(' · '));
  return true;
}

export function copyToFloor(ed: Editor, floor: string): string[] {
  const named = ed.selected.filter(nameable);
  if (!named.length) { ed.toast(t('Select something to copy first.')); return []; }
  const r = run(ed, { op: 'group.copy', refs: named.map(refOf), floor });
  if (!r) return [];
  const name = ed.raw.floors.find((f: any) => String(f.id) === floor)?.name ?? floor;
  ed.toast(report(t('{what} copied to {name}', { what: count(r.copies.length), name }), 0, r.skipped ?? []) + (r.dropped ? tn(r.dropped.length, ' · {n} Home Assistant link not copied', ' · {n} Home Assistant links not copied') : ''));
  return r.copies.map((c: { id: string }) => c.id);
}

/** What splitAtJoints() runs, for the menus to preview too (#340). */
export function splitPlan(ed: Editor): { refs: string[]; cmds: EditCommand[] } | { why: string } {
  const walls = unlocked(ed, ed.selected.filter((s) => s.kind === 'wall'));
  if (!walls.free.length) return { why: walls.locked ? t('The wall is locked.') : t('Select a wall first.') };
  const refs = walls.free.map(refOf);
  return { refs, cmds: refs.map((wall) => ({ op: 'wall.split-joints', wall })) };
}

/** Split the selected walls where other walls meet them (#363), one undo step. */
export function splitAtJoints(ed: Editor): void {
  const plan = splitPlan(ed);
  if ('why' in plan) return ed.toast(plan.why);
  const { refs, cmds } = plan;
  const before = ed.selected.map(refOf);
  const changes = runAll(ed, cmds);
  if (!changes) return;
  selectObjects(ed, before.map((ref) => ({ ref })));      // splitting appends walls: every place stays
  const n = changes.reduce((a, c) => a + (c.split?.length ?? 0), 0), skipped: { why: string }[] = changes.flatMap((c) => c.skipped ?? []);
  const why = skipped.length ? tn(skipped.length, '{n} joint left whole: {why}', '{n} joints left whole: {why}', { why: skipped[0]!.why }) : '';
  const done = n ? t('{what} split into {parts}', { what: refs.length === 1 ? t('Wall') : tn(refs.length, '{n} wall', '{n} walls'), parts: n + refs.length }) : why ? '' : t('Nothing to split: no other wall meets it between its ends');
  ed.toast([done, why].filter(Boolean).join(' · '));
}

// --- align, space out, mirror (#422; the rules are src/core/ops/select.ts, #210) --------------------

export type Arrangement =
  | { op: 'select.align'; edge: Edge }
  | { op: 'select.distribute'; axis: 'x' | 'y' }
  | { op: 'select.mirror'; axis: 'x' | 'y' | { line: [P, P] }; copy: boolean };

/** Something with a place of its own: furniture and other items, a door or window, a sensor with a point. */
const placed = (ed: Editor, s: Selection) => s.kind === 'opening' || (s.kind === 'item' && !!s.uid)
  || (/\.(motion|leaks|power)\[\d+\]$/.test(refOf(s)) && Array.isArray((ed.doc?.get(s.path) as any)?.at));
/** Walls and rooms, which only mirroring takes. */
export const isBuilt = (s: Selection) => (s.kind === 'wall' || s.kind === 'room') && s.path[0] === 'floors';
/** How many selected things a button can work on: align and space out (`free`), mirroring in place (`mirrors`) and as
 *  a copy (`copies`, which takes no door, window or sensor on its own and leaves a locked original be). */
export function arrangeable(ed: Editor): { free: number; copies: number; mirrors: number } {
  const free = unlocked(ed).free;
  return { free: free.filter((s) => placed(ed, s)).length, mirrors: free.filter((s) => placed(ed, s) || isBuilt(s)).length,
    copies: ed.selected.filter((s) => (s.kind === 'item' && !!s.uid) || isBuilt(s)).length };
}

/** Something selected can be mirrored: one thing with a place of its own is enough. A lone door or window is not. */
export const canMirror = (ed: Editor): boolean => ed.selected.some((s) => s.kind !== 'opening' && (placed(ed, s) || isBuilt(s)));

/** The core's reasons, in the editor's words. */
function plain(why: string): string {
  if (/leave its wall/.test(why)) return t('a door or window stays on its wall');
  if (/^a (wall|room) /.test(why) && /#210/.test(why)) return t('walls and rooms stay where they are');
  if (/not copied by a mirror/.test(why)) return t('doors, windows and sensors are not copied');
  if (/stands in its room|no position/.test(why)) return t('it has no place of its own');
  if (/is not mirrored yet/.test(why)) return t('stairs, floor openings, blocks and balconies are not copied');
  return why === 'cannot be aligned, spaced or mirrored' ? t('it cannot be arranged') : why;
}
/** Why walls and rooms cannot be mirrored (ops/mirror.ts), in the editor's words. */
function refused(e: MirrorRefusal): string {
  const { length = 0, room = '' } = e.vars, v = { length: showLength(length), room };
  if (e.kind === 'shared') return t('A wall ({length}) is also {room}’s, which is not selected. Select {room} too.', v);
  if (e.kind === 'joined') return t('A wall ({length}) joins the selection and would be left behind. Select it too, or keep a copy.', v);
  if (e.kind === 'stands') return t('Something in {room} cannot be mirrored yet (a stair, floor opening, block or balcony).', v);
  if (e.kind === 'occupied') return t('{room} is already there. Mirror about another line.', v);
  if (e.kind === 'outline') return t('{room} can only be mirrored across a horizontal, vertical or 45 degree line.', v);
  return t('Select walls and rooms on one floor.');
}
const names = (ed: Editor, ref: string) => { try { groupTarget(ed.raw, ref); return true; } catch { return false; } };

type Planned = { cmd: EditCommand; refs: string[]; locked: number; left: { why: string }[] } | { why: string; wall?: [P, P] };
/** What arrange() runs, for the panel and the mirror line to preview too (#340), or why it cannot. */
export function arrangePlan(ed: Editor, what: Arrangement): Planned {
  const mirror = what.op === 'select.mirror', copy = mirror && what.copy;
  const refs = ed.selected.map(refOf);
  const { free, locked } = copy ? { free: ed.selected, locked: 0 } : unlocked(ed);
  const ids = free.map(refOf).filter((ref) => names(ed, ref));
  const left: { why: string }[] = Array.from({ length: free.length - ids.length }, () => ({ why: 'cannot be aligned, spaced or mirrored' }));
  if (!ids.length) return { why: locked ? t('Everything selected is locked.') : t('This selection cannot be arranged.') };
  let cmd: EditCommand = { ...what, ids };
  try {
    if (what.op === 'select.distribute') {
      // even gaps between them, as they look; when they overlap there are none to give, so even centres
      const gaps: EditCommand = { ...what, ids, mode: 'gap' };
      try { planSelect(ed.raw, gaps); cmd = gaps; } catch { cmd = { ...what, ids, mode: 'centres' }; }
    } else if (mirror) {
      const built = free.filter(isBuilt).map(refOf), structure = built.length ? structureOf(ed.raw, built) : null;
      // a room takes its walls and what stands in it: a lock on any of them holds the whole mirror in place
      if (structure && !copy) {
        const floor = String(ed.raw.floors[structure.fi].id);
        const all = [...structure.walls.map((i) => `${floor}.walls[${i}]`), ...structure.rooms.map((i) => `${floor}.rooms[${i}]`), ...structure.things];
        if (all.some((ref) => { const s = byRef(ed, ref); return !!s && ed.states.isLocked(s.path); })) return { why: t('Something here is locked. Unlock it first, or keep a copy.') };
      }
      if (what.copy && (what.axis === 'x' || what.axis === 'y')) {
        // the copies go beside the originals (to the right, or below), not on top of them
        const k = what.axis === 'x' ? 0 : 1, items = ed.selected.filter((s) => s.kind === 'item' && !!s.uid).map(refOf);
        const edges = (structure?.points ?? []).map((p) => p[k]);
        if (items.length) edges.push(Number(planSelect(ed.raw, { op: 'select.align', ids: items, edge: k ? 'bottom' : 'right' }).notes!.at));
        if (edges.length) {
          const edge = k ? Math.min(...edges) : Math.max(...edges);
          cmd = { ...what, ids, pivot: k ? [0, edge] : [edge, 0] };
        }
      }
      planSelect(ed.raw, cmd as any);
    }
  } catch (e) {
    if (e instanceof MirrorRefusal) return { why: refused(e), wall: e.vars.line };
    return { why: (e as Error).message };
  }
  return { cmd, refs, locked, left };
}

/** Align, space out or mirror the selection: one undo step. The same things stay selected; after a mirrored copy, the copies. */
export function arrange(ed: Editor, what: Arrangement): boolean {
  if (!ed.doc) return false;
  const plan = arrangePlan(ed, what);
  if ('why' in plan) { ed.toast(plan.why); return false; }
  const { cmd, refs, locked, left } = plan;
  const before = ed.doc.toString();
  const changes = runAll(ed, [cmd]);
  if (!changes) return false;
  const done = changes.find((c) => c.op === what.op)!;
  const structure = changes.find((c) => c.op === 'structure.mirror');
  const copies: string[] = [...structure?.copies ?? [], ...changes.filter((c) => c.op === 'item.copy').map((c) => String(c.id))];
  selectObjects(ed, (copies.length ? copies : refs).map((ref) => ({ ref })));
  const skipped: { why: string }[] = [...left, ...(done.skipped ?? [])];
  const unbound = changes.reduce((n, c) => n + (c.op === 'item.copy' ? c.refs?.length ?? 0 : 0), structure?.dropped?.length ?? 0);
  const out: string[] = [];
  if (!skipped.length && !locked && ed.doc.toString() === before) out.push(t('Nothing to move: they are already like that.'));
  if (locked) out.push(t('{n} locked, left in place', { n: locked }));
  if (skipped.length) out.push(t('{n} left out ({why})', { n: skipped.length, why: [...new Set(skipped.map((s) => plain(s.why)))].slice(0, 2).join('; ') }));
  const kept = done.kept?.length ?? 0;
  if (kept) out.push(tn(kept, '{n} kept its shape: there is no mirrored form of it', '{n} kept their shape: there is no mirrored form of them'));
  if (unbound) out.push(tn(unbound, '{n} Home Assistant link not copied', '{n} Home Assistant links not copied'));
  out.push(...runNotes(changes));
  if (out.length) ed.toast(out.join(' · '));
  return true;
}

// --- copy, paste, duplicate (#360) -----------------------------------------------------------------

/** What Ctrl/⌘+C took: names, not contents, so a paste copies the things as they are by then. */
export interface Clip { points?: PointClip[]; floor: number; things: { ref: string; site: boolean; was: string }[]; center: P | null; pastes: number }

const at = (ed: Editor, s: Selection) => JSON.stringify(ed.doc!.get(s.path) ?? null);
/** The middle of what is selected, on the ground. */
function centreOf(ed: Editor, sels: Selection[]): P | null {
  const refs = new Set(sels.map(refOf)), pts = visibleObjects(ed).filter((o) => refs.has(o.ref)).flatMap((o) => o.polys.flat());
  if (!pts.length) return null;
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}

export function copySelection(ed: Editor, quiet = false): Clip | null {
  if (ed.selected.length && ed.selected.every(isPointSelection)) {    // sockets and switches (#435)
    const points = copyPoints(ed);
    if (!quiet) ed.toast(t('{what} copied', { what: count(points.length) }));
    return { floor: ed.vp.floor, things: [], points, center: null, pastes: 0 };
  }
  const clip = clipOf(ed);
  if ('why' in clip) { ed.toast(clip.why); return null; }
  if (!quiet) ed.toast(t('{what} copied', { what: count(clip.things.length) }));
  return clip;
}
function clipOf(ed: Editor): Clip | { why: string } {
  const sels = ed.selected.filter(nameable), walls = new Set(sels.filter((s) => s.kind === 'wall').map(refOf));
  const own = sels.filter((s) => s.kind !== 'opening' || walls.has(s.wall!));
  if (!own.length) return { why: sels.length ? t('A door or window copies with its wall: select the wall.') : ed.selected.length ? t('This cannot be copied.') : t('Select something to copy first.') };
  return { floor: ed.vp.floor, things: own.map((s) => ({ ref: refOf(s), site: s.path[0] === 'site', was: at(ed, s) })), center: centreOf(ed, own), pastes: 0 };
}

/** What Ctrl/⌘+D runs, for the menus to preview (#340); null when there is nothing to copy. */
export function duplicateCommands(ed: Editor): EditCommand[] | null {
  if (ed.selected.length && ed.selected.every(isPointSelection)) return pointPasteCommands(ed, copyPoints(ed), null, 0);
  const clip = clipOf(ed);
  return 'why' in clip ? null : pasteCommands(ed, clip, null);
}
/** What pasteClip() runs, for the menus to preview; null when it would not. */
export function pasteCommands(ed: Editor, clip: Clip, to: P | null): EditCommand[] | null {
  if (clip.points) return pointPasteCommands(ed, clip.points, clip.floor === ed.vp.floor || to ? to : null, clip.pastes);
  const plan = pastePlan(ed, clip, to);
  return 'why' in plan ? null : plan.cmds;
}
function pastePlan(ed: Editor, clip: Clip, to: P | null): { cmds: EditCommand[]; here: number } | { why: string } {
  // a place in a list ("ground.walls[2]") may name another thing by now
  const here = clip.things.filter((t) => { const s = byRef(ed, t.ref); return !!s && (!/\]$/.test(t.ref) || at(ed, s) === t.was); });
  if (!here.length) return { why: t('What was copied is no longer in the house.') };
  const inside = here.filter((t) => !t.site), outside = here.filter((t) => t.site);
  if (inside.length && ed.vp.site) return { why: t('Open a floor to paste this.') };
  const g = ed.gridStep, snap = (v: number) => Math.round((g ? Math.round(v / g) * g : v) * 1000) / 1000 + 0;
  const aside = 0.5 * (clip.pastes + 1);
  const by: P = to && clip.center ? [snap(to[0] - clip.center[0]), snap(to[1] - clip.center[1])]
    : inside.length && clip.floor !== ed.vp.floor ? [0.5 * clip.pastes + 0, -0.5 * clip.pastes + 0] : [aside, -aside];
  const cmds: EditCommand[] = outside.map((t) => ({ op: 'item.copy', id: t.ref, by, drop_refs: true }));
  if (inside.length) cmds.push({ op: 'group.copy', refs: inside.map((t) => t.ref), floor: String(ed.raw.floors[ed.vp.floor].id), by });
  return { cmds, here: here.length };
}

/** Paste with the middle at `to`, else a step beside the original (on another floor: at the same place). One undo step;
 *  Home Assistant links are never copied. */
export function pasteClip(ed: Editor, clip: Clip, to: P | null): boolean {
  if (!ed.doc) return false;
  if (clip.points) {
    if (!pastePoints(ed, clip.points, clip.floor === ed.vp.floor || to ? to : null, clip.pastes)) return false;
    clip.pastes++;
    return true;
  }
  const plan = pastePlan(ed, clip, to);
  if ('why' in plan) { ed.toast(plan.why); return false; }
  const { cmds } = plan;
  const changes = runAll(ed, cmds);
  if (!changes) return false;
  clip.pastes++;
  const group = changes.find((c) => c.copies) ?? { copies: [] };
  const ids: string[] = [...changes.filter((c) => c.op === 'item.copy').map((c) => String(c.id)), ...group.copies.map((c: { id: string }) => c.id)];
  selectObjects(ed, ids.map((ref) => ({ ref })));
  const gone = clip.things.length - plan.here, lost = group.dropped?.length ?? 0;
  if (gone || lost || group.skipped) ed.toast(report(t('{what} pasted', { what: count(ids.length) }), 0, group.skipped ?? []) + (gone ? t(' · {gone} no longer in the house', { gone }) : '') + (lost ? tn(lost, ' · {n} Home Assistant link not copied', ' · {n} Home Assistant links not copied') : ''));
  return true;
}

export function deleteSelection(ed: Editor): void {
  const plan = groupDeletion(ed);
  if ('why' in plan) return ed.toast(plan.why);
  const { refs, locked, bound, walls } = plan;
  // the things go, the selection is put right and the rooms follow: one draw of the side panel for all of it (#786)
  const go = () => ed.allAtOnce(() => {
    const r = run(ed, plan.cmd);
    if (!r) return;
    const left = ed.selected.filter((s) => ed.states.isLocked(s.path));
    ed.select(left[0] ?? null, left.slice(1));
    ed.toast(report(t('{what} deleted', { what: count(refs.length) }), locked, []));
    if (walls.length) roomsFollow(ed, walls.map((w) => () => goneWallPlan(ed.doc!, w.floor, w.wall)));
  });
  if (!bound) return go();
  void askYes(t('Delete {what} and remove the links to {bound}?', { what: count(refs.length), bound }), t('Delete'), true).then((ok) => { if (ok) go(); });
}

/** What deleteSelection() does, for the menus to preview too (#340). `bound`: the Home Assistant links it asks about. */
export function groupDeletion(ed: Editor): { cmd: EditCommand; refs: string[]; locked: number; bound: string; walls: { floor: string; wall: unknown }[] } | { why: string } {
  const { free, locked } = unlocked(ed), refs = free.filter(nameable).map(refOf);
  if (!refs.length) return { why: locked ? t('Everything selected is locked.') : t('This selection cannot be deleted together.') };
  // asked on a copy first: links to Home Assistant are lost only after a yes
  let bound = '';
  try { applyCommands(ed.doc!.clone(), [{ op: 'group.delete', refs }]); } catch (e) {
    bound = /would drop (.*); pass drop_refs/.exec((e as Error).message)?.[1] ?? '';
    if (!bound) return { why: (e as Error).message };
  }
  // the rooms along deleted walls follow, into the same undo step (#451)
  const walls = free.flatMap((s) => (s.kind === 'wall' && s.path[0] === 'floors'
    ? [{ floor: String(ed.raw.floors[Number(s.path[1])].id), wall: structuredClone(ed.doc!.get(s.path)) }] : []));
  return { cmd: { op: 'group.delete', refs, ...(bound ? { drop_refs: true } : {}) }, refs, locked, bound, walls };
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
  ed.toast(list.length > 1 ? t('{i} of {count} here: {label}', { i: i + 1, count: list.length, label: list[i].label }) : t('Nothing else here'));
}
