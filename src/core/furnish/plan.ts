// Furnish a room from a home style (#977): several layouts for one room as edit operations, none of them applied. What is
// built in, plumbed, hung up, connected, confirmed or kept stays, and the layout turns to it; furniture that is there is
// replaced only when asked. Each layout is staged on the house as it is and must pass the checks of "Check the house"
// (layout-suggest.ts roomProblems, the same as the layouts of what one has); a piece that does not is taken out and named
// among what found no room. Pure: the house's text and a style in, the same layouts out every time.
import type { EditCommand } from '../../app/commands.ts';
import { CommandError } from '../../app/commands.ts';
import { CATALOGUE } from '../../app/catalogue.ts';
import { footprint, floorScene, type Body, type Poly } from '../../geom/clearance.ts';
import { certaintyCheck, markedElements } from '../certainty.ts';
import { readConstraints } from '../constraints.ts';
import { stageWithConstraints } from '../constraints-stage.ts';
import { FeasibilityError, findRoomRef } from '../feasibility.ts';
import { SEAT, seatZones } from '../feasibility-checks.ts';
import { coveringFor, roomKindOf, type HomeStyle, type RoomKind } from '../home-style.ts';
import { loadHouse, problemText } from '../index.ts';
import { BUILT_IN, PLUMBED, roomProblems, wordsOf, type RoomProblem } from '../layout-suggest.ts';
import { normalize, uids } from '../normalize.ts';
import { standingOn } from '../ops/rest.ts';
import { roomGeometry } from '../../geom/room-geometry.ts';
import { planStyle, styleMaterials, type StyleKept, type StyleOp } from '../style-apply.ts';
import type { P2 } from '../spec.ts';
import { Layout, NAMES, type LeftOut, type Placed, type Slot } from './layout.ts';
import { FURNISH_KINDS, PLANS, type FurnishKind, type Plan, type SchemeId } from './rooms.ts';
import { RoomSite, strip } from './site.ts';

export { FURNISH_KINDS, NAMES, type FurnishKind, type SchemeId, type Slot };
export const MAX_FURNISH = 5;
/** More operations than one request may hold: a room's furniture and a look, made here (CommandHooks.maxOps). */
export const FURNISH_OPS = 400;

export interface FurnishOptions {
  /** room key, `floor/key`, or name */
  room: string;
  floor?: string;
  style: HomeStyle;
  /** what the room is for; else told from its name and what stands in it */
  kind?: FurnishKind;
  /** the loose furniture that is there may be taken away: an explicit choice, never the default */
  replace?: boolean;
  /** ids that stay whatever `replace` says */
  keep?: string[];
  /** the style's colours on the room's walls, floor, ceiling and windows as well (style-apply.ts) */
  look?: boolean;
  /** each library model's paint roles (`sofa-3-seat` → fabric, frame): only those are coloured */
  modelRoles: ReadonlyMap<string, readonly string[]>;
  /** layouts returned, 1 to 5. Default 4 */
  limit?: number;
  /** what the new pieces are called, by slot (the editor's own language) */
  names?: Partial<Record<Slot, string>>;
}
export type StayReason = 'fixed' | 'built-in' | 'plumbing' | 'hung' | 'connected' | 'confirmed' | 'rule' | 'kept' | 'carries' | 'other' | 'not-replaced';
export interface FurnishThing { id: string; name?: string; type: string }
export interface NewPiece { slot: Slot; name: string; model?: string; at: P2; rot: number; size: [number, number, number]; outline: Poly[]; /** hangs, or stands on something */ raised: boolean }
export interface FurnishLayout {
  id: SchemeId;
  /** proposed, not applied: removals, materials, additions, coverings and, with `look`, colours */
  ops: EditCommand[];
  pieces: NewPiece[];
  /** pieces the room would have had, and why they are not in it: no place where they fit, or only one that shuts a way */
  left: { slot: Slot; name: string; why: LeftOut['why'] }[];
  removed: FurnishThing[];
  /** window coverings and ceiling lamps it adds */
  coverings: number;
  lamps: number;
  score: number;
}
export interface FurnishResult {
  check: 'furnish';
  feasible: boolean;
  room: { floor: string; key: string; name: string; kind: FurnishKind; area: number };
  style: string;
  summary: string;
  why?: 'no-room' | 'furnished';
  layouts: FurnishLayout[];
  /** what stays, and why */
  stays: (FurnishThing & { why: StayReason })[];
  /** what a look leaves as it is */
  kept: StyleKept[];
  assumptions: string[];
}

