// A reference describes a target in a source snapshot. The caller supplies the
// revision of those exact bytes. Array positions and derived uids can be reused.
import type { HouseDocument, Path } from './document.ts';
import { HouseError, LISTS, uidKey, uids } from './normalize.ts';
import { findStable, resolvePositional, StableRefError } from './stable-ids.ts';

// A wall, opening or room with a durable `id:` (D5, src/core/stable-ids.ts) carries it: the id wins
// over the position and needs no revision. A positional ref may carry `fp`, its target's fingerprint,
// so a later revision resolves it to the same target or reports it gone or ambiguous.
export type EditorRef =
  | { kind: 'item'; id: string; revision?: string }
  | { kind: 'room'; floor: string; key: string; id?: string }
  | { kind: 'wall'; floor: string; index: number; revision: string; id?: string; fp?: string }
  | { kind: 'opening'; floor: string; wall: number; index: number; revision: string; id?: string; fp?: string };

export interface EditorTarget { ref: EditorRef; path: Path }

export function editorTargets(doc: Pick<HouseDocument, 'raw'>, revision: string): EditorTarget[] {
  if (!revision) throw new HouseError('missing source revision');
  const raw = doc.raw();
  const ids = uids(raw);
  const out: EditorTarget[] = [];
  function items(owner: any, section: string, list: string, prefix: Path) {
    for (const [i, item] of (owner?.[list] ?? []).entries()) {
      const id = ids.get(uidKey(section, list, i));
      if (!id) throw new HouseError(`missing id for ${section}.${list}[${i}]`);
      const explicit = item.id != null && item.id !== '';
      const ref: EditorRef = explicit ? { kind: 'item', id } : { kind: 'item', id, revision };
      out.push({ ref, path: [...prefix, list, i] });
    }
  }
  for (const [i, f] of (raw.floors ?? []).entries()) {
    const floor = String(f.id);
    const prefix = ['floors', i];
    for (const list of LISTS) items(f, floor, list, prefix);
    const own = (v: any) => (v && typeof v === 'object' && !Array.isArray(v) && typeof v.id === 'string' && v.id ? { id: v.id as string } : {});
    for (const [j, room] of (f.rooms ?? []).entries()) {
      out.push({ ref: { kind: 'room', floor, key: String(room.key), ...own(room) }, path: [...prefix, 'rooms', j] });
    }
    for (const [wall, w] of (f.walls ?? []).entries()) {
      const path = [...prefix, 'walls', wall];
      out.push({ ref: { kind: 'wall', floor, index: wall, revision, ...own(w) }, path });
      for (const [index, o] of (Array.isArray(w) ? [] : w.openings ?? []).entries()) {
        out.push({ ref: { kind: 'opening', floor, wall, index, revision, ...own(o) }, path: [...path, 'openings', index] });
      }
    }
  }
  items(raw.site, 'site', 'outdoor', ['site']);
  return out;
}

