// floor.copy (#630): a new storey above or below a floor, with its outer walls (`outer`), all its walls and rooms
// (`walls`), or the furniture, lamps and devices too (`all`). It is stacked as floor.insert does it, so the floors
// over it move up. Everything on it is new: ids of its own, no Home Assistant entities or areas, and no certainty
// marks, since nobody measured it. Outside doors are never copied unless openings: all, for they would open into
// the air (or the ground). Stairs, voids and balconies stay where they are; the well over a stair below follows by
// itself. On top of a building the roofs that cover the floor, and its sloping ceiling, go up to the new one.
import type { HouseDocument } from '../document.ts';
import { HouseError } from '../normalize.ts';
import { OpError, addRoom, floorIndex } from '../edit-ops.ts';
import { isRoofLevel, rawRoofs, roofsPath } from '../roof-level.ts';
import { wallLoops } from '../capture-rooms.ts';
import { outerBox } from '../../geom/site.ts';
import { wallSegment } from '../../geom/wall-graph.ts';
import { insertFloor } from './floor.ts';
import { renameBuilding, strip, stripped } from './building-rename.ts';

export type FloorCopy = {
  op: 'floor.copy'; from: string; above?: string; below?: string; id?: string; name?: string; height?: number; gap?: number;
  what?: 'outer' | 'walls' | 'all'; openings?: 'none' | 'windows' | 'all';
};

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const clone = <T,>(v: T): T => structuredClone(v);
const WHAT = ['outer', 'walls', 'all'] as const, OPENINGS = ['none', 'windows', 'all'] as const;
const SIZES = ['cut', 'sill', 'head', 'door_height', 'wall', 'outer_wall'] as const;      // the floor's own defaults
const THINGS = ['furniture', 'devices', 'lamps', 'blocks'] as const;

