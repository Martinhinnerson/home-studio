// `query <house> spans|adjacent|place|footprint ...` (D2): compact spatial answers on top of src/geom/spatial.ts.
// Read-only. Output is bounded: --limit caps every list, --fields picks the keys of each list entry.
import { lenRaw } from '../core/display-units.ts';
import type { Floor, House, P2 } from '../core/spec.ts';
import { CATALOGUE } from '../app/catalogue.ts';
import { roomGeometry, type RoomGeometry } from '../geom/room-geometry.ts';
import { floorScene, type FloorScene } from '../geom/clearance.ts';
import { footprintBounds, freeWallSpans, facesInRoom, roomAdjacency, validPlacements, type WallFaceSpans } from '../geom/spatial.ts';
import { setbackReport } from '../geom/setbacks.ts';
import { pathProfile } from '../geom/path-profile.ts';
import { groundAt, solveTerrain } from '../geom/terrain.ts';
import { wallId } from '../geom/wall-graph.ts';
import { plannedHouse } from '../core/part-states.ts';

export const SPATIAL_SUBS = ['spans', 'adjacent', 'place', 'footprint', 'setbacks', 'profile'];
export const SPATIAL_FLAGS = ['fields', 'size', 'rot', 'grid', 'clear', 'width', 'depth', 'height', 'step'];
export interface SpatialArgs { sub: string; target?: string; floor?: string; opts: Record<string, string> }

class SpatialError extends Error { constructor(message: string, readonly status = 2) { super(message); } }
const r3 = (v: number) => Math.round(v * 1e3) / 1e3;
const f2 = (v: number) => String(+v.toFixed(2));
const pt = (p: number[]) => f2(p[0]) + ',' + f2(p[1]);

export const spatialHelp = `  spans <wall id|room key|floor/key> [--width w] [--depth d] [--height h] [--floor ID] [--limit n] [--fields a,b]
                                  free stretches along the wall faces (or along every wall face of a room): from/to are metres from the
                                  wall's from end. Openings, items, other walls and door zones block. --width 0.6 keeps spans >= 0.6 m and
                                  counts how many fit; --depth is the clear strip off the face (0.6), --height the height below which
                                  things block (0.9; windows with a higher sill and wall-hung items do not).
  adjacent [room key|floor/key] [--floor ID] [--limit n] [--fields a,b]
                                  rooms that share a wall: shared length and the doors or open passages between them
  place <room key|floor/key> --size w,d [--rot 0,90] [--grid 0.1] [--clear m] [--height h] [--limit n] [--fields a,b]
                                  where a w x d footprint fits inside the room clear of walls, items and door zones; count and centre
                                  min/max per turn, the --limit tightest-to-a-wall candidates first
  profile <path|driveway id|name> [--step m]
                                  vertical profile along a path or driveway with a profile: chainage, height z (above grade), slope % and
                                  max_slope violations every --step metres (1) and at every station, landing and point
  footprint <id|uid|room key|floor/key>   the footprint's bounds: min and max corner and the extent on x and y (turned items included)`;

function fieldList(opts: Record<string, string>): string[] | undefined {
  if (opts.fields === undefined) return undefined;
  const f = opts.fields.split(',').map(s => s.trim()).filter(Boolean);
  if (!f.length) throw new SpatialError('--fields needs one or more names, e.g. --fields from,to,width');
  return f;
}
const pick = <T extends object>(o: T, fields?: string[]): Partial<T> => !fields ? o : Object.fromEntries(Object.entries(o).filter(([k]) => fields.includes(k))) as Partial<T>;
const kv = (o: object) => Object.entries(o).map(([k, v]) => `${k}=${Array.isArray(v) ? v.map(x => (typeof x === 'number' ? f2(x) : x)).join(',') : typeof v === 'number' ? f2(v) : v}`).join(' ');
const num = (opts: Record<string, string>, k: string, def: number, min = 0) => {
  if (opts[k] === undefined) return def;
  const v = Number(opts[k]);
  if (!Number.isFinite(v) || v < min) throw new SpatialError(`--${k} must be a number >= ${min}`);
  return v;
};

