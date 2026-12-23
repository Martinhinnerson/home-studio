// Room lighting report (G2, #257): per room lux min/avg/max/uniformity from the lamps that state their output
// (`lumens`, `lm_m`, or `watts` at LIGHT_EFFICACY lm/W when a lamp has neither). Direct light only; see geom/photometry.ts.
import type { Floor, House, Item, P2 } from './spec.ts';
import { loadHouse, problemText } from './index.ts';
import { roomGeometry } from '../geom/room-geometry.ts';
import { advise, candelaFunction, roomIlluminance, roomTarget, type Advice, type PointSource, type Scene, type StripSource, type V3 } from '../geom/photometry.ts';

export const LIGHT_EFFICACY = 90;   // lm/W assumed for a lamp that gives watts but no lumens
const OUT: Record<string, [number, number]> = { n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] };

export class LightingError extends Error {
  constructor(readonly code: 'invalid_input' | 'not_found', message: string) { super(message); }
}

export interface RoomLighting {
  floor: string; room: string; name: string; area: number;
  lamps: number; lumens: number; watts: number | null; wattsPerM2: number | null;
  lux: { min: number; avg: number; max: number; uniformity: number } | null;
  target: { label: string; lux: [number, number] } | null;
  advice: Advice;
  notes: string[];
}
export interface LightingReport { plane: number; rooms: RoomLighting[]; unrated: string[]; notes: string[] }

/** Light sources of one lamp (floor-local metres, z above the floor), and their lumens. null: the lamp states no output. */
export function lampScene(l: Item, floor: Floor): { scene: Scene; lumens: number; at: P2[]; notes: string[] } | null {
  const kind = String(l.kind ?? 'ceiling');
  const notes: string[] = [];
  const pts = ((l.points ?? (l.at ? [l.at] : [])) as number[][]).filter((p) => Array.isArray(p) && p.length >= 2);
  if (!pts.length || l.mesh === false) return null;
  const watts = l.watts === undefined ? undefined : Number(l.watts);
  const ceil = floor.height;
  const scene: Scene = { points: [], strips: [] };
  if (kind === 'strip') {
    const lmPerM = l.lm_m !== undefined ? Number(l.lm_m) : undefined;
    if (!lmPerM) return null;
    const z = l.z !== undefined ? Number(l.z) : ceil - 0.1;
    const dir = String(l.dir ?? 'down');
    let aim: V3 = [0, 0, -1];
    if (dir === 'up') { aim = [0, 0, 1]; notes.push('an upward strip (cove) lights the ceiling: no direct light on the plane, indirect light is not modelled yet'); }
    else if (dir === 'out') { const [ox, oy] = OUT[String(l.out ?? 's')] ?? OUT.s; aim = [ox, oy, 0]; }
    const strip: StripSource = { points: pts.map((p) => [p[0], p[1], z] as V3), aim, lmPerM };
    scene.strips.push(strip);
    let len = 0;
    for (let i = 0; i + 1 < pts.length; i++) len += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    return { scene, lumens: lmPerM * len, at: pts.map((p) => [p[0], p[1]] as P2), notes };
  }
  const each = l.lumens !== undefined ? Number(l.lumens) : watts !== undefined ? watts * LIGHT_EFFICACY : undefined;
  if (each === undefined) return null;
  if (l.lumens === undefined) notes.push(`lumens from ${watts} W at ${LIGHT_EFFICACY} lm/W`);
  const recessed = kind === 'spots';
  const z = l.z !== undefined && !recessed ? Number(l.z) : recessed ? ceil - 0.07 : ['ceiling', 'pendant', 'chandelier', 'crystal'].includes(kind) ? ceil - 0.3 : 1.5;
  const aim: V3 = [0, 0, -1];
  const cd = candelaFunction({ lumens: each, beam: l.beam !== undefined ? Number(l.beam) : recessed && l.profile === undefined ? 60 : undefined, profile: l.profile as any });
  let total = 0;
  for (const p of pts) { scene.points.push({ pos: [p[0], p[1], z], aim, candela: cd } as PointSource); total += each; }
  return { scene, lumens: total, at: pts.map((p) => [p[0], p[1]] as P2), notes };
}

