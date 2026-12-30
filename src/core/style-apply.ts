// Apply a home style to a house (#976, docs/home-styles.md): the edit ops that recolour what is there. Walls, floors and
// ceilings by room kind, the trim, kitchen fronts and worktops, sofas, chairs, rugs, beds and wooden furniture, and the
// windows' coverings. Nothing moves and nothing is removed. What the owner keeps (a room keeps all that is in it), what is
// linked to Home Assistant, outdoor shades and shutters, and furniture marked confirmed keep their look, and the plan says so
// (`confirmed` on a wall or window is about its measurements, not its colour, and does not keep it). A plan made on the house it gave is empty: applying twice changes nothing.
// Pure: a raw house and its normalized House in, ops out.
import { faceSegments, type FaceSide } from '../geom/face-segment.ts';
import { LIB } from '../geom/furniture.ts';
import { LIBRARY } from '../geom/materials.ts';
import { roomsOf, wallFaces } from './material-catalogue.ts';
import { openingSrc } from './normalize.ts';
import type { House, Item, Wall } from './spec.ts';
import { coveringFor, roomKindOf, surfacesFor, type HomeStyle, type RoomKind, type StyleMaterial } from './home-style.ts';

type Obj = Record<string, any>;
export type StyleOp = Record<string, unknown> & { op: string };
/** Why it keeps its look, for words of the reader's own (the editor's, #978): the owner kept it (a room: with all in it),
 *  it is marked confirmed, linked to Home Assistant, outdoors, or a kitchen run with one of these in it. */
export type KeptCode = 'owner' | 'room' | 'confirmed' | 'linked' | 'outdoor' | 'run';
export interface StyleKept { ref: string; name?: string; why: string; code: KeptCode; kind?: 'room' | 'wall' | 'window' | 'item' | 'run' }
export interface StylePlan {
  style: string;
  ops: StyleOp[];
  /** Each room in scope with the kind it was taken for. */
  rooms: { floor: string; room: string; kind: RoomKind }[];
  /** What keeps its look, and why. */
  kept: StyleKept[];
  notes: string[];
}
export interface StyleOptions {
  /** Room keys, `floor/key` or names; default every room. Trim is the whole house's and is left out of a room scope. */
  rooms?: string[];
  /** Ids (items, walls, openings, rooms as floor/key) the owner keeps as they are. */
  keep?: string[];
  /** The materials of a plan this one is part of (styleMaterials). */
  materials?: StyleMaterials;
  /** A library model's paint roles (`sofa-3-seat` → fabric, frame), for furniture drawn from a model. */
  modelRoles?: ReadonlyMap<string, readonly string[]>;
}

const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'colour';
/** Things that are never recoloured: screens and what Home Assistant draws. */
const FIXED_TYPES = new Set(['tv', 'screen', 'fridge', 'washer', 'dryer', 'dishwasher', 'oven', 'toilet', 'washbasin', 'bathtub', 'shower', 'radiator', 'plant']);
const WOODEN = new Set(['table', 'round_table', 'desk', 'sideboard', 'bookcase', 'chair', 'bench']);
/** A cushion on its own (not a bench or chair with one), and mats by a door, which stay as they are. */
const CUSHION = /^(pillow|cushion|kudde)/i, NOT_CUSHION = /bench|chair|sofa|bänk|stol|soffa/i, DOORMAT = /door ?mat|dörrmatta/i;

/** A style's colours as materials of the house: `mat` gives the id one goes by and `defs` collects the ops that make those the
 *  house lacks. One of these for all that is planned together (a look and new furniture, #977), so nothing is made twice. */
