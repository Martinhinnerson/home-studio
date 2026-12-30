// The kitchen builder's commands (#939): kitchen.add, kitchen.set, kitchen.move, kitchen.remove, kitchen.style and
// kitchen.layout put a kitchen together from standard cabinets (`kitchen_unit` entries with `run: <name>`, see
// core/kitchen-run.ts). Every command lays the whole run out again, so the cabinets stay side by side and the worktop and
// plinth follow. Same rules as edit-ops.ts: validate, change the file through the document, throw OpError.
import type { HouseDocument } from '../document.ts';
import { normalize, uids } from '../normalize.ts';
import type { P2 } from '../spec.ts';
import { OpError, deleteItem, floorIndex } from '../edit-ops.ts';
import { addItem } from './item.ts';
import { floorWallLines, kitchenRuns, layRun, onWallFace, rowOf, RUN_UNITS, RUN_WIDTHS, unitSize, type KitchenRun, type RunUnit, type WallLine } from '../kitchen-run.ts';
import { FRONT_STYLES, kitchenUnitProblem, UNIT_SIZES, unitZ, type KitchenUnitName } from '../../geom/kitchen-unit.ts';

type Len = (v: unknown, field: string, signed?: boolean) => number;
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const fail = (message: string, field?: string): never => { throw new OpError(message, field); };

/** The look all cabinets of a run share (kitchen.style); a new cabinet takes them from the run. */
export const RUN_STYLE_KEYS = ['material', 'frame', 'handle', 'front_style', 'worktop', 'metal', 'plinth'] as const;
/** A cabinet's own options. */
export const UNIT_OPTION_KEYS = ['drawers', 'sink', 'hob', 'hinge', 'name', ...RUN_STYLE_KEYS] as const;
const UNITS = RUN_UNITS.join('|'), WIDTHS = RUN_WIDTHS.join(', ');

export const KITCHEN_COMMANDS = [
  { op: 'kitchen.add', fields: ['run', 'unit', 'w', 'index', 'floor', 'start', 'rot', 'snap', 'id', ...UNIT_OPTION_KEYS, 'as'], summary: `add a standard cabinet to a kitchen run (#939; a kitchen_unit with run: <name>): unit (${UNITS}), w its width (usually ${WIDTHS} m; the kind's own when left out), index where it goes in its row, 1 = the left end seen from the front (default: the right end); base and tall cabinets make the floor row, wall cabinets the wall row, which skips tall ones. A new run needs floor, start (the back corner at its left end seen from the front, [x, y]; a start inside a wall or up to 0.3 m in front of it goes onto the wall's inner face, snap: false keeps it as given) and rot (the cabinets' turn, 0: fronts to +y, the run going to -x). The cabinets stay side by side, worktop and plinth follow; it takes the run's material, frame, handle, front_style, worktop and metal unless given. Options: drawers, sink, hob, hinge, name. Alias names it`, example: '{"op":"kitchen.add","run":"kitchen","unit":"base_drawers","w":0.6,"floor":"ground","start":[4,0],"rot":0}' },
  { op: 'kitchen.set', fields: ['id', 'unit', 'w', ...UNIT_OPTION_KEYS], summary: 'change one cabinet of a run and lay the run out again: unit swaps its kind (it takes that kind\'s depth and height; a corner or panel its own width), w its width, and its options (drawers, sink, hob, hinge, name, material, frame, handle, front_style, worktop, metal, plinth; null removes)', example: '{"op":"kitchen.set","id":"kitchen-2","unit":"base_dishwasher","w":0.6}' },
  { op: 'kitchen.move', fields: ['id', 'to', 'by'], summary: 'move a cabinet along its row: to (its new place, 1 = the left end seen from the front) or by (places to the right, negative to the left); the others close up', example: '{"op":"kitchen.move","id":"kitchen-4","to":1}' },
  { op: 'kitchen.remove', fields: ['id', 'drop_refs'], summary: 'take a cabinet out of its run (it is deleted); the ones to its right close the gap', example: '{"op":"kitchen.remove","id":"kitchen-3"}' },
  { op: 'kitchen.style', fields: ['run', 'floor', ...RUN_STYLE_KEYS], summary: 'the look of every cabinet of a run at once: material (fronts), frame (bodies), handle (bar|knob|none), front_style (flat|framed), worktop (a material, or none), metal (handles), plinth (toe kick height); null removes', example: '{"op":"kitchen.style","run":"kitchen","material":"#e8e4da","handle":"knob","worktop":"oak"}' },
  { op: 'kitchen.layout', fields: ['run', 'floor', 'start', 'snap'], summary: 'put a run\'s cabinets side by side again, in the order they stand, from its left end (after moving one by hand, or after giving loose kitchen_units run: <name> with item.set); start [x, y] moves its left end there, onto a wall\'s inner face when inside or up to 0.3 m in front of one (snap: false keeps it as given)', example: '{"op":"kitchen.layout","run":"kitchen"}' },
];
export const KITCHEN_OPS = KITCHEN_COMMANDS.map((c) => c.op);

