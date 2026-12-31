// A kitchen drawn in an online kitchen planner, brought into a house (#1025). The planner keeps a project as one JSON
// file (its project format, `.bmproj`, version 6): walls as centre lines in millimetres, and every cabinet with
// a 4x4 placement (column-major, millimetres) and its width, depth and height. Which cabinet is which is read from its
// own options (a sink, a hob, an oven, a fridge, a dishwasher, drawers), never from a product name or number. The
// appliances in them come along as the cabinet's own options (a hob's extractor, a microwave), and cover panels on the
// ends (the planner's own pieces, or a cabinet's left or right cover option) as pieces of their own (#1030).
// Then the kitchen is fitted to the house: the turn and shift that put the most cabinet backs against the house's walls.
// The look comes from the file too (#1029): the chosen style's fronts, worktop and plinth, with a colour where the file
// gives the product's colour or material; no handles on fronts with push openers; the worktop and plinth runs as drawn.
import type { Rect } from '../core/spec.ts';

export type PlannerUnitKind = 'base_door' | 'base_drawers' | 'base_dishwasher' | 'base_oven' | 'base_corner' | 'wall_door' | 'tall_oven' | 'tall_fridge' | 'tall_larder' | 'panel' | 'worktop' | 'plinth';
/** One cabinet in the planner's own frame: metres, `at` the middle of its footprint, `facing` the way its front looks
 *  (degrees, counter-clockwise from +x), `z` its foot. */
export interface PlannerUnit {
  unit: PlannerUnitKind;
  at: [number, number];
  z: number;
  facing: number;
  size: [number, number, number];
  sink?: true; hob?: true; drawers?: number; corner?: 'blind';
  /** grip-less fronts (push openers) */
  handle?: 'none';
  /** no toe kick of its own: it stands on legs (`z`) behind a plinth run */
  plinth?: 0;
  /** a piece of a run the planner draws along the cabinets (#1029): the worktop's boards, the plinth, the riser over tall cabinets */
  linear?: 'worktop' | 'plinth' | 'riser';
  /** the hob has its own extractor; a tall oven cabinet has a microwave (#1030) */
  downdraft?: true; microwave?: true;
}
export interface PlannerWall { from: [number, number]; to: [number, number]; thickness: number; /** the planner's own id */ id?: string; /** metres, when it says */ height?: number }
/** A window or a door in a wall (#1031): `at` the middle of its hole on the wall's centre line, `along` the wall's way
 *  (a unit vector), `sill` its foot over the floor; metres. */
export interface PlannerBay { at: [number, number]; along: [number, number]; sill: number; width: number; height: number; door: boolean }
/** A room as the planner keeps it: the walls and room separators (lines without a wall) round it, by their ids. */
export interface PlannerRoom { name: string; edges: string[] }
export interface PlannerKitchen {
  walls: PlannerWall[];
  /** the room as the planner draws it (#1031): windows and doors, rooms, separators, and the walls' usual height (m) */
  bays: PlannerBay[];
  rooms: PlannerRoom[];
  separators: { id: string; from: [number, number]; to: [number, number] }[];
  height?: number;
  units: PlannerUnit[];
  /** the worktop's thickness (m) */
  worktop: number;
  /** what was not brought in, said in words: accessories, runs without a shape, colours the file does not give */
  left: string[];
  /** the colours of the chosen style, and whether the worktop is drawn by its runs */
  look: PlannerLook;
}

export class PlannerError extends Error {}

type Raw = Record<string, any>;
const mm = (v: number) => Math.round(v) / 1000;
const params = (f: Raw): Record<string, unknown> =>
  Object.fromEntries(((f.parametersConfig ?? []) as Raw[]).map((p) => [p.paramID, p.value && typeof p.value === 'object' && 'dbId' in p.value ? p.value.dbId : p.value]));
const tags = (f: Raw): string[] => (f.productInfo?.freeTags ?? []) as string[];
const has = (p: Record<string, unknown>, k: string) => Object.hasOwn(p, k);
/** An option that is chosen: there, and not left empty. */
const set = (p: Record<string, unknown>, k: string) => p[k] !== undefined && p[k] !== null && p[k] !== false;

/** What a planner item is, from its options; null for what is not a cabinet of its own. */
function kindOf(f: Raw, p: Record<string, unknown>, z: number, h: number): { unit: PlannerUnitKind; sink?: true; hob?: true; corner?: 'blind' } | 'filler' | null {
  const t = tags(f).join(' ');
  if (p.isKitchenLinear) return null;                                           // worktop and plinth runs
  if (has(p, 'fillerPiece') || has(p, 'coverPanel')) return 'filler';
  if (has(p, 'dishWasher') || has(p, 'dishWasherAssembly')) return { unit: 'base_dishwasher' };
  if (has(p, 'ghostFridge') || has(p, 'fridgeAssembly') || /FridgeFreezer|Fridge/.test(t)) return { unit: 'tall_fridge' };
  if (h >= 1.5 && (has(p, 'oven') || has(p, 'micro') || /Oven/.test(t))) return { unit: 'tall_oven' };
  if (h < 1.5 && z < 0.5 && set(p, 'oven') && !has(p, 'sink')) return { unit: 'base_oven', ...(has(p, 'hobAssembly') ? { hob: true as const } : {}) };
  if (h >= 1.5) return { unit: 'tall_larder' };
  if (z >= 1.0) return { unit: 'wall_door' };
  if (has(p, 'narrowDepth') || /ForCorner/.test(t)) return { unit: 'base_corner', corner: 'blind' };
  const sink = has(p, 'sink') || has(p, 'sinkAssembly') ? { sink: true as const } : {};
  const hob = has(p, 'hobAssembly') || /ForHob/.test(t) ? { hob: true as const } : {};
  const drawn = Object.keys(p).some((k) => /^drawer_(high|med|low)$|^drawerAssembly/.test(k)) || /WithDrawers/.test(t);
  return { unit: drawn ? 'base_drawers' : 'base_door', ...sink, ...hob };
}

