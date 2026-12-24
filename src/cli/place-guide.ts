// home-studio place-guide <house> --snapshot f.json list|next|skip <id>|unskip <id>|place <id> --at x,y [--floor f]
// The Home Assistant placement guide (#367): which HA devices are not in the house yet, room by room, and placing one
// with its binding as one ordinary edit. Reads a snapshot file only; never opens Home Assistant.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { loadHouse, problemText } from '../core/index.ts';
import { buildGuide, guideEntry, guideProgress, type Guide, type GuideEntry } from '../core/placement-guide.ts';
import { placeCommands } from '../core/ops/place-guide.ts';
import { OpError } from '../core/edit-ops.ts';
import { validateSnapshot, type HaSnapshotV1 } from '../ha/snapshot.ts';
import { houseArg } from '../io/project.ts';
import { readPlacementState, setSkipped, type PlacementState } from '../io/placement-state.ts';
import { editHouse } from './edit.ts';
import { CliFailure } from './failure.ts';

export const PLACE_GUIDE_ACTIONS = ['list', 'next', 'skip', 'unskip', 'place'] as const;
export type PlaceGuideAction = typeof PLACE_GUIDE_ACTIONS[number];

const HELP = `usage: home-studio place-guide <house.yaml|project> --snapshot f.json <action> [--json]
  list [--only ID,ID]          what is placed, the queue (room by room) and what was skipped; progress "12 of 40 placed"
  next                         the next device to place, with its suggested room
  skip <id> | unskip <id>      leave a device out of the queue (kept in the project's private placement.json)
  place <id> --at x,y [--floor F] [--dry-run] [--expect REV]
                               put it at the point with its Home Assistant binding, as one edit: a light becomes a lamp,
                               a media player a screen or speaker, a motion/leak/power sensor a sensor, a door contact
                               binds the door clicked near, a temperature sensor binds the room under the point
The snapshot is K1's (GET /api/ha/snapshot). Ids are HA device ids, or entity:<entity_id> for an entity without a device.
Exit 1 I/O, 2 invalid input, 3 stale revision.`;

const fail = (status: number, code: string, message: string) => new CliFailure(status, { code, message: message.slice(0, 400) });

export interface PlaceGuideRequest {
  file: string; snapshot: string; action: PlaceGuideAction; id?: string;
  at?: [number, number]; floor?: string; only?: string[]; dryRun?: boolean; expect?: string;
}

const brief = (e: GuideEntry) => ({ id: e.id, name: e.name, label: e.label, kind: e.kind, entity: e.entity, area: e.area?.name ?? null,
  room: e.suggest ? `${e.suggest.floor}/${e.suggest.room}` : null, roomName: e.suggest?.roomName ?? null, ...(e.unavailable ? { unavailable: true } : {}) });

async function readSnapshot(path: string): Promise<HaSnapshotV1> {
  let s: any;
  try { s = JSON.parse(await readFile(path, 'utf8')); } catch (e) { throw fail(1, 'read_failed', `cannot read snapshot ${path}: ${(e as Error).message}`); }
  const bad = validateSnapshot(s);
  if (bad.length) throw fail(2, 'invalid_input', `${path}: not a K1 snapshot (home-studio/ha-snapshot): ${bad[0]}`);
  return s;
}

/** The guide on a house file. Shared by the CLI and the MCP tool; throws CliFailure. */
export async function placeGuide(r: PlaceGuideRequest): Promise<Record<string, unknown>> {
  const file = resolve(houseArg(r.file));
  if (!PLACE_GUIDE_ACTIONS.includes(r.action)) throw fail(2, 'invalid_input', `action is one of ${PLACE_GUIDE_ACTIONS.join(', ')}`);
  if (['skip', 'unskip', 'place'].includes(r.action) && !r.id) throw fail(2, 'invalid_input', `${r.action} needs a device id (list shows them)`);
  if (r.action === 'place' && !r.at) throw fail(2, 'invalid_input', 'place needs --at x,y');
  const bytes = await readFile(file).catch((e) => { throw fail(1, 'read_failed', `cannot read ${file}: ${e.message}`); });
  const revision = createHash('sha256').update(bytes).digest('base64url');
  const loaded = loadHouse(bytes.toString('utf8'), { dir: dirname(file), lenient: true });
  if (loaded.problems.length) throw fail(2, 'invalid_input', `${file}: ${problemText(loaded.problems)}`);
  const raw = loaded.document.raw(), snap = await readSnapshot(r.snapshot);
  let state: PlacementState;
  try { state = readPlacementState(file); } catch (e) { throw fail(1, 'read_failed', `cannot read the placement state: ${(e as Error).message}`); }
  const guide = (skipped = state.skipped) => buildGuide(raw, snap, { skipped, ...(r.only?.length ? { only: r.only } : {}) });
  const summary = (g: Guide) => ({ progress: guideProgress(g), placed: g.placed.length, total: g.total, waiting: g.queue.length, skipped: g.skipped.length,
    ...(g.warnings.length ? { warnings: g.warnings } : {}) });
  let g = guide();
  const out = { version: 1, revision };

  if (r.action === 'list') return { ...out, ...summary(g), queue: g.queue.map(brief), skippedDevices: g.skipped.map(brief), placedDevices: g.placed };
  if (r.action === 'next') return { ...out, ...summary(g), next: g.queue[0] ?? null };
  const all = buildGuide(raw, snap, { skipped: state.skipped });
  const entry = guideEntry(all, r.id!);
  if (!entry) {
    const placed = all.placed.find((p) => p.id === r.id);
    throw fail(2, 'invalid_input', placed ? `${r.id} (${placed.name}) is placed already: ${placed.where}` : `no device ${r.id} waits to be placed (list shows the ids)`);
  }
  if (r.action === 'skip' || r.action === 'unskip') {
    try { state = setSkipped(file, [entry.id], r.action === 'skip'); } catch (e) { throw fail(1, 'io_failed', `cannot write the placement state: ${(e as Error).message}`); }
    g = guide(state.skipped);
    return { ...out, ...summary(g), [r.action === 'skip' ? 'skippedDevice' : 'restored']: brief(entry), next: g.queue[0] ? brief(g.queue[0]) : null };
  }
  // place
  let placement;
  try { placement = placeCommands(raw, entry, { at: r.at!, floor: r.floor }); }
  catch (e) { if (e instanceof OpError) throw fail(2, 'invalid_input', e.message); throw e; }
  const edit = await editHouse({ file, expected: r.expect ?? revision, write: !r.dryRun, batch: async () => placement.commands });
  const result: Record<string, unknown> = { ...out, dryRun: !!r.dryRun, revision: edit.revision, device: brief(entry), floor: placement.floor, room: placement.room, commands: placement.commands, changes: edit.changes };
  if (!r.dryRun) {
    // the guide again, on what was written: the device has left the queue
    const after = loadHouse(await readFile(file, 'utf8'), { dir: dirname(file), lenient: true });
    g = buildGuide(after.document.raw(), snap, { skipped: state.skipped });
    Object.assign(result, { progress: guideProgress(g), next: g.queue[0] ? brief(g.queue[0]) : null });
  }
  return result;
}