const ASSUMPTIONS = [
  'each layout is a list of edit operations for one undo step',
  'built-in, plumbed, connected, confirmed and kept things stay; other furniture is replaced only when that is asked for',
  'checked: overlaps, walls, door swings and ways through, blocked windows, room to pull out chairs, appliance doors, and 0.8 m to walk between the doors and up to each piece, where the room had that much before',
  'measurements only: not load-bearing walls, not building rules',
];
const r3 = (v: number) => Math.round(v * 1e3) / 1e3 + 0;
const nominal = (type: string) => CATALOGUE.find((c) => c.type === type)?.size;

// ---- what a room is for, and what a thing is ---------------------------------------------------------------------------------

const OF_ROOM: Partial<Record<RoomKind, FurnishKind>> = { living: 'living', dining: 'dining', bedroom: 'bedroom', child: 'child', office: 'office', hall: 'hall' };
const LIVING = /living|lounge|sitting|family room|vardagsrum|allrum|salong|sällskapsrum/i, DINING = /dining|matsal|matrum|matplats/i, KITCHEN = /kitchen|kök/i;
/** What a room can be furnished as: its name first, then what stands in it. Null: say so with `kind`. */
export function furnishKindOf(room: { key?: string; name?: string; area?: string | null }, slots: ReadonlySet<Slot> = new Set()): { kind: FurnishKind | null; dining: boolean } {
  const words = [room.name, room.key].filter(Boolean).join(' ').replace(/_/g, ' '), named = roomKindOf({ key: room.key, name: room.name, area: room.area ?? undefined });
  const dining = DINING.test(words) || KITCHEN.test(words);
  if (LIVING.test(words)) return { kind: 'living', dining };
  if (named === 'kitchen') return { kind: DINING.test(words) ? 'dining' : null, dining };
  if (OF_ROOM[named]) return { kind: OF_ROOM[named]!, dining };
  if (named !== 'default') return { kind: null, dining };
  return { kind: slots.has('sofa') || slots.has('tv') ? 'living' : slots.has('bed') ? 'bedroom' : slots.has('dining_table') ? 'dining' : slots.has('desk') ? 'office' : null, dining };
}

