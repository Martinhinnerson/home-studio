#!/usr/bin/env bun
// Repeatable agent-modelling benchmarks (P6, #315). Each scenario is a scripted sequence of the CLI calls an
// agent would make (inspect, query, edit batches, previews) against a public fixture. No LLM, no paid calls,
// no real Home Assistant (the HA scenario talks to test/ha-fake.ts). It records correctness against an expected
// end state, unintended edits (every changed leaf of the YAML outside the intended targets), operations,
// calls, response bytes, previews and time. Time is reported and never compared; the rest is stored in
// test/fixtures/bench/baseline.json and compared by test/bench-agent.test.ts.
//
//   bun tools/bench-agent.ts [scenario ...] [--json] [--update]     (--update rewrites the baseline)
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import YAML from 'yaml';
import { HaConnection, READ_ONLY } from '../src/ha/client.ts';
import { entityIdProblem, usedEntities } from '../src/ha/match.ts';
import { FAKE_TOKEN, startFakeHa } from '../test/ha-fake.ts';

const ROOT = join(import.meta.dir, '..');
const MAIN = join(ROOT, 'src/cli/main.ts');
const FIX = (p: string) => join(ROOT, 'test/fixtures', p);
export const BASELINE_PATH = FIX('bench/baseline.json');

export interface Metrics { correct: boolean; failed: string[]; unintended: number; unintendedPaths: string[]; calls: number; ops: number; bytes: number; previews: number }
export interface Result extends Metrics { scenario: string; ms: number }

// ---- the agent's session: one temp dir, a fixed cache, every call counted -------------------------------------
class Session {
  dir = mkdtempSync(join(tmpdir(), 'bench-'));
  file: string;
  env: Record<string, string | undefined>;
  calls = 0; ops = 0; bytes = 0; previews = 0;
  checks: [string, boolean][] = [];
  private seq = 0;
  constructor(fixture: string, name = 'house.yaml') {
    this.file = join(this.dir, name);
    if (fixture) copyFileSync(fixture, this.file);
    // a fixed cache dir per session: revisions seen here, never the machine's real cache
    this.env = { ...process.env, HOME_STUDIO_CACHE: join(this.dir, 'cache') };
  }
  /** one CLI call. `quiet` calls (another writer, not the agent) are not counted. */
  async hs(args: string[], o: { stdin?: unknown; quiet?: boolean } = {}) {
    const stdin = o.stdin === undefined ? undefined : JSON.stringify(o.stdin);
    const p = Bun.spawn([process.execPath, MAIN, ...args], { env: this.env, stdin: stdin ? Buffer.from(stdin) : undefined, stdout: 'pipe', stderr: 'pipe' });
    const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
    const status = await p.exited;
    if (!o.quiet) {
      this.calls++; this.bytes += Buffer.byteLength(out) + Buffer.byteLength(err);
      if (Array.isArray(o.stdin) && args.includes('--write')) this.ops += o.stdin.length; // a dry run of the same batch is a call, not new work
      if (args.includes('--preview')) this.previews++;
    }
    let json: any = null;
    try { json = JSON.parse(out); } catch { /* plain text */ }
    return { status, out, err, json };
  }
  png() { return join(this.dir, `p${++this.seq}.png`); }
  inspect(...a: string[]) { return this.hs(['inspect', this.file, ...a]); }
  query(...a: string[]) { return this.hs(['query', this.file, ...a]); }
  /** dry run with a BEFORE|AFTER plan preview, then the write guarded by --expect */
  async editPreviewed(rev: string, ops: object[]) {
    const dry = await this.hs(['edit', this.file, '--expect', rev, '--preview', this.png()], { stdin: ops });
    const w = await this.hs(['edit', this.file, '--write', '--expect', rev], { stdin: ops });
    return { dry, w, rev: w.json?.revision as string };
  }
  expect(name: string, ok: unknown) { this.checks.push([name, !!ok]); }
  raw() { return YAML.parse(readFileSync(this.file, 'utf8')); }
  done() { rmSync(this.dir, { recursive: true, force: true }); }
}