export interface StyleMaterials { mat: (m: StyleMaterial | undefined) => string | undefined; defs: StyleOp[] }
export function styleMaterials(raw: Obj, style: HomeStyle): StyleMaterials {
  const own: Obj = isObj(raw.materials) ? raw.materials : {}, defs: StyleOp[] = [];
  const ids = new Map<string, string>();   // swatch key -> material id, within this plan
  const prefix = style.id.replace(/-/g, '_');
  /** The id a style material goes by in the house: a library id as it is, a swatch as a house material of its own. */
  const mat = (m: StyleMaterial | undefined): string | undefined => {
    if (m === undefined) return undefined;
    if (typeof m === 'string') return m;
    const fields: Obj = { color: m.color.toLowerCase(), ...(m.name ? { name: m.name } : {}), ...(m.like ? { like: m.like } : {}), ...(m.paint ? { paint: m.paint } : {}),
      ...(m.rough !== undefined ? { rough: m.rough } : {}), ...(m.metal !== undefined ? { metal: m.metal } : {}) };
    const key = JSON.stringify(fields);
    if (ids.has(key)) return ids.get(key)!;
    const base = `${prefix}_${slug(m.name ?? m.color)}`;
    // another swatch of this style with the same name gets the next free id; the house's own material of that id follows
    let id = base;
    for (let n = 2; [...ids.values()].includes(id); n++) id = `${base}_${n}`;
    ids.set(key, id);
    const now = own[id];
    if (!isObj(now)) defs.push({ op: 'material.add', id, ...fields });
    else if (!same(now, fields)) defs.push({ op: 'material.set', id, ...fields, ...Object.fromEntries(['like', 'paint', 'rough', 'metal', 'name'].filter((k) => now[k] !== undefined && fields[k] === undefined).map((k) => [k, null])) });
    return id;
  };
  return { mat, defs };
}

/** The ops that put `style` on the house. `h` is `normalize(raw)` itself (not a copy from HouseDocument.house), so that its
 *  openings say where in the file they are. */