const SLOTS: [Slot, RegExp][] = [
  ['hall_bench', /hall bench|bench cushion/i], ['tv', /^tv\b|television/i], ['fireplace', /fireplace|wood stove|tiled stove|wood_stove|tiled_stove/i], ['pictures', /picture|painting|frames|poster|tavl/i], ['mirror', /mirror|spegel/i], ['throw', /throw draped|blanket|pläd/i],
  ['cushions', /^(box )?.*(cushions? mixed|pillow|cushion\b)(?!.*(chair|bench|sofa))/i], ['tv_bench', /tv bench|tv storage|television cabinet|cabinet television|tv-bänk/i], ['daybed', /daybed/i], ['bedside', /bedside|cabinet bed|night ?stand|sängbord/i],
  ['bed', /\bbed\b|bunk|loft bed|\bcot\b/i], ['footstool', /footstool|pouffe|ottoman/i], ['bean_bag', /bean bag/i], ['armchair', /armchair|recliner|rocking chair|lounge chair|fåtölj/i], ['sofa', /sofa|settle|couch/i], ['coffee_table', /coffee|nest tables|soffbord/i], ['side_table', /side table/i],
  ['desk_chair', /office chair|chair desk/i], ['kids_table', /kids table/i], ['dining_chair', /\bchair\b|\bstool\b/i], ['desk', /\bdesk\b/i], ['doormat', /door ?mat/i], ['rug', /\brug\b|carpet/i],
  ['floor_lamp', /lamp floor|floor lamp|lamp reading|round floor|square floor/i], ['desk_lamp', /lamp desk|desk lamp/i], ['table_lamp', /lamp table|table lamp|round table lamp|lamp mushroom/i], ['pendant', /pendant/i],
  ['coat_rack', /coat|hat shelf/i], ['shoe_cabinet', /shoe cabinet/i], ['shoe_rack', /shoe rack/i], ['toys', /toy/i], ['play_tent', /play tent/i], ['drawer_unit', /drawer unit|filing/i], ['monitor', /monitor|computer/i],
  ['wardrobe', /wardrobe/i], ['bookcase', /bookcase|cube shelf|shelving|shelf tall/i], ['chest', /chest [0-9t]|dresser|drawers|byrå/i], ['console', /console/i], ['books', /\bbooks\b/i], ['bowl', /fruit bowl/i], ['sill', /sill pots/i],
  ['bench', /\bbench\b/i], ['plant', /plant\b|potted/i], ['dining_table', /dining|\btable\b|round table/i], ['sideboard', /sideboard/i],
];
/** What a thing in the house does the work of; null for what the planner has nothing to put in place of. */
export function slotOf(b: Pick<Body, 'type' | 'size' | 'z0'>, item: { model?: unknown; name?: unknown; kind?: unknown } | undefined): Slot | null {
  // a lamp of the house's own list, linked to Home Assistant or not (#1044)
  if (b.type === 'lamp' && (item?.kind === 'floor' || item?.kind === 'table')) return item.kind === 'floor' ? 'floor_lamp' : 'table_lamp';
  const words = wordsOf(b.type, item?.model), name = typeof item?.name === 'string' ? item.name : '';
  const all = `${b.type === 'chair' && /desk/i.test(name) ? 'office chair ' : ''}${words}`;
  if (b.type === 'table' && /coffee/i.test(name)) return 'coffee_table';
  if (b.type === 'table' && b.size[2] < 0.6) return b.size[0] * b.size[1] < 0.32 ? 'side_table' : 'coffee_table';
  if (b.type === 'sideboard' && !item?.model) return /\btv\b/i.test(name) ? 'tv_bench' : /bedside|sängbord/i.test(name) || b.size[0] < 0.6 ? 'bedside' : b.size[2] < 0.6 ? 'tv_bench' : 'chest';
  if (b.type === 'plant' && b.z0 > 0.05) return 'small_plant';
  const found = SLOTS.find(([, re]) => re.test(all))?.[0] ?? null;
  return found ?? (b.type === 'box' || b.type === 'parts' ? SLOTS.find(([s, re]) => ['pictures', 'mirror', 'hall_bench', 'coat_rack', 'toys', 'books', 'shoe_rack', 'fireplace', 'bean_bag', 'play_tent'].includes(s) && re.test(name))?.[0] ?? null : null);
}
/** Placed by the planner only as a whole with a host, so what there is of them does not stop a layout. */
const LOOSE = new Set<Slot>(['small_plant', 'books']);

// ---- planning ---------------------------------------------------------------------------------------------------------------------