function text(action: PlaceGuideAction, o: Record<string, any>): string {
  const L: string[] = [];
  for (const w of o.warnings ?? []) L.push(`warning: ${w}`);
  const line = (e: any) => `  ${e.id}  ${e.name}  [${e.label}] ${e.entity}${e.roomName ? `  -> ${e.roomName} (${e.room})` : e.area ? `  area ${e.area}, no room matches` : ''}${e.unavailable ? '  UNAVAILABLE' : ''}`;
  if (o.progress) L.push(o.progress + (o.waiting !== undefined ? `, ${o.waiting} waiting, ${o.skipped} skipped` : ''));
  if (action === 'list') {
    if (o.queue.length) { L.push('to place:'); L.push(...o.queue.map(line)); }
    if (o.skippedDevices.length) { L.push('skipped:'); L.push(...o.skippedDevices.map(line)); }
    if (o.placedDevices.length) { L.push('placed:'); for (const p of o.placedDevices) L.push(`  ${p.id}  ${p.name}  ${p.entity} at ${p.where}`); }
  } else if (action === 'next') L.push(o.next ? `next:${line({ ...o.next, room: o.next.suggest ? `${o.next.suggest.floor}/${o.next.suggest.room}` : null, roomName: o.next.suggest?.roomName, area: o.next.area?.name })}` : 'nothing left to place');
  else if (action === 'place') {
    L.push(`${o.dryRun ? 'would place' : 'placed'} ${o.device.name} on ${o.floor}${o.room ? ` in ${o.room}` : ''}: ${JSON.stringify(o.commands)}`);
    if (!o.dryRun) L.push(o.next ? `next:${line(o.next)}` : 'nothing left to place');
  } else {
    L.push(`${action === 'skip' ? 'skipped' : 'back in the queue'}: ${(o.skippedDevice ?? o.restored).name}`);
    L.push(o.next ? `next:${line(o.next)}` : 'nothing left to place');
  }
  return L.join('\n');
}

export async function runPlaceGuide(argv: string[]): Promise<number> {
  const req: Partial<PlaceGuideRequest> = {};
  let json = false;
  try {
    const rest: string[] = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i], v = () => { const x = argv[++i]; if (x === undefined || x.startsWith('--')) throw fail(2, 'invalid_input', `${a} needs a value`); return x; };
      if (a === '--help' || a === '-h') { console.log(HELP); return 0; }
      else if (a === '--json') json = true;
      else if (a === '--dry-run') req.dryRun = true;
      else if (a === '--snapshot') req.snapshot = v();
      else if (a === '--floor') req.floor = v();
      else if (a === '--expect') req.expect = v();
      else if (a === '--only') req.only = v().split(',').map((s) => s.trim()).filter(Boolean);
      else if (a === '--at') {
        const p = v().split(',').map(Number);
        if (p.length !== 2 || !p.every(Number.isFinite)) throw fail(2, 'invalid_input', '--at is x,y in metres');
        req.at = [p[0], p[1]];
      } else if (a.startsWith('--')) throw fail(2, 'invalid_input', `unknown flag ${a}`);
      else rest.push(a);
    }
    const [file, action, id, extra] = rest;
    if (!file || !action) throw fail(2, 'invalid_input', 'place-guide needs a house and an action');
    if (extra !== undefined) throw fail(2, 'invalid_input', `unexpected argument ${extra}`);
    if (!req.snapshot) throw fail(2, 'invalid_input', 'place-guide needs --snapshot f.json (a K1 snapshot: GET /api/ha/snapshot of the dev server)');
    const o = await placeGuide({ ...req, file, action: action as PlaceGuideAction, id } as PlaceGuideRequest);
    console.log(json ? JSON.stringify(o) : text(action as PlaceGuideAction, o));
    return 0;
  } catch (e) {
    const f = e instanceof CliFailure ? e : fail(1, 'io_failed', String((e as Error).message));
    if (json) console.log(JSON.stringify(f.body));
    else console.error(`place-guide: ${f.error.message}${f.status === 2 ? '\n' + HELP : ''}`);
    return f.status;
  }
}
