// Electrical points and circuits as commands (#432): electrical.add/set/delete on a wall's `electrical:` list and
// circuit.add/set/delete/assign/link/unlink on the top-level `circuits:` (src/core/electrical.ts, docs/format.md "Electrical").
// A point is named by its id (one is made when none is given: sw-1, outlet-2 ...) or its place "ground.walls[3].electrical[0]".
// Deleting a point, or renaming it, also fixes the circuits that list it.
import type { HouseDocument } from '../document.ts';
import type { House } from '../spec.ts';
import { OpError, parseWallRef, wallSrc, type WallT } from '../edit-ops.ts';
import { POINT_TYPES, findLamp } from '../electrical.ts';
import { isEntityId } from '../../ha/match.ts';

type Len = (v: unknown, field: string, signed?: boolean) => number;
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const house = (doc: HouseDocument): House => { try { return doc.house(); } catch (e) { throw new OpError((e as Error).message); } };
const ID = /^[A-Za-z][\w-]{0,40}$/;
const CID = /^[A-Za-z0-9][\w-]{0,40}$/;
const POINT_KEYS = ['type', 'offset', 'height', 'side', 'gang', 'dimmer', 'usb', 'outdoor', 'id', 'name'] as const;
const CIRCUIT_KEYS = ['name', 'fuse', 'rcd', 'phase'] as const;
const PREFIX: Record<string, string> = { switch: 'sw', outlet: 'o', sensor: 'pir', data: 'net', tv: 'tv', thermostat: 'th' };

interface PointAt { t: WallT; k: number; entry: Record<string, any> }

/** Every point of the raw house: its wall, index and entry. */
function allRaw(raw: any): PointAt[] {
  const out: PointAt[] = [];
  (raw.floors ?? []).forEach((f: any, fi: number) => (f?.walls ?? []).forEach((w: any, wi: number) => {
    if (isObj(w) && Array.isArray(w.electrical)) w.electrical.forEach((entry: any, k: number) => { if (isObj(entry)) out.push({ t: { fi, wi }, k, entry }); });
  }));
  return out;
}
const placeOf = (raw: any, p: PointAt) => `${wallSrc(raw, p.t)}.electrical[${p.k}]`;
const idOf = (raw: any, p: PointAt) => (typeof p.entry.id === 'string' ? p.entry.id : placeOf(raw, p));

function findPoint(raw: any, ref: unknown, field = 'id'): PointAt {
  if (typeof ref !== 'string' || !ref) throw new OpError(`${field} is a point's id or its place ("ground.walls[3].electrical[0]")`, field);
  const all = allRaw(raw);
  const byId = all.find((p) => p.entry.id === ref);
  if (byId) return byId;
  const m = /^(.+)\.electrical\[(\d+)\]$/.exec(ref);
  if (m) {
    const t = parseWallRef(raw, m[1], field), hit = all.find((p) => p.t.fi === t.fi && p.t.wi === t.wi && p.k === Number(m[2]));
    if (hit) return hit;
  }
  throw new OpError(`there is no electrical point '${ref}'; points are ${all.slice(0, 12).map((p) => idOf(raw, p)).join(', ') || '(none)'}${all.length > 12 ? ', ...' : ''}`, field);
}

const circuitIndex = (raw: any, id: unknown, field = 'circuit'): number => {
  const list: any[] = Array.isArray(raw.circuits) ? raw.circuits : [];
  const i = list.findIndex((c) => isObj(c) && String(c.id) === String(id));
  if (i < 0) throw new OpError(`there is no circuit '${id}'${list.length ? `; circuits are ${list.map((c) => c?.id).join(', ')}` : ' (circuit.add makes one)'}`, field);
  return i;
};
const strList = (v: unknown, field: string): string[] => {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || !v.every((s) => typeof s === 'string' && s)) throw new OpError(`${field} is a list of ids`, field);
  return [...new Set(v as string[])];
};
const listOf = (c: any, key: string): string[] => (Array.isArray(c[key]) ? c[key].map(String) : []);
const setList = (doc: HouseDocument, i: number, c: any, key: string, v: string[]) => {
  if (v.length) doc.set(['circuits', i, key], v); else if (c[key] !== undefined) doc.remove(['circuits', i, key]);
};

