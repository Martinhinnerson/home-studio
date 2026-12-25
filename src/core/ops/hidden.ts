// Hidden runs as commands (#268): hidden.add, hidden.set and hidden.delete on a floor's `hidden:` list (src/core/hidden.ts,
// docs/format.md "Hidden infrastructure"). A run is named by its id (wire-1, pipe-2 ... when none is given). A wall named
// by its place gets an id first, so the run stays with it. A quantity marked `confirmed` (position, depth, size) changes
// only with {"op":"unlock","quantities":["<run>:<quantity>"]} in the batch; it then loses the mark unless reconfirm.
import type { HouseDocument, Path } from '../document.ts';
import { OpError, floorIndex, type WallT } from '../edit-ops.ts';
import type { Unlock } from '../certainty.ts';
import { HIDDEN_KINDS, HIDDEN_QUANTITIES, HiddenError, parseRun, type HiddenRun } from '../hidden.ts';
import { instanceIds } from '../records.ts';
import { ensureStableId, stableIds } from '../stable-ids.ts';

export interface HiddenDeps {
  len(v: unknown, field: string, signed?: boolean): number;
  wall(v: unknown, field?: string): WallT;
  unlocks: Unlock[];
}
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const ID = /^[A-Za-z][\w-]{0,40}$/;
const KEYS = ['id', 'kind', 'path', 'in_wall', 'z', 'size', 'confirmed', 'guessed', 'note'] as const;
const WALL_KEYS = ['wall', 'along', 'points', 'depth', 'side'] as const;

interface At { fi: number; i: number; entry: Record<string, any> }
function all(raw: any): At[] {
  return (raw.floors ?? []).flatMap((f: any, fi: number) => (Array.isArray(f?.hidden) ? f.hidden : []).map((entry: any, i: number) => ({ fi, i, entry })));
}
function find(raw: any, id: unknown): At {
  const hit = typeof id === 'string' ? all(raw).find((h) => h.entry?.id === id) : undefined;
  if (hit) return hit;
  const ids = all(raw).map((h) => h.entry?.id);
  throw new OpError(`there is no hidden run '${String(id)}'; runs are ${ids.slice(0, 12).join(', ') || '(none)'}${ids.length > 12 ? ', ...' : ''}`, 'id');
}
function freeId(raw: any, kind: string): string {
  const used = new Set<string>([...instanceIds(raw), ...stableIds(raw).keys()]);
  for (let n = 1; ; n++) if (!used.has(`${kind}-${n}`)) return `${kind}-${n}`;
}

/** Reads the lengths of the fields given (text like "90 cm" too); a null stays, to remove the key. */
function read(c: Record<string, unknown>, d: HiddenDeps): Record<string, any> {
  const f: Record<string, any> = {};
  for (const k of KEYS) if (c[k] !== undefined) f[k] = c[k];
  const num = (v: unknown, field: string, signed = false) => r3(d.len(v, field, signed));
  const pairs = (v: unknown, field: string) => {
    if (!Array.isArray(v) || !v.every((p) => Array.isArray(p) && p.length === 2)) throw new OpError(`${field} is a list of pairs of numbers`, field);
    return (v as unknown[][]).map((p) => [num(p[0], field, true), num(p[1], field, true)]);
  };
  const span = (v: unknown, field: string) => (Array.isArray(v) ? v.map((x) => num(x, field, true)) : num(v, field, true));
  if (f.kind != null && !(HIDDEN_KINDS as readonly unknown[]).includes(f.kind)) throw new OpError(`kind is one of ${HIDDEN_KINDS.join(', ')}`, 'kind');
  if (f.path != null) f.path = pairs(f.path, 'path');
  if (f.z != null) f.z = span(f.z, 'z');
  if (f.size != null) f.size = num(f.size, 'size');
  if (f.in_wall != null) {
    if (!isObj(f.in_wall)) throw new OpError('in_wall is {wall, along or points, depth?, side?}', 'in_wall');
    const w: Record<string, any> = { ...f.in_wall };
    for (const k of Object.keys(w)) if (!(WALL_KEYS as readonly string[]).includes(k)) throw new OpError(`in_wall has no field '${k}'; fields: ${WALL_KEYS.join(', ')}`, 'in_wall');
    if (w.along != null) w.along = span(w.along, 'in_wall.along');
    if (w.points != null) w.points = pairs(w.points, 'in_wall.points');
    if (w.depth != null) w.depth = num(w.depth, 'in_wall.depth');
    f.in_wall = w;
  }
  return f;
}