export function copyFloor(doc: HouseDocument, c: Omit<FloorCopy, 'op'>) {
  const raw = doc.raw(), si = floorIndex(raw, c.from), src = raw.floors[si], from = String(src.id);
  if (isRoofLevel(src)) throw new OpError(`${from} is the roof level: copy a floor`, 'from');
  const what = c.what ?? 'outer', openings = c.openings ?? (what === 'all' ? 'windows' : 'none');
  if (!WHAT.includes(what)) throw new OpError(`what is ${WHAT.join(', ')}`, 'what');
  if (!OPENINGS.includes(openings)) throw new OpError(`openings is ${OPENINGS.join(', ')}`, 'openings');
  const h = doc.house(), floor = h.floors.find((f) => f.id === from)!;
  if (!floor.walls.some((w) => w.outer)) throw new OpError(`floor ${from} has no outer walls to copy`, 'from');
  const near = c.above ?? c.below ?? from;
  const other = h.floors.find((f) => f.id === near);
  if (other && (other.building ?? null) !== (floor.building ?? null)) throw new OpError(`${near} is in another building than ${from}`, c.above !== undefined ? 'above' : 'below');

  // the slab: as thick as the one between this floor and its neighbour
  const own = h.floors.filter((f) => (f.building ?? null) === (floor.building ?? null)).sort((a, b) => a.z - b.z), k = own.indexOf(floor);
  const [lo, hi] = own[k - 1] ? [own[k - 1]!, floor] : [floor, own[k + 1]];
  const gap = c.gap ?? (hi ? Math.min(1, Math.max(0, Math.round((hi.z - lo.z - lo.height) * 1000) / 1000)) : 0);
  const height = c.height ?? (src.height === undefined ? undefined : floor.height);
  const made = insertFloor(doc, { ...(c.below !== undefined ? { below: c.below, ...(c.above !== undefined ? { above: c.above } : {}) } : { above: near }), id: c.id, name: c.name, height, gap });
  const id = made.id;

  // the walls that go along, as their file entries (floor.walls runs as the file's list does)
  const entry: Record<string, any> = clone({ id: from, walls: list(src.walls) });
  entry.walls = entry.walls.flatMap((w: any, i: number) => {
    const built = floor.walls.find((x) => x.src === `${from}.walls[${i}]`);
    if (!built || (what === 'outer' && !built.outer)) return [];
    if (!isObj(w)) return [w];
    delete w.top;                                  // a lower roof's, on the floor it came from
    if (what !== 'all') delete w.electrical;
    if (built.outer && w.openings) {
      w.openings = w.openings.filter((o: any) => openings === 'all' || (openings === 'windows' && (o?.type ?? 'window') === 'window'));
      for (const o of w.openings) if (isObj(o)) delete o.window_well;   // the other floor is not under the ground (#890)
      if (!w.openings.length) delete w.openings;
    }
    return [w];
  });
  if (what !== 'outer' && list(src.rooms).length) entry.rooms = clone(src.rooms);
  if (what === 'all') for (const k of [...THINGS, 'buildup', 'buildup_zones'] as const) if (src[k] !== undefined) entry[k] = clone(src[k]);

  const dropped = stripped();
  const bare = strip(entry, dropped);
  const { floors: [copy], floorId } = renameBuilding({ raw, floors: [bare], roofs: [], to: id });
  const stem = floorId.get(from)!;
  const follow = (v: any): any => typeof v === 'string' ? (v.startsWith(`${stem}/`) || v.startsWith(`${stem}.`) ? id + v.slice(stem.length) : v)
    : Array.isArray(v) ? v.map(follow) : isObj(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, follow(x)])) : v;
  const at = () => floorIndex(doc.raw(), id);
  for (const k of SIZES) if (src[k] !== undefined) doc.set(['floors', at(), k], clone(src[k]));
  for (const k of ['walls', 'rooms', ...THINGS, 'buildup', 'buildup_zones'] as const) if (copy[k] !== undefined && (!Array.isArray(copy[k]) || copy[k].length)) doc.set(['floors', at(), k], stem === id ? copy[k] : follow(copy[k]));

  // one room inside each closed ring of outer walls
  let rooms = list(copy.rooms).length;
  if (what === 'outer') {
    for (const ring of wallLoops(floor.walls.filter((w) => w.outer).map((w, i) => { const s = wallSegment(w, i); return { from: s.a, to: s.b }; }))) { addRoom(doc, at(), { points: ring }); rooms++; }
  }

  // on top: the roof over the walls is now one storey up, and with it a ceiling that follows its slope
  const roofs: string[] = [];
  let ceiling = false;
  const top = c.below === undefined && !h.floors.some((f) => (f.building ?? null) === (floor.building ?? null) && f.z > floor.z + 1e-6) && near === from;
  if (top) {
    const box = outerBox(floor)!, path = roofsPath(doc.raw());
    rawRoofs(doc.raw()).forEach((r, i) => {
      if (!isObj(r) || String(r.floor) !== from || r.wall !== undefined) return;
      const q = h.site.roofs[i]?.rect;
      if (q) { const x = (q[0] + q[2]) / 2, y = (q[1] + q[3]) / 2; if (x < box[0] || x > box[2] || y < box[1] || y > box[3]) return; }
      doc.set([...path, i, 'floor'], id);
      roofs.push(String(r.name ?? `${i}`));
    });
    if (src.ceiling !== undefined && src.ceiling !== null) {
      const now = floorIndex(doc.raw(), from);
      doc.set(['floors', at(), 'ceiling'], clone(src.ceiling));
      doc.remove(['floors', now, 'ceiling']);
      ceiling = true;
    }
  }
  try { doc.house(); } catch (e) { if (e instanceof HouseError) throw new OpError(e.message); throw e; }

  const left = [...(['stairs', 'voids', 'balconies', 'chimneys'] as const).filter((k) => list(src[k]).length)];
  const lost = {
    ...(dropped.entities.length ? { entities: [...new Set(dropped.entities)] } : {}), ...(dropped.areas.length ? { areas: [...new Set(dropped.areas)] } : {}),
    ...(dropped.marks ? { certainty_marks: dropped.marks } : {}), ...(dropped.installs ? { install_histories: dropped.installs } : {}),
  };
  return {
    ...made, from, walls: copy.walls.length, rooms, ...(roofs.length ? { roofs } : {}), ...(ceiling ? { ceiling: 'moved up with the roof' } : {}),
    ...(left.length ? { not_copied: left } : {}), ...(Object.keys(lost).length ? { dropped: lost } : {}),
  };
}
