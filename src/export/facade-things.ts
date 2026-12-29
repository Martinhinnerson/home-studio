// What stands and hangs outside a building, for its facade drawings (#907): garden furniture and other pieces at its walls
// or on its decks and balconies, the blinds and shutters outside its windows, and its outdoor lamps at the height they
// are mounted. Pieces and lamps are drawn as their silhouette (silhouette.ts), made of the same geometry as the 3D model;
// blinds as their box, slats and rail, as far down as the model shows them. What is fixed to the building is always drawn:
// blinds, its lamps, and a floor's pieces said to be part of its outside (`exterior: true` or `shell`: an awning, a sign).
// The rest is loose and only drawn when asked for (`loose`), as it can cover the doors and windows a permit drawing is
// to show; until then it is named as left out. Glass is seen through, as a railing's is. Never drawn: plants (they would hide the house,
// and look otherwise next year), what lies flat on the ground, and what stands further away than REACH from the building.
// A blind on the inside is not drawn: a window on a facade is a dark pane, not looked into, and what hangs behind it is
// furnishing. Pure; the model files are read beforehand (facadeModels), and a piece whose file was not read is a box.

import { toOwn, toSite, type SiteFrame } from '../core/frame.ts';
import { isMarker, type Floor, type House, type Item, type P2 } from '../core/spec.ts';
import { HOUSE_MODEL } from '../core/model-spec.ts';
import { mainFloors } from '../core/outbuild.ts';
import { coveringSide } from '../geom/coverings.ts';
import { buildThing, defaultSize, drawnFromModel } from '../geom/furniture.ts';
import { placeSpec } from '../geom/furniture-library.ts';
import { B, TYPES, sz } from '../geom/furniture-shapes.ts';
import { buildLamp } from '../geom/lamps.ts';
import { Materials } from '../geom/materials.ts';
import { Mesh, type V3 } from '../geom/mesh.ts';
import { bindOverheadDoors } from '../geom/overhead-door.ts';
import type { SceneNode } from '../geom/scene.ts';
import { inside } from '../geom/site-shape.ts';
import { standing } from '../geom/outdoor-level.ts';
import type { ReadFile } from '../io/contracts.ts';
import type { SeenTriangle, ThingKind } from './hidden-lines.ts';
import { between, silhouette } from './silhouette.ts';

/** How far from a building's walls a thing is still drawn with it, metres. */
export const REACH = 2;
const FLAT = 0.06;                       // what is no higher than this lies on the ground
const PLANTS = new Set(['tree', 'bush', 'hedge', 'flowerbed']);
const LOOSE_LAMPS = new Set(['bollard', 'spot', 'string', 'floor', 'table', 'mushroom', 'ball', 'candles']);   // stand on something, or hang between things
const OUTDOOR_LAMPS = new Set(['lantern', 'bollard', 'string', 'spot']);   // outdoors unless the lamp says otherwise, as buildLamp has it

/** Pieces drawn from a model file, by what they are (not where): their parts at the origin; null when the file could not be read. */
export type FacadeModels = ReadonlyMap<string, SceneNode[] | null>;
/** In the building's own coordinates. `whole`: drawn as it is, not as a silhouette. */
export interface OutsideThing { of: ThingKind; name: string; tris: [V3, V3, V3][]; whole?: true; mats?: string[]; /** which of the triangles are glass */ clear?: boolean[]; /** on the ground, not on a deck or a wall */ stands?: true }

const byRect = (it: Item): Item => {
  if (!it.rect || it.at) return it;
  const [x0, y0, x1, y1] = it.rect.map(Number) as [number, number, number, number];
  return { ...it, at: [(x0 + x1) / 2, (y0 + y1) / 2], size: [Math.abs(x1 - x0), Math.abs(y1 - y0), ...((it.size as number[] | undefined) ?? []).slice(2)] } as Item;
};
const typeOf = (it: Item) => String(it.type || 'box');
const ownModel = (it: Item) => typeof it.model === 'string' && it.model.startsWith(HOUSE_MODEL);
const fromFile = (house: House, it: Item) => typeOf(it) === 'import' || (!ownModel(it) && drawnFromModel(it, house.defaults?.furniture));
/** The piece itself, wherever it stands and whatever it is called. */
const piece = (it: Item): Item => { const { src: _s, uid: _u, name: _n, entity: _e, level: _l, building: _b, ...rest } = it; return { ...rest, at: [0, 0], rot: 0, z: 0 } as unknown as Item; };
const keyOf = (it: Item) => JSON.stringify(piece(it));