/** The wall a command names, as its floor and durable id (a wall without one gets it). */
function wallId(doc: HouseDocument, d: HiddenDeps, ref: unknown): { fi: number; id: string } {
  const t = d.wall(ref, 'in_wall.wall');
  const id = ensureStableId(doc, 'wall', ['floors', t.fi, 'walls', t.wi], true);
  if (!id) throw new OpError('this wall cannot be given an id', 'in_wall.wall');
  return { fi: t.fi, id };
}

function checked(entry: Record<string, unknown>): HiddenRun {
  try { return parseRun(entry, `hidden run ${entry.id}`); } catch (e) { if (e instanceof HiddenError) throw new OpError(e.message, 'id'); throw e; }
}

/** What each quantity measures, to see whether a confirmed one changed. */
const measured = (r: HiddenRun): Record<(typeof HIDDEN_QUANTITIES)[number], string> => ({
  position: JSON.stringify([r.path ?? null, r.z ?? null, r.in_wall?.wall ?? null, r.in_wall?.points ?? r.in_wall?.along ?? null]),
  depth: JSON.stringify([r.in_wall?.depth ?? null, r.in_wall?.side ?? null]),
  size: JSON.stringify(r.size ?? null),
});

/** Refuses a change of a confirmed quantity without its unlock; gives the confirmed list to keep. */
function guard(before: HiddenRun, after: HiddenRun, unlocks: Unlock[]): string[] {
  const was = measured(before), now = measured(after);
  let keep = [...(after.confirmed ?? [])];
  const refused: string[] = [];
  for (const q of before.confirmed ?? []) {
    const k = q as (typeof HIDDEN_QUANTITIES)[number];
    const changed = was[k] !== now[k], unmarked = !keep.includes(q);
    if (!changed && !unmarked) continue;
    const u = unlocks.find((x) => x.id === before.id && (x.quantity === q || x.quantity === 'all'));
    if (!u) refused.push(q);
    else if (changed && !u.reconfirm) keep = keep.filter((x) => x !== q);
  }
  if (refused.length) {
    const ids = refused.map((q) => `${before.id}:${q}`);
    throw new OpError(`Hidden run ${before.id} ${refused[0]} is confirmed; unlock to change. Confirmed measurements would change: ${ids.join('; ')}. ` +
      `A person measured these: change them only when the owner says so, by adding {"op":"unlock","quantities":${JSON.stringify(ids)}} to the batch (CLI: edit --unlock ${ids.join(',')}).`, 'id');
  }
  return keep;
}

const order = (e: Record<string, any>) => {
  const o: Record<string, any> = {};
  for (const k of KEYS) if (e[k] !== undefined && e[k] !== null) o[k] = e[k];
  return { ...o, ...Object.fromEntries(Object.entries(e).filter(([k, v]) => !(k in o) && v !== null)) };
};
const clean = (o: Record<string, any>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined));

export type HiddenCommand = { op: string; [k: string]: unknown };