export interface KitchenCommand { op: string; [k: string]: unknown }

/** The run named `name` (on `floor` when given). */
function runNamed(doc: HouseDocument, name: unknown, floor?: unknown): KitchenRun | undefined {
  if (typeof name !== 'string' || !name.trim()) return fail('run is the kitchen run\'s name', 'run');
  const all = kitchenRuns(doc.raw()).filter((r) => r.name === name && (floor === undefined || r.floor === String(floor)));
  if (all.length > 1) fail(`there is a run '${name}' on ${all.map((r) => r.floor).join(' and ')}: give floor`, 'floor');
  return all[0];
}
const mustRun = (doc: HouseDocument, name: unknown, floor?: unknown) => runNamed(doc, name, floor) ?? fail(`there is no kitchen run '${String(name)}'${kitchenRuns(doc.raw()).length ? `; runs are ${[...new Set(kitchenRuns(doc.raw()).map((r) => r.name))].join(', ')}` : ''}`, 'run');

/** The run a cabinet (by uid) is in, and the cabinet. */
function runOfUnit(doc: HouseDocument, uid: string): { run: KitchenRun; u: RunUnit } {
  const hit = doc.findItem(uid);
  if (!hit || hit.path[0] !== 'floors' || hit.path[2] !== 'furniture' || hit.item?.type !== 'kitchen_unit') return fail(`'${uid}' is not a kitchen cabinet (kitchen_unit)`, 'id');
  if (typeof hit.item.run !== 'string') return fail(`'${uid}' is in no kitchen run: give it run: <name> with item.set, or kitchen.add a new one`, 'id');
  const run = kitchenRuns(doc.raw()).find((r) => r.fi === hit.path[1] && r.name === hit.item.run)!;
  return { run, u: [...run.floorRow, ...run.wallRow].find((x) => x.i === hit.path[3])! };
}

/** Puts every cabinet of the rows (furniture indexes on floor fi) in its place. */
function apply(doc: HouseDocument, fi: number, start: P2, rot: number, floorRow: number[], wallRow: number[]) {
  const items: any[] = doc.raw().floors[fi].furniture;
  const unitAt = (i: number): RunUnit => { const it = items[i], [w, d, h] = unitSize(it); return { i, uid: '', unit: it.unit ?? 'base_door', w, d, h, at: [0, 0], rot }; };
  for (const p of layRun(start, rot, floorRow.map(unitAt), wallRow.map(unitAt))) {
    const path = ['floors', fi, 'furniture', p.i];
    if (JSON.stringify(items[p.i].at) !== JSON.stringify(p.at)) doc.set([...path, 'at'], p.at);
    if (Number(items[p.i].rot ?? 0) !== rot) { if (rot) doc.set([...path, 'rot'], rot); else doc.remove([...path, 'rot']); }
  }
}
const indexes = (row: RunUnit[]) => row.map((u) => u.i);

/** A start given in a command: [x, y], put on the inner face of the wall it is in or just in front of (#945) unless
 *  snap is false. */
function startOf(doc: HouseDocument, fi: number, c: KitchenCommand, rot: number, len: Len): { start: P2; wall?: string } {
  if (!Array.isArray(c.start) || c.start.length !== 2) fail('start is [x, y] in metres', 'start');
  const start: P2 = [r3(len((c.start as unknown[])[0], 'start', true)), r3(len((c.start as unknown[])[1], 'start', true))];
  if (c.snap === false) return { start };
  let floor: any;
  try { floor = normalize(doc.raw()).floors.find((f) => f.id === String(doc.raw().floors[fi].id)); } catch { return { start }; }
  const walls = (floor?.walls ?? []).flatMap((w: any) => floorWallLines({ walls: [w] }).map((line) => ({ line, src: String(w.src ?? '') })));
  const hit = onWallFace(walls.map((w: { line: WallLine }) => w.line), start, rot);
  return hit ? { start: hit.start, wall: walls[hit.wall]!.src } : { start };
}

function width(v: unknown, len: Len): number {
  const w = len(v, 'w');
  if (!(w >= 0.01 && w <= 1.5)) fail(`w is a cabinet's width, ${WIDTHS} m are the usual ones (0.01 to 1.5)`, 'w');
  return r3(w);
}
function unitName(v: unknown): KitchenUnitName {
  if (!(RUN_UNITS as readonly unknown[]).includes(v)) fail(v === 'worktop' || v === 'plinth' ? `a run makes its own ${v}: add cabinets` : `unit is ${UNITS}, not ${JSON.stringify(v)}`, 'unit');
  return v as KitchenUnitName;
}
/** Where `place` (1-based, clamped) puts a cabinet in a row of `n`. */
const slot = (place: unknown, n: number, field: string): number => {
  if (place === undefined || place === null) return n;
  if (!Number.isInteger(place)) fail(`${field} is a place in the row, 1 = the left end seen from the front`, field);
  return Math.max(0, Math.min(n, (place as number) - 1));
};