export function planStyle(raw: Obj, h: House, style: HomeStyle, o: StyleOptions = {}): StylePlan {
  const ops: StyleOp[] = [], kept: StyleKept[] = [], notes: string[] = [];
  const keep = new Set(o.keep ?? []);
  const own: Obj = isObj(raw.materials) ? raw.materials : {};
  const { mat, defs } = o.materials ?? styleMaterials(raw, style);

  // which rooms, and their kinds
  const scope = o.rooms?.length ? new Set(o.rooms) : null;
  const found = new Set<string>();
  const kinds = new Map<string, RoomKind>();   // floor|label -> kind
  const roomsByFloor = h.floors.map((f, fi) => roomsOf(h, fi).filter((r) => {
    const room = f.rooms[r.ri]!;
    const by = [room.key, `${f.id}/${room.key}`, room.name].find((n) => scope?.has(n));
    if (scope && by === undefined) return false;
    if (by !== undefined) found.add(by);
    return true;
  }));
  if (scope) { const missing = [...scope].filter((r) => !found.has(r)); if (missing.length) throw new Error(`no room ${missing.map((m) => `'${m}'`).join(', ')}`); }
  const rooms: StylePlan['rooms'] = [];
  h.floors.forEach((f, fi) => {
    for (const r of roomsByFloor[fi]!) {
      const room = f.rooms[r.ri]!;
      const kind = roomKindOf({ key: room.key, name: room.name, area: room.area ?? undefined });
      kinds.set(`${f.id}|${r.label}`, kind);
      rooms.push({ floor: f.id, room: room.key, kind });
    }
  });
  const kindOf = (floor: string, label: string | null) => (label ? kinds.get(`${floor}|${label}`) : undefined);
  /** Rooms the owner keeps (floor|label): their floor, ceiling, walls, windows and furniture stay as they are. */
  const keptRooms = new Set<string>();
  h.floors.forEach((f, fi) => { for (const r of roomsByFloor[fi]!) { const room = f.rooms[r.ri]!; if (keep.has(`${f.id}/${room.key}`) || keep.has(room.key)) keptRooms.add(`${f.id}|${r.label}`); } });
  const isKept = (floor: string, label: string | null | undefined) => !!label && keptRooms.has(`${floor}|${label}`);

  // the trim (skirting, casings, linings) is one material of the whole house
  if (!scope) {
    const want = surfacesFor(style, 'default').trim;
    const id = typeof want === 'string' ? want : undefined;
    if (id && id !== 'trim') notes.push(`trim is the house's own material 'trim'; '${id}' is a library material, so its colour ${LIBRARY[id]?.[1] ?? ''} is used`);
    const sw = typeof want === 'string' ? { color: LIBRARY[want]?.[1] ?? '#ffffff', name: LIBRARY[want]?.[0] ?? want } : want;
    const fields: Obj = { color: sw.color.toLowerCase(), ...(sw.name ? { name: sw.name } : {}), ...('paint' in sw && sw.paint ? { paint: sw.paint } : {}) };
    const now = own.trim;
    if (!isObj(now)) defs.push({ op: 'material.add', id: 'trim', ...fields });
    else if (!same(now, fields)) defs.push({ op: 'material.set', id: 'trim', ...fields, ...(now.paint !== undefined && !fields.paint ? { paint: null } : {}) });
  } else notes.push('trim is one material of the whole house: left as it is when only some rooms are styled');

  h.floors.forEach((f, fi) => {
    const fraw = raw.floors?.[fi];
    if (!isObj(fraw)) return;
    const inScope = roomsByFloor[fi]!;
    const scoped = new Set(inScope.map((r) => r.label));

    // floors and ceilings
    for (const r of inScope) {
      const room = f.rooms[r.ri]!, rr = rawAt(raw, room.src);
      const ref = `${f.id}/${room.key}`;
      if (isKept(f.id, r.label)) { kept.push({ ref, name: room.name, why: 'kept by the owner, with all that is in it', code: 'room', kind: 'room' }); continue; }
      const s = surfacesFor(style, kindOf(f.id, r.label)!);
      const set: Obj = {};
      const floorM = mat(s.floor), ceil = mat(s.ceiling);
      if (floorM && rr?.floor !== floorM) set.material = floorM;
      if (ceil && rr?.ceiling !== ceil && !(ceil === 'ceiling' && rr?.ceiling === undefined)) set.ceiling = ceil;
      if (Object.keys(set).length) ops.push({ op: 'room.set', room: room.key, floor: f.id, ...set });
    }

    // wall faces: each face that looks into rooms in scope takes the walls of the room it shows most of
    const all = roomsOf(h, fi);
    const faces = wallFaces(h, fi, all);
    const byWall = new Map<number, typeof faces>();
    for (const face of faces) byWall.set(face.wi, [...(byWall.get(face.wi) ?? []), face]);
    for (const [wi, list] of byWall) {
      const w = list[0]!.wall, wraw = fraw.walls?.[wi];
      const ref = isObj(wraw) && typeof wraw.id === 'string' ? wraw.id : `${f.id}.walls[${wi}]`;
      const finish: Obj = {}, paints: StyleOp[] = [];
      for (const face of list) {
        const len = new Map<string, number>();
        for (const s of face.samples) if (s.room) len.set(s.room, (len.get(s.room) ?? 0) + s.dl);
        if (!len.size) continue;   // the outside: the façade is not the style's
        const shown = [...len.keys()];
        if (scope && shown.some((l) => !scoped.has(l))) {
          if (shown.some((l) => scoped.has(l))) notes.push(`${ref} ${face.side}: also faces ${shown.filter((l) => !scoped.has(l)).join(', ')}, outside the rooms given; left as it is`);
          continue;
        }
        if (keep.has(ref)) { kept.push({ ref, why: 'kept by the owner', code: 'owner', kind: 'wall' }); break; }
        const keptHere = shown.filter((l) => isKept(f.id, l));
        if (keptHere.length === shown.length) continue;   // only kept rooms look at it
        const wantOf = (l: string) => mat(surfacesFor(style, kindOf(f.id, l)!).walls)!;
        const fin: Obj = isObj(wraw) && isObj(wraw.finish) ? wraw.finish : {};
        const key = face.keys.find((k) => fin[k] !== undefined) ?? face.keys[0]!;
        if (new Set(shown.map(wantOf)).size > 1 || keptHere.length) {
          // rooms side by side along one face: each room's part is painted as wall.paint does it, segment by segment;
          // a kept room's part is left as it is
          if (keptHere.length) notes.push(`${ref} ${face.side}: also faces ${keptHere.join(', ')}, which is kept; only the other rooms' part is painted`);
          const wIndex = f.walls.findIndex((x) => x.src === w.src);
          const fromAt = alongOf(wraw);
          for (const seg of faceSegments(f.walls, wIndex, face.side as FaceSide, f)) {
            const mid = (seg.a + seg.b) / 2;
            const sample = face.samples.find((x) => Math.abs(fromAt(x.at) - mid) <= x.dl / 2 + 1e-6) ?? face.samples.reduce((p, x) => (Math.abs(fromAt(x.at) - mid) < Math.abs(fromAt(p.at) - mid) ? x : p));
            if (!sample.room || isKept(f.id, sample.room)) continue;
            const want = wantOf(sample.room);
            if (effective(w, face.side, sample.at, face.H) !== want) paints.push({ op: 'wall.paint', wall: ref, side: key, material: want, at: Math.round(mid * 1000) / 1000 });
          }
          continue;
        }
        const want = wantOf(shown[0]!);
        const now = fin[key];
        if (typeof now === 'string') { if (now !== want) finish[key] = want; }
        else if (Array.isArray(now)) {
          // bands (tiles to 1.5 m) stay; the plain material under them is the style's
          const at = now.findIndex((e) => typeof e === 'string');
          if (at >= 0 ? now[at] !== want : true) finish[key] = at >= 0 ? now.map((e, j) => (j === at ? want : e)) : [want, ...now];
          // a full-height band of another colour (painted before) would hide it
          if (effective(w, face.side, face.samples[Math.floor(face.samples.length / 2)]!.at, face.H) !== want && finish[key] === undefined) finish[key] = [want, ...now.filter((e) => !isFull(e))];
        } else if ((w.material ?? 'wall') !== want) finish[key] = want;
      }
      if (Object.keys(finish).length) ops.push({ op: 'wall.set', wall: ref, finish });
      ops.push(...paints);

      // the windows' coverings, by the room they look into
      const openings: unknown[] = isObj(wraw) && Array.isArray(wraw.openings) ? wraw.openings : [];
      for (const op of w.ops) {
        if (op.kind !== 'window') continue;
        const src = openingSrc(op), j = Number(/openings\[(\d+)\]$/.exec(src ?? '')?.[1] ?? -1), oraw = openings[j];
        if (!isObj(oraw)) continue;
        const mid = (op.a + op.b) / 2;
        const label = list.flatMap((fc) => fc.samples.filter((s) => s.room && Math.abs(s.at - mid) <= (op.b - op.a) / 2)).map((s) => s.room!)[0];
        if (!label || !scoped.has(label) || isKept(f.id, label)) continue;
        const oref = typeof oraw.id === 'string' ? oraw.id : src!;
        const c = isObj(oraw.covering) ? oraw.covering : undefined;
        if (keep.has(oref)) { kept.push({ ref: oref, why: 'kept by the owner', code: 'owner', kind: 'window' }); continue; }
        if (c?.entity) { kept.push({ ref: oref, why: `its ${c.type ?? 'covering'} is linked to Home Assistant (${c.entity})`, code: 'linked', kind: 'window' }); continue; }
        if (c && (c.side === 'out' || (c.type === 'shutter' && c.side !== 'in'))) { kept.push({ ref: oref, why: `its ${c.type} is outdoors: not the style's`, code: 'outdoor', kind: 'window' }); continue; }
        const type = coveringFor(style, kindOf(f.id, label)!);
        if (type === 'none') { if (c) notes.push(`${oref}: the style leaves windows in ${label} bare; its ${c.type} stays (nothing is removed)`); continue; }
        const m = mat(type === 'curtain' ? style.textiles.curtains : style.textiles.blinds ?? style.textiles.curtains);
        const want: Obj = { type, ...(m ? { material: m } : {}) };
        if (!c || c.type !== want.type || c.material !== want.material) ops.push({ op: 'opening.set', opening: oref, covering: want });
      }
    }

    // furniture
    const kitchenRuns = new Map<string, Item>();
    /** Runs with a unit that is kept or confirmed: kitchen.style paints the whole run, so the whole run stays. */
    const keptRuns = new Map<string, string>();
    for (const it of f.furniture) {
      const iraw = rawAt(raw, it.src);
      if (!isObj(iraw)) continue;
      const at = Array.isArray(it.at) ? (it.at as [number, number]) : it.rect ? ([(it.rect[0] + it.rect[2]) / 2, (it.rect[1] + it.rect[3]) / 2] as [number, number]) : null;
      const room = at ? all.find((r) => r.contains(at)) : undefined;
      const runOf = it.type === 'kitchen_unit' && typeof iraw.run === 'string' ? iraw.run : null;
      if (scope && (!room || !scoped.has(room.label))) {   // a run reaching outside the rooms given is left whole
        if (runOf && !keptRuns.has(runOf)) keptRuns.set(runOf, `${it.uid} (outside the rooms given)`);
        continue;
      }
      if (room && isKept(f.id, room.label)) {   // a kept room's furniture: said once, with the room
        if (runOf && !keptRuns.has(runOf)) keptRuns.set(runOf, `${it.uid} (in the kept room ${room.label})`);
        continue;
      }
      const set = recolour(it, iraw, style, mat, o.modelRoles);
      if (!set) continue;
      const name = typeof iraw.name === 'string' ? iraw.name : undefined;
      const why = keep.has(it.uid) ? 'kept by the owner' : iraw.confirmed !== undefined ? 'marked confirmed: it is as it is' : null;
      if (why) {
        kept.push({ ref: it.uid, name, why, code: keep.has(it.uid) ? 'owner' : 'confirmed', kind: 'item' });
        if (it.type === 'kitchen_unit' && typeof iraw.run === 'string' && !keptRuns.has(iraw.run)) keptRuns.set(iraw.run, it.uid);
        continue;
      }
      if (it.type === 'kitchen_unit' && typeof iraw.run === 'string') { kitchenRuns.set(iraw.run, it); continue; }
      const change = Object.fromEntries(Object.entries(set).filter(([k, v]) => iraw[k] !== v));
      if (Object.keys(change).length) ops.push({ op: 'item.set', id: it.uid, ...change });
    }
    for (const [run] of kitchenRuns) {
      if (keptRuns.has(run)) { kept.push({ ref: `${f.id}/run:${run}`, name: run, code: 'run', kind: 'run', why: `the kitchen run '${run}' is styled as one, and ${keptRuns.get(run)} in it is not to change: the whole run stays` }); continue; }
      const units = f.furniture.filter((u) => u.type === 'kitchen_unit' && rawAt(raw, u.src)?.run === run).map((u) => rawAt(raw, u.src)!);
      const want: Obj = { material: mat(style.kitchen.fronts), worktop: mat(style.kitchen.worktop), ...(style.kitchen.handles ? { metal: mat(style.kitchen.handles) } : {}) };
      const change = Object.fromEntries(Object.entries(want).filter(([k, v]) => v !== undefined && units.some((u) => (k === 'worktop' && u.worktop === false) ? false : u[k] !== v)));
      if (Object.keys(change).length) ops.push({ op: 'kitchen.style', run, floor: f.id, ...change });
    }
  });

  return { style: style.id, ops: [...defs, ...ops], rooms, kept, notes };
}