/** Drawers in a front: the push openers it offers, one a drawer; 3 when it does not say. */
const drawersOf = (p: Record<string, unknown>): number => Object.keys(p).filter((k) => /^pushOpener_(High|Medium|Low)Drawer\d$/.test(k)).length || 3;

/** Reads a planner project. Throws PlannerError for a file that is not one. */
export function readPlannerProject(text: string): PlannerKitchen {
  let doc: Raw;
  try { doc = JSON.parse(text); } catch { throw new PlannerError('not a kitchen planner project: not JSON'); }
  const levels: Raw[] = doc?.core?.buildingDocument?.buildings?.[0]?.levels ?? [];
  if (!levels.length) throw new PlannerError('not a kitchen planner project: no building in it');
  if (levels.length > 1) throw new PlannerError('the project has more than one level: only one is brought in');
  const lv = levels[0]!, left = new Map<string, number>(), note = (s: string) => left.set(s, (left.get(s) ?? 0) + 1);
  const walls: PlannerWall[] = ((lv.walls ?? []) as Raw[]).map((w) => {
    const [a, b] = w.edge.vertices as { x: number; y: number }[];
    return { from: [mm(a!.x), mm(a!.y)], to: [mm(b!.x), mm(b!.y)], thickness: mm(w.thickness ?? 100),
      ...(typeof w.uuid === 'string' ? { id: w.uuid } : {}), ...(Number(w.height) > 0 ? { height: mm(w.height) } : {}) };
  });
  const room = roomOf(lv);
  const units: PlannerUnit[] = [], runs = linearKinds(doc, lv), options = new Map<PlannerUnit, Record<string, unknown>>(), covers: PlannerUnit[] = [];
  const drawnTop = [...runs.values()].includes('worktop');
  let worktop = 0.028;
  for (const f of (lv.furnitures ?? []) as Raw[]) {
    const t = f.transfo as number[] | undefined, p = params(f);
    if (!t || t.length !== 16) { note('an item without a place'); continue; }
    if (p.isKitchenLinear && runs.has(f)) { units.push(...linearUnits(f, runs.get(f)!)); continue; }
    if (typeof p.worktopThick === 'number') worktop = p.worktopThick / 1000;
    const w = Number(p.width), d = Number(p.depth), legs = Number(p.legHeight ?? 0), body = Number(p.height);
    const z = t[14]! / 1000;
    if (!(w > 0 && d > 0 && body > 1)) { note(p.isKitchenLinear ? 'a worktop or plinth run (each cabinet draws its own)' : 'an accessory without a size of its own'); continue; }
    const h = (body + legs) / 1000, k = kindOf(f, p, z, h);
    if (k === null) { note('a worktop or plinth run (each cabinet draws its own)'); continue; }
    if (has(p, 'coverPanel')) { units.push(unitAt(t, 'panel', w, d, z, h)); continue; }
    if (k === 'filler') {
      // a corner filler fills the dead corner between two runs: the worktop goes over it
      if (has(p, 'leftDepth') && has(p, 'rightDepth') && f.boundingBox) { if (!drawnTop) units.push(boxAt(t, f.boundingBox, 'worktop', h, worktop)); continue; }
      if (w < 40) { note('a narrow filler'); continue; }
      units.push(unitAt(t, 'panel', w, d, z, h));
      if (z < 0.5 && d >= 450 && !drawnTop) units.push(unitAt(t, 'worktop', w, d, z + h, worktop));      // a filler in a run of base cabinets is under the worktop too
      continue;
    }
    const base = k.unit.startsWith('base_'), front = k.unit === 'panel' ? 0 : 20;
    const u = unitAt(t, k.unit, w, d + front, z, h + (base ? worktop : 0), front);
    const made: PlannerUnit = { ...u, ...(k.sink ? { sink: true } : {}), ...(k.hob ? { hob: true } : {}), ...(k.corner ? { corner: k.corner } : {}),
      ...(k.unit === 'base_drawers' ? { drawers: drawersOf(p) } : {}), ...appliancesOf(k.unit, p) };
    units.push(made);
    options.set(made, p);
    covers.push(...coversOf(t, p, w, d, z, h));
  }
  units.push(...coversToAdd(units, covers));
  const look = readLook(doc, lv, drawnTop);
  asDrawn(units, options, styleHandle(doc));
  if (drawnTop) aroundSinks(units);
  return { walls, ...room, units, worktop, look, left: [...[...left].map(([s, n]) => (n > 1 ? `${n} × ${s}` : s)), ...lookLeft(look)] };
}

/** The room round the kitchen (#1031): its windows and doors (bays: a placement on the wall's centre line, the hole's
 *  width and height; a door has an opening side, or stands on the floor and is tall), its rooms by the ids of the walls
 *  and separators round them, and the separators. */