export interface LightingOptions { floor?: string; room?: string; plane?: number; step?: number }

export function lightingReport(house: House, o: LightingOptions = {}): LightingReport {
  const plane = o.plane ?? 0;
  const floors = o.floor ? house.floors.filter((f) => f.id === o.floor) : house.floors;
  if (o.floor && !floors.length) throw new LightingError('not_found', `no floor '${o.floor}' (${house.floors.map((f) => f.id).join(', ')})`);
  const rooms: RoomLighting[] = [], unrated: string[] = [];
  for (const f of floors) {
    const rated = f.lamps.map((l) => ({ l, s: lampScene(l, f) }));
    for (const { l, s } of rated) if (!s) unrated.push(`${f.id}: ${l.uid}`);
    for (const r of f.rooms) {
      if (o.room && ![r.key, `${f.id}/${r.key}`, r.name].includes(o.room)) continue;
      const g = roomGeometry(r);
      const scene: Scene = { points: [], strips: [] };
      let lumens = 0, lamps = 0, watts = 0, anyWatts = false;
      const notes: string[] = [];
      for (const { l, s } of rated) {
        if (!s || !s.at.some((p) => g.contains(p))) continue;   // a lamp lights the room it stands in (walls are not modelled)
        scene.points.push(...s.scene.points); scene.strips.push(...s.scene.strips);
        lumens += s.lumens; lamps++; notes.push(...s.notes);
        if (l.watts !== undefined) { watts += Number(l.watts) * (Array.isArray(l.points) && l.kind === 'spots' ? (l.points as unknown[]).length : 1); anyWatts = true; }
      }
      const lux = lamps ? roomIlluminance(scene, { bounds: g.bounds, contains: (p) => g.contains(p) }, { plane, step: o.step }) : null;
      const target = roomTarget(r.key, r.name);
      rooms.push({
        floor: f.id, room: r.key, name: r.name, area: g.area, lamps, lumens, watts: anyWatts ? watts : null, wattsPerM2: anyWatts ? watts / g.area : null,
        lux: lux && { min: lux.min, avg: lux.avg, max: lux.max, uniformity: lux.uniformity }, target, advice: lux ? advise(lux.avg, target) : 'no-target',
        notes: [...new Set(notes)],
      });
    }
  }
  return { plane, rooms, unrated, notes: ['advisory: direct light only (no walls, reflections or daylight); targets are typical values, not a standard'] };
}

export function loadForLighting(source: string): House {
  const loaded = loadHouse(source, { lenient: true });
  if (loaded.problems.length) throw new LightingError('invalid_input', `the house does not load: ${problemText(loaded.problems)}`);
  return loaded.house;
}

const f0 = (v: number) => String(Math.round(v));
export function lightingText(r: LightingReport): string {
  const out = [`illuminance on the plane ${r.plane} m above the floor (advisory)`];
  for (const x of r.rooms) {
    const t = x.target ? ` target ${x.target.label} ${x.target.lux[0]}-${x.target.lux[1]} lx` : '';
    if (!x.lux) { out.push(`${x.floor}/${x.room}: ${x.name} ${x.area.toFixed(1)} m²: no rated lamps${t}`); continue; }
    const w = x.wattsPerM2 === null ? '' : `, ${x.watts!.toFixed(0)} W = ${x.wattsPerM2.toFixed(1)} W/m²`;
    out.push(`${x.floor}/${x.room}: ${x.name} ${x.area.toFixed(1)} m²: min ${f0(x.lux.min)} avg ${f0(x.lux.avg)} max ${f0(x.lux.max)} lx, uniformity ${x.lux.uniformity.toFixed(2)}, ${f0(x.lumens)} lm in ${x.lamps} lamp(s)${w}${t} -> ${x.advice}`);
    for (const n of x.notes) out.push(`    note: ${n}`);
  }
  if (r.unrated.length) out.push(`${r.unrated.length} lamp(s) without lumens, lm_m or watts (or without a fitting): not counted`);
  out.push(r.notes[0]);
  return out.join('\n');
}
