// material.replace and material.favourite (#256, roadmap G1).
// material.replace puts `to` where `from` is the finish of wall faces, room floors and ceilings, in the
// whole house, one floor or some rooms. It changes exact matches only: a material that merely looks the same (the same
// name, colour or paint name) is another material and is reported as skipped, so two paints with one name and different
// vendor codes are never merged. In a room scope a wall whose colour also shows in a room outside the scope keeps it,
// and the faces in scope get a finish of their own. `preview: true` lists the changes and writes nothing.
import { HouseDocument, type Path } from '../document.ts';
import { OpError } from '../edit-ops.ts';
import { LIBRARY } from '../../geom/materials.ts';
import { materialRefs, roomsOf, wallFaces, type WallFace } from '../material-catalogue.ts';
import type { House } from '../spec.ts';
import { ceilingArea } from '../ceiling-area.ts';

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const HEX = /^#[0-9a-f]{6}$/i;
const r2 = (n: number) => Math.round(n * 100) / 100;
const SURFACES = ['walls', 'floors', 'ceilings'] as const;
type Surface = (typeof SURFACES)[number];

export interface ReplaceChange { path: string; surface: 'wall' | 'floor' | 'ceiling' | 'facade' | 'plinth'; floor: string; rooms?: string[]; area?: number; how?: 'finish' }
export interface ReplaceSkip { path: string; value: string; reason: string }
export interface ReplaceResult {
  op: 'material.replace'; from: string; to: string; scope: string; surfaces: Surface[]; preview?: boolean;
  changed: number; changes: ReplaceChange[]; skipped: ReplaceSkip[]; notes: string[];
}

type Scope = { kind: 'house' } | { kind: 'floor'; floor: string } | { kind: 'rooms'; rooms: string[]; floor?: string };

function parseScope(v: unknown): Scope {
  if (v === undefined || v === null || v === 'house') return { kind: 'house' };
  if (typeof v === 'string') {
    const m = /^(floor|rooms?):(.+)$/.exec(v);
    if (m?.[1] === 'floor') return { kind: 'floor', floor: m[2] };
    if (m) return { kind: 'rooms', rooms: m[2].split(',').map((s) => s.trim()).filter(Boolean) };
  }
  if (isObj(v)) {
    if (Array.isArray(v.rooms) && v.rooms.length && v.rooms.every((x: unknown) => typeof x === 'string')) return { kind: 'rooms', rooms: v.rooms, ...(typeof v.floor === 'string' ? { floor: v.floor } : {}) };
    if (typeof v.floor === 'string' && v.rooms === undefined) return { kind: 'floor', floor: v.floor };
  }
  throw new OpError('scope is house, {floor: id} ("floor:id") or {rooms: [key or name ...]} ("rooms:a,b")', 'scope');
}

function parseSurfaces(v: unknown): Surface[] {
  if (v === undefined || v === null || v === 'all') return [...SURFACES];
  const list = Array.isArray(v) ? v : [v];
  for (const s of list) if (!(SURFACES as readonly string[]).includes(s as string)) throw new OpError('surfaces is walls, floors, ceilings or all (or a list)', 'surfaces');
  return [...new Set(list as Surface[])];
}

interface Look { name: string; color: string; paint?: { vendor: string; code: string; name?: string } }
function look(raw: any, id: string): Look | null {
  if (HEX.test(id)) return { name: id.toLowerCase(), color: id.toLowerCase() };
  const own = isObj(raw.materials) ? raw.materials[id] : undefined;
  if (isObj(own)) {
    const base = LIBRARY[own.like ?? id];
    return { name: String(own.name ?? base?.[0] ?? id), color: String(own.color ?? base?.[1] ?? '').toLowerCase(), ...(isObj(own.paint) ? { paint: own.paint as Look['paint'] } : {}) };
  }
  const e = LIBRARY[id];
  return e ? { name: e[0], color: e[1] } : null;
}
const paintText = (p?: Look['paint']) => (p ? `${p.vendor} ${p.code}` : 'no paint code');