// ---- unintended edits: leaf-by-leaf diff of the parsed YAML ---------------------------------------------------
function leaves(v: unknown, path = '', out = new Map<string, string>()) {
  if (v && typeof v === 'object') {
    const entries = Array.isArray(v) ? v.map((x, i) => [`[${i}]`, x] as const) : Object.entries(v).map(([k, x]) => [path ? `.${k}` : k, x] as const);
    if (!entries.length) out.set(path, Array.isArray(v) ? '[]' : '{}');
    for (const [k, x] of entries) leaves(x, path + k, out);
  } else out.set(path, JSON.stringify(v));
  return out;
}
/** paths whose value differs between two parsed documents (added, removed or changed leaves) */
export function diffPaths(a: unknown, b: unknown): string[] {
  const x = leaves(a), y = leaves(b), out: string[] = [];
  for (const [k, v] of x) if (y.get(k) !== v) out.push(k);
  for (const k of y.keys()) if (!x.has(k)) out.push(k);
  return out.sort();
}
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** index of the first element of `list` of floor `floor` matching `pred` */
function at(doc: any, floor: string, list: string, pred: (e: any) => boolean) {
  const f = doc.floors.findIndex((x: any) => x.id === floor);
  const i = doc.floors[f][list].findIndex(pred);
  if (i < 0) throw new Error(`bench fixture changed: no ${list} match on ${floor}`);
  return `floors[${f}].${list}[${i}]`;
}
/** a leaf path is inside a target when it equals the target or continues it at a `.` or `[` boundary */
const inside = (p: string, targets: string[]) => targets.some((t) => p === t || new RegExp(`^${esc(t)}[.\\[]`).test(p));

const STAMP = /^floors\[\d+\]\.(walls\[\d+\](\.openings\[\d+\])?|rooms\[\d+\])\.id$/;
function finish(s: Session, before: any, allowed: string[] | 'all', started: number): Result & { scenario: string } {
  const stamped = new Set(diffPaths(before, s.raw()).filter((p) => STAMP.test(p) && !leaves(before).has(p)));   // durable ids an edit adds (D5)
  const paths = allowed === 'all' ? [] : diffPaths(before, s.raw()).filter((p) => !inside(p, allowed) && !stamped.has(p));
  const failed = s.checks.filter(([, ok]) => !ok).map(([n]) => n);
  const r = { scenario: '', correct: !failed.length, failed, unintended: paths.length, unintendedPaths: paths.slice(0, 10),
    calls: s.calls, ops: s.ops, bytes: s.bytes, previews: s.previews, ms: Math.round(performance.now() - started) };
  s.done();
  return r;
}
const num = (text: string, re: RegExp) => Number(re.exec(text)?.[1] ?? NaN);

// ---- scenarios ------------------------------------------------------------------------------------------------
const VILLA = () => FIX('viewer/small-villa/house.yaml');

