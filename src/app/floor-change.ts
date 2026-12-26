// What deleting or moving a floor in the editor does (#754): why the floor.delete or floor.move command would refuse,
// and what the change takes with it, worked out on a copy of the house. Nothing here changes the open house.
import { applyCommands, type EditCommand } from './commands.ts';
import { assertCertainty, certaintyCheck, takeGrantedUnlocks } from '../core/certainty.ts';
import { constraintSnap, enforceConstraints, releaseGone } from '../core/constraints.ts';
import type { HouseDocument } from '../core/document.ts';
import { rawRoofs } from '../core/roof-level.ts';
import { floorReached } from '../geom/stairwell.ts';
import type { FloorRef } from '../core/ops/floor.ts';
import type { House } from '../core/spec.ts';

export type FloorAct = 'delete' | 'up' | 'down';
/** Why a press is refused, in the editor's words or the command's own ('other'). */
export type Block = 'only-floor' | 'only-to-move' | 'top' | 'bottom' | { stairsOn: string };

type Floor = House['floors'][number];

/** The floors of the building `id` stands in, bottom up. */
export function stackFloors(house: House, id: string): Floor[] {
  const f = house.floors.find((x) => x.id === id);
  return f ? house.floors.filter((x) => (x.building ?? null) === (f.building ?? null)).sort((a, b) => a.z - b.z) : [];
}

/** The floor to show when `id` is gone: the one under it, else over it, else the main house's ground floor. */
export function floorAfterDelete(house: House, id: string): string | undefined {
  const s = stackFloors(house, id), p = s.findIndex((f) => f.id === id);
  const near = s[p - 1] ?? s[p + 1];
  if (near) return near.id;
  const main = house.floors.filter((f) => !f.building && f.id !== id).sort((a, b) => a.z - b.z);
  return (main.find((f) => f.z >= -0.01) ?? main.at(-1))?.id;
}

/** What is plainly in the way, known without trying the command; null: try it. */
export function floorBlock(house: House, id: string, act: FloorAct): Block | null {
  const s = stackFloors(house, id), p = s.findIndex((f) => f.id === id);
  if (p < 0) return null;
  if (act !== 'delete') {
    if (s.length === 1) return 'only-to-move';
    if (act === 'up' && p === s.length - 1) return 'top';
    if (act === 'down' && p === 0) return 'bottom';
    return null;
  }
  if (s.length === 1 && !s[0].building) return 'only-floor';
  const at = house.floors.findIndex((f) => f.id === id);
  for (const [i, f] of house.floors.entries()) {
    if (i !== at && f.stairs.some((st) => floorReached(house.floors, i, st) === at)) return { stairsOn: f.id };
  }
  return null;
}

/** The part of an editor that a trial needs. */
export interface TrialHouse { doc: HouseDocument; states?: { guard(raw: any): void } }

export interface Trial {
  change: { lost?: Record<string, number>; refs?: (FloorRef & { effect?: string })[]; moved?: { floor: string; z: number; was: number }[]; stairs?: unknown[] };
  after: HouseDocument;
}

/** The command on a copy, checked as Editor.edit() checks it; throws what would refuse it. */
export function tryFloor(of: TrialHouse, cmd: EditCommand): Trial {
  const doc = of.doc.clone(), rules = constraintSnap(doc);
  const [change] = applyCommands(doc, [cmd]) as unknown as Trial['change'][];
  if (rules) { releaseGone(doc, rules); enforceConstraints(doc, rules); }
  of.states?.guard(doc.raw());
  assertCertainty(of.doc.raw(), doc.raw(), takeGrantedUnlocks(doc));
  doc.check();
  return { change: change!, after: doc };
}

export interface Losses {
  walls: number; rooms: number; stairs: number; things: number; links: number;
  /** confirmed measurements on what goes */ confirmed: number;
  roofsMoved: number; roofTo?: string; roofsGone: number;
  /** other parts of the house file that are changed or removed, by the command's names for them */ other: string[];
  /** how far the floors above come down (0: they stay where they are) */ down: number;
  floorsAbove: number;
}

/** What `floor.delete` takes with it, from its own report. */
export function deleteLosses(house: House, before: HouseDocument, id: string, trial: Trial): Losses {
  const { lost = {}, refs = [], moved = [] } = trial.change;
  const s = stackFloors(house, id), p = s.findIndex((f) => f.id === id);
  const roofs = refs.filter((r) => r.what === 'roof');
  const gone = new Set(roofs.filter((r) => r.effect?.endsWith('removed')).map((r) => r.at.replace(/(roofs\[\d+\]).*/, '$1')));
  const to = roofs.find((r) => r.effect?.startsWith('now on '))?.effect?.slice(7);
  const moving = new Set(roofs.filter((r) => r.effect?.startsWith('now on ')).map((r) => r.at.replace(/(roofs\[\d+\]).*/, '$1')));
  for (const r of gone) moving.delete(r);
  // a roof that names no floor rests on the house's top floor: it comes down with that one
  const top = house.floors.filter((f) => !f.building).sort((a, b) => a.z - b.z);
  const unnamed = top.at(-1)?.id === id ? rawRoofs(before.raw()).filter((r: any) => r && r.floor === undefined && r.wall === undefined).length : 0;
  const others = new Set(refs.filter((r) => r.what !== 'roof' && r.what !== 'Home Assistant binding').map((r) => r.what));
  return {
    walls: lost.walls ?? 0, rooms: lost.rooms ?? 0, stairs: lost.stairs ?? 0,
    things: Object.entries(lost).reduce((n, [k, v]) => (k === 'walls' || k === 'rooms' || k === 'stairs' ? n : n + v), 0),
    links: refs.filter((r) => r.what === 'Home Assistant binding').length,
    confirmed: certaintyCheck(before.raw(), trial.after.raw()).deleted.reduce((n, d) => n + d.confirmed.length, 0),
    roofsMoved: moving.size + unnamed, roofTo: to ?? (unnamed ? top.at(-2)?.id : undefined), roofsGone: gone.size,
    other: [...others],
    down: moved.length ? Math.round((moved[0]!.was - moved[0]!.z) * 1000) / 1000 : 0,
    floorsAbove: s.length - p - 1,
  };
}