function roomOf(lv: Raw): Pick<PlannerKitchen, 'bays' | 'rooms' | 'separators' | 'height'> {
  const bays: PlannerBay[] = [];
  for (const b of (lv.bays ?? []) as Raw[]) {
    const t = b.transfo as number[] | undefined, p = params(b), w = Number(p.width), h = Number(p.height);
    if (!t || t.length !== 16 || !t.every(Number.isFinite) || !(w > 0 && h > 0)) continue;
    const len = Math.hypot(t[0]!, t[1]!) || 1, sill = Math.max(0, mm(t[14]!));
    bays.push({ at: [mm(t[12]!), mm(t[13]!)], along: [t[0]! / len, t[1]! / len], sill, width: mm(w), height: mm(h), door: has(p, 'opening_side') || (sill < 0.05 && h >= 1700) });
  }
  const line = (e: Raw): [[number, number], [number, number]] | null => {
    const [a, b] = (e?.edge?.vertices ?? []) as { x: number; y: number }[];
    return a && b && [a.x, a.y, b.x, b.y].every(Number.isFinite) ? [[mm(a.x), mm(a.y)], [mm(b.x), mm(b.y)]] : null;
  };
  const separators = ((lv.roomSeparators ?? []) as Raw[]).flatMap((e) => { const l = line(e); return l && typeof e.uuid === 'string' ? [{ id: e.uuid, from: l[0], to: l[1] }] : []; });
  const rooms = ((lv.rooms ?? []) as Raw[]).map((r) => ({ name: typeof r.label === 'string' ? r.label.trim().slice(0, 80) : '',
    edges: ((r.idOrigin ?? []) as Raw[]).map((o) => o?.uuid).filter((u): u is string => typeof u === 'string') }));
  const height = Number(lv.wallHeight) > 0 ? mm(lv.wallHeight) : undefined;
  return { bays, rooms, separators, ...(height ? { height } : {}) };
}

/** What is built into a cabinet beyond its kind (#1030): a hob's own extractor, a microwave over a tall cabinet's oven. */
function appliancesOf(unit: PlannerUnitKind, p: Record<string, unknown>): Pick<PlannerUnit, 'downdraft' | 'microwave'> {
  return { ...(set(p, 'extractorHob') ? { downdraft: true as const } : {}),
    ...(unit === 'tall_oven' && set(p, 'micro') ? { microwave: true as const } : {}) };
}

/** The cover panels a cabinet's own options put on its ends (#1030): `leftCoverOption` and `rightCoverOption`, as seen
 *  from the front, each `…CoverPanelThickness` thick (12 mm), from the floor to its top (a base cabinet's: under the
 *  worktop), from the cabinet's back to its door's face. */
function coversOf(t: number[], p: Record<string, unknown>, w: number, d: number, z: number, h: number): PlannerUnit[] {
  const out: PlannerUnit[] = [];
  for (const [side, s] of [['left', -1], ['right', 1]] as const) {
    if (p[`${side}CoverOption`] !== true) continue;
    const th = Number(p[`${side}CoverPanelThickness`]) || 12, deep = d + 20;
    out.push(pieceAt(t, s * (w + th) / 2, (d - deep) / 2, 'panel', [th, deep], z, h));
  }
  return out;
}

/** The cover panels from cabinets' options that the planner has not also put in as pieces of their own (within 2 cm). */
const coversToAdd = (units: PlannerUnit[], covers: PlannerUnit[]): PlannerUnit[] => covers.filter((c) =>
  !units.some((u) => u.unit === 'panel' && Math.hypot(u.at[0] - c.at[0], u.at[1] - c.at[1]) < 0.02 && u.z < c.z + c.size[2] && c.z < u.z + u.size[2]));

/** A piece at (lx, ly) mm in an item's own frame, `size` its width and depth in mm, turned as the item is. */
function pieceAt(t: number[], lx: number, ly: number, unit: PlannerUnitKind, [w, d]: [number, number], z: number, h: number): PlannerUnit {
  const ang = Math.atan2(t[1]!, t[0]!), facing = Math.round(((ang * 180) / Math.PI - 90 + 720) % 360);
  return { unit, at: [mm(t[0]! * lx + t[4]! * ly + t[12]!), mm(t[1]! * lx + t[5]! * ly + t[13]!)], z: Math.max(0, mm(z * 1000)), facing: facing === 360 ? 0 : facing,
    size: [mm(w), mm(d), mm(h * 1000)] };
}

/** A cabinet from its placement: the planner's front looks along its own -y, and its origin is the middle of its frame;
 *  the front (`front` mm) stands out of the frame, so the footprint's middle moves that half forward. */
function unitAt(t: number[], unit: PlannerUnitKind, w: number, d: number, z: number, h: number, front = 0): PlannerUnit {
  const ang = Math.atan2(t[1]!, t[0]!), fx = Math.sin(ang), fy = -Math.cos(ang);       // (0,-1) turned by ang
  const facing = Math.round(((ang * 180) / Math.PI - 90 + 720) % 360);
  return { unit, at: [mm(t[12]! + fx * front / 2), mm(t[13]! + fy * front / 2)], z: Math.max(0, mm(z * 1000)), facing: facing === 360 ? 0 : facing,
    size: [mm(w), mm(d), mm(h * 1000)] };
}

/** A piece the size of an item's own bounding box (millimetres, in its own frame), placed as the item is. */
function boxAt(t: number[], bb: { min: { x: number; y: number }; max: { x: number; y: number } }, unit: PlannerUnitKind, z: number, h: number): PlannerUnit {
  const cx = (bb.min.x + bb.max.x) / 2, cy = (bb.min.y + bb.max.y) / 2, ang = Math.atan2(t[1]!, t[0]!);
  const facing = Math.round(((ang * 180) / Math.PI - 90 + 720) % 360);
  return { unit, at: [mm(t[0]! * cx + t[4]! * cy + t[12]!), mm(t[1]! * cx + t[5]! * cy + t[13]!)], z: mm(z * 1000), facing: facing === 360 ? 0 : facing,
    size: [mm(bb.max.x - bb.min.x), mm(bb.max.y - bb.min.y), mm(h * 1000)] };
}

// --- the look (#1029): the style's colours, handles, and the worktop and plinth runs as drawn ------------------------
/** The parts of a kitchen whose colour the planner's style chooses. */
export type PlannerPart = 'fronts' | 'wall_fronts' | 'worktop' | 'plinth';
export const PLANNER_PARTS: readonly PlannerPart[] = ['fronts', 'wall_fronts', 'worktop', 'plinth'];
export interface PlannerLook {
  /** each part's colour, where the file gives its product's colour or material: `word` is what the file says */
  colours: Partial<Record<PlannerPart, { color: string; word: string }>>;
  /** the parts whose product the file names without saying its colour: they keep the caller's materials */
  unknown: PlannerPart[];
  /** the worktop is drawn by its runs, so the cabinets draw none of their own */
  runs: boolean;
}