/** Writes options (null removes) and checks the cabinet still makes sense. */
function options(doc: HouseDocument, path: (string | number)[], c: KitchenCommand, keys: readonly string[]) {
  for (const k of keys) {
    const v = c[k];
    if (v === undefined) continue;
    if (k === 'name' && v !== null && (typeof v !== 'string' || !v.trim())) fail('name is a non-empty string', 'name');
    if (['material', 'frame', 'worktop', 'metal'].includes(k) && v !== null && (typeof v !== 'string' || !/^(#[0-9a-fA-F]{6}|[A-Za-z][\w-]*)$/.test(v))) fail(`${k} is a material id or "#rrggbb"`, k);
    if (v === null) { if ((doc.get(path) as any)[k] !== undefined) doc.remove([...path, k]); }
    else if (JSON.stringify((doc.get(path) as any)[k]) !== JSON.stringify(v)) doc.set([...path, k], v);
  }
  const why = kitchenUnitProblem(doc.get(path) as Record<string, unknown>);
  if (why) fail(why, why.split(' ')[0]);
}

export function kitchenCommand(doc: HouseDocument, c: KitchenCommand, len: Len): { change: Record<string, unknown>; id?: string } {
  switch (c.op) {
    case 'kitchen.add': {
      const unit = unitName(c.unit);
      const run = runNamed(doc, c.run, c.floor);
      let fi: number, start: P2, rot: number, floorRow: number[], wallRow: number[], wall: string | undefined;
      if (run) {
        if (c.start !== undefined || c.rot !== undefined) fail(`run '${run.name}' is already there: its start and turn are its cabinets' (kitchen.layout; item.set moves them)`, c.start !== undefined ? 'start' : 'rot');
        ({ fi, start, rot } = run);
        floorRow = indexes(run.floorRow); wallRow = indexes(run.wallRow);
      } else {
        if (c.floor === undefined || c.start === undefined) fail(`there is no run '${String(c.run)}' yet: a new one needs floor and start (the back corner at its left end seen from the front) and rot`, c.floor === undefined ? 'floor' : 'start');
        fi = floorIndex(doc.raw(), c.floor);
        rot = c.rot === undefined || c.rot === null ? 0 : Number(c.rot);
        if (!Number.isFinite(rot)) fail('rot is degrees', 'rot');
        ({ start, wall } = startOf(doc, fi, c, rot, len));
        floorRow = []; wallRow = [];
      }
      const size = [...UNIT_SIZES[unit]];
      if (c.w !== undefined && c.w !== null) size[0] = width(c.w, len);
      const items: any[] = doc.raw().floors[fi!].furniture ?? [];
      const first = run ? items[run.floorRow[0]?.i ?? run.wallRow[0]!.i] : undefined;
      const extra: Record<string, unknown> = { unit, run: c.run };
      if (first) for (const k of RUN_STYLE_KEYS) if (first[k] !== undefined && !(k === 'worktop' && first[k] === 'none')) extra[k] = first[k];
      let id = c.id === undefined ? undefined : String(c.id);
      if (id === undefined) {
        const taken = new Set(uids(doc.raw()).values());
        for (let k = 1; ; k++) if (!taken.has(`${c.run}-${k}`)) { id = `${c.run}-${k}`; break; }
      }
      const r = addItem(doc, fi!, { type: 'kitchen_unit', at: start!, rot: rot! || undefined, z: unitZ(unit) || undefined, size: size.map(r3), id, extra });
      const hit = doc.findItem(r.id)!, i = hit.path[3] as number;
      options(doc, hit.path as (string | number)[], c, UNIT_OPTION_KEYS);
      const row = rowOf(unit) === 'floor' ? floorRow! : wallRow!;
      const k = slot(c.index, row.length, 'index');
      row.splice(k, 0, i);
      apply(doc, fi!, start!, rot!, floorRow!, wallRow!);
      return { change: { id: r.id, run: c.run, unit, w: size[0], row: rowOf(unit), index: k + 1, ...(run ? {} : { start: start!, ...(wall ? { on_wall: wall } : {}) }) }, id: r.id };
    }
    case 'kitchen.set': {
      const uid = String(c.id), { run, u } = runOfUnit(doc, uid);
      const path = ['floors', run.fi, 'furniture', u.i], it = doc.get(path) as any;
      const unit = c.unit === undefined ? u.unit : unitName(c.unit);
      const size = unit === u.unit ? [u.w, u.d, u.h] : [...UNIT_SIZES[unit]];
      if (unit !== u.unit && !/corner|panel/.test(unit) && !/corner|panel/.test(u.unit)) size[0] = u.w;
      if (c.w !== undefined && c.w !== null) size[0] = width(c.w, len);
      if (unit !== u.unit) {
        doc.set([...path, 'unit'], unit);
        const z = unitZ(unit);
        if (z) doc.set([...path, 'z'], z); else if (it.z !== undefined) doc.remove([...path, 'z']);
      }
      if (JSON.stringify(it.size) !== JSON.stringify(size.map(r3))) doc.set([...path, 'size'], size.map(r3));
      options(doc, path, c, UNIT_OPTION_KEYS);
      const floorRow = indexes(run.floorRow), wallRow = indexes(run.wallRow);
      if (rowOf(unit) !== rowOf(u.unit)) {   // into the other row, where it stands along the run
        const [from, to] = rowOf(unit) === 'floor' ? [wallRow, floorRow] : [floorRow, wallRow];
        from.splice(from.indexOf(u.i), 1);
        const toUnits = rowOf(unit) === 'floor' ? run.floorRow : run.wallRow;
        const a = (run.rot * Math.PI) / 180, x = (p: P2) => p[0] * Math.cos(a) + p[1] * Math.sin(a);
        const k = toUnits.findIndex((o) => x(o.at) < x(u.at));
        to.splice(k < 0 ? to.length : k, 0, u.i);
      }
      apply(doc, run.fi, run.start, run.rot, floorRow, wallRow);
      return { change: { id: uid, run: run.name, unit, w: r3(size[0]!), ...(unit !== u.unit ? { was: u.unit } : {}) }, id: uid };
    }
    case 'kitchen.move': {
      const uid = String(c.id), { run, u } = runOfUnit(doc, uid);
      const row = indexes(rowOf(u.unit) === 'floor' ? run.floorRow : run.wallRow), now = row.indexOf(u.i);
      if ((c.to === undefined) === (c.by === undefined)) fail('give to (a place in the row, 1 = the left end) or by (places to the right)', 'to');
      if (c.by !== undefined && !Number.isInteger(c.by)) fail('by is a whole number of places, negative to the left', 'by');
      row.splice(now, 1);
      const k = c.to !== undefined ? slot(c.to, row.length, 'to') : Math.max(0, Math.min(row.length, now + (c.by as number)));
      row.splice(k, 0, u.i);
      const rows = rowOf(u.unit) === 'floor' ? [row, indexes(run.wallRow)] : [indexes(run.floorRow), row];
      apply(doc, run.fi, run.start, run.rot, rows[0]!, rows[1]!);
      return { change: { id: uid, run: run.name, from: now + 1, to: k + 1 }, id: uid };
    }
    case 'kitchen.remove': {
      const uid = String(c.id), { run, u } = runOfUnit(doc, uid);
      const left = run.floorRow.length + run.wallRow.length - 1;
      const r = deleteItem(doc, uid, c.drop_refs === true);
      const shift = (row: RunUnit[]) => row.filter((x) => x.i !== u.i).map((x) => (x.i > u.i ? x.i - 1 : x.i));
      if (left) apply(doc, run.fi, run.start, run.rot, shift(run.floorRow), shift(run.wallRow));
      return { change: { ...r, run: run.name, unit: u.unit, left } };
    }
    case 'kitchen.style': {
      const run = mustRun(doc, c.run, c.floor);
      if (!RUN_STYLE_KEYS.some((k) => c[k] !== undefined)) fail(`give at least one of ${RUN_STYLE_KEYS.join(', ')}`, 'material');
      if (c.front_style !== undefined && c.front_style !== null && !(FRONT_STYLES as readonly unknown[]).includes(c.front_style)) fail(`front_style is ${FRONT_STYLES.join(' or ')}`, 'front_style');
      const all = [...run.floorRow, ...run.wallRow];
      for (const u of all) options(doc, ['floors', run.fi, 'furniture', u.i], c, RUN_STYLE_KEYS);
      return { change: { run: run.name, cabinets: all.length, ...Object.fromEntries(RUN_STYLE_KEYS.filter((k) => c[k] !== undefined).map((k) => [k, c[k]])) } };
    }
    case 'kitchen.layout': {
      const run = mustRun(doc, c.run, c.floor);
      const { start, wall } = c.start === undefined || c.start === null ? { start: run.start, wall: undefined } : startOf(doc, run.fi, c, run.rot, len);
      apply(doc, run.fi, start, run.rot, indexes(run.floorRow), indexes(run.wallRow));
      return { change: { run: run.name, cabinets: run.floorRow.length + run.wallRow.length, start, rot: run.rot, ...(wall ? { on_wall: wall } : {}) } };
    }
  }
  return fail(`unknown kitchen command ${c.op}`, 'op');
}
