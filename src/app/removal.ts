// What Delete does to one selection, as commands: main.ts runs them (and asks first where it must), and the menus
// preview them (#340). The rules for several things are in selection-actions.ts, for wall points in
// electrical-view.ts.
import { applyCommands, type EditCommand } from './commands.ts';
import type { Draft, Editor, Selection } from './editor.ts';
import { removeAt } from './edits.ts';
import { isPointSelection, pointDeletion } from './electrical-view.ts';
import { isPlantingPath } from './planting-logic.ts';
import { applyMerge, applySplit, deletedWallPlan, goneWallPlan, planNeedsAsk } from './room-choices.ts';
import type { RoomChange } from '../core/room-repair.ts';
import type { HouseDocument } from './document.ts';
import { groupDeletion } from './selection-actions.ts';
import { refOf } from './selection-set.ts';
import { isDeviceSelection } from './tool-devices.ts';
import { isTerrainPath } from './terrain-edit.ts';
import { roofAt, roofRef } from '../core/roof-level.ts';
import { roofDeletion } from './roof-actions.ts';

/** A lamp, device or sensor: its command, and the Home Assistant link that goes with it (asked about first). */
export function deviceDeletion(ed: Editor, s: Selection): { cmds: EditCommand[]; binding: string | undefined } {
  const value = ed.doc!.get(s.path) as { entity?: string; sensor?: string };
  const binding = value.entity ?? value.sensor;
  return { binding, cmds: [s.uid ? { op: 'item.delete', id: s.uid, drop_refs: !!binding } : { op: 'sensor.delete', sensor: s.src!, drop_refs: !!binding }] };
}

/** The things with a delete command of their own; null for the rest, which leave their list. */
export function partDeletion(ed: Editor, s: Selection): EditCommand[] | null {
  if (isTerrainPath(s.path)) {      // a spot height or a contour line: its command (tidies an empty terrain away)
    const point = s.path[2] === 'points', src = `site.terrain.${s.path[2]}[${s.path[3]}]`;
    return [point ? { op: 'terrain.point.delete', point: src } : { op: 'terrain.line.delete', line: src }];
  }
  if (s.kind === 'void') return [{ op: 'void.delete', void: s.src! } as unknown as EditCommand];      // a floor opening (#486)
  if (isPlantingPath(s.path)) return [{ op: 'planting.delete', id: (ed.doc!.get(s.path) as { id: string }).id }];     // drops an empty site.plantings
  const at = s.kind === 'roof' ? roofAt(s.path) : null;
  if (at?.solar !== undefined) return [{ op: 'solar.remove', solar: `${roofRef(ed.house!, at.i)}.solar[${at.solar}]` }];      // solar panels (#878)
  if (at && at.w === undefined && ed.house) return roofDeletion(ed.house, ed.raw, s);      // a roof, a dormer (#872)
  return at?.w !== undefined ? [{ op: 'roof_window.remove', window: `${roofRef(ed.house!, at.i)}.windows[${at.w}]` }] : null;   // a roof window (#202)
}

/** A wall between two rooms: they merge, at once or after a question, in the same undo step (#421). */
export const wallRooms = (ed: Editor, s: Selection): RoomChange | null =>
  s.kind === 'wall' && s.path[0] === 'floors' ? deletedWallPlan(ed.doc!, `${ed.raw.floors[Number(s.path[1])].id}.walls[${s.path[3]}]`) : null;

/** What the rooms do by themselves after it, as roomsFollow() does; a plan that would ask is not previewed. */
function follow(doc: HouseDocument, plan: RoomChange | null): void {
  if (!plan) return;
  if (planNeedsAsk(doc, plan)) throw new Error('asks');
  for (const split of plan.split) applySplit(doc, plan, split);
  for (const merge of plan.merge) applyMerge(doc, plan, merge);
}

/** The preview of Delete; null when it would ask first. `items`: what the Select tool deletes (tool-move.ts). */
export function deletionDraft(ed: Editor, items: () => EditCommand[]): Draft | null {
  const s = ed.selection;
  if (!s || !ed.doc) return null;
  const draft = (apply: (doc: HouseDocument) => unknown): Draft => ({ key: 'delete:' + ed.selected.map(refOf).join(' '), apply, bare: true });
  const run = (cmds: EditCommand[]) => (cmds.length ? draft((d) => applyCommands(d, cmds)) : null);
  if (ed.selected.every(isPointSelection)) { const p = pointDeletion(ed); return p && !p.bound.length ? run(p.cmds) : null; }
  if (ed.selected.length > 1) {
    const plan = groupDeletion(ed);
    if ('why' in plan || plan.bound) return null;
    return draft((d) => { applyCommands(d, [plan.cmd]); for (const w of plan.walls) follow(d, goneWallPlan(d, w.floor, w.wall)); });
  }
  if (isDeviceSelection(s)) { const v = deviceDeletion(ed, s); return v.binding ? null : run(v.cmds); }
  const own = s.kind === 'item' && s.uid ? items() : [];
  if (own.length) return run(own);        // a linked one is refused, so not shown
  const part = partDeletion(ed, s);
  if (part) return run(part);
  const rooms = wallRooms(ed, s);
  return draft((d) => { removeAt(d, s.path); follow(d, rooms); });
}

/** The preview of Hide: nothing changes in the house; a door or window hides with its wall. */
export function hideDraft(ed: Editor): Draft | null {
  const sels = ed.selected.filter((s) => s.kind !== 'opening');
  return sels.length ? { key: 'hide:' + sels.map(refOf).join(' '), apply: () => {}, hide: sels, bare: true } : null;
}