/** Colours and materials a planner names, as plain colours. A word not here gives no colour. */
const COLOURS: Record<string, string> = {
  white: '#f1f0eb', 'off white': '#ebe6da', cream: '#e8dfca', ivory: '#eee8d6', beige: '#d5c4a5', sand: '#cdb994',
  black: '#262626', anthracite: '#3a3d41', 'dark grey': '#4b4e52', grey: '#8d9093', 'light grey': '#c9cbcc',
  green: '#687a5d', 'dark green': '#3e4d3a', 'light green': '#a9b79a', sage: '#9aa58c', olive: '#6e6a45',
  blue: '#4c6380', 'dark blue': '#2e3b52', 'light blue': '#a9bccf', navy: '#28344a', turquoise: '#4f8f8c',
  red: '#8b3a31', pink: '#d8a7a0', yellow: '#d8b74b', orange: '#c87437', brown: '#6a4a34', 'dark brown': '#4a3324',
  oak: '#c69e6d', 'light oak': '#d7b98e', 'dark oak': '#7d5a3a', walnut: '#5d4231', birch: '#d7be92', beech: '#d0a679',
  ash: '#d2bc97', pine: '#d5b079', bamboo: '#c8a369', teak: '#9a6a3e', wood: '#b88a5a',
  marble: '#e5e2dc', concrete: '#9a9792', terrazzo: '#d9d4cb', steel: '#b8bbbd', 'stainless steel': '#b8bbbd', aluminium: '#c4c7c9', brass: '#b4a16a', copper: '#b07650',
};
/** A word the file uses for a colour or material ("…_color_dark_grey", "Oak"), as a key of COLOURS, or null. */
function colourWord(v: string): string | null {
  const w = v.split(/colou?r_|material_/i).pop()!.toLowerCase().replace(/[^a-z]+/g, ' ').trim().replace(/ gray$|^gray$/, (g) => g.replace('gray', 'grey'));
  if (COLOURS[w]) return w;
  const parts = w.split(' ');
  for (let n = Math.min(2, parts.length - 1); n >= 1; n--) { const end = parts.slice(-n).join(' '); if (COLOURS[end]) return end; }
  return null;
}
/** A product's or run's parameters as [id, value] pairs: a list of {id|paramID, value}, or a map of them. */
const pairs = (ps: unknown): [string, unknown][] =>
  (Array.isArray(ps) ? ps : ps && typeof ps === 'object' ? Object.values(ps) : []).filter((x): x is Raw => !!x && typeof x === 'object').map((x) => [String(x.id ?? x.paramID ?? ''), x.value]);
