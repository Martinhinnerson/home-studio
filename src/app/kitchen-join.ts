// A kitchen cabinet placed from the cards right beside another joins that one's kitchen run (#945): it gets the same
// `run`, and when the other is in none, both start a new run under a fresh name, put on the inner face of the wall
// behind them. Then the run is laid out again (kitchen.layout), so the worktop and plinth follow. The same steps start
// a run from one loose cabinet (Properties, panel-kitchen-run.ts). Changes the document only through commands.
import type { HouseDocument } from './document.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { freshRunName, kitchenRuns, RUN_UNITS } from '../core/kitchen-run.ts';
import { besideIndex } from './unit-snap.ts';
import { uidKey, uids } from '../core/normalize.ts';

const run = (d: HouseDocument, cmds: Record<string, unknown>[]) => applyCommands(d, cmds as unknown as EditCommand[]);
const inRun = (it: any) => it?.type === 'kitchen_unit' && (RUN_UNITS as readonly unknown[]).includes(it.unit ?? 'base_door');

/** Starts a run of the cabinets `ids` on floor `fi` (they are in none), its start on the wall behind them when there
 *  is one. Returns the run's name. */
export function startRun(d: HouseDocument, fi: number, ids: string[]): string {
  const name = freshRunName(d.raw()), floor = String(d.raw().floors[fi].id);
  run(d, ids.map((id) => ({ op: 'item.set', id, run: name })));
  const made = kitchenRuns(d.raw()).find((r) => r.fi === fi && r.name === name)!;
  run(d, [{ op: 'kitchen.layout', run: name, floor, start: made.start }]);
  return name;
}

/** The cabinet `uid` just placed on floor `fi`: into the run of the one it stands beside. The run's name, or null. */
export function joinBeside(d: HouseDocument, fi: number, uid: string): string | null {
  const hit = d.findItem(uid);
  if (!hit || hit.path[0] !== 'floors' || hit.path[1] !== fi || hit.path[2] !== 'furniture' || !inRun(hit.item) || typeof hit.item.run === 'string') return null;
  const items: any[] = d.raw().floors[fi].furniture, j = besideIndex(items, hit.path[3] as number);
  if (j < 0 || !inRun(items[j])) return null;
  const other = items[j];
  if (typeof other.run === 'string' && other.run) {
    run(d, [{ op: 'item.set', id: uid, run: other.run }, { op: 'kitchen.layout', run: other.run, floor: String(d.raw().floors[fi].id) }]);
    return other.run;
  }
  const otherUid = uids(d.raw()).get(uidKey(String(d.raw().floors[fi].id), 'furniture', j));
  return otherUid ? startRun(d, fi, [otherUid, uid]) : null;
}