interface RoomRef { floor: Floor; key: string; name: string; geom: RoomGeometry }
function rooms(house: House, floorId?: string): RoomRef[] {
  const out: RoomRef[] = [];
  for (const f of house.floors) {
    if (floorId && f.id !== floorId) continue;
    for (const r of f.rooms) { try { out.push({ floor: f, key: r.key, name: r.name, geom: roomGeometry(r) }); } catch { /* invalid outline: skipped */ } }
  }
  return out;
}
function findRoom(house: House, target: string, floor?: string): RoomRef[] {
  let key = target, fl = floor;
  if (target.includes('/') && !/\.walls\[/.test(target)) { [fl, key] = target.split('/'); }
  return rooms(house, fl).filter(r => r.key === key);
}

function check(house: House, floor?: string) {
  if (floor && !house.floors.some(f => f.id === floor)) throw new SpatialError(`unknown floor ${floor}. Floors: ${house.floors.map(f => f.id).join(', ')}`);
}

export function spatialQuery(house: House, a: SpatialArgs): { result: any; text: string } {
  house = plannedHouse(house);      // as planned: planned parts in, what they replace out (#935)
  const limit = num(a.opts, 'limit', 10, 1);
  if (!Number.isInteger(limit) || limit > 500) throw new SpatialError('limit must be 1..500');
  const fields = fieldList(a.opts);
  check(house, a.floor);
  const nominal = (type: string) => CATALOGUE.find(c => c.type === type)?.size;
  const scenes = new Map<string, FloorScene>();
  const scene = (f: Floor) => { if (!scenes.has(f.id)) scenes.set(f.id, floorScene(f, { nominal })); return scenes.get(f.id)!; };
  const bound = <T>(list: T[], picked = true) => ({ items: list.slice(0, limit).map(x => (picked ? pick(x as any, fields) : x) as any), total: list.length, truncated: list.length > limit || undefined });

  if (a.sub === 'profile') {
    if (!a.target) throw new SpatialError('profile needs a path or driveway id or name (inspect --fields to list site features)');
    const lines = (house.site.features ?? []).filter(f => f.type === 'path' || f.type === 'driveway');
    const f = lines.find(x => x.uid === a.target || x.src === a.target) ?? lines.find(x => x.name === a.target);
    if (!f) throw new SpatialError(`no path or driveway ${a.target}. Paths: ${lines.map(x => x.uid).join(', ') || 'none'}`, 4);
    const grid = house.site.terrain ? solveTerrain(house.site) : null;
    const rep = pathProfile(f, grid ? (x, y) => groundAt(grid, x, y) - house.site.grade : undefined, num(a.opts, 'step', 1, 0.05));
    const rows = rep.rows.map(r => ({ chainage: r3(r.s), x: r3(r.x), y: r3(r.y), z: r3(r.z), slope: r.slope === null ? null : r3(r.slope), source: r.source, violation: r.violation || undefined }));
    const text = [`${rep.id} (${rep.type}): ${f2(rep.length)} m, ${rep.controls} controls${rep.maxSlope !== null ? `, max slope ${rep.maxSlope}%` : ''}${rep.steepest !== null ? `, steepest ${f2(rep.steepest)}%` : ''}`,
      '  chainage      z   slope%  source',
      ...rows.map(r => `  ${f2(r.chainage).padStart(8)} ${f2(r.z).padStart(6)} ${(r.slope === null ? '-' : f2(r.slope)).padStart(8)}  ${r.source}${r.violation ? '  ** steeper than ' + rep.maxSlope + '%' : ''}`),
      rep.violations.length ? `${rep.violations.length} violation(s): ` + rep.violations.map(v => `${f2(v.from)}..${f2(v.to)} m at ${f2(v.slope)}% (limit ${v.limit}%)`).join('; ') : rep.maxSlope !== null ? 'within max slope' : 'no max_slope set'].join('\n');
    return { result: { id: rep.id, type: rep.type, length: r3(rep.length), maxSlope: rep.maxSlope, steepest: rep.steepest === null ? null : r3(rep.steepest), rows, violations: rep.violations.map(v => ({ from: r3(v.from), to: r3(v.to), slope: r3(v.slope), limit: v.limit })) }, text };
  }

  if (a.sub === 'setbacks') {
    const rep = setbackReport(house);
    if (!rep) throw new SpatialError('the house has no site.parcel (outline and setbacks)', 4);
    const text = [`parcel: ${rep.outline.length} corners, setback ${lenRaw(rep.setbacks.default)}${Object.keys(rep.setbacks.edges).length ? ' (edges ' + Object.entries(rep.setbacks.edges).map(([k, v]) => `${k}: ${v}`).join(', ') + ')' : ''}${rep.guide ? '' : '; the setback guide folds (distances too large)'}`,
      ...rep.buildings.map(b => `${b.building ?? 'house'}: ${b.status}, nearest parcel edge ${b.nearestEdge} at ${lenRaw(b.minDistance)}` + b.edges.filter(e => e.short > 0).map(e => `; edge ${e.edge} ${lenRaw(e.distance)} < ${lenRaw(e.setback)} (${lenRaw(e.short)} short)`).join(''))].join('\n');
    return { result: rep, text };
  }

  if (a.sub === 'spans') {
    if (!a.target) throw new SpatialError('spans needs a wall id (main.walls[0]) or a room key');
    const opts = { depth: num(a.opts, 'depth', 0.6, 0.01), height: num(a.opts, 'height', 0.9), width: num(a.opts, 'width', 0) };
    const faces: (WallFaceSpans & { floor: string; room?: string })[] = [];
    const wallRef = /^(.+)\.walls\[(\d+)\]$/.exec(a.target);
    if (wallRef) {
      const f = house.floors.find(x => x.id === wallRef[1] && (!a.floor || a.floor === x.id));
      const wi = f?.walls.findIndex((w, i) => wallId(w) === a.target || i === +wallRef[2] && w.src === a.target) ?? -1;
      if (!f || wi < 0) throw new SpatialError(`no wall ${a.target}`, 4);
      for (const s of freeWallSpans(f, scene(f), wi, opts)) faces.push({ ...s, floor: f.id });
    } else {
      const found = findRoom(house, a.target, a.floor);
      if (!found.length) throw new SpatialError(`no wall or room ${a.target}. Rooms: ${rooms(house).map(r => r.floor.id + '/' + r.key).join(', ')}`, 4);
      for (const r of found) for (const { wall, side } of facesInRoom(r.floor, r.geom))
        for (const s of freeWallSpans(r.floor, scene(r.floor), wall, { ...opts, within: r.geom })) if (s.side === side) faces.push({ ...s, floor: r.floor.id, room: r.key });
    }
    const shown = faces.filter(f => !opts.width || f.spans.length);
    const list = shown.map(f => ({ floor: f.floor, room: f.room, wall: f.wall, side: f.side, facing: f.facing, range: f.range, free: f.spans.length ? r3(Math.max(...f.spans.map(s => s.width))) : 0,
      spans: f.spans.slice(0, limit).map(s => pick(s, fields)), moreSpans: Math.max(0, f.spans.length - limit) || undefined,
      blockers: f.blockers.length }));
    const b = bound(list, false);
    return { result: { depth: opts.depth, height: opts.height, width: opts.width || undefined, faces: b.items, total: b.total, truncated: b.truncated }, text: textSpans(b.items, b.total, opts.width, !!fields) };
  }

  if (a.sub === 'adjacent') {
    const rs = rooms(house, a.floor);
    let target: RoomRef[] | undefined;
    if (a.target) { target = findRoom(house, a.target, a.floor); if (!target.length) throw new SpatialError(`no room ${a.target}. Rooms: ${rs.map(r => r.floor.id + '/' + r.key).join(', ')}`, 4); }
    const pairs: any[] = [];
    for (const f of house.floors) {
      if (a.floor && f.id !== a.floor) continue;
      for (const p of roomAdjacency(f, rs.filter(r => r.floor === f).map(r => ({ key: r.key, geom: r.geom })))) {
        if (target && !target.some(t => t.floor === f && (t.key === p.a || t.key === p.b))) continue;
        pairs.push({ floor: f.id, a: p.a, b: p.b, shared: p.shared, walls: p.walls, doors: p.doors, connected: p.doors.length > 0 });
      }
    }
    const b = bound(pairs);
    return { result: { pairs: b.items, total: b.total, truncated: b.truncated }, text: b.items.map((p: any) => `${p.floor}: ${p.a} | ${p.b} ${f2(p.shared)} m via ${p.walls?.join(',')}${p.doors?.length ? ' doors ' + p.doors.map((d: any) => `${d.kind} ${f2(d.width)} m @${f2(d.offset)}`).join('; ') : ' (no door)'}`).join('\n') || 'no rooms share a wall' };
  }

  if (a.sub === 'place') {
    if (!a.target) throw new SpatialError('place needs a room key');
    const sz = (a.opts.size ?? '').split(',').map(Number);
    if (sz.length !== 2 || sz.some(v => !(v > 0) || !Number.isFinite(v))) throw new SpatialError('place needs --size w,d in metres, e.g. --size 0.6,0.6');
    const rots = (a.opts.rot ?? '0,90').split(',').map(Number);
    if (!rots.length || rots.some(v => !Number.isFinite(v))) throw new SpatialError('--rot is a comma list of degrees, e.g. 0,90');
    const found = findRoom(house, a.target, a.floor);
    if (!found.length) throw new SpatialError(`no room ${a.target}. Rooms: ${rooms(house).map(r => r.floor.id + '/' + r.key).join(', ')}`, 4);
    const matches = found.map(r => {
      let res;
      try { res = validPlacements(r.floor, scene(r.floor), { contains: p => r.geom.contains(p), bounds: r.geom.bounds }, { size: [sz[0], sz[1]], rots, grid: num(a.opts, 'grid', 0.1, 0.01), clear: num(a.opts, 'clear', 0), height: num(a.opts, 'height', 0.9) }); }
      catch (e) { if (e instanceof RangeError) throw new SpatialError(e.message); throw e; }
      const b = bound(res.placements);
      return { floor: r.floor.id, room: r.key, size: sz, count: res.count, byRot: res.byRot, placements: b.items, truncated: b.truncated };
    });
    return { result: { matches }, text: matches.map(m => `${m.floor}/${m.room} ${f2(m.size[0])}x${f2(m.size[1])}: ${m.count} valid positions` + m.byRot.map(r => ` [rot${r.rot}: ${r.count}${r.min ? ' x' + f2(r.min[0]) + '..' + f2(r.max![0]) + ' y' + f2(r.min[1]) + '..' + f2(r.max![1]) : ''}]`).join('') +
      m.placements.map((p: any) => fields ? '\n  ' + kv(p) : `\n  @${pt(p.at)} rot${p.rot}${p.wallGap !== undefined ? ' wall ' + f2(p.wallGap) + ' m' : ''}${p.nearest ? ' ' + p.nearest : ''}`).join('') + (m.truncated ? '\n  [truncated by --limit]' : '')).join('\n') };
  }

  // footprint
  if (!a.target) throw new SpatialError('footprint needs an item id/uid or a room key');
  const out: any[] = [];
  for (const f of house.floors) {
    if (a.floor && f.id !== a.floor) continue;
    for (const b of scene(f).bodies) if (b.id === a.target || b.uid === a.target) out.push({ floor: f.id, id: b.id, kind: 'item', rot: b.rot, ...footprintBounds(b.shape), flags: b.flags.length ? b.flags : undefined });
  }
  for (const r of findRoom(house, a.target, a.floor)) { const [x0, y0, x1, y1] = r.geom.bounds; out.push({ floor: r.floor.id, id: r.key, kind: 'room', min: [r3(x0), r3(y0)], max: [r3(x1), r3(y1)], size: [r3(x1 - x0), r3(y1 - y0)], area: r3(r.geom.area) }); }
  if (!out.length) throw new SpatialError(`no item or room ${a.target}`, 4);
  const b = bound(out);
  return { result: { footprints: b.items, total: b.total, truncated: b.truncated }, text: b.items.map((o: any) => `${o.floor} ${o.id}${o.kind === 'room' ? ' (room)' : ''} min ${o.min ? pt(o.min) : '?'} max ${o.max ? pt(o.max) : '?'} size ${o.size ? f2(o.size[0]) + 'x' + f2(o.size[1]) : '?'}`).join('\n') };
}

function textSpans(faces: any[], total: number, width: number, picked: boolean): string {
  const lines: string[] = [];
  for (const f of faces) {
    lines.push(`${f.floor} ${f.room ? f.room + ' ' : ''}${f.wall} ${f.side}${f.facing ? ' ' + f.facing : ''} longest free ${f2(f.free ?? 0)} m, ${f.blockers ?? 0} blockers`);
    for (const s of f.spans ?? []) lines.push(picked ? '  ' + kv(s) : `  ${f2(s.from ?? 0)}..${f2(s.to ?? 0)} (${f2(s.width ?? 0)} m)${s.fits !== undefined ? ' fits ' + s.fits : ''}${s.start ? ' @' + pt(s.start) + ' -> ' + pt(s.end) : ''}`);
    if (f.moreSpans) lines.push(`  +${f.moreSpans} more spans beyond --limit`);
    if (!f.spans?.length) lines.push(width ? '  nothing wide enough' : '  fully blocked');
  }
  if (total > faces.length) lines.push(`+${total - faces.length} more faces beyond --limit`);
  return lines.join('\n') || 'no wall faces' + (width ? ' wide enough' : '');
}

export type { P2 };