export function resolveRef(doc: Pick<HouseDocument, 'raw'>, ref: EditorRef, revision: string): Path {
  if (ref.kind !== 'item' && ref.id) {             // durable: the id, wherever it is now (D5)
    let hit;
    try { hit = findStable(doc.raw(), ref.id, ref.kind); } catch (e) { throw new HouseError(`ambiguous reference target: ${(e as Error).message}`); }
    if (!hit) throw new HouseError(`missing reference target: no ${ref.kind} has id '${ref.id}'`);
    return hit.path;
  }
  if ((ref.kind === 'wall' || ref.kind === 'opening') && ref.fp && ref.revision !== revision) {
    try { return resolvePositional(doc.raw(), ref.kind === 'wall' ? { kind: 'wall', floor: ref.floor, index: ref.index, fp: ref.fp } : { kind: 'opening', floor: ref.floor, wall: ref.wall, index: ref.index, fp: ref.fp }); }
    catch (e) { throw new HouseError(`${e instanceof StableRefError && e.code === 'ambiguous' ? 'ambiguous' : 'missing'} reference target: ${(e as Error).message}`); }
  }
  if ('revision' in ref && ref.revision !== revision) throw new HouseError('stale reference');
  const matches = editorTargets(doc, revision).filter(({ ref: candidate }) => {
    switch (ref.kind) {
      case 'item': return candidate.kind === 'item' && candidate.id === ref.id;
      case 'room': return candidate.kind === 'room' && candidate.floor === ref.floor && candidate.key === ref.key;
      case 'wall': return candidate.kind === 'wall' && candidate.floor === ref.floor && candidate.index === ref.index;
      case 'opening': return candidate.kind === 'opening' && candidate.floor === ref.floor &&
        candidate.wall === ref.wall && candidate.index === ref.index;
    }
  });
  if (!matches.length) throw new HouseError('missing reference target');
  if (matches.length > 1) throw new HouseError('ambiguous reference target');
  const target = matches[0];
  if ('revision' in target.ref && !('revision' in ref)) throw new HouseError('reference requires a source revision');
  return target.path;
}

// ---- reference impact (C05) --------------------------------------------------------------------
// What a rename, delete or copy does to the references that leave the house file: Home Assistant
// areas, sensors and entities, and generated identities (derived item uids, default door names).
// `blocking` marks a Home Assistant binding that would be lost or duplicated: the command layer
// refuses those unless told to drop them, and never copies an entity silently.

export type ImpactTarget =
  | { kind: 'room'; floor: string; key: string }
  | { kind: 'item'; id: string }
  | { kind: 'wall'; floor: string; index: number }
  | { kind: 'opening'; floor: string; wall: number; index: number };
export type ImpactAction = 'delete' | 'rename' | 'copy';

export interface RefImpact {
  /** room: an HA area; sensor: a sensor or motion entity; device: an item's entity; door: a door contact; identity: a generated id */
  kind: 'room' | 'sensor' | 'device' | 'door' | 'identity';
  /** the entity, area or id */
  ref: string;
  /** where it is in the house file ("main.rooms[0].area") */
  at: string;
  effect: 'dropped' | 'duplicated' | 'renamed';
  blocking: boolean;
  /** identity: the generated id it becomes (when known) */
  to?: string;
  /** identity of a door: the door's own HA contact, if any */
  entity?: string;
}

const text = (v: unknown) => (v === null || v === undefined || v === '' ? null : String(v));

/** A door opening's generated name, or null when it has its own (or no leaf). */
export function generatedDoorName(o: any, floor: string, wall: number, index: number): string | null {
  if (!o || typeof o !== 'object' || (o.type ?? 'window') !== 'door' || o.leaf === false) return null;
  if (text(o.door?.name) ?? text(o.name)) return null;
  return `Door ${floor} ${wall + 1}.${index + 1}`;
}
const doorEntity = (o: any) => text(o?.door?.entity) ?? text(o?.entity);

function floorOf(raw: any, id: string): [number, any] {
  const i = (raw?.floors ?? []).findIndex((f: any) => String(f?.id) === id);
  if (i < 0) throw new HouseError(`there is no floor '${id}'`);
  return [i, raw.floors[i]];
}

/** Doors whose generated name changes when the openings in `list` from `start` on move down by one. */
function shiftedDoors(floor: string, walls: any[], from: { wall: number; opening?: number }): RefImpact[] {
  const out: RefImpact[] = [];
  walls.forEach((w, i) => {
    if (i < from.wall || Array.isArray(w)) return;
    (w?.openings ?? []).forEach((o: any, j: number) => {
      if (from.opening === undefined ? i === from.wall : i !== from.wall || j <= from.opening) return;
      const name = generatedDoorName(o, floor, i, j);
      if (!name) return;
      const to = from.opening === undefined ? `Door ${floor} ${i}.${j + 1}` : `Door ${floor} ${i + 1}.${j}`;
      const entity = doorEntity(o);
      out.push({ kind: 'identity', ref: name, at: `${floor}.walls[${i}].openings[${j}]`, effect: 'renamed', blocking: false, to, ...(entity ? { entity } : {}) });
    });
  });
  return out;
}