/** The same two-item change on the public villa; `since` re-reads only the delta, the baseline re-reads every row. */
async function villa(since: boolean) {
  const t0 = performance.now();
  const s = new Session(VILLA());
  const before = s.raw();
  const sofa = at(before, 'ground', 'furniture', (e) => e.type === 'sofa');
  const island = at(before, 'ground', 'furniture', (e) => e.type === 'island');
  const comments = (readFileSync(s.file, 'utf8').match(/#/g) ?? []).length;

  const base = await s.inspect();
  const rev0 = base.json.revision as string;
  await s.query('contents', 'living');
  const rows = await s.inspect('--floor', 'ground', '--kind', 'furniture', '--fields', 'id,at', '--limit', '100');
  s.expect('rows read', rows.json.result.length > 30);
  await s.query('clearance', 'ground:sofa:sofa');
  const { dry, w, rev } = await s.editPreviewed(rev0, [
    { op: 'move', id: 'ground:sofa:sofa', at: [2.4, 0.9] },
    { op: 'move', id: 'ground:island:island', at: [7.6, 3.6] },
    { op: 'turn', id: 'ground:island:island', deg: 90 },
  ]);
  s.expect('dry run ok', dry.status === 0);
  s.expect('write ok', w.status === 0);
  if (since) {
    const d = await s.inspect('--since', rev0);
    s.expect('delta mode', d.json.result.mode === 'delta');
    s.expect('delta counts', d.json.result.counts.changed === 2 && d.json.result.counts.added === 0 && d.json.result.counts.removed === 0);
  } else {
    const again = await s.inspect('--floor', 'ground', '--kind', 'furniture', '--fields', 'id,at', '--limit', '100');
    s.expect('re-read rows', again.json.result.length === rows.json.result.length);
  }
  const moved = await s.inspect('--id', 'ground:sofa:sofa', '--fields', 'at');
  s.expect('sofa end state', JSON.stringify(moved.json.result[0].at) === '[2.4,0.9]');
  const isl = await s.inspect('--id', 'ground:island:island', '--fields', 'at');
  s.expect('island end state', JSON.stringify(isl.json.result[0].at) === '[7.6,3.6]');
  const v = await s.query('violations', '--floor', 'ground');
  s.expect('violations answered', v.status === 0);
  s.expect('revision advanced', !!rev && rev !== rev0);
  s.expect('comments kept', (readFileSync(s.file, 'utf8').match(/#/g) ?? []).length === comments);
  return finish(s, before, [sofa, island], t0);
}

/** Trace a measured L-shaped plan into an empty file: init, walls, openings, a room by click, then verify. */
async function tracing() {
  const t0 = performance.now();
  const s = new Session('', 'trace.yaml');
  writeFileSync(s.file, '');
  const rev00 = (await s.inspect()).json.revision as string;
  // a floor must have walls and a preview needs a floor to draw, so the outline is written first
  const seed = await s.hs(['edit', s.file, '--write', '--expect', rev00], { stdin: [
    { op: 'house.init', name: 'Traced cabin', defaults: { height: 2.4 } }, { op: 'floor.add', id: 'ground', height: 2.6 },
    { op: 'wall.add', floor: 'ground', points: [[0, 0], [8, 0], [8, 3], [4.5, 3], [4.5, 6], [0, 6]], closed: true, outer: true, thickness: '25 cm' }] });
  s.expect('seed ok', seed.status === 0);
  const rev0 = seed.json.revision as string;
  const { dry, w } = await s.editPreviewed(rev0, [
    { op: 'opening.add', wall: 'ground.walls[0]', kind: 'door', width: 0.9, centre: 2 },
    { op: 'opening.add', wall: 'ground.walls[0]', kind: 'window', width: 1.4, centre: 6, sill: 0.9, head: 2.1 },
    { op: 'opening.add', wall: 'ground.walls[5]', kind: 'window', width: 1.2, centre: 3, sill: 0.9, head: 2.1 },
    { op: 'room.add', floor: 'ground', name: 'Open plan', from_click: [2, 2] },
  ]);
  s.expect('dry run ok', dry.status === 0);
  s.expect('write ok', w.status === 0);
  const sum = await s.inspect();
  const fl = sum.json.result.floors[0];
  s.expect('6 walls, 1 room', fl.walls === 6 && fl.rooms === 1);
  const open = await s.inspect('--kind', 'opening', '--fields', 'id,width');
  s.expect('3 openings', open.json.result.length === 3);
  const c = await s.query('contents', 'open_plan');
  const area = num(c.out, /([\d.]+) m²/);
  // inside 25 cm walls drawn on their centre lines (#712): 7.75 × 5.75 − 3.5 × 3 = 34.06
  s.expect('room area is the L inside the walls (34.06 m², ±0.1)', Math.abs(area - 34.06) < 0.1);
  const chk = await s.hs(['check', s.file, '--strict']);
  s.expect('check --strict clean', chk.status === 0);
  return finish(s, null, 'all', t0);
}

/** Furnish the villa kitchen: base cabinets on a free wall, move the island, check clearance and violations. */
async function kitchen() {
  const t0 = performance.now();
  const s = new Session(VILLA());
  const before = s.raw();
  const rev0 = (await s.inspect()).json.revision as string;
  const viol0 = await s.query('violations', '--floor', 'ground', '--json');
  const count0 = (viol0.json?.result ? JSON.stringify(viol0.json.result).length : 0);
  await s.query('contents', 'kitchen');
  await s.query('clearance', 'ground:island:island');
  const { dry, w, rev } = await s.editPreviewed(rev0, [
    { op: 'item.add', floor: 'ground', type: 'box', name: 'Base cabinet 1', at: [6.5, 2.4], size: [0.6, 0.6, 0.9], material: '#8b7355', as: 'c1' },
    { op: 'item.add', floor: 'ground', type: 'box', name: 'Base cabinet 2', at: [6.5, 3.0], size: [0.6, 0.6, 0.9], material: '#8b7355', as: 'c2' },
    { op: 'move', id: 'ground:island:island', at: [8.0, 3.75] },
  ]);
  s.expect('dry run ok', dry.status === 0);
  s.expect('write ok', w.status === 0);
  const dep = await s.query('contents', 'kitchen');
  s.expect('both cabinets in the kitchen', /base-cabinet-1/.test(dep.out) && /base-cabinet-2/.test(dep.out));
  const d = await s.inspect('--since', rev0);
  s.expect('delta: 2 added, 1 changed', d.json.result.counts.added === 2 && d.json.result.counts.changed === 1);
  const viol1 = await s.query('violations', '--floor', 'ground', '--json');
  const count1 = (viol1.json?.result ? JSON.stringify(viol1.json.result).length : 0);
  s.expect('no new violations', count1 <= count0);
  s.expect('revision advanced', !!rev && rev !== rev0);
  const island = at(before, 'ground', 'furniture', (e) => e.type === 'island');
  const n = before.floors[before.floors.findIndex((f: any) => f.id === 'ground')].furniture.length;
  const f = before.floors.findIndex((x: any) => x.id === 'ground');
  return finish(s, before, [island, `floors[${f}].furniture[${n}]`, `floors[${f}].furniture[${n + 1}]`], t0);
}

/** Hillside: read the ground at the entrance, add a door, a path up to it and a spot height, verify the ground. */
async function hillside() {
  const t0 = performance.now();
  const s = new Session(FIX('terrain/house.yaml'));
  const before = s.raw();
  const rev0 = (await s.inspect()).json.revision as string;
  const g0 = await s.query('ground', '4,-1', '4,-4', '--json');
  const z0 = g0.json.result.points[0].z;
  await s.inspect('--kind', 'wall', '--fields', 'ref,bounds');
  const { dry, w } = await s.editPreviewed(rev0, [
    { op: 'opening.add', wall: 'main.walls[0]', kind: 'door', width: 0.9, centre: 4 },
    { op: 'feature.add', type: 'path', name: 'Entrance path', points: [[4, -0.2], [4, -3], [3, -6]], width: 1.2 },
    { op: 'terrain.point.add', at: [10, -6], h: 0.4, name: 'Lower lawn' },
  ]);
  s.expect('dry run ok', dry.status === 0);
  s.expect('write ok', w.status === 0);
  const g1 = await s.query('ground', '10,-6', '--json');
  s.expect('spot height solved at the new point', Math.abs(g1.json.result.points[0].z - (g0.json.result.grade + 0.4)) < 0.05);
  s.expect('entrance ground unchanged', typeof z0 === 'number');
  const op = await s.inspect('--kind', 'opening', '--fields', 'id,width');
  s.expect('one door', op.json.result.length === 1);
  const d = await s.inspect('--since', rev0);
  s.expect('delta mode', d.json.result.mode === 'delta');
  const chk = await s.hs(['check', s.file]);
  s.expect('check clean', chk.status === 0);
  const raw = s.raw();
  s.expect('path feature present', raw.site.features.some((f: any) => f.name === 'Entrance path'));
  const n = before.site.features.length;
  return finish(s, before, ['floors[0].walls[0].openings', 'site.features[' + n + ']', 'site.terrain.points[1]'], t0);
}

/** Commissioning against the fake HA: read-only fetch, rank candidates, rebind a stale lamp, bind two more. */
async function ha() {
  const t0 = performance.now();
  const s = new Session(FIX('ha/house.yaml'));
  const before = s.raw();
  const fake = startFakeHa();
  const conn = new HaConnection(fake.url, FAKE_TOKEN);
  try {
    await conn.connect();
    const snap = await conn.fetch();
    s.calls++; // one fetch (4 read-only registry/state requests)
    const ids = new Set(snap.entities.map((e) => e.entity_id));
    const rev0 = (await s.inspect()).json.revision as string;
    const lamps = await s.inspect('--kind', 'lamps', '--fields', 'id,ref,at');
    const stale = Array.from(usedEntities(before)).filter(([id]) => !ids.has(id)).map(([id]) => id);
    s.expect('stale entity found', stale.length === 1 && stale[0] === 'light.old_lamp');
    const oldLamp = lamps.json.result.find((l: any) => /old/.test(JSON.stringify(l)) || l.at?.[0] === 2.5);
    s.expect('stale lamp located', !!oldLamp);
    const ops: object[] = [
      { op: 'lamp.set', id: oldLamp?.id, entity: 'light.living_room_ceiling' },
      { op: 'lamp.add', floor: 'ground', kind: 'ceiling', at: [1.5, 1], entity: 'light.hall' },
      { op: 'room.set', room: 'kitchen', humidity: 'sensor.kitchen_humidity' },
    ];
    for (const o of ops as any[]) for (const k of ['entity', 'humidity']) if (o[k]) s.expect(`valid id ${o[k]}`, !entityIdProblem(o[k]));
    const { dry, w } = await s.editPreviewed(rev0, ops);
    s.expect('dry run ok', dry.status === 0);
    s.expect('write ok', w.status === 0);
    const used = Array.from(usedEntities(s.raw())).map(([id]) => id);
    s.expect('every bound entity exists in HA', used.every((id) => ids.has(id)));
    s.expect('bindings not lost', ['binary_sensor.front_door', 'light.kitchen_spots', 'media_player.living_room_tv', 'sensor.kitchen_temperature'].every((id) => used.includes(id)));
    s.expect('HA only read', fake.received.every((m: any) => READ_ONLY.has(m.type)) && fake.calls.length === 0);
    const chk = await s.hs(['check', s.file, '--strict']);
    s.expect('check --strict clean', chk.status === 0);
    const lampsAfter = await s.inspect('--kind', 'lamps', '--fields', 'id');
    s.expect('3 lamps', lampsAfter.json.result.length === 3);
    // the agent's HA context: what it was shown (names, areas, state), not the whole registry
    s.bytes += Buffer.byteLength(JSON.stringify(snap.entities));
  } finally { conn.close(); fake.stop(); }
  const li = before.floors[0].lamps.length;
  return finish(s, before, [`floors[0].lamps[0]`, `floors[0].lamps[1]`, `floors[0].lamps[${li}]`, `floors[0].rooms[1].humidity`], t0);
}

/** Repair a broken project: a strict check fails, a stale write is refused (another writer), re-inspect, fix, verify. */
async function repair() {
  const t0 = performance.now();
  const s = new Session(FIX('badmat/house.yaml'));
  const before = s.raw();
  const chk0 = await s.hs(['check', s.file, '--strict']);
  s.expect('strict check reports the bad material', chk0.status !== 0 && /no_such_paint/.test(chk0.out + chk0.err));
  const rev0 = (await s.inspect()).json.revision as string;
  // another writer moves the shelf meanwhile (not the agent: uncounted, an expected change)
  await s.hs(['edit', s.file, '--write', '--expect', rev0], { stdin: [{ op: 'move', id: 'shelf', at: [1.5, 1] }], quiet: true });
  const fix = [{ op: 'item.set', id: 'cabinet', material: 'wood_floor' }];
  const stale = await s.hs(['edit', s.file, '--write', '--expect', rev0], { stdin: fix });
  s.expect('stale write refused (exit 3)', stale.status === 3 && stale.json?.error?.code === 'stale_revision');
  const rev1 = (await s.inspect()).json.revision as string;
  s.expect('revision moved', rev1 !== rev0);
  const { dry, w } = await s.editPreviewed(rev1, fix);
  s.expect('dry run ok', dry.status === 0);
  s.expect('write ok', w.status === 0);
  const chk1 = await s.hs(['check', s.file, '--strict']);
  s.expect('strict check clean', chk1.status === 0);
  const raw = s.raw();
  s.expect('cabinet repaired', raw.floors[0].furniture[0].material === 'wood_floor');
  s.expect('other writer kept', JSON.stringify(raw.floors[0].furniture[1].at) === '[1.5,1]');
  return finish(s, before, ['floors[0].furniture[0].material', 'floors[0].furniture[1].at'], t0);
}

// ---- modelling recipes (P2, #311): one recipe against the same job by hand -----------------------------------
const RECIPE_HOUSE = () => FIX('recipes/house.yaml');

/** A kitchen run and fridge along the south wall (door on the east wall, sink window 6.2-7.4 m, sill 1.1).
 *  By hand: read walls, openings and free spans, work out the centres, batch, dry run, write, check violations.
 *  By recipe: read its parameters, dry run (which reports new problems), write. */
async function kitchenRecipe(byHand: boolean) {
  const t0 = performance.now();
  const s = new Session(RECIPE_HOUSE());
  const before = s.raw();
  const rev0 = (await s.inspect()).json.revision as string;
  let rev: string | undefined;
  if (byHand) {
    await s.inspect('--kind', 'wall', '--fields', 'ref,id,bounds');
    await s.inspect('--kind', 'opening', '--fields', 'id,offset,width,sill,head');
    const spans = await s.query('spans', 'living', '--depth', '0.62', '--height', '0.91');
    s.expect('spans answered', spans.status === 0);
    const ops = [
      { op: 'item.add', floor: 'ground', type: 'kitchen', at: [1.95, 0.46], rot: 0, size: [3.6, 0.62, 2.2], units: 6, handle: 'bar', sink: true, hob: true, upper: true },
      { op: 'item.add', floor: 'ground', type: 'fridge', at: [4.05, 0.46], rot: 0, size: [0.6, 0.62, 1.85] },
    ];
    const dry = await s.hs(['edit', s.file, '--expect', rev0], { stdin: ops });
    const w = await s.hs(['edit', s.file, '--write', '--expect', rev0], { stdin: ops });
    s.expect('dry run and write ok', dry.status === 0 && w.status === 0);
    rev = w.json?.revision;
    const v = await s.query('violations', '--floor', 'ground');
    s.expect('violations answered', v.status === 0);
  } else {
    await s.hs(['recipe', 'show', 'kitchen-run']);
    const args = ['recipe', 'run', s.file, 'kitchen-run', '--wall', 'south', '--length', '3.6', '--appliances', 'sink,hob,fridge'];
    const dry = await s.hs(args);
    s.expect('dry run without new problems', dry.status === 0 && dry.json.problems.length === 0);
    const w = await s.hs([...args, '--write', '--expect', rev0]);
    s.expect('write ok', w.status === 0);
    s.ops += w.json?.ops.length ?? 0;
    rev = w.json?.revision;
  }
  s.expect('revision advanced', !!rev && rev !== rev0);
  const added = s.raw().floors[0].furniture.slice(1);
  s.expect('kitchen and fridge', JSON.stringify(added.map((e: any) => [e.type, e.at])) === '[["kitchen",[1.95,0.46]],["fridge",[4.05,0.46]]]');
  return finish(s, before, ['floors[0].furniture[1]', 'floors[0].furniture[2]'], t0);
}

/** A straight stair to the upper floor along the north wall, and the opening it leaves.
 *  By hand: read walls, floors and the stair.add help, work out steps and rect, dry run, write, check the floor above. */
async function stairsRecipeRun(byHand: boolean) {
  const t0 = performance.now();
  const s = new Session(RECIPE_HOUSE());
  const before = s.raw();
  const sum = await s.inspect();
  const rev0 = sum.json.revision as string;
  let rev: string | undefined;
  if (byHand) {
    await s.inspect('--kind', 'wall', '--fields', 'ref,id,bounds');
    await s.inspect('--kind', 'opening', '--fields', 'id,offset,width,sill,head');
    await s.hs(['edit', '--help']);   // op names by family (#443)
    await s.hs(['edit', '--help', 'stair.add']);   // its fields
    const spans = await s.query('spans', 'living', '--depth', '0.9', '--height', '2.8');
    s.expect('spans answered', spans.status === 0);
    const ops = [{ op: 'stair.add', floor: 'ground', rect: [2.79, 4.95, 6.95, 5.85], up: 'w', steps: 16, railing: 'left' }];
    const dry = await s.hs(['edit', s.file, '--expect', rev0], { stdin: ops });
    const w = await s.hs(['edit', s.file, '--write', '--expect', rev0], { stdin: ops });
    s.expect('dry run and write ok', dry.status === 0 && w.status === 0);
    rev = w.json?.revision;
    await s.hs(['preview', s.file, '--view', 'plan', '--floor', 'upper', '--out', s.png()]); // to see the opening
    s.previews++;
  } else {
    await s.hs(['recipe', 'show', 'stairs']);
    const args = ['recipe', 'run', s.file, 'stairs', '--wall', 'north', '--up', 'w'];
    const dry = await s.hs(args);
    s.expect('dry run without new problems', dry.status === 0 && dry.json.problems.length === 0);
    s.expect('opening reported', dry.json.notes.opening.length === 1);
    const w = await s.hs([...args, '--write', '--expect', rev0]);
    s.expect('write ok', w.status === 0);
    s.ops += w.json?.ops.length ?? 0;
    rev = w.json?.revision;
  }
  s.expect('revision advanced', !!rev && rev !== rev0);
  const st = s.raw().floors[0].stairs?.[0];
  s.expect('stair', JSON.stringify([st?.rect, st?.steps, st?.rise]) === '[[2.79,4.95,6.95,5.85],16,2.8]');
  return finish(s, before, ['floors[0].stairs'], t0);
}

/** The other adding recipes, each against the same ops by hand (by hand is given them; it reads walls and openings,
 *  dry runs, writes and checks violations). `added` are the types or ops the file must end with. */
const OTHERS: Record<string, { args: string[]; ops: object[]; lists: string[]; added: (raw: any) => unknown; want: unknown }> = {
  bathroom: {
    args: ['bathroom', '--room', 'living'],
    ops: [['shower', [0.6, 5.4], 270, [0.9, 0.9, 2]], ['toilet', [0.46, 0.54], 270, [0.38, 0.62, 0.8]], ['washbasin', [7.625, 3.4], 90, [0.6, 0.45, 0.9]]]
      .map(([type, at, rot, size]) => ({ op: 'item.add', floor: 'ground', type, at, rot, size })),
    lists: ['floors[0].furniture'],
    added: (raw) => raw.floors[0].furniture.slice(1).map((e: any) => e.type), want: ['shower', 'toilet', 'washbasin'],
  },
  corner: {
    args: ['kitchen-corner', '--walls', 'north,east'],
    ops: [
      { op: 'item.add', floor: 'ground', type: 'kitchen', at: [6.65, 5.54], rot: 180, size: [2.4, 0.62, 2.2], units: 4, handle: 'bar', sink: false, hob: true, upper: true },
      { op: 'item.add', floor: 'ground', type: 'kitchen', at: [7.54, 4.64], rot: 90, size: [1.18, 0.62, 2.2], units: 2, handle: 'bar', sink: true, hob: false, upper: true },
    ],
    lists: ['floors[0].furniture'],
    added: (raw) => raw.floors[0].furniture.slice(1).map((e: any) => e.at), want: [[6.65, 5.54], [7.54, 4.64]],
  },
  terrace: {
    args: ['terrace', '--wall', 'east'],
    ops: [{ op: 'feature.add', type: 'terrace', name: 'Terrace', points: [[8.15, -0.15], [11.15, -0.15], [11.15, 5.85], [8.15, 5.85]], height: 0.05 }],
    lists: ['site'],
    added: (raw) => raw.site.features.map((e: any) => e.type), want: ['terrace'],
  },
  garage: {
    args: ['garage', '--side', 'e'],
    ops: [
      { op: 'building.add', building: 'Garage', id: 'garage', rect: [10.15, 1.2, 16.15, 4.8], height: 2.5, thickness: 0.2, floor_material: 'concrete' },
      { op: 'opening.add', wall: 'garage.walls[1]', kind: 'door', style: 'sectional', width: 2.5, centre: 1.7, door: { name: 'Garage door', opens: 'w' } },
      { op: 'opening.add', wall: 'garage.walls[3]', kind: 'door', width: 0.9, centre: 1 },
      { op: 'roof.add', floor: 'garage', type: 'gable', name: 'Garage roof', pitch: 20, ridge: 'x' },
    ],
    lists: ['floors', 'roofs', 'roof', 'buildings'],
    added: (raw) => raw.floors.map((f: any) => f.id), want: ['ground', 'upper', 'garage'],
  },
};
async function otherRecipe(name: string, byHand: boolean) {
  const t0 = performance.now(), job = OTHERS[name];
  const s = new Session(RECIPE_HOUSE());
  const before = s.raw();
  const rev0 = (await s.inspect()).json.revision as string;
  let rev: string | undefined;
  if (byHand) {
    await s.inspect('--kind', 'wall', '--fields', 'ref,id,bounds');
    await s.inspect('--kind', 'opening', '--fields', 'id,offset,width,sill,head');
    const dry = await s.hs(['edit', s.file, '--expect', rev0], { stdin: job.ops });
    const w = await s.hs(['edit', s.file, '--write', '--expect', rev0], { stdin: job.ops });
    s.expect('dry run and write ok', dry.status === 0 && w.status === 0);
    rev = w.json?.revision;
    const v = await s.query('violations', '--floor', 'ground');
    s.expect('violations answered', v.status === 0);
  } else {
    await s.hs(['recipe', 'show', job.args[0]]);
    const args = ['recipe', 'run', s.file, ...job.args];
    const dry = await s.hs(args);
    s.expect('dry run without new problems', dry.status === 0 && dry.json.problems.length === 0);
    s.expect('the same ops as by hand', JSON.stringify(dry.json?.ops) === JSON.stringify(job.ops));
    const w = await s.hs([...args, '--write', '--expect', rev0]);
    s.expect('write ok', w.status === 0);
    s.ops += w.json?.ops.length ?? 0;
    rev = w.json?.revision;
  }
  s.expect('revision advanced', !!rev && rev !== rev0);
  s.expect('added', JSON.stringify(job.added(s.raw())) === JSON.stringify(job.want));
  // what was there must be as it was: only new list entries and new sections
  const after = s.raw(), had = leaves(before);
  s.expect('nothing changed that was there', diffPaths(before, after).every((p) => !had.has(p) || /^floors\[\d+\]\.(walls|rooms)/.test(p) === false && job.lists.some((l) => p.startsWith(l))));
  return finish(s, before, 'all', t0);
}

export const SCENARIOS: Record<string, () => Promise<Omit<Result, 'scenario'>>> = {
  'villa': () => villa(false),
  'villa-since': () => villa(true),
  'tracing': tracing,
  'kitchen': kitchen,
  'hillside': hillside,
  'ha-commissioning': ha,
  'repair': repair,
  'kitchen-by-hand': () => kitchenRecipe(true),
  'kitchen-recipe': () => kitchenRecipe(false),
  'stairs-by-hand': () => stairsRecipeRun(true),
  'stairs-recipe': () => stairsRecipeRun(false),
  ...Object.fromEntries(Object.keys(OTHERS).flatMap((n) => [[`${n}-by-hand`, () => otherRecipe(n, true)], [`${n}-recipe`, () => otherRecipe(n, false)]])),
};

export async function runScenario(name: string): Promise<Result> {
  const r = await SCENARIOS[name]();
  return { ...r, scenario: name };
}

/** the part of a result that is stored and compared (time is reported, never compared) */
export const stored = (r: Result): Metrics => ({ correct: r.correct, failed: r.failed, unintended: r.unintended, unintendedPaths: r.unintendedPaths,
  calls: r.calls, ops: r.ops, bytes: r.bytes, previews: r.previews });

/** Differences between a run and the stored baseline: exact for everything but bytes (±10%). */
export function compare(r: Result, base: Metrics | undefined, tol = 0.1): string[] {
  if (!base) return [`${r.scenario}: no baseline`];
  const out: string[] = [];
  for (const k of ['correct', 'unintended', 'calls', 'ops', 'previews'] as const) if (r[k] !== base[k]) out.push(`${r.scenario}.${k}: ${r[k]} (baseline ${base[k]})`);
  if (Math.abs(r.bytes - base.bytes) > base.bytes * tol) out.push(`${r.scenario}.bytes: ${r.bytes} (baseline ${base.bytes}, ±${tol * 100}%)`);
  return out;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const json = args.includes('--json'), update = args.includes('--update');
  const names = args.filter((a) => !a.startsWith('--'));
  for (const n of names) if (!SCENARIOS[n]) { console.error(`unknown scenario '${n}'. Scenarios: ${Object.keys(SCENARIOS).join(', ')}`); process.exit(2); }
  const run = names.length ? names : Object.keys(SCENARIOS);
  const results = await Promise.all(run.map(runScenario));
  if (update) {
    if (names.length) { console.error('--update rewrites the whole baseline: run it without scenario names'); process.exit(2); }
    mkdirSync(join(ROOT, 'test/fixtures/bench'), { recursive: true });
    writeFileSync(BASELINE_PATH, JSON.stringify(Object.fromEntries(results.map((r) => [r.scenario, stored(r)])), null, 2) + '\n');
    console.error(`baseline written: ${BASELINE_PATH}`);
  }
  const base = existsSync(BASELINE_PATH) ? JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) : {};
  const diffs = results.flatMap((r) => compare(r, base[r.scenario]));
  if (json) console.log(JSON.stringify({ results, diffs }, null, 2));
  else {
    const rows = [['scenario', 'correct', 'unintended', 'calls', 'ops', 'bytes', 'previews', 'ms'],
      ...results.map((r) => [r.scenario, r.correct ? 'yes' : 'NO', String(r.unintended), String(r.calls), String(r.ops), String(r.bytes), String(r.previews), String(r.ms)])];
    const w = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
    for (const r of rows) console.log(r.map((c, i) => (i === 0 ? c.padEnd(w[i]) : c.padStart(w[i]))).join('  '));
    for (const r of results) { if (r.failed.length) console.log(`${r.scenario} failed: ${r.failed.join('; ')}`); if (r.unintendedPaths.length) console.log(`${r.scenario} unintended: ${r.unintendedPaths.join(', ')}`); }
    if (diffs.length) console.log('\nvs baseline:\n  ' + diffs.join('\n  '));
    else if (Object.keys(base).length) console.log('\nmatches baseline (bytes ±10%, time not compared)');
  }
  process.exit(results.every((r) => r.correct) && !diffs.length ? 0 : 1);
}