export function hiddenCommand(doc: HouseDocument, c: HiddenCommand, d: HiddenDeps): { change: Record<string, unknown> } {
  const raw = doc.raw();
  if (c.op === 'hidden.delete') {
    const at = find(raw, c.id);
    const list = raw.floors[at.fi].hidden;
    doc.remove((list.length > 1 ? ['floors', at.fi, 'hidden', at.i] : ['floors', at.fi, 'hidden']) as Path);
    return { change: { id: String(c.id), removed: true } };
  }
  const f = read(c, d);
  if (c.op === 'hidden.add') {
    if (f.kind == null) throw new OpError(`kind is one of ${HIDDEN_KINDS.join(', ')}`, 'kind');
    let fi = c.floor === undefined ? null : floorIndex(raw, String(c.floor));
    if (isObj(f.in_wall)) {
      const w = wallId(doc, d, f.in_wall.wall);
      if (fi !== null && fi !== w.fi) throw new OpError('that wall is on another floor', 'floor');
      fi = w.fi;
      f.in_wall = clean({ ...f.in_wall, wall: w.id });
    }
    if (fi === null) throw new OpError('floor names the floor of a run that is in no wall', 'floor');
    const id = (f.id as string | undefined) ?? freeId(doc.raw(), f.kind);
    if (!ID.test(id)) throw new OpError('id is a letter, then letters, digits, - or _', 'id');
    if (instanceIds(doc.raw()).has(id) || stableIds(doc.raw()).has(id)) throw new OpError(`there is already something with the id '${id}'`, 'id');
    const entry = order({ ...f, id });
    checked(entry);
    const list = doc.raw().floors[fi].hidden;
    doc.insert(['floors', fi, 'hidden'], Array.isArray(list) ? list.length : 0, entry);
    return { change: { id, kind: f.kind, floor: String(doc.raw().floors[fi].id) } };
  }
  const at = find(raw, c.id);
  const fields = Object.keys(f).filter((k) => k !== 'id');
  if (!fields.length) throw new OpError(`give a field to set: ${KEYS.filter((k) => k !== 'id').join(', ')}`, 'id');
  if (f.kind === null) throw new OpError('a run keeps its kind', 'kind');
  const before = checked(at.entry);
  const next: Record<string, any> = { ...at.entry };
  for (const k of fields) {
    if (k === 'in_wall' && isObj(f.in_wall)) {
      const merged: Record<string, any> = { ...(at.entry.in_wall ?? {}), ...f.in_wall };
      if (f.in_wall.points != null) delete merged.along;           // the points say the span
      else if (f.in_wall.along != null) delete merged.points;
      if (f.in_wall.wall !== undefined) {
        const w = wallId(doc, d, f.in_wall.wall);
        if (w.fi !== at.fi) throw new OpError('a run stays on its floor: delete it and add it there', 'in_wall.wall');
        merged.wall = w.id;
      }
      next.in_wall = clean(merged);
    } else if (f[k] === null) delete next[k];
    else next[k] = f[k];
  }
  // new points say the height span too, unless it was given with them
  if (isObj(f.in_wall) && f.in_wall.points != null && f.z === undefined) delete next.z;
  // a mark given for a quantity takes the other mark off it
  for (const [mine, other] of [['confirmed', 'guessed'], ['guessed', 'confirmed']] as const) {
    if (!f[mine] || f[other] !== undefined || !next[other]) continue;
    const list = (v: unknown): string[] => (v === 'all' ? [...HIDDEN_QUANTITIES] : [v].flat() as string[]);
    const taken = list(f[mine]), left = list(next[other]).filter((q) => !taken.includes(q));
    if (left.length) next[other] = left; else delete next[other];
  }
  const after = checked(next);
  const keep = guard(before, after, d.unlocks);
  if (keep.length !== (after.confirmed?.length ?? 0)) { if (keep.length) next.confirmed = keep; else delete next.confirmed; }
  const path = ['floors', at.fi, 'hidden', at.i];
  const now = doc.raw().floors[at.fi].hidden[at.i];
  for (const k of new Set([...Object.keys(now), ...Object.keys(next)])) {
    if (k === 'in_wall' && isObj(now.in_wall) && isObj(next.in_wall)) {
      // key by key, so comments inside stay
      for (const q of new Set([...Object.keys(now.in_wall), ...Object.keys(next.in_wall)])) {
        if (next.in_wall[q] === undefined) doc.remove([...path, k, q]);
        else if (JSON.stringify(now.in_wall[q]) !== JSON.stringify(next.in_wall[q])) doc.set([...path, k, q], next.in_wall[q]);
      }
    } else if (next[k] === undefined) doc.remove([...path, k]);
    else if (JSON.stringify(now[k]) !== JSON.stringify(next[k])) doc.set([...path, k], next[k]);
  }
  return { change: { id: before.id, fields } };
}

const S = (op: string, fields: string[], summary: string, example: string) => ({ op, fields, summary, example });
export const HIDDEN_COMMANDS = [
  S('hidden.add', ['floor', 'id', 'kind', 'path', 'in_wall', 'z', 'size', 'confirmed', 'guessed', 'note'], 'add a hidden run (wire, pipe, heating, drain, stud, insulation): in_wall {wall, along or points [[along, height], ...], depth, side left|right} or floor + path [[x, y], ...]; z metres above the floor; confirmed/guessed list position, depth, size (or "all")', '{"op":"hidden.add","kind":"wire","in_wall":{"wall":"ground.walls[0]","points":[[0.6,0],[0.6,1.1]],"depth":0.04,"side":"left"},"guessed":"all"}'),
  S('hidden.set', ['id', 'kind', 'path', 'in_wall', 'z', 'size', 'confirmed', 'guessed', 'note'], 'change a hidden run; in_wall keys given are changed, null removes a key; a confirmed quantity needs unlock ("<id>:position")', '{"op":"hidden.set","id":"wire-1","in_wall":{"depth":0.05}}'),
  S('hidden.delete', ['id'], 'delete a hidden run', '{"op":"hidden.delete","id":"wire-1"}'),
];