/** Takes `id` out of every circuit's points and switches; `to` renames it instead. */
function scrub(doc: HouseDocument, id: string, to?: string): string[] {
  const touched: string[] = [];
  (doc.raw().circuits ?? []).forEach((c: any, i: number) => {
    if (!isObj(c)) return;
    const pts = listOf(c, 'points');
    if (pts.includes(id)) { setList(doc, i, c, 'points', to ? pts.map((p) => (p === id ? to : p)) : pts.filter((p) => p !== id)); touched.push(String(c.id)); }
    if (isObj(c.switches) && id in c.switches) {
      const sw: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(c.switches)) if (k !== id) sw[k] = v; else if (to) sw[to] = v;
      if (Object.keys(sw).length) doc.set(['circuits', i, 'switches'], sw); else doc.remove(['circuits', i, 'switches']);
      if (!touched.includes(String(c.id))) touched.push(String(c.id));
    }
  });
  return touched;
}

/** Puts point `id` on circuit `cid` alone (off every other circuit's points); null cid takes it off all. */
function putOn(doc: HouseDocument, id: string, cid: string | null) {
  const raw = doc.raw();
  (raw.circuits ?? []).forEach((c: any, i: number) => {
    if (!isObj(c)) return;
    const pts = listOf(c, 'points'), here = String(c.id) === cid;
    if (here && !pts.includes(id)) setList(doc, i, c, 'points', [...pts, id]);
    else if (!here && pts.includes(id)) setList(doc, i, c, 'points', pts.filter((p) => p !== id));
  });
}
const circuitOfPoint = (raw: any, id: string): string | null => {
  const c = (raw.circuits ?? []).find((c: any) => isObj(c) && (listOf(c, 'points').includes(id) || (isObj(c.switches) && id in c.switches)));
  return c ? String(c.id) : null;
};

function freeId(raw: any, type: string): string {
  const used = new Set(allRaw(raw).map((p) => p.entry.id));
  for (let n = 1; ; n++) if (!used.has(`${PREFIX[type]}-${n}`)) return `${PREFIX[type]}-${n}`;
}

/** Checks the fields a point takes and reads lengths; returns what to write (null = remove). */
function pointFields(c: Record<string, unknown>, len: Len): Record<string, unknown> {
  const f: Record<string, unknown> = {};
  for (const k of POINT_KEYS) if (c[k] !== undefined) f[k] = c[k];
  if (f.type != null && !POINT_TYPES.includes(f.type as any)) throw new OpError(`type is one of ${POINT_TYPES.join(', ')}`, 'type');
  if (f.id != null && (typeof f.id !== 'string' || !ID.test(f.id))) throw new OpError('id is a letter, then letters, digits, - or _', 'id');
  for (const k of ['offset', 'height']) if (f[k] != null) f[k] = r3(len(f[k], k));
  if (f.gang != null && f.gang !== 1 && f.gang !== 2) throw new OpError('gang is 1 or 2', 'gang');
  for (const k of ['dimmer', 'usb', 'outdoor']) if (f[k] != null && typeof f[k] !== 'boolean') throw new OpError(`${k} is true or false`, k);
  if (f.side != null && !['left', 'right', 'n', 's', 'e', 'w'].includes(f.side as string)) throw new OpError('side is left, right, n, s, e or w', 'side');
  if (f.name != null && (typeof f.name !== 'string' || !f.name.trim())) throw new OpError('name must be a non-empty string', 'name');
  return f;
}

const wallPathOf = (t: WallT) => ['floors', t.fi, 'walls', t.wi];
/** The wall as a mapping (a short-form wall `[x0, y0, x1, y1]` becomes {from, to}). */
function wallMap(doc: HouseDocument, t: WallT) {
  const w = doc.raw().floors[t.fi].walls[t.wi];
  if (Array.isArray(w)) doc.set(wallPathOf(t) as any, { from: [+w[0], +w[1]], to: [+w[2], +w[3]] });
}
function insertPoint(doc: HouseDocument, t: WallT, entry: Record<string, unknown>) {
  wallMap(doc, t);
  const list = doc.raw().floors[t.fi].walls[t.wi].electrical;
  const k = Array.isArray(list) ? list.length : 0;
  doc.insert([...wallPathOf(t), 'electrical'] as any, k, entry);
  return k;
}
function removePoint(doc: HouseDocument, p: PointAt) {
  const list = doc.raw().floors[p.t.fi].walls[p.t.wi].electrical;
  if (list.length > 1) doc.remove([...wallPathOf(p.t), 'electrical', p.k] as any); else doc.remove([...wallPathOf(p.t), 'electrical'] as any);
}
const order = (e: Record<string, unknown>) => {
  const o: Record<string, unknown> = {};
  for (const k of ['id', 'type', 'offset', 'height', 'side', 'gang', 'dimmer', 'usb', 'outdoor', 'name']) if (e[k] !== undefined) o[k] = e[k];
  return { ...o, ...Object.fromEntries(Object.entries(e).filter(([k]) => !(k in o))) };   // a binding (entity) stays
};