/** Said to be part of the floor's outside: fixed to the building, whatever it is. */
const fixed = (it: Item) => it.exterior === true || !!it.shell;
/** Whether a floor's piece stands outside its rooms: on a balcony, by the wall, or said to be part of the outside. */
function standsOutside(f: Floor, it: Item): boolean {
  if (fixed(it)) return true;
  if (!it.at) return false;
  const p = it.at.map(Number) as unknown as P2, on = ([x0, y0, x1, y1]: readonly number[]) => p[0] > x0! && p[0] < x1! && p[1] > y0! && p[1] < y1!;
  if (f.rooms.length) return !f.rooms.some((r) => (r.points ? inside(p, r.points) : r.rects.some(on)));
  const xs = f.walls.flatMap((w) => [w.rect[0], w.rect[2]]), ys = f.walls.flatMap((w) => [w.rect[1], w.rect[3]]);
  return !on([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
}
function floorPieces(house: House, f: Floor): Item[] {
  const { skip } = bindOverheadDoors(f, house);
  return [...f.furniture, ...f.devices].filter((it) => !isMarker(it) && !skip.has(it) && standsOutside(f, it));
}

/** Whether a house has something loose outside, for a dialog to ask about. */
export const hasLoose = (house: House): boolean => house.site.outdoor.some((it) => !PLANTS.has(typeOf(it)))
  || house.floors.some((f) => f.lamps.some((l) => outdoors(l) && LOOSE_LAMPS.has(String(l.kind))) || floorPieces(house, f).some((it) => !fixed(it)));
const outdoors = (lp: Item) => (lp.outdoor !== undefined ? lp.outdoor === true : OUTDOOR_LAMPS.has(String(lp.kind ?? 'ceiling')));

/** Reads the model files of the pieces that may be drawn. One that cannot be read is no error: it is drawn as a box. */
export async function facadeModels(house: House, readFile: ReadFile, loose = false): Promise<FacadeModels> {
  const out = new Map<string, SceneNode[] | null>(), mats = new Materials(house.materials, true);
  for (const own of [...(loose ? house.site.outdoor : []), ...house.floors.flatMap((f) => floorPieces(house, f)).filter((it) => loose || fixed(it))]) {
    const it = byRect(own), key = keyOf(it);
    if (PLANTS.has(typeOf(it)) || !fromFile(house, it) || out.has(key)) continue;
    try { const r = await buildThing(piece(it), { house, floor: null, z: 0, zBase: 0, ground: false, mats, readFile }); out.set(key, [...r.nodes, ...(r.exterior ?? [])]); }
    catch { out.set(key, null); }
  }
  return out;
}

/** A piece's parts at the origin; `box`: its size only. null: nothing says how large it is. */
function partsOf(house: House, it: Item, mats: Materials, models?: FacadeModels): { nodes: SceneNode[]; box?: true } | null {
  const t = typeOf(it), mesh = new Mesh(), nodes = [{ name: t, mesh }];
  if (fromFile(house, it)) {
    const read = models?.get(keyOf(it));
    if (read) return { nodes: read };
    if (t === 'import' && !it.size) return null;
  } else if (ownModel(it)) {
    const id = String(it.model).slice(HOUSE_MODEL.length), spec = house.models && Object.hasOwn(house.models, id) ? house.models[id] : undefined;
    if (spec) {
      const [w, d, h] = sz(it, ...spec.size);
      placeSpec(mesh, spec, [w, d, h ?? spec.size[2]], {}, mats);
      return { nodes };
    }
  } else if (Object.hasOwn(TYPES, t)) {
    TYPES[t]!(new B(mesh, mats), it);
    return { nodes };
  }
  const [w, d, h] = sz(it, ...defaultSize(t, it).size);
  mesh.box(-w / 2, -d / 2, w / 2, d / 2, 0, h ?? 0.5, mats.get('white'));
  return { nodes, box: true };
}

function triangles(nodes: readonly SceneNode[], move: (p: V3) => V3, out: [V3, V3, V3][] = [], mats: string[] = [], clear: boolean[] = []): [V3, V3, V3][] {
  for (const n of nodes) {
    const a = (n.rot ?? 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), [lx, ly, lz] = n.loc ?? [0, 0, 0], [kx, ky, kz] = n.scale ?? [1, 1, 1];
    const to = (p: V3): V3 => { const x = p[0] * kx, y = p[1] * ky; return move([lx + x * c - y * s, ly + x * s + y * c, lz + p[2] * kz]); };
    for (const g of n.mesh?.groups.values() ?? []) for (let i = 0; i + 8 < g.pos.length; i += 9) {
      const v = (k: number) => to([g.pos[i + k]!, g.pos[i + k + 1]!, g.pos[i + k + 2]!]);
      out.push([v(0), v(3), v(6)]); mats.push(g.material.key); clear.push(!!g.material.extras.glass || g.material.alpha < 0.6);
    }
    triangles(n.children ?? [], to, out, mats, clear);
  }
  return out;
}

/** The floor without the blinds inside its windows: they are not to be seen on a facade. */
export function withoutInsideBlinds(f: Floor): Floor {
  const inner = (o: Floor['walls'][number]['ops'][number]) => !!o.covering && coveringSide(o.covering) === 'in';
  return f.walls.some((w) => w.ops.some(inner)) ? { ...f, walls: f.walls.map((w) => (w.ops.some(inner) ? { ...w, ops: w.ops.map((o) => (inner(o) ? { ...o, covering: undefined } : o)) } : w)) } : f;
}

/** A blind as it is drawn: its slats, or its folds, are one sheet from the box down to the rail. */
function blindOf(n: SceneNode): SceneNode {
  const sheets = new Map<string, { lo: V3; hi: V3; mat: SceneNode }>(), children: SceneNode[] = [];
  for (const c of n.children ?? []) {
    const kind = String(c.extras?.cover_part ?? ''), k = c.scale ?? [1, 1, 1], b = c.mesh?.bounds();
    if (!b || k[2] < 0.001) continue;                                        // rolled up into its box
    if (kind === 'bar') { children.push(c); continue; }
    const s = sheets.get(kind) ?? { lo: [Infinity, Infinity, Infinity] as V3, hi: [-Infinity, -Infinity, -Infinity] as V3, mat: c };
    for (let i = 0; i < 3; i++) for (const v of [b.min[i]!, b.max[i]!]) { const p = (c.loc?.[i] ?? 0) + v * k[i]!; s.lo[i] = Math.min(s.lo[i]!, p); s.hi[i] = Math.max(s.hi[i]!, p); }
    sheets.set(kind, s);
  }
  for (const [name, { lo, hi, mat }] of sheets) {
    const mesh = new Mesh();
    mesh.box(lo[0], lo[1], hi[0], hi[1], lo[2], hi[2], [...mat.mesh!.groups.values()][0]!.material);
    children.push({ name, mesh });
  }
  return { ...n, children };
}

interface Around {
  building: string | null;
  frame?: SiteFrame;
  mats: Materials;
  /** The outer walls of a building and the decks at the one drawn, in plan, in the site's coordinates. */
  walls: (building: string | null) => P2[][];
  decks: readonly P2[][];
  buildings: readonly (string | null)[];
  apart: (p: readonly P2[], q: readonly P2[]) => number;
  surface: (x: number, y: number) => number;
  /** The nodes of this building's floors: its blinds are among them. */
  nodes: readonly SceneNode[];
  /** Outdoor items that are in the drawing already. */
  drawn: ReadonlySet<Item>;
  models?: FacadeModels;
  /** Draw what is not fixed to the building too. */
  loose?: boolean;
}

/** Everything outside one building; `left`: what of it is not drawn, `boxes`: what is drawn as a box only. */
export function outsideThings(house: House, a: Around, left: Set<string>, boxes: Set<string>): OutsideThing[] {
  const out: OutsideThing[] = [], cache = new Map<string | null, P2[][]>();
  const wallsOf = (b: string | null) => cache.get(b) ?? cache.set(b, a.walls(b)).get(b)!;
  const away = (box: P2[], b: string | null) => wallsOf(b).reduce((m, w) => Math.min(m, a.apart(box, w)), Infinity);
  /** Whether what has these corners is this building's: near it, and nearer to it than to another. */
  const here = (tris: readonly (readonly V3[])[], says?: unknown): boolean => {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const t of tris) for (const [x, y] of t) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    const box = ([[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as P2[]), mine = away(box, a.building);
    if (mine > REACH && !a.decks.some((d) => a.apart(box, d) === 0)) return false;
    if (typeof says === 'string') return says === (a.building ?? 'house');
    const me = a.buildings.indexOf(a.building);
    return a.buildings.every((b, i) => { if (b === a.building) return true; const d = away(box, b); return i < me ? mine < d : mine <= d; });
  };
  const own = (t: [V3, V3, V3][]) => (a.frame ? t.map((p) => p.map((v): V3 => { const [x, y] = toOwn(a.frame, v); return [x, y, v[2]]; }) as [V3, V3, V3]) : t);
  const inSite = (f?: SiteFrame) => (p: V3): V3 => { const [x, y] = f ? toSite(f, p) : p; return [x, y, p[2]]; };

  const stands = (tris: readonly (readonly V3[])[]): { stands?: true } => {
    let [x0, y0, z0, x1, y1] = [Infinity, Infinity, Infinity, -Infinity, -Infinity];
    for (const t of tris) for (const [x, y, z] of t) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); z0 = Math.min(z0, z); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    return z0 < a.surface((x0 + x1) / 2, (y0 + y1) / 2) + 0.1 ? { stands: true } : {};
  };
  const put = (raw: Item, base: number, f: SiteFrame | undefined, whenLeft: string) => {
    const it = byRect(raw), got = partsOf(house, it, a.mats, a.models), at = typeOf(it) === 'import' ? [0, 0] : it.at?.map(Number);
    if (!got || !at) { if (got === null) left.add('own models'); return; }
    const clear: boolean[] = [], tris = triangles([{ name: '', loc: [at[0]!, at[1]!, base + (typeOf(it) === 'import' ? 0 : Number(it.z ?? 0))], rot: typeOf(it) === 'import' ? 0 : Number(it.rot ?? 0), children: got.nodes }], inSite(f), [], [], clear);
    let z0 = Infinity, z1 = -Infinity;
    for (const t of tris) for (const p of t) { z0 = Math.min(z0, p[2]); z1 = Math.max(z1, p[2]); }
    if (!(z1 - z0 > FLAT) || !here(tris, it.building)) { left.add(whenLeft); return; }
    const name = String(it.name ?? typeOf(it).replace(/_/g, ' '));
    if (got.box) boxes.add(name);
    out.push({ of: 'outdoor', name, tris: own(tris), clear, ...stands(tris) });
  };
  const zs = mainFloors(house.floors).map((f) => f.z), ground = Math.min(...(zs.some((z) => z >= -1e-6) ? zs.filter((z) => z >= -1e-6) : zs));
  for (const it of house.site.outdoor) {
    if (a.drawn.has(it)) continue;
    const p = byRect(it).at?.map(Number);
    if (PLANTS.has(typeOf(it)) || !a.loose) left.add('garden');
    else put(standing(house, it), typeOf(it) === 'import' ? ground : p ? a.surface(p[0]!, p[1]!) : 0, undefined, 'garden');
  }
  const noFiles: ReadFile = async (p) => { throw new Error(p); };
  for (const f of house.floors) {
    const mine = (f.building ?? null) === a.building;
    if (mine) for (const it of floorPieces(house, f)) if (!a.drawn.has(it) && (a.loose || fixed(it))) put(it, f.z, f.frame, fixed(it) ? 'own models' : 'garden');
    for (const lp of f.lamps) {
      const kind = String(lp.kind ?? 'ceiling');
      if (!outdoors(lp)) continue;
      if (!a.loose && LOOSE_LAMPS.has(kind)) { if (mine) left.add('outdoor lamps'); continue; }
      // each post is a thing of its own, and each stretch of a string of lights
      const pts = (lp.points ?? []) as unknown[], line = kind === 'string' || kind === 'strip';
      const each = kind === 'bollard' || kind === 'spots' ? pts.map((p) => ({ ...lp, points: [p] })) : line ? pts.slice(1).map((p, i) => ({ ...lp, points: [pts[i], p] })) : [lp];
      for (const one of each) {
        const r = buildLamp(one as Item, { house, floor: f, z: f.z, zBase: 0, ground: false, mats: a.mats, readFile: noFiles });
        const tris = triangles([...r.nodes, ...(r.exterior ?? [])], inSite(f.frame));
        if (!tris.length) continue;                                          // part of a model, which is drawn
        if (here(tris)) out.push({ of: 'lamps', name: String(lp.name ?? kind), tris: own(tris), ...stands(tris) });
        else if (mine) left.add('outdoor lamps');
      }
    }
  }
  for (const n of a.nodes) if (n.extras?.cover !== undefined) {
    const mats: string[] = [], tris = triangles([blindOf(n)], (p) => p, [], mats);
    out.push({ of: 'blinds', name: n.name, tris, whole: true, mats });
  }
  return out;
}

const OVER = 0.3;                        // what stands so much higher than the ground line stands on a slope that is not drawn
/** The things as they are seen from one side, for visibleLines. `first`: their first part's number. `ground`: the ground
 *  line, which is the ground at the building's foot: of what stands further off than the wall (`wall`: how far away that is)
 *  it hides what is under it, and what stands on higher ground would float over it, so that is left out and named. */
export function seenThings(things: readonly OutsideThing[], see: (p: V3) => V3, first: number, wall: number, ground: (from: number, to: number) => (x: number) => number): { tris: SeenTriangle[]; left: string[] } {
  const all = things.map((t) => t.tris.map((p) => p.map(see) as [V3, V3, V3])), left = new Set<string>();
  const range = (list: readonly (readonly V3[])[], k: 0 | 1 | 2) => { let a = Infinity, b = -Infinity; for (const t of list) for (const p of t) { a = Math.min(a, p[k]); b = Math.max(b, p[k]); } return [a, b] as const; };
  const line = ground(...range(all.flat(), 0));
  const tris = things.flatMap(({ of, whole, mats, clear, stands }, i): SeenTriangle[] => {
    const seen = all[i]!, part = first + i;
    if (whole) return seen.map((p, k) => ({ p, mat: mats?.[k] ?? of, part, of }));
    let cut = (list: readonly (readonly V3[])[]) => list;
    if (stands) {
      const [x0, x1] = range(seen, 0), low = range(seen, 1)[0], foot = line((x0 + x1) / 2);
      if (low > foot + OVER) { left.add(of === 'lamps' ? 'outdoor lamps' : 'garden'); return []; }
      if (low < foot && range(seen, 2)[0] > wall) cut = (list) => list.map((t) => between(t, foot, Infinity, 1)).filter((t) => t.length > 2);
    }
    const card = (glass: boolean) => { const own = cut(seen.filter((_, k) => !!clear?.[k] === glass)); return own.length ? silhouette(own) : []; };
    return [...card(false).map((p) => ({ p, mat: of, part, of, card: true })), ...(clear?.some(Boolean) ? card(true).map((p) => ({ p, mat: 'glass', part, of, card: true, clear: true })) : [])];
  });
  return { tris, left: [...left] };
}