export function planFurnish(source: string, o: FurnishOptions): FurnishResult {
  const limit = o.limit ?? 4;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_FURNISH) throw new FeasibilityError('invalid_input', `limit is 1 to ${MAX_FURNISH}`);
  const loaded = loadHouse(source, { lenient: true });
  if (loaded.problems.length) throw new FeasibilityError('invalid_input', `the house does not load: ${problemText(loaded.problems)}`);
  const { house } = loaded, raw: any = loaded.document.raw(), ref = findRoomRef(house, o.room, o.floor), { floor, geom } = ref, room = floor.rooms.find((r) => r.key === ref.key)!;
  const sc = floorScene(floor, { nominal, models: house.models }), items = new Map<string, any>([...floor.furniture, ...floor.devices, ...floor.lamps].map((i) => [i.uid, i]));
  const raws = rawByUid(raw), named = (b: Body): FurnishThing => { const n = items.get(b.uid)?.name; return { id: b.id, ...(n ? { name: String(n) } : {}), type: b.type }; };

  // --- what is in the room, what stays and why
  const others = floor.rooms.filter((r) => r.key !== ref.key).flatMap((r) => { try { return [roomGeometry(r)]; } catch { return []; } });
  const mine = sc.bodies.filter((b) => geom.contains(b.at) && !others.some((g) => g.contains(b.at) && !geom.contains([b.at[0] + 1e-6, b.at[1] + 1e-6])));
  const slots = new Map(mine.map((b) => [b.uid, slotOf(b, items.get(b.uid))]));
  const ruled = new Set(readConstraints(raw).flatMap((c) => (c.kind === 'gap' ? [c.a, c.b] : []))), keep = new Set(o.keep ?? []), confirmed = new Set(markedElements(raw).filter((e) => e.kind === 'item' && e.confirmed.size).map((e) => e.id));
  const unknown = [...keep].filter((k) => !sc.bodies.some((b) => b.id === k || b.uid === k));
  if (unknown.length) throw new FeasibilityError('not_found', `nothing on ${floor.id} is called ${unknown.join(', ')}`);
  const own = (b: Body): StayReason | null => {
    const it = items.get(b.uid), rw = raws.get(b.uid), words = wordsOf(b.type, it?.model);
    if (keep.has(b.id) || keep.has(b.uid)) return 'kept';
    if (rw?.confirmed !== undefined || confirmed.has(b.uid)) return 'confirmed';
    if (b.kind !== 'furniture' || it?.entity || (typeof rw?.lamp === 'string' && /^light\./.test(rw.lamp))) return 'connected';
    if (ruled.has(b.id) || ruled.has(b.uid)) return 'rule';
    if (slots.get(b.uid) === 'tv' || slots.get(b.uid) === 'fireplace') return 'fixed';
    if (!SEAT.test(b.type)) { if (PLUMBED.test(words)) return 'plumbing'; if (BUILT_IN.test(words)) return 'built-in'; }
    return slots.get(b.uid) ? null : 'other';
  };
  const carries = (b: Body): Body[] => { const on = new Set(standingOn(raw, [b.uid])); return mine.filter((x) => x !== b && (on.has(x.uid) || (x.z0 > 0.05 && x.z0 >= b.z0 + 0.05 && x.z0 <= b.z1 + 0.03 && footprint(b).some((p) => p.every((a, i) => { const c = p[(i + 1) % p.length]!; return (c[0] - a[0]) * (x.at[1] - a[1]) - (c[1] - a[1]) * (x.at[0] - a[0]) >= -1e-9; }))))); };
  const stays = new Map<string, StayReason>();
  for (const b of mine) { const why = own(b) ?? (o.replace ? null : 'not-replaced'); if (why) stays.set(b.uid, why); }
  // a chair stays at a desk or table that stays
  const seated = new Map(seatZones(sc.bodies).map((z) => [z.id, z.at]));
  for (const b of mine) { const at = seated.get(b.id), host = at && mine.find((x) => x.id === at); if (host && ['desk', 'dining_table', 'kids_table'].includes(slots.get(host.uid)!) && stays.has(host.uid) && !stays.has(b.uid)) stays.set(b.uid, 'carries'); }
  // a thing stays with what must stay on it: a bedside table with a lamp of Home Assistant's on it
  const riders = new Set<string>();
  for (const b of mine) for (const x of b.covering ? [] : carries(b)) { riders.add(x.uid); if (!stays.has(b.uid) && stays.has(x.uid) && stays.get(x.uid) !== 'other') stays.set(b.uid, 'carries'); }
  // what stands on something that goes, goes with it; what hangs by itself may stay
  for (const b of mine) if (!stays.has(b.uid) && b.z0 > 0.05 && !riders.has(b.uid) && !['pictures', 'coat_rack', 'mirror'].includes(slots.get(b.uid)!)) stays.set(b.uid, 'hung');
  const gone = mine.filter((b) => !stays.has(b.uid) || (stays.get(b.uid) === 'other' && riders.has(b.uid) && mine.some((h) => !stays.has(h.uid) && !h.covering && carries(h).includes(b)))), goneIds = new Set(gone.map((b) => b.uid));
  const left = sc.bodies.filter((b) => !goneIds.has(b.uid)), have = new Map<Slot, Body[]>();
  for (const b of mine) { const s = slots.get(b.uid); if (s && !goneIds.has(b.uid) && !LOOSE.has(s)) have.set(s, [...(have.get(s) ?? []), b]); }
  const lights = (floor.lamps as any[]).filter((l) => (Array.isArray(l.at) ? geom.contains([l.at[0], l.at[1]]) : Array.isArray(l.points) && l.points.some((p: number[]) => geom.contains([p[0]!, p[1]!]))) && /^(ceiling|pendant|spots|strip|string|rail)/.test(String(l.kind)));
  const pendants = lights.filter((l) => l.kind === 'pendant' && Array.isArray(l.at)).map((l) => ({ id: l.uid, uid: l.uid, src: l.src, kind: 'lamp', type: 'lamp', floor: floor.id, at: [l.at[0], l.at[1]], rot: 0, size: [0.3, 0.3, 0.3], shape: [], z0: 1.5, z1: 2, covering: true, flags: [] }) as unknown as Body);
  if (pendants.length) have.set('pendant', pendants);

  const guess = furnishKindOf(room, new Set([...slots.values()].filter((s): s is Slot => !!s))), kind = o.kind ?? guess.kind;
  if (!kind) throw new FeasibilityError('invalid_input', `say what ${floor.id}/${ref.key} is for (kind: ${FURNISH_KINDS.join(', ')}); kitchens, bathrooms, storage and terraces are not furnished by this`);
  const info = { floor: floor.id, key: ref.key, name: ref.roomName, kind, area: r3(geom.area) };

  // --- the site, and every way to start; the best of each is worked out in full
  const curtains = coveringFor(o.style, kind) === 'curtain' || floor.walls.some((w) => w.ops.some((p) => (p.covering as any)?.type === 'curtain'));
  const site = new RoomSite(house, floor, ref.key, sc, left), fresh = () => new Layout(site, o.style, have, lights.length > 0, curtains);
  // room to work at a kitchen that is in the same room, on every side of it that is open
  for (const b of left) if (/^(kitchen|island)/.test(b.type) && b.z0 < 0.5 && geom.contains(b.at)) for (const k of b.size[0] > b.size[1] ? [0, 180] : [90, -90]) {
    const p = strip({ ...b, rot: b.rot + k, size: k % 180 ? [b.size[1], b.size[0], b.size[2]] : b.size }, 0.95);
    if (site.clear(strip({ ...b, rot: b.rot + k, size: k % 180 ? [b.size[1], b.size[0], b.size[2]] : b.size }, 0.4), left.filter((x) => SEAT.test(x.type)))) site.zone(p, 2);
  }
  // a dining table belongs in a living room that is also the kitchen or dining room, or a large one in a home with no dining table
  const table = house.floors.some((f) => f.furniture.some((i) => /^(table|round_table|dining_table)$/.test(i.type) && /dining|matbord/i.test(`${(i as any).name ?? ''} ${(i as any).model ?? ''}`) && !goneIds.has(i.uid)) || f.rooms.some((r) => r.key !== ref.key && DINING.test(`${r.name} ${r.key}`)));
  const wish = { dining: kind === 'living' && (guess.dining || (geom.area > 26 && !table)) };
  const first = fresh(), plans = PLANS[kind](first, wish).sort((a, b) => b.rank - a.rank);
  first.end();
  const done: { plan: Plan; layout: Layout; main: Body | undefined }[] = [], count = new Map<SchemeId, number>();
  for (const plan of plans) {
    const n = count.get(plan.id) ?? 0, most = kind === 'bedroom' ? 4 : kind === 'living' || kind === 'child' ? 2 : 1;
    if (n >= most) continue;
    count.set(plan.id, n + 1);
    const l = fresh();
    if (plan.run(l)) done.push({ plan, layout: l, main: l.placed.find((p) => MAIN.includes(p.piece.slot))?.body });
    l.end();
  }
  done.sort((a, b) => b.layout.score + b.plan.rank - (a.layout.score + a.plan.rank) || (a.plan.id < b.plan.id ? -1 : 1));

  // --- staged for real, one after the other, until there are enough that differ
  // the last in the file first: ids that come from a name and a number move up when an earlier one goes
  const order = new Map([...floor.furniture, ...floor.devices].map((i, n) => [i.uid, n]));
  const removals: StyleOp[] = [...gone].sort((a, b) => order.get(b.uid)! - order.get(a.uid)!).map((b) => ({ op: 'item.delete', id: b.uid })), layouts: FurnishLayout[] = [], picked: typeof done = [];
  const before = new Set(roomProblems(house, floor, new Set(sc.bodies.map((b) => b.id)), sc).map(problemKey));
  if (removals.length) {
    const h = loadHouse(stageWithConstraints(source, removals as unknown as EditCommand[], false, { maxOps: FURNISH_OPS }).document.toString(), { lenient: true }).house, f = h.floors.find((x) => x.id === floor.id)!;
    for (const p of roomProblems(h, f, new Set([...f.furniture, ...f.devices].map((i) => String((i as any).id ?? i.uid))))) before.add(problemKey(p));
  }
  let kept: StyleKept[] = [];
  const same = (a: (typeof done)[number], b: (typeof done)[number]) => (kind === 'living' || kind === 'bedroom' || kind === 'child'
    ? (kind === 'bedroom' || a.plan.id === b.plan.id) && !!a.main && !!b.main && Math.hypot(a.main.at[0] - b.main.at[0], a.main.at[1] - b.main.at[1]) < 0.8 && Math.abs(((a.main.rot - b.main.rot + 540) % 360) - 180) < 30
    : a.plan.id === b.plan.id);
  for (const d of done) {
    if (layouts.length >= limit) break;
    if (picked.some((p) => same(p, d))) continue;
    // the first of each way before a second of any
    if (picked.some((p) => p.plan.id === d.plan.id) && kind !== 'bedroom' && done.some((q) => !picked.includes(q) && q !== d && !picked.some((p) => p.plan.id === q.plan.id) && q.layout.score > d.layout.score * 0.5)) continue;
    const x = stage(d.plan.id, d.layout);
    if (x) { layouts.push(x); picked.push(d); }
  }
  const nothing = !layouts.length, why = nothing ? (have.size && !o.replace ? 'furnished' : 'no-room') : undefined;
  return {
    check: 'furnish', feasible: !nothing, room: info, style: o.style.id, ...(why ? { why } : {}),
    summary: nothing ? (why === 'furnished' ? `nothing to add to ${info.floor}/${info.key} beside what stands there; ask to replace it for a whole new layout` : `no layout for ${info.floor}/${info.key} as ${kind}: the main pieces find no place that passes the checks`)
      : `${layouts.length === 1 ? 'one layout' : `${layouts.length} layouts`} for ${info.floor}/${info.key} as ${kind}, in ${o.style.id}`,
    layouts, stays: [...mine.filter((b) => !goneIds.has(b.uid)).map((b) => ({ ...named(b), why: stays.get(b.uid) ?? ('other' as const) }))], kept, assumptions: ASSUMPTIONS,
  };

  function stage(id: SchemeId, l: Layout): FurnishLayout | null {
    let placed = [...l.placed];
    const missed: LeftOut[] = [...l.left];
    for (let round = 0; round < 6; round++) {
      if (!placed.length && !l.lamps.length) return null;
      const made = operations(placed, l), ops = made.ops as unknown as EditCommand[];
      let text: string;
      try { const st = stageWithConstraints(source, ops, false, { maxOps: FURNISH_OPS }).document; if (certaintyCheck(raw, st.raw()).violations.length) return null; text = st.toString(); }
      catch (e) { if (e instanceof CommandError) return null; throw e; }
      const after = loadHouse(text, { lenient: true });
      if (after.problems.length) return null;
      const f = after.house.floors.find((x) => x.id === floor.id)!, fresh = f.furniture.slice(-made.items.length || f.furniture.length), byId = new Map(fresh.map((i, n) => [String((i as any).id ?? i.uid), made.items[n]!]));
      const wrong = roomProblems(after.house, f, new Set(f.furniture.map((i) => String((i as any).id ?? i.uid)))).filter((p) => p.ids.some((i) => byId.has(i)) || !before.has(problemKey(p)));
      if (!wrong.length) {
        const thing = (q: Placed): NewPiece => ({ slot: q.piece.slot, name: nameOf(q), ...(q.piece.model ? { model: q.piece.model } : {}), at: q.body.at, rot: q.body.rot, size: q.piece.size, outline: footprint(q.body), raised: q.body.z0 > 0.05 });
        return { id, ops, pieces: placed.map(thing), left: missed.filter((m) => !placed.some((q) => q.piece.slot === m.slot)).map((m) => ({ slot: m.slot, name: o.names?.[m.slot] ?? NAMES[m.slot], why: m.why })), removed: gone.map(named), coverings: made.coverings, lamps: l.lamps.length, score: r3(l.score) };
      }
      // the least of what is in it goes, with what stands on it, and is told
      const bad = new Set<Placed>();
      for (const p of wrong) { const ours = p.ids.flatMap((i) => (byId.has(i) ? [byId.get(i)!] : [])).sort((a, b) => a.value - b.value); if (ours[0]) bad.add(ours[0]); }
      if (!bad.size || [...bad].some((b) => MAIN.includes(b.piece.slot) && b.value >= 2)) return null;
      for (const b of [...bad]) for (const q of placed) if (q !== b && q.body.z0 > 0.05 && Math.abs(q.body.z0 - b.body.z1) < 0.03 && Math.hypot(q.body.at[0] - b.body.at[0], q.body.at[1] - b.body.at[1]) < Math.max(...b.body.size) / 2) bad.add(q);
      placed = placed.filter((q) => !bad.has(q));
      for (const b of bad) if (b.body.z0 < 0.05) missed.push({ slot: b.piece.slot, why: 'room' });
    }
    return null;
  }
  function nameOf(q: Placed): string { return q.name ?? o.names?.[q.piece.slot] ?? NAMES[q.piece.slot]; }

  function operations(placed: readonly Placed[], l: Layout): { ops: StyleOp[]; items: Placed[]; coverings: number } {
    const copy = structuredClone(raw), mats = styleMaterials(copy, o.style), look = planStyle(copy, normalize(copy), o.style, { rooms: [`${floor.id}/${ref.key}`], modelRoles: o.modelRoles, materials: mats, keep: o.keep });
    kept = o.look ? look.kept : [];
    // window coverings are part of furnishing; the walls, floor and what is there only when the look is asked for
    const bare = bareWindows(raw), dressing = look.ops.filter((p) => p.op === 'opening.set' && (o.look || bare.has(String(p.opening)))), paint = o.look ? look.ops.filter((p) => p.op !== 'opening.set' && !p.op.startsWith('material.') && !(p.op === 'item.set' && goneIds.has(String(p.id)))) : [];
    // rugs first: what is listed after a thing it overlaps is put on it
    const items = [...placed].sort((a, b) => Number(!a.body.covering) - Number(!b.body.covering));
    const adds: StyleOp[] = items.map((q) => {
      const known = q.piece.model?.startsWith('lib:') ? new Set(o.modelRoles.get(q.piece.model.slice(4)) ?? []) : null, colours: Record<string, string> = {};
      for (const [role, m] of Object.entries(q.look)) if (known?.has(role)) { const id = mats.mat(m); if (id) colours[role] = id; }
      return { op: 'item.add', floor: floor.id, type: q.piece.type, ...(q.piece.model ? { model: q.piece.model } : {}), at: q.body.at.map(r3), ...(q.body.rot ? { rot: q.body.rot } : {}), ...(q.body.z0 ? { z: r3(q.body.z0) } : {}), ...(q.piece.natural ? {} : { size: q.piece.size }), ...colours, ...(Object.keys(colours).length && OWN_COLOURS.test(q.piece.model!) ? { keep_materials: false } : {}), name: nameOf(q) };
    });
    const lamps: StyleOp[] = l.lamps.map((p) => ({ op: 'lamp.add', floor: floor.id, kind: p.kind, at: p.at.map(r3), lumens: 1800, kelvin: 2700, name: o.names?.ceiling_lamp ?? NAMES.ceiling_lamp }));
    // only the materials something in this layout uses
    const used = JSON.stringify([adds, dressing, paint]), defs = mats.defs.filter((m) => used.includes(`"${m.id}"`));
    return { ops: [...defs, ...removals, ...paint, ...dressing, ...adds, ...lamps], items, coverings: dressing.length };
  }
}