/** The keys of one piece of furniture that the style colours, or null for a piece it leaves alone. */
function recolour(it: Item, iraw: Obj, style: HomeStyle, mat: (m: StyleMaterial | undefined) => string | undefined, roles?: ReadonlyMap<string, readonly string[]>): Obj | null {
  const t = it.type;
  if (FIXED_TYPES.has(t) || DOORMAT.test(`${iraw.model ?? ''} ${iraw.name ?? ''}`)) return null;
  const model = typeof iraw.model === 'string' ? iraw.model : '';
  const libRoles = model.startsWith('lib:') ? roles?.get(model.slice(4)) : undefined;
  const main = LIB[t]?.[2];
  /** Where a role's colour goes on this piece: its own key, `material` when that paints the role, or nowhere. */
  const put = (out: Obj, role: string, m: StyleMaterial | undefined) => {
    const id = mat(m);
    if (!id) return;
    if (iraw[role] !== undefined) out[role] = id;
    else if (main === role && (iraw.material !== undefined || !model)) out.material = id;
    else if (libRoles?.includes(role) || (!model && LIB[t]?.[3]?.[role] !== undefined)) out[role] = id;
  };
  const out: Obj = {};
  if (t === 'kitchen') { out.material = mat(style.kitchen.fronts); if (iraw.upper_material !== undefined) out.upper_material = out.material; if (iraw.worktop !== false) out.worktop = mat(style.kitchen.worktop); return out; }
  if (t === 'kitchen_unit') { out.material = mat(style.kitchen.fronts); if (iraw.worktop !== false && iraw.worktop !== undefined) out.worktop = mat(style.kitchen.worktop); return out; }
  if (t === 'sofa') { put(out, 'fabric', style.textiles.sofa); put(out, 'metal', style.metal); }
  else if (t === 'armchair') { put(out, 'fabric', style.textiles.armchair ?? style.textiles.sofa); put(out, 'frame', style.woods[0]); }
  else if (t === 'rug') { const id = mat(style.textiles.rug); if (id) { if (iraw.fabric !== undefined || libRoles?.includes('fabric')) out.fabric = id; else out.material = id; } }
  else if (t === 'bed') { put(out, 'frame', style.woods[0]); put(out, 'soft', style.textiles.bedding?.[0]); put(out, 'fabric', style.textiles.bedding?.[1] ?? style.textiles.bedding?.[0]); }
  else if ((CUSHION.test(model) || CUSHION.test(String(iraw.name ?? ''))) && !NOT_CUSHION.test(model + ' ' + String(iraw.name ?? ''))) {
    const list = style.textiles.cushions;
    if (!list?.length) return null;
    const m = list[hash(it.uid) % list.length];
    const keys = ['fabric', 'soft', 'frame'].filter((k) => iraw[k] !== undefined);
    for (const k of keys.length ? keys : ['material']) out[k] = mat(m);
  } else if (WOODEN.has(t)) { put(out, 'frame', style.woods[0]); put(out, 'metal', style.metal); }
  else return null;
  return Object.keys(out).length ? out : null;
}