/** The colour its parameters say: a `#rrggbb`, else a colour, else a material that has one. */
function colourIn(ps: unknown): { color: string; word: string } | null {
  let found: { color: string; word: string } | null = null;
  for (const [id, v] of pairs(ps)) {
    if (typeof v !== 'string') continue;
    if (/^#[0-9a-f]{6}$/i.test(v) && /colou?r/i.test(id)) return { color: v.toLowerCase(), word: v.toLowerCase() };
    const said = /colou?r/i.test(id) || /colou?r_/i.test(v) ? 2 : /material/i.test(id) || /material_/i.test(v) ? 1 : 0, w = said ? colourWord(v) : null;
    if (w && (!found || said === 2)) found = { color: COLOURS[w]!, word: w };
  }
  return found;
}
const dbIdOf = (v: unknown): string | null => {
  const id = Array.isArray(v) ? (v[0] as Raw | undefined)?.dbId : v && typeof v === 'object' ? (v as Raw).dbId : v;
  return typeof id === 'string' && id ? id : null;
};
/** The planner's own app data and styles, wherever its stacks keep them. */
const apps = (doc: Raw): Raw[] => ((doc.linkedStacks ?? []) as Raw[]).flatMap((s) => (s.linkedApps ?? []) as Raw[]);
const styles = (doc: Raw): Raw[] => apps(doc).flatMap((a) => ((a.linkedDistribs ?? []) as Raw[]).map((d) => d?.data?.style).filter(Boolean));

/** Reads the look: each part's products (the style's, the runs', the cabinets' own) and the first colour one gives. */
function readLook(doc: Raw, lv: Raw, runs: boolean): PlannerLook {
  const products = new Map<string, unknown>();
  for (const s of (doc.linkedStacks ?? []) as Raw[]) for (const r of [...(s.productResourceInfos ?? []), ...(s.userProductResourceInfos ?? [])] as Raw[]) if (r?.id) products.set(String(r.id), r.resourceInfo?.parameters);
  const named: Record<PlannerPart, (string | null)[]> = { fronts: [], wall_fronts: [], worktop: [], plinth: [] }, own: Record<PlannerPart, unknown[]> = { fronts: [], wall_fronts: [], worktop: [], plinth: [] };
  for (const st of styles(doc)) {
    named.fronts.push(dbIdOf(st.baseCabinetFrontID), dbIdOf(st.drawerFrontID), dbIdOf(st.floorStyle?.front), dbIdOf(st.furnitureStyle?.front), dbIdOf(st.furnitureStyle?.drawerFront));
    named.wall_fronts.push(dbIdOf(st.wallCabinetFrontID), dbIdOf(st.wallStyle?.front));
    named.worktop.push(dbIdOf(st.worktopID), dbIdOf(st.linearStyle?.worktop));
    named.plinth.push(dbIdOf(st.plinthID), dbIdOf(st.linearStyle?.plinth));
  }
  for (const a of apps(doc)) for (const [part, list] of [['worktop', a.data?.linears?.worktops], ['plinth', a.data?.linears?.plinths]] as const) {
    for (const r of (list ?? []) as Raw[]) { named[part].push(dbIdOf(r.productInfoDbId)); own[part].push(r.parameters); }
  }
  for (const f of (lv.furnitures ?? []) as Raw[]) {
    const p = params(f), part = Number(f.transfo?.[14]) >= 1000 ? 'wall_fronts' : 'fronts';
    named[part].push(dbIdOf(p.front), dbIdOf(p.drawerFront));
    own[part].push(f.productInfo?.parameters);
  }
  const look: PlannerLook = { colours: {}, unknown: [], runs };
  for (const part of PLANNER_PARTS) {
    const ids = named[part].filter((x): x is string => !!x);
    const c = [...own[part].map(colourIn), ...ids.map((id) => colourIn(products.get(id)))].find(Boolean);
    if (c) look.colours[part] = c;
    else if (ids.length) look.unknown.push(part);
  }
  // wall cabinets whose fronts the file does not colour take the base cabinets' colour, as the planner's style does
  if (!look.colours.wall_fronts && look.colours.fronts) look.unknown = look.unknown.filter((p) => p !== 'wall_fronts');
  return look;
}
const PART_WORDS: Record<PlannerPart, string> = { fronts: 'fronts', wall_fronts: 'wall cabinets\' fronts', worktop: 'worktop', plinth: 'plinth' };
/** What `left` says of the look: the colours the file names only by product. */
const lookLeft = (look: PlannerLook): string[] =>
  look.unknown.length ? [`the colour of the ${look.unknown.map((p) => PART_WORDS[p]).join(', ')} (the file names only the product): the house's materials are kept`] : [];

/** The material.add ops for the look's colours, with ids free in the house (`kitchen_fronts`, …), one for parts of one colour. */
export function lookOps(look: PlannerLook, taken: readonly string[], name: (part: PlannerPart) => string = (p) => MATERIAL_NAMES[p]):
  { ops: Record<string, unknown>[]; ids: Partial<Record<PlannerPart, string>> } {
  const used = new Set(taken), ops: Record<string, unknown>[] = [], ids: Partial<Record<PlannerPart, string>> = {}, byColour = new Map<string, string>();
  for (const part of PLANNER_PARTS) {
    const c = look.colours[part];
    if (!c) continue;
    let id = byColour.get(c.color);
    if (!id) {
      id = `kitchen_${part}`;
      for (let n = 2; used.has(id); n++) id = `kitchen_${part}_${n}`;
      used.add(id); byColour.set(c.color, id);
      ops.push({ op: 'material.add', id, name: name(part), color: c.color });
    }
    ids[part] = id;
  }
  return { ops, ids };
}
const MATERIAL_NAMES: Record<PlannerPart, string> = { fronts: 'Kitchen fronts', wall_fronts: 'Wall unit fronts', worktop: 'Worktop', plinth: 'Plinth' };

/** One piece's look keys: the file's colours first, then the caller's; no worktop on a cabinet when the runs draw it. */
function lookOf(k: PlannerKitchen, u: PlannerUnit, d: { material?: string; worktop?: string; handle?: string }, look: Partial<Record<PlannerPart, string>>): Record<string, string> {
  const top = look.worktop ?? d.worktop, front = (u.unit.startsWith('wall_') ? look.wall_fronts ?? look.fronts : look.fronts) ?? d.material;
  if (u.unit === 'worktop') return top ? { worktop: top } : {};
  if (u.unit === 'plinth') return look.plinth ? { material: look.plinth } : {};
  const handle = u.handle ?? d.handle, base = u.unit.startsWith('base_');
  const own = !k.look.runs || u.sink || u.hob;      // under the runs' boards only a cabinet with a sink or hob has its own piece
  return { ...(front ? { material: front } : {}), ...(base && !own ? { worktop: 'none' } : base && top ? { worktop: top } : {}), ...(handle && u.unit !== 'panel' ? { handle } : {}) };
}

/** Whether a cabinet's options say it has handles (false: push openers or no handle), or undefined when they say nothing. */
function gripLess(p: Record<string, unknown>): boolean | undefined {
  if (Object.keys(p).some((k) => /^(electricPushOpener|pushOpener)/.test(k))) return true;
  if (has(p, 'handle')) return !p.handle;
  return undefined;
}
/** The style's handle: false when it names none, undefined when there is no style. */
function styleHandle(doc: Raw): boolean | undefined {
  for (const st of styles(doc)) {
    if (has(st, 'handleID')) return !dbIdOf(st.handleID);
    if (st.furnitureStyle && has(st.furnitureStyle, 'handle')) return !dbIdOf(st.furnitureStyle.handle);
  }
  return undefined;
}
/** The cabinets as the planner draws them: `handle: none` on grip-less ones (one whose options say nothing goes with most
 *  of those that do, else with the style); with a plinth run, each floor cabinet on its legs with no toe kick of its own. */
function asDrawn(units: PlannerUnit[], options: Map<PlannerUnit, Record<string, unknown>>, style: boolean | undefined): void {
  const said = new Map([...options].map(([u, p]) => [u, gripLess(p)] as const).filter((e): e is [PlannerUnit, boolean] => e[1] !== undefined));
  const votes = [...said.values()], none = votes.filter(Boolean).length, rest = votes.length ? none * 2 > votes.length : style;
  const plinths = units.some((u) => u.linear === 'plinth');
  for (const [u, p] of options) {
    if (said.get(u) ?? rest) u.handle = 'none';
    const legs = Number(p.legHeight) / 1000;
    if (plinths && u.z === 0 && legs > 0 && legs < u.size[2] / 2 && (u.unit.startsWith('base_') || u.unit.startsWith('tall_'))) {
      Object.assign(u, { z: legs, size: [u.size[0], u.size[1], mm(u.size[2] * 1000 - legs * 1000)], plinth: 0 });
    }
  }
}

/** A piece's footprint in the planner's frame, square to its axes (facings in quarters only), or null. */
function footprint(u: PlannerUnit): [number, number, number, number] | null {
  if (u.facing % 90) return null;
  const [w, d] = u.facing % 180 ? [u.size[0], u.size[1]] : [u.size[1], u.size[0]];
  return [u.at[0] - w / 2, u.at[1] - d / 2, u.at[0] + w / 2, u.at[1] + d / 2];
}
/** A worktop board has no holes, so the cabinets with a sink or hob keep their own piece of worktop (which draws them) and
 *  the boards go round it: each board is cut into the parts outside those cabinets. */
function aroundSinks(units: PlannerUnit[]): void {
  const holes = units.filter((u) => (u.sink || u.hob) && u.unit.startsWith('base_')).map(footprint).filter((r) => r !== null);
  for (let i = 0; i < units.length; i++) {
    const b = units[i]!, r = b.linear === 'worktop' ? footprint(b) : null;
    if (!r) continue;
    let parts = [r];
    for (const c of holes) parts = parts.flatMap((p) => {
      if (c[0] >= p[2] || c[2] <= p[0] || c[1] >= p[3] || c[3] <= p[1]) return [p];
      const x0 = Math.max(p[0], c[0]), x1 = Math.min(p[2], c[2]);
      return ([[p[0], p[1], x0, p[3]], [x1, p[1], p[2], p[3]], [x0, p[1], x1, c[1]], [x0, c[3], x1, p[3]]] as [number, number, number, number][])
        .filter((q) => q[2] - q[0] > 0.005 && q[3] - q[1] > 0.005);
    });
    if (parts.length === 1 && parts[0] === r) continue;
    const pieces = parts.map((q): PlannerUnit => ({ ...b, at: [mm((q[0] + q[2]) * 500), mm((q[1] + q[3]) * 500)], facing: 270, size: [mm((q[2] - q[0]) * 1000), mm((q[3] - q[1]) * 1000), b.size[2]] }));
    units.splice(i, 1, ...pieces);
    i += pieces.length - 1;
  }
}

type RunKind = NonNullable<PlannerUnit['linear']>;
/** The project's runs with a shape, and what each is: the planner's own list by uuid, else told by its shape. */
function linearKinds(doc: Raw, lv: Raw): Map<Raw, RunKind> {
  const listed: Record<string, string> = Object.assign({}, ...apps(doc).map((a) => a.data?.furnitureToLinearTypeMap?.furnitureLinearTypeMap ?? {}));
  const out = new Map<Raw, RunKind>();
  for (const f of (lv.furnitures ?? []) as Raw[]) {
    const ops = treeOps(f);
    if (!params(f).isKitchenLinear || !ops.length) continue;
    const said = String(listed[f.uuid] ?? '').toLowerCase();
    const kind: RunKind | null = said === 'worktop' || said === 'plinth' || said === 'riser' ? said
      : said ? null : ops.some((o) => o.type === 3) ? 'worktop' : ops.some((o) => o.type === 4) ? (sweeps(f)[0]?.z0 ?? 1) < 0.3 ? 'plinth' : 'riser' : null;
    if (kind) out.set(f, kind);
  }
  return out;
}
const treeOps = (f: Raw): Raw[] => ((f.embedResourceInfo?.designTree?.gmOperators ?? []) as Raw[]).map((o) => o?.gmOperator ?? o).filter(Boolean);
const sketchOf = (f: Raw, id: unknown): Raw | undefined => {
  const all = (f.embedResourceInfo?.designTree?.sketches ?? []) as Raw[];
  return (all.find((s) => s?.id === id) ?? all[Number(id)])?.sketch;
};
/** A sketch's corners, mm: the ends of its lines and the boxes round its arcs. */
function corners(sk: Raw | undefined): [number, number][] {
  const out: [number, number][] = [];
  for (const e of (sk?.edges ?? []) as Raw[]) {
    for (const v of (e.vertices ?? []) as Raw[]) out.push([Number(v.x), Number(v.y)]);
    if (e.center && e.radius) for (const [a, b] of [[-1, -1], [1, 1]]) out.push([Number(e.center.x) + a! * e.radius, Number(e.center.y) + b! * e.radius]);
  }
  return out.filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
}
const boxOf = (pts: [number, number][]) => ({ min: { x: Math.min(...pts.map((p) => p[0])), y: Math.min(...pts.map((p) => p[1])) }, max: { x: Math.max(...pts.map((p) => p[0])), y: Math.max(...pts.map((p) => p[1])) } });
/** A run's sweeps (a profile drawn along a path): each line of the path, with the profile's thickness and height (m). */
function sweeps(f: Raw): { from: [number, number]; to: [number, number]; z0: number; thick: number; high: number }[] {
  const out: ReturnType<typeof sweeps> = [];
  for (const o of treeOps(f)) {
    if (o.type !== 4 || !Array.isArray(o.sketches) || o.sketches.length < 2) continue;
    const path = sketchOf(f, o.sketches[0]), prof = corners(sketchOf(f, o.sketches[1]));
    if (!path || !prof.length) continue;
    const b = boxOf(prof), z = Number(path.plane?.O_z ?? 0);
    for (const e of (path.edges ?? []) as Raw[]) {
      const [a, c] = (e.vertices ?? []) as Raw[];
      if (e.type === 'EdgeLine' && a && c) out.push({ from: [a.x, a.y], to: [c.x, c.y], z0: (z + b.min.y) / 1000, thick: (b.max.x - b.min.x) / 1000, high: (b.max.y - b.min.y) / 1000 });
    }
  }
  return out;
}
/** A run's pieces: each board of a worktop (the box round it, overhangs and all), each straight stretch of a plinth or riser. */
function linearUnits(f: Raw, kind: RunKind): PlannerUnit[] {
  const t = f.transfo as number[], out: PlannerUnit[] = [];
  if (kind === 'worktop') {
    const ops = treeOps(f), byId = new Map(ops.map((o) => [o.id, o]));
    // a board is a face pulled up; when it has cut-outs (sink, hob) the face is the first of a subtraction
    const face = (o: Raw | undefined): Raw | undefined => (o?.type === 7 ? face(byId.get(o.resultsOpe?.[0]?.idOpe)) : o?.type === 1 ? o : undefined);
    for (const o of ops) {
      if (o.type !== 3) continue;
      const pts = corners(sketchOf(f, face(byId.get(o.resultsOpe?.[0]?.idOpe))?.sketches?.[0]));
      if (pts.length < 3) continue;
      out.push({ ...boxAt(t, boxOf(pts), 'worktop', t[14]! / 1000, (Number(o.numbers?.[0]) || 28) / 1000), linear: 'worktop' });
    }
    return out;
  }
  for (const s of sweeps(f)) {
    const a = [t[0]! * s.from[0] + t[4]! * s.from[1] + t[12]!, t[1]! * s.from[0] + t[5]! * s.from[1] + t[13]!];
    const b = [t[0]! * s.to[0] + t[4]! * s.to[1] + t[12]!, t[1]! * s.to[0] + t[5]! * s.to[1] + t[13]!];
    const len = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!);
    if (len < 10) continue;
    const facing = Math.round(((Math.atan2(b[1]! - a[1]!, b[0]! - a[0]!) * 180) / Math.PI + 90 + 720) % 360);
    out.push({ unit: kind === 'plinth' ? 'plinth' : 'panel', linear: kind, at: [mm((a[0]! + b[0]!) / 2), mm((a[1]! + b[1]!) / 2)], z: Math.max(0, mm(s.z0 * 1000) + mm(t[14]!)),
      facing: facing === 360 ? 0 : facing, size: [mm(len), mm(s.thick * 1000), mm(s.high * 1000)] });
  }
  return out;
}