/** Models drawn in colours of their own (keep_materials in their model.json) unless the item says otherwise. */
const OWN_COLOURS = /^lib:(lamp-|armchair-oak$)/;
const MAIN: Slot[] = ['sofa', 'dining_table', 'bed', 'desk', 'hall_bench', 'wardrobe', 'console', 'shoe_rack'];
const problemKey = (p: RoomProblem) => `${p.check}|${p.ids.join('|')}`;
function bareWindows(raw: any): Set<string> {
  const out = new Set<string>();
  (raw.floors ?? []).forEach((f: any) => (f?.walls ?? []).forEach((w: any, i: number) => (Array.isArray(w?.openings) ? w.openings : []).forEach((p: any, j: number) => { if (p && !p.covering) out.add(typeof p.id === 'string' ? p.id : `${f.id}.walls[${i}].openings[${j}]`); })));
  return out;
}
function rawByUid(raw: any): Map<string, any> {
  const out = new Map<string, any>();
  for (const [key, uid] of uids(raw)) { const [sec, list, i] = key.split('|'), of = sec === 'site' ? raw.site : raw.floors?.find((f: any) => String(f?.id) === sec); out.set(uid, of?.[list!]?.[Number(i)]); }
  return out;
}

/** A result as lines of plain text, for the command line. */
export function furnishText(r: FurnishResult): string {
  const out = [r.summary];
  r.layouts.forEach((l, i) => {
    const n = new Map<string, number>();
    for (const p of l.pieces) n.set(p.name, (n.get(p.name) ?? 0) + 1);
    out.push(`${i + 1}. ${l.id}: ${[...n].map(([k, v]) => (v > 1 ? `${v} × ${k}` : k)).join(', ')}${l.coverings ? `; ${l.coverings} window covering${l.coverings > 1 ? 's' : ''}` : ''}${l.lamps ? '; a ceiling lamp' : ''}`);
    if (l.left.length) out.push(`   LEFT OUT ${l.left.map((x) => `${x.name} (${x.why === 'way' ? 'it would shut a way' : 'no room'})`).join(', ')}`);
  });
  const taken = r.layouts[0]?.removed ?? [];
  if (taken.length) out.push(`  takes away: ${taken.map((t) => t.name ?? t.id).join(', ')}`);
  if (r.stays.length) out.push(`  stay: ${r.stays.map((s) => `${s.name ?? s.id} (${s.why})`).join(', ')}`);
  for (const k of r.kept) out.push(`  KEPT ${k.name ?? k.ref}: ${k.why}`);
  out.push(`  ${r.assumptions.join('; ')}`);
  return out.join('\n');
}