export type ElectricalCommand = { op: string; [k: string]: unknown };

export function electricalCommand(doc: HouseDocument, c: ElectricalCommand, len: Len, wall: (v: unknown, field?: string) => WallT): { change: Record<string, unknown> } {
  const raw = doc.raw();
  const circuitRef = c.circuit === undefined || c.circuit === null ? undefined : String(c.circuit);
  if (c.op === 'electrical.add') {
    const f = pointFields(c, len);
    if (f.type == null) throw new OpError(`type is one of ${POINT_TYPES.join(', ')}`, 'type');
    if (f.offset == null) throw new OpError('offset is metres along the wall from its start', 'offset');
    const t = wall(c.wall);
    const id = (f.id as string | undefined) ?? freeId(raw, f.type as string);
    if (allRaw(raw).some((p) => p.entry.id === id)) throw new OpError(`there is already a point '${id}'`, 'id');
    if (circuitRef) circuitIndex(raw, circuitRef);
    if (c.entity != null && !isEntityId(c.entity)) throw new OpError('entity is a Home Assistant entity id like switch.hall', 'entity');
    const k = insertPoint(doc, t, order({ ...f, id, ...(c.entity != null ? { entity: c.entity } : {}) }));
    house(doc);
    if (circuitRef) putOn(doc, id, circuitRef);
    return { change: { id, place: `${wallSrc(raw, t)}.electrical[${k}]`, type: f.type, offset: f.offset, ...(circuitRef ? { circuit: circuitRef } : {}) } };
  }
  if (c.op === 'electrical.set' || c.op === 'electrical.delete') {
    const p = findPoint(raw, c.id ?? c.place, c.id === undefined && c.place !== undefined ? 'place' : 'id');
    const id = idOf(raw, p);
    if (c.op === 'electrical.delete') {
      removePoint(doc, p);
      const from = scrub(doc, id);
      house(doc);
      return { change: { id, removed: true, ...(from.length ? { removed_from: from } : {}) } };
    }
    const f = pointFields(c, len);
    if (f.type === null || f.offset === null) throw new OpError('a point keeps its type and offset', f.type === null ? 'type' : 'offset');
    const moveTo = c.wall === undefined ? null : wall(c.wall);
    const fields = [...Object.keys(f), ...(moveTo ? ['wall'] : []), ...(circuitRef !== undefined || c.circuit === null ? ['circuit'] : [])];
    if (!fields.length) throw new OpError(`give a field to set: wall, circuit, ${POINT_KEYS.join(', ')}`, 'id');
    if (typeof f.id === 'string' && f.id !== id && allRaw(raw).some((q) => q.entry.id === f.id)) throw new OpError(`there is already a point '${f.id}'`, 'id');
    if (circuitRef) circuitIndex(raw, circuitRef);
    const entry = { ...p.entry };
    for (const [k, v] of Object.entries(f)) { if (v === null) delete entry[k]; else entry[k] = v; }
    if (typeof f.id === 'string' && f.id !== id) scrub(doc, id, f.id);
    if (moveTo && (moveTo.fi !== p.t.fi || moveTo.wi !== p.t.wi)) {
      // a point named only by its place gets an id: the place changes, and circuits must follow
      if (typeof entry.id !== 'string') { entry.id = freeId(raw, String(entry.type)); scrub(doc, id, entry.id as string); }
      removePoint(doc, p);
      insertPoint(doc, moveTo, order(entry));
    } else {
      for (const [k, v] of Object.entries(f)) {
        const path = [...wallPathOf(p.t), 'electrical', p.k, k] as any;
        if (v === null) { if (p.entry[k] !== undefined) doc.remove(path); } else doc.set(path, v);
      }
    }
    house(doc);
    const now = typeof entry.id === 'string' ? entry.id : id;
    if (c.circuit === null) putOn(doc, now, null); else if (circuitRef) putOn(doc, now, circuitRef);
    return { change: { id: now, fields, ...(moveTo ? { wall: wallSrc(raw, moveTo) } : {}) } };
  }

  // ---- circuits ----
  if (c.op === 'circuit.add') {
    const id = typeof c.id === 'string' ? c.id : '';
    if (!CID.test(id)) throw new OpError('id is the circuit\'s name: letters, digits, - and _ (W1)', 'id');
    if ((raw.circuits ?? []).some((x: any) => String(x?.id) === id)) throw new OpError(`there is already a circuit '${id}'`, 'id');
    const e: Record<string, unknown> = { id };
    circuitFields(c, e);
    if (e.fuse === undefined) throw new OpError('fuse is the fuse size in amperes (10, 16)', 'fuse');
    doc.insert(['circuits'], Array.isArray(raw.circuits) ? raw.circuits.length : 0, e);
    house(doc);
    return { change: { id, ...e } };
  }
  if (c.op === 'circuit.link' || c.op === 'circuit.unlink') return linkCommand(doc, c);
  const ci = circuitIndex(raw, c.id ?? c.circuit);
  const cur = raw.circuits[ci], cid = String(cur.id);
  if (c.op === 'circuit.delete') {
    const n = listOf(cur, 'points').length;
    if (raw.circuits.length > 1) doc.remove(['circuits', ci]); else doc.remove(['circuits']);
    house(doc);
    return { change: { id: cid, removed: true, ...(n ? { freed_points: n } : {}) } };
  }
  if (c.op === 'circuit.set') {
    const e: Record<string, unknown> = {};
    circuitFields(c, e);
    if (typeof c.new_id === 'string') {
      if (!CID.test(c.new_id)) throw new OpError('new_id: letters, digits, - and _', 'new_id');
      if (c.new_id !== cid && raw.circuits.some((x: any) => String(x?.id) === c.new_id)) throw new OpError(`there is already a circuit '${c.new_id}'`, 'new_id');
      e.id = c.new_id;
    }
    if (!Object.keys(e).length) throw new OpError(`give a field to set: ${CIRCUIT_KEYS.join(', ')}, new_id`, 'id');
    if (e.fuse === null) throw new OpError('a circuit keeps its fuse', 'fuse');
    for (const [k, v] of Object.entries(e)) {
      if (v === null) { if (cur[k] !== undefined) doc.remove(['circuits', ci, k]); } else doc.set(['circuits', ci, k], v);
    }
    house(doc);
    return { change: { id: String(e.id ?? cid), fields: Object.keys(e) } };
  }
  const h = house(doc);
  const lampRefs = (v: unknown, field: string) => strList(v, field).map((ref) => {
    if (!findLamp(h, ref)) throw new OpError(`there is no lamp '${ref}' (a lamp's uid, name or entity)`, field);
    return ref;
  });
  const pointIds = (v: unknown, field: string) => strList(v, field).map((ref) => idOf(raw, findPoint(raw, ref, field)));
  if (c.op === 'circuit.assign') {
    const pts = pointIds(c.points, 'points'), lamps = lampRefs(c.lamps, 'lamps');
    if (!pts.length && !lamps.length) throw new OpError('give points and/or lamps to put on the circuit', 'points');
    for (const id of pts) putOn(doc, id, cid);
    if (lamps.length) {   // a lamp is on one circuit: it leaves the others
      (doc.raw().circuits as any[]).forEach((x, i) => {
        const have = listOf(x, 'lamps'), here = String(x.id) === cid;
        const next = here ? [...have, ...lamps.filter((l) => !have.includes(l))] : have.filter((l) => !lamps.includes(l));
        if (next.length !== have.length) setList(doc, i, x, 'lamps', next);
      });
    }
    house(doc);
    return { change: { circuit: cid, ...(pts.length ? { points: pts } : {}), ...(lamps.length ? { lamps } : {}) } };
  }
  throw new OpError(`unknown electrical op ${c.op}`);
}