/** material.replace. */
export function replaceMaterial(doc0: HouseDocument, c: Record<string, unknown>): ReplaceResult {
  const preview = c.preview === true;
  const doc = preview ? HouseDocument.parse(doc0.toString()) : doc0;
  const raw = doc.raw();
  const own = isObj(raw.materials) ? raw.materials : {};
  const exists = (id: string) => HEX.test(id) || !!LIBRARY[id] || isObj(own[id]);

  // from: an id, #rrggbb, or {vendor, code}: the house's materials with exactly that paint
  let from: Set<string>, fromText: string;
  if (isObj(c.from)) {
    const { vendor, code } = c.from as Record<string, unknown>;
    if (typeof vendor !== 'string' || typeof code !== 'string') throw new OpError('from is a material id, "#rrggbb" or {vendor, code}', 'from');
    from = new Set(Object.entries(own).filter(([, m]) => isObj(m) && m.paint?.vendor === vendor && String(m.paint?.code) === code).map(([id]) => id));
    if (!from.size) throw new OpError(`from: no material of the house has paint ${vendor} ${code}`, 'from');
    fromText = `${vendor} ${code}`;
  } else {
    if (typeof c.from !== 'string' || !c.from) throw new OpError('from is a material id, "#rrggbb" or {vendor, code}', 'from');
    const id = HEX.test(c.from) ? c.from.toLowerCase() : c.from;
    if (!exists(id)) {
      const named = [...Object.keys(own), ...Object.keys(LIBRARY)].filter((k) => look(raw, k)?.name.toLowerCase() === id.toLowerCase());
      throw new OpError(`from: no material '${id}'${named.length ? `; named so: ${named.map((k) => `${k} (${paintText(look(raw, k)!.paint)})`).join(', ')}. Name one by id` : ''}`, 'from');
    }
    from = new Set([id]); fromText = id;
  }
  if (typeof c.to !== 'string' || !c.to) throw new OpError('to is a material id or "#rrggbb"', 'to');
  const to = HEX.test(c.to) ? c.to.toLowerCase() : c.to;
  if (!exists(to)) throw new OpError(`to: no material '${to}' (a builder id, one of the house's, or #rrggbb)`, 'to');
  if (from.has(to)) throw new OpError('to is the same material as from', 'to');
  const scope = parseScope(c.scope), surfaces = parseSurfaces(c.surfaces);

  let h: House;
  try { h = doc.house(); } catch (e) { throw new OpError((e as Error).message); }
  const eq = (v: unknown) => typeof v === 'string' && from.has(HEX.test(v) ? v.toLowerCase() : v);
  const fromLooks = [...from].map((id) => look(raw, id)!).filter(Boolean);
  /** Why `v` looks like `from` but is kept, or null. */
  const lookalike = (v: unknown): string | null => {
    if (typeof v !== 'string' || eq(v)) return null;
    const l = look(raw, v);
    if (!l) return null;
    for (const f of fromLooks) {
      if (l.paint && f.paint && (l.paint.vendor !== f.paint.vendor || l.paint.code !== f.paint.code) && (l.name.toLowerCase() === f.name.toLowerCase() || (l.paint.name && l.paint.name === f.paint.name)))
        return `another paint: ${paintText(l.paint)}, not ${paintText(f.paint)} (same name '${l.name}'); distinct vendor codes are never merged`;
      if (l.name.toLowerCase() === f.name.toLowerCase()) return `another material with the same name '${l.name}' (${paintText(l.paint)} vs ${paintText(f.paint)}); name it in from to replace it too`;
      if (l.color && l.color === f.color) return `another material with the same colour ${l.color}; name it in from to replace it too`;
    }
    return null;
  };

  // which floors, and per floor the room labels in scope
  const floorIdx = h.floors.map((_, i) => i).filter((i) => (scope.kind === 'floor' || (scope.kind === 'rooms' && scope.floor) ? h.floors[i].id === (scope as { floor: string }).floor : true));
  if (scope.kind !== 'house' && 'floor' in scope && scope.floor && !floorIdx.length) throw new OpError(`scope: no floor '${scope.floor}'`, 'scope');
  const inRooms = new Map<number, Set<string>>();
  if (scope.kind === 'rooms') {
    const found = new Set<string>();
    for (const fi of floorIdx) {
      const set = new Set<string>();
      for (const r of h.floors[fi].rooms) if (scope.rooms.includes(r.key) || scope.rooms.includes(r.name)) { set.add(r.name || r.key); found.add(scope.rooms.includes(r.key) ? r.key : r.name); }
      inRooms.set(fi, set);
    }
    const missing = scope.rooms.filter((r) => !found.has(r));
    if (missing.length) throw new OpError(`scope: no room ${missing.map((m) => `'${m}'`).join(', ')}`, 'scope');
  }
  const scopeText = scope.kind === 'house' ? 'house' : scope.kind === 'floor' ? `floor:${scope.floor}` : `rooms:${scope.rooms.join(',')}`;

  const changes: ReplaceChange[] = [], skipped: ReplaceSkip[] = [], notes: string[] = [];
  const ps = (p: Path) => p.join('.');
  const setRef = (p: Path, ch: Omit<ReplaceChange, 'path'>) => { doc.set(p, to); changes.push({ path: ps(p), ...ch }); };

  for (const fi of floorIdx) {
    const f = h.floors[fi];
    const scoped = inRooms.get(fi);
    if (scope.kind === 'rooms' && !scoped?.size) continue;
    const roomsIn = (set: Set<string>) => scope.kind !== 'rooms' || (set.size > 0 && [...set].every((r) => scoped!.has(r)));
    const touches = (set: Set<string>) => scope.kind === 'rooms' && [...set].some((r) => scoped!.has(r));
    const floorPath = doc.pathOf(`${f.id}.x`).slice(0, 2);
    const rooms = roomsOf(h, fi);

    for (const [on, surface] of [['floors', 'floor'], ['ceilings', 'ceiling']] as const) if (surfaces.includes(on)) for (const r of rooms) {
      const room = f.rooms[r.ri], p = [...doc.pathOf(room.src), surface];
      if (scope.kind === 'rooms' && !scoped!.has(r.label)) continue;
      const v = doc.get(p);
      if (eq(v)) setRef(p, { surface, floor: f.id, rooms: [r.label], area: r2(surface === 'floor' ? r.area : ceilingArea(h, f, room)) });
      else { const why = lookalike(v); if (why) skipped.push({ path: ps(p), value: String(v), reason: why }); }
    }

    if (!surfaces.includes('walls')) continue;
    if (scope.kind !== 'rooms') for (const k of ['facade', 'plinth'] as const) {
      const p = [...floorPath, k], v = doc.get(p);
      if (eq(v)) setRef(p, { surface: k, floor: f.id });
    }
    const byWall = new Map<number, WallFace[]>();
    for (const face of wallFaces(h, fi, rooms)) byWall.set(face.wi, [...(byWall.get(face.wi) ?? []), face]);
    for (const faces of byWall.values()) {
      const wpath = doc.pathOf(faces[0].wall.src);
      const asObj = () => { const rw = doc.get(wpath); if (Array.isArray(rw)) doc.set(wpath, { from: [rw[0], rw[1]], to: [rw[2], rw[3]] }); };
      const rw0 = doc.get(wpath) as any;
      const fin: Record<string, unknown> = isObj(rw0) && isObj(rw0.finish) ? rw0.finish : {};
      const plain: { face: WallFace; rooms: Set<string>; list: boolean }[] = [];
      for (const face of faces) {
        const roomSet = (lo = -Infinity, hi = Infinity) => new Set(face.samples.filter((s) => s.room && s.at >= lo && s.at <= hi).map((s) => s.room!));
        const area = (set: Set<string>) => r2(face.samples.filter((s) => s.room && set.has(s.room)).reduce((a, s) => a + s.h * s.dl, 0));
        const all = roomSet();
        const key = face.keys.find((k) => fin[k] !== undefined);
        const val = key ? fin[key] : undefined;
        const one = (p: Path, v: unknown, set: Set<string>) => {
          if (eq(v)) {
            if (roomsIn(set)) setRef(p, { surface: 'wall', floor: f.id, rooms: [...set], area: area(set) });
            else if (touches(set)) skipped.push({ path: ps(p), value: String(v), reason: `this face also faces ${[...set].filter((r) => !scoped!.has(r)).join(', ')}, outside the scope` });
          } else if (roomsIn(set) || touches(set)) { const why = lookalike(v); if (why) skipped.push({ path: ps(p), value: String(v), reason: why }); }
        };
        if (typeof val === 'string') one([...wpath, 'finish', key!], val, all);
        else if (Array.isArray(val)) {
          let bi = 0, hasBase = false;
          val.forEach((e, j) => {
            if (typeof e === 'string') { hasBase = true; one([...wpath, 'finish', key!, j], e, all); return; }
            const b = face.wall.bands?.[face.side as keyof NonNullable<typeof face.wall.bands>]?.[bi++];
            if (isObj(e)) one([...wpath, 'finish', key!, j, 'material'], e.material, roomSet(b?.a, b?.b));
          });
          if (!hasBase) plain.push({ face, rooms: all, list: true });
        } else plain.push({ face, rooms: all, list: false });
      }
      // the wall's own colour, on the faces without a finish of their own
      const wm = isObj(rw0) && typeof rw0.material === 'string' ? rw0.material : 'wall';
      const mp = [...wpath, 'material'];
      if (eq(wm) && plain.length) {
        const inside = plain.filter((x) => x.rooms.size > 0);
        const ins = inside.filter((x) => roomsIn(x.rooms)), part = inside.filter((x) => !roomsIn(x.rooms) && touches(x.rooms));
        if (scope.kind !== 'rooms' || (ins.length && ins.length === inside.length)) {
          asObj();
          const set = new Set(inside.flatMap((x) => [...x.rooms]));
          setRef(mp, { surface: 'wall', floor: f.id, rooms: [...set], area: r2(inside.reduce((a, x) => a + x.face.samples.filter((s) => s.room).reduce((b, s) => b + s.h * s.dl, 0), 0)) });
        } else {
          for (const x of ins) {
            asObj();
            const key = x.face.keys.find((k) => fin[k] !== undefined) ?? x.face.keys[0];
            const fp = [...wpath, 'finish'];
            if (x.list) doc.insert([...fp, key], 0, to);
            else if (isObj(doc.get(fp))) doc.set([...fp, key], to);
            else doc.set(fp, { [key]: to });
            changes.push({ path: ps([...fp, key]), surface: 'wall', floor: f.id, rooms: [...x.rooms], area: r2(x.face.samples.filter((s) => s.room).reduce((b, s) => b + s.h * s.dl, 0)), how: 'finish' });
          }
          for (const x of part) skipped.push({ path: ps(mp), value: wm, reason: `this face also faces ${[...x.rooms].filter((r) => !scoped!.has(r)).join(', ')}, outside the scope` });
        }
      } else if (plain.some((x) => roomsIn(x.rooms) || touches(x.rooms))) {
        const why = lookalike(wm);
        if (why) skipped.push({ path: ps(mp), value: wm, reason: why });
      }
      if (scope.kind !== 'rooms') for (const k of ['facade', 'plinth'] as const) {
        const p = [...wpath, k];
        if (eq(doc.get(p))) setRef(p, { surface: k, floor: f.id });
      }
    }
  }
  if (scope.kind === 'house') {
    const left = [...from].reduce((n, id) => n + materialRefs(doc.raw(), id).length, 0);
    if (left) notes.push(`${left} other use${left === 1 ? '' : 's'} (furniture, roofs, the site …) left as they are; material.delete with replace_with changes every use`);
  }
  if (!preview && changes.length) { try { doc.house(); } catch (e) { throw new OpError((e as Error).message); } }
  return { op: 'material.replace', from: fromText, to, scope: scopeText, surfaces, ...(preview ? { preview: true } : {}), changed: changes.length, changes, skipped, notes };
}

/** material.favourite: star (on, the default) or unstar a material in the catalogue; stored as `material_favourites:`. */
export function favouriteMaterial(doc: HouseDocument, id: unknown, on: unknown = true) {
  if (typeof id !== 'string' || !id) throw new OpError('id is a material id or #rrggbb', 'id');
  if (typeof on !== 'boolean') throw new OpError('on is true or false', 'on');
  const raw = doc.raw();
  const key = HEX.test(id) ? id.toLowerCase() : id;
  if (on && !HEX.test(key) && !LIBRARY[key] && !isObj(raw.materials?.[key])) throw new OpError(`no material '${id}'`, 'id');
  const list: string[] = Array.isArray(raw.material_favourites) ? [...raw.material_favourites] : [];
  const has = list.includes(key);
  if (on && !has) { if (list.length) doc.insert(['material_favourites'], list.length, key); else doc.set(['material_favourites'], [key]); }
  if (!on && has) { const rest = list.filter((x) => x !== key); if (rest.length) doc.set(['material_favourites'], rest); else doc.remove(['material_favourites']); }
  return { id: key, on, favourites: (doc.raw().material_favourites ?? []) as string[] };
}