// --- fitting it to the house -----------------------------------------------------------------------------------
export interface Fit { turn: 0 | 90 | 180 | 270; shift: [number, number]; against: number; of: number }

const rot = ([x, y]: [number, number], deg: number): [number, number] => {
  const r = (deg * Math.PI) / 180, c = Math.round(Math.cos(r)), s = Math.round(Math.sin(r));
  return [x * c - y * s, x * s + y * c];
};
export const place = (p: [number, number], fit: Pick<Fit, 'turn' | 'shift'>): [number, number] => {
  const [x, y] = rot(p, fit.turn);
  return [Math.round((x + fit.shift[0]) * 1000) / 1000, Math.round((y + fit.shift[1]) * 1000) / 1000];
};
const back = (u: PlannerUnit): [number, number] => {
  const r = (u.facing * Math.PI) / 180;
  return [u.at[0] - Math.cos(r) * u.size[1] / 2, u.at[1] - Math.sin(r) * u.size[1] / 2];
};
const dist = ([x, y]: [number, number], r: Rect) => Math.hypot(Math.max(r[0] - x, 0, x - r[2]), Math.max(r[1] - y, 0, y - r[3]));
const inside = ([x, y]: [number, number], r: Rect, e = 0.01) => x > r[0] + e && x < r[2] - e && y > r[1] + e && y < r[3] - e;