function circuitFields(c: Record<string, unknown>, e: Record<string, unknown>) {
  if (c.name !== undefined) { if (c.name !== null && (typeof c.name !== 'string' || !c.name.trim())) throw new OpError('name must be a non-empty string', 'name'); e.name = c.name; }
  if (c.fuse !== undefined) { if (c.fuse !== null && !(typeof c.fuse === 'number' && c.fuse > 0)) throw new OpError('fuse is amperes, above 0', 'fuse'); e.fuse = c.fuse; }
  if (c.rcd !== undefined) { if (c.rcd !== null && typeof c.rcd !== 'boolean') throw new OpError('rcd is true or false', 'rcd'); e.rcd = c.rcd; }
  if (c.phase !== undefined) { if (c.phase !== null && typeof c.phase !== 'string') throw new OpError('phase is L1, L2 or L3', 'phase'); e.phase = c.phase; }
}

/** circuit.link / circuit.unlink: which lamps a switch works (kept under the circuit the switch is on). */
export function linkCommand(doc: HouseDocument, c: ElectricalCommand): { change: Record<string, unknown> } {
  const raw = doc.raw(), h = house(doc);
  const p = findPoint(raw, c.switch, 'switch'), sw = idOf(raw, p);
  if (p.entry.type !== 'switch') throw new OpError(`${sw} is a ${p.entry.type}, not a switch`, 'switch');
  const lamps = strList(c.lamps, 'lamps');
  for (const ref of lamps) if (!findLamp(h, ref)) throw new OpError(`there is no lamp '${ref}' (a lamp's uid, name or entity)`, 'lamps');
  const link = c.op === 'circuit.link';
  if (link && !lamps.length) throw new OpError('give the lamps the switch works', 'lamps');
  const cid = circuitOfPoint(raw, sw) ?? (c.circuit != null ? String(c.circuit) : null);
  if (!cid) throw new OpError(`${sw} is on no circuit: circuit.assign it first, or give circuit`, 'circuit');
  const ci = circuitIndex(raw, cid), cur = raw.circuits[ci];
  const sws: Record<string, string[]> = isObj(cur.switches) ? Object.fromEntries(Object.entries(cur.switches).map(([k, v]) => [k, (v as any[]).map(String)])) : {};
  const have = sws[sw] ?? [];
  const next = link ? [...have, ...lamps.filter((l) => !have.includes(l))] : lamps.length ? have.filter((l) => !lamps.includes(l)) : [];
  if (next.length) sws[sw] = next; else delete sws[sw];
  if (Object.keys(sws).length) doc.set(['circuits', ci, 'switches'], sws); else if (cur.switches !== undefined) doc.remove(['circuits', ci, 'switches']);
  house(doc);
  return { change: { switch: sw, circuit: cid, lamps: next } };
}