export function referenceImpact(raw: any, target: ImpactTarget, action: ImpactAction): RefImpact[] {
  const out: RefImpact[] = [];
  const lose = action === 'delete' ? 'dropped' : 'duplicated';
  if (target.kind === 'room') {
    const [, f] = floorOf(raw, target.floor);
    const ri = (f.rooms ?? []).findIndex((r: any) => String(r?.key) === target.key);
    if (ri < 0) throw new HouseError(`there is no room '${target.key}' on floor ${target.floor}`);
    if (action === 'rename') return out;              // the display name only: key, area and sensors stay
    const room = f.rooms[ri], at = `${target.floor}.rooms[${ri}]`;
    if (text(room.area)) out.push({ kind: 'room', ref: String(room.area), at: at + '.area', effect: lose, blocking: true });
    for (const k of ['temperature', 'humidity', 'co2', 'pm25', 'voc']) if (text(room[k])) out.push({ kind: 'sensor', ref: String(room[k]), at: `${at}.${k}`, effect: lose, blocking: true });
    (f.motion ?? []).forEach((m: any, k: number) => {
      if (String(m?.room) === target.key && text(m?.entity)) out.push({ kind: 'sensor', ref: String(m.entity), at: `${target.floor}.motion[${k}]`, effect: lose, blocking: true });
    });
    return out;
  }
  if (target.kind === 'item') {
    const ids = uids(raw);
    let key: string | undefined;
    for (const [k, u] of ids) if (u === target.id) key = k;
    if (!key) throw new HouseError(`there is no item '${target.id}'`);
    const [sec, lst, i] = key.split('|');
    const holder = sec === 'site' ? raw.site : raw.floors.find((f: any) => String(f?.id) === sec);
    const item = holder[lst][Number(i)];
    const at = `${sec}.${lst}[${i}]`;
    const explicit = text(item?.id) !== null;
    if (action !== 'rename') {
      for (const k of ['entity', 'sensor']) if (text(item?.[k])) out.push({ kind: 'device', ref: String(item[k]), at: `${at}.${k}`, effect: lose, blocking: true });
    }
    if (action === 'rename' && !explicit) out.push({ kind: 'identity', ref: target.id, at, effect: 'renamed', blocking: false });
    return out;
  }
  const [, f] = floorOf(raw, target.floor);
  const walls: any[] = f.walls ?? [];
  const wi = target.kind === 'wall' ? target.index : target.wall;
  const w = walls[wi];
  if (w === undefined) throw new HouseError(`there is no wall ${target.floor}.walls[${wi}]`);
  const ops: any[] = Array.isArray(w) ? [] : (w?.openings ?? []);
  const picked = target.kind === 'wall' ? ops.map((o, j) => [o, j] as const) : ops[target.index] === undefined ? [] : [[ops[target.index], target.index] as const];
  if (target.kind === 'opening' && !picked.length) throw new HouseError(`there is no opening ${target.floor}.walls[${wi}].openings[${target.index}]`);
  if (action === 'rename') return out;
  for (const [o, j] of picked) {
    const e = doorEntity(o);
    if (e) out.push({ kind: 'door', ref: e, at: `${target.floor}.walls[${wi}].openings[${j}]`, effect: lose, blocking: true });
    if (text(o?.door?.lock)) out.push({ kind: 'door', ref: o.door.lock, at: `${target.floor}.walls[${wi}].openings[${j}].door.lock`, effect: lose, blocking: true });
  }
  if (action === 'delete') out.push(...shiftedDoors(target.floor, walls, target.kind === 'wall' ? { wall: wi } : { wall: wi, opening: target.index }));
  return out;
}