const hash = (s: string) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
const rawAt = (raw: Obj, src: string): Obj | undefined => {
  // "ground.furniture[4]", "ground.rooms[2]": the floor by id, then the list and index
  const m = /^([^.]+)\.(\w+)\[(\d+)\]$/.exec(src);
  if (!m) return undefined;
  const f = (raw.floors ?? []).find((x: Obj) => x?.id === m[1]);
  const v = f?.[m[2]!]?.[Number(m[3])];
  return isObj(v) ? v : undefined;
};
function same(now: Obj, fields: Obj): boolean {
  const pick = (o: Obj) => JSON.stringify(['color', 'name', 'like', 'paint', 'rough', 'metal'].map((k) => (k === 'color' && typeof o[k] === 'string' ? o[k].toLowerCase() : o[k] ?? null)));
  return pick(now) === pick(fields);
}

/** A band that covers the face's whole height (wall.paint's), of a raw finish list. */
const isFull = (e: unknown) => isObj(e) && (e.z === undefined || (Array.isArray(e.z) && +e.z[0] <= 0.001 && e.z[1] === undefined));

/** What colour shows on a face at `at` (along the wall's axis, as samples have it): the last full-height band there, else the face's own. */
function effective(w: Wall, side: string, at: number, H: number): string {
  const bands = (w.bands as Record<string, { material: string; a?: number; b?: number; z0?: number; z1?: number }[]> | undefined)?.[side] ?? [];
  for (let i = bands.length - 1; i >= 0; i--) {
    const b = bands[i]!;
    if (at >= (b.a ?? -Infinity) - 1e-6 && at <= (b.b ?? Infinity) + 1e-6 && (b.z0 ?? 0) <= 0.001 && (b.z1 ?? H) >= H - 0.001) return b.material;
  }
  return (w.finish as Record<string, string> | undefined)?.[side] ?? w.material ?? 'wall';
}

/** Turns a sample's `at` (the world axis on a straight wall, metres from `from` on an angled one) into metres from `from`. */
function alongOf(wraw: unknown): (at: number) => number {
  const from: unknown = Array.isArray(wraw) ? wraw.slice(0, 2) : isObj(wraw) ? wraw.from : undefined;
  const to: unknown = Array.isArray(wraw) ? wraw.slice(2, 4) : isObj(wraw) ? wraw.to : undefined;
  if (!Array.isArray(from) || !Array.isArray(to) || (isObj(wraw) && wraw.bulge !== undefined)) return (at) => at;
  const dx = Math.abs(+from[0] - +to[0]), dy = Math.abs(+from[1] - +to[1]);
  if (dx > 1e-6 && dy > 1e-6) return (at) => at;   // an angled wall: samples are metres from `from` already
  const axis = dy < 1e-6 ? 0 : 1;
  return (at) => Math.abs(at - +from[axis]);
}