const S = (op: string, fields: string[], summary: string, example: string) => ({ op, fields, summary, example });
export const ELECTRICAL_OPS = ['electrical.add', 'electrical.set', 'electrical.delete', 'circuit.add', 'circuit.set', 'circuit.delete', 'circuit.assign', 'circuit.link', 'circuit.unlink'];
export const ELECTRICAL_COMMANDS: { op: string; fields: string[]; summary: string; example: string }[] = [
  S('electrical.add', ['wall', 'type', 'offset', 'height', 'side', 'gang', 'dimmer', 'usb', 'outdoor', 'id', 'name', 'circuit', 'entity'], 'add a switch/outlet/sensor/data/tv/thermostat point on a wall, offset m from its start; entity: its HA binding', '{"op":"electrical.add","wall":"ground.walls[0]","type":"outlet","offset":2.5,"circuit":"W1"}'),
  S('electrical.set', ['id', 'place', 'wall', 'type', 'offset', 'height', 'side', 'gang', 'dimmer', 'usb', 'outdoor', 'name', 'circuit'], 'change or move a point (id or place; wall moves it; circuit null unassigns)', '{"op":"electrical.set","id":"o-1","offset":3}'),
  S('electrical.delete', ['id', 'place'], 'delete a point, also from circuits', '{"op":"electrical.delete","id":"o-1"}'),
  S('circuit.add', ['id', 'name', 'fuse', 'rcd', 'phase'], 'add a circuit with its fuse (A)', '{"op":"circuit.add","id":"W1","name":"Living","fuse":10,"rcd":true}'),
  S('circuit.set', ['id', 'new_id', 'name', 'fuse', 'rcd', 'phase'], 'change a circuit', '{"op":"circuit.set","id":"W1","fuse":16}'),
  S('circuit.delete', ['id'], 'delete a circuit (its points become unassigned)', '{"op":"circuit.delete","id":"W1"}'),
  S('circuit.assign', ['circuit', 'points', 'lamps'], 'put points and lamps on a circuit (off any other)', '{"op":"circuit.assign","circuit":"W1","points":["o-1"],"lamps":["hall"]}'),
  S('circuit.link', ['switch', 'lamps', 'circuit'], 'a switch works lamps', '{"op":"circuit.link","switch":"sw-1","lamps":["hall"]}'),
  S('circuit.unlink', ['switch', 'lamps', 'circuit'], 'unlink a switch from lamps (all if none given)', '{"op":"circuit.unlink","switch":"sw-1"}'),
];