/** The planner's wall faces turned by `turn`: the x of those that run north-south, the y of those that run east-west. */
function faces(walls: PlannerWall[], turn: number): { xs: number[]; ys: number[] } {
  const xs = new Set<number>(), ys = new Set<number>();
  for (const w of walls) {
    const a = rot(w.from, turn), b = rot(w.to, turn);
    if (Math.abs(a[0] - b[0]) < 0.001) for (const s of [-1, 1]) xs.add(a[0] + s * w.thickness / 2);
    else if (Math.abs(a[1] - b[1]) < 0.001) for (const s of [-1, 1]) ys.add(a[1] + s * w.thickness / 2);
  }
  return { xs: [...xs], ys: [...ys] };
}

/** The turn and shift that put the most cabinet backs against the house's walls (within 3 cm), with no cabinet's middle
 *  or the inside of its back in a wall. `walls` are the footprints of one floor's walls. `near` keeps the kitchen's middle within 2.5 m of it. */
export function fitKitchen(k: PlannerKitchen, walls: Rect[], near?: [number, number], turns: readonly Fit['turn'][] = [0, 90, 180, 270]): Fit | null {
  const backed = k.units.filter((u) => u.unit !== 'panel' && u.unit !== 'worktop' && u.unit !== 'plinth');
  if (!backed.length || !walls.length) return null;
  const mid: [number, number] = [backed.reduce((s, u) => s + u.at[0], 0) / backed.length, backed.reduce((s, u) => s + u.at[1], 0) / backed.length];
  const hx = [...new Set(walls.flatMap((r) => [r[0], r[2]]))], hy = [...new Set(walls.flatMap((r) => [r[1], r[3]]))];
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  let best: Fit | null = null;
  for (const turn of turns) {
    const f = faces(k.walls, turn), m = rot(mid, turn);
    // no walls in the project: line the cabinets' backs up with the house's walls instead
    const px = f.xs.length ? f.xs : backed.map((u) => rot(back(u), turn)[0]), py = f.ys.length ? f.ys : backed.map((u) => rot(back(u), turn)[1]);
    const dxs = [...new Set(px.flatMap((a) => hx.map((b) => r3(b - a))))].filter((d) => !near || Math.abs(m[0] + d - near[0]) <= 2.5);
    const dys = [...new Set(py.flatMap((a) => hy.map((b) => r3(b - a))))].filter((d) => !near || Math.abs(m[1] + d - near[1]) <= 2.5);
    for (const dx of dxs) for (const dy of dys) {
      const fit = { turn, shift: [dx, dy] as [number, number] };
    let against = 0, bad = false;
    for (const u of backed) {
      const c = place(u.at, fit), p = place(back(u), fit), q: [number, number] = [p[0] + (c[0] - p[0]) * 0.2, p[1] + (c[1] - p[1]) * 0.2];
      if (walls.some((r) => inside(c, r) || inside(q, r, 0))) { bad = true; break; }      // its middle, and just inside its back
      if (walls.some((r) => dist(p, r) <= 0.03)) against++;
    }
    if (!bad && (!best || against > best.against)) best = { turn, shift: fit.shift, against, of: backed.length };
    }
  }
  return best;
}

/** The pieces that stand in a wall once placed by `fit` (#1028): each piece's footprint, 1 cm in from every side, against
 *  the floor's wall footprints. Empty when all are in the room. */
export function piecesInWalls(k: PlannerKitchen, fit: Pick<Fit, 'turn' | 'shift'>, walls: Rect[]): PlannerUnit[] {
  return k.units.filter((u) => {
    const c = place(u.at, fit), across = Math.round((u.facing + fit.turn) / 90) % 2 === 0;      // its depth runs along x
    const hx = (across ? u.size[1] : u.size[0]) / 2 - 0.01, hy = (across ? u.size[0] : u.size[1]) / 2 - 0.01;
    return walls.some((r) => c[0] + hx > r[0] && c[0] - hx < r[2] && c[1] + hy > r[1] && c[1] - hy < r[3]);
  });
}

/** The house's items for the kitchen, placed by `fit`. A house's `rot` 0 faces +y, so it is the facing less 90.
 *  `material`, `worktop` and `handle` are what the file does not say; `look` the materials made of its colours (lookOps). */
export function kitchenItems(k: PlannerKitchen, fit: Pick<Fit, 'turn' | 'shift'>, { prefix = 'kok', material, worktop, handle, look = {} }:
  { prefix?: string; material?: string; worktop?: string; handle?: string; look?: Partial<Record<PlannerPart, string>> } = {}): Record<string, unknown>[] {
  return k.units.map((u, i) => {
    const rot = (((u.facing + fit.turn - 90) % 360) + 540) % 360 - 180;
    const at = place(u.at, fit);
    return {
      type: 'kitchen_unit', id: `${prefix}-${i + 1}`, unit: u.unit, at, rot: rot === -180 ? 180 : rot,
      ...(u.z > 0 ? { z: u.z } : {}), size: u.size,
      ...(u.sink ? { sink: true } : {}), ...(u.hob ? { hob: true } : {}), ...(u.drawers ? { drawers: u.drawers } : {}), ...(u.corner ? { corner: u.corner } : {}),
      ...(u.downdraft ? { downdraft: true } : {}), ...(u.microwave ? { microwave: true } : {}),
      ...(u.plinth === 0 ? { plinth: 0 } : {}), ...lookOf(k, u, { material, worktop, handle }, look),
    };
  });
}

/** The house items a fitted kitchen becomes, as edit ops: with `replace`, first the floor's kitchen units that stand where
 *  it lands (within 0.5 m of its pieces' middles). Ids `<prefix>-<n>`, with a prefix no item of the floor has yet. */
export function kitchenOps(k: PlannerKitchen, fit: Pick<Fit, 'turn' | 'shift'>, { floor, items, replace = false, prefix = 'kitchen', names, held, kept, ...look }:
  { floor: string; items: readonly { uid: string; type: string; at?: number[] }[]; replace?: boolean; prefix?: string;
    /** the name each piece gets, in the house's language */
    names?: (u: PlannerUnit, n: number) => string;
    /** the house's own material ids, which the kitchen's new materials keep clear of */
    materials?: readonly string[];
    /** the name each new material gets, in the house's language */
    materialName?: (part: PlannerPart) => string;
    /** units the owner confirmed or locked: Replace leaves them, and `kept` hears their ids */
    held?: ReadonlySet<string>; kept?: (ids: string[]) => void;
    material?: string; worktop?: string; handle?: string }): Record<string, unknown>[] {
  const taken = new Set(items.map((i) => i.uid));
  let p = prefix;
  for (let n = 2; [...taken].some((id) => id.startsWith(`${p}-`)); n++) p = `${prefix}${n}`;
  const { materials, materialName, ...defaults } = look, mats = lookOps(k.look, materials ?? [], materialName);
  const made = kitchenItems(k, fit, { prefix: p, ...defaults, look: mats.ids }).map((it, i) => (names ? { ...it, name: names(k.units[i]!, i) } : it));
  const ops: Record<string, unknown>[] = [...mats.ops];
  if (replace && made.length) {
    const xs = made.map((i) => (i.at as number[])[0]!), ys = made.map((i) => (i.at as number[])[1]!), m = 0.5;
    const [x0, y0, x1, y1] = [Math.min(...xs) - m, Math.min(...ys) - m, Math.max(...xs) + m, Math.max(...ys) + m];
    const stay: string[] = [];
    for (const it of items) if (it.type === 'kitchen_unit' && it.at && it.at[0]! >= x0 && it.at[0]! <= x1 && it.at[1]! >= y0 && it.at[1]! <= y1) {
      if (held?.has(it.uid)) stay.push(it.uid); else ops.push({ op: 'item.delete', id: it.uid });
    }
    kept?.(stay);
  }
  for (const it of made) ops.push({ op: 'item.add', floor, ...it });
  return ops;
}
