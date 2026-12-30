// One way of furnishing a room, while it is being worked out (#977): the pieces a style names, put one at a time where they
// score best among the places that fit and leave the ways open. What finds no place is remembered, to be told.
import type { HomeStyle, ModelSlot, StyleMaterial } from '../home-style.ts';
import type { P2 } from '../spec.ts';
import { libraryFootprint } from '../../geom/footprint.ts';
import type { Body, Poly } from '../../geom/clearance.ts';
import { add, dist, dot, local, r3, type RoomSite, strip, sub, turn, type Face } from './site.ts';

/** What a piece is for. Those of a style's models, and the small and hung things around them. */
export type Slot = ModelSlot | 'tv' | 'sideboard' | 'daybed' | 'floor_lamp' | 'table_lamp' | 'desk_lamp' | 'pendant' | 'ceiling_lamp' | 'shoe_rack' | 'shoe_cabinet' | 'console'
  | 'doormat' | 'toys' | 'kids_table' | 'play_tent' | 'bean_bag' | 'drawer_unit' | 'monitor' | 'cushions' | 'throw' | 'books' | 'small_plant' | 'bowl' | 'sill' | 'bench' | 'fireplace' | 'footstool';

/** English names, as a piece is called in the house file (the editor gives its own language's: FurnishOptions.names). */
export const NAMES: Record<Slot, string> = {
  sofa: 'Sofa', armchair: 'Armchair', coffee_table: 'Coffee table', side_table: 'Side table', tv_bench: 'TV bench', bookcase: 'Bookcase', dining_table: 'Dining table', dining_chair: 'Dining chair',
  bed: 'Bed', bedside: 'Bedside table', chest: 'Chest of drawers', wardrobe: 'Wardrobe', desk: 'Desk', desk_chair: 'Desk chair', hall_bench: 'Hall bench', coat_rack: 'Coats', mirror: 'Mirror', rug: 'Rug',
  plant: 'Plant', pictures: 'Pictures', tv: 'TV', sideboard: 'Sideboard', daybed: 'Daybed', floor_lamp: 'Floor lamp', table_lamp: 'Table lamp', desk_lamp: 'Desk lamp', pendant: 'Pendant lamp', ceiling_lamp: 'Ceiling lamp',
  shoe_rack: 'Shoe rack', shoe_cabinet: 'Shoe cabinet', console: 'Console table', doormat: 'Doormat', toys: 'Toy storage', kids_table: 'Children’s table', play_tent: 'Play tent', bean_bag: 'Bean bag',
  drawer_unit: 'Drawer unit', monitor: 'Computer screen', cushions: 'Cushions', throw: 'Throw', books: 'Books', small_plant: 'Small plant', bowl: 'Fruit bowl', sill: 'Pots on the sill', bench: 'Bench', fireplace: 'Fireplace', footstool: 'Footstool',
};
/** What stands for a slot the style names no model for. */
const USUAL: Partial<Record<Slot, string>> = {
  sofa: 'sofa-3-seat', armchair: 'armchair-oak', coffee_table: 'coffee-table', side_table: 'side-table-tray', tv_bench: 'tv-bench', bookcase: 'bookcase-wide', dining_table: 'dining-table-6', dining_chair: 'chair-spindle',
  bed: 'bed-storage', bedside: 'bedside-table', chest: 'chest-4', wardrobe: 'wardrobe-sliding', desk: 'desk-standing', desk_chair: 'office-chair', hall_bench: 'hall-bench', coat_rack: 'coats-hat-shelf', mirror: 'mirror-round',
  rug: 'rug-wool', plant: 'plant-large-leaf', pictures: 'picture-frames', sideboard: 'chest-6', daybed: 'daybed', floor_lamp: 'lamp-floor-tripod', table_lamp: 'lamp-table-shade', desk_lamp: 'lamp-desk', pendant: 'lamp-pendant-dome',
  shoe_rack: 'shoe-rack', shoe_cabinet: 'shoe-cabinet', console: 'console-table', toys: 'toy-storage', kids_table: 'kids-table', play_tent: 'play-tent', bean_bag: 'bean-bag', drawer_unit: 'drawer-unit',
  monitor: 'monitor', cushions: 'cushions-mixed', throw: 'throw-draped', books: 'books-candles', bowl: 'fruit-bowl', sill: 'sill-pots-lamp', bench: 'dining-bench', footstool: 'footstool',
};
/** The type a model is placed as, when it is not a plain box. */
const TYPE: Partial<Record<Slot, string>> = {
  sofa: 'sofa', armchair: 'armchair', footstool: 'armchair', bean_bag: 'armchair', coffee_table: 'table', side_table: 'table', tv_bench: 'sideboard', bookcase: 'bookcase', dining_table: 'table', dining_chair: 'chair', bed: 'bed', bedside: 'sideboard', chest: 'sideboard',
  wardrobe: 'wardrobe', desk: 'desk', desk_chair: 'chair', rug: 'rug', doormat: 'rug', plant: 'plant', small_plant: 'plant', tv: 'tv', sideboard: 'sideboard', daybed: 'bed', toys: 'sideboard', kids_table: 'table', shoe_cabinet: 'sideboard', console: 'table', drawer_unit: 'sideboard',
};
/** Library plants are drawn with their leaves spread: the size one has in a room. */
const PLANT_SIZE: Record<string, [number, number, number]> = { 'plant-palm': [0.9, 0.95, 1.6], 'plant-large-leaf': [0.78, 0.9, 1.05], 'plant-tree': [0.7, 0.7, 1.8] };

export interface Piece { slot: Slot; type: string; model?: string; size: [number, number, number]; natural: boolean; z?: number }
export interface Placed { piece: Piece; body: Body; look: Record<string, StyleMaterial>; name?: string; value: number }
export interface LeftOut { slot: Slot; /** no place that fits; or one that would shut a way */ why: 'room' | 'way' }
/** Another thing a layout makes: a ceiling lamp of the house's own kind. */
export interface Lamp { kind: 'ceiling'; at: P2 }
export interface Spot { at: P2; rot: number; score: number; face?: Face; along?: number }
export interface PutOptions { on?: readonly Body[]; z?: number; look?: Record<string, StyleMaterial>; value?: number; front?: number; way?: Poly[] | 'front' | 'any' | false; name?: string }

export class Layout {
  placed: Placed[] = [];
  left: LeftOut[] = [];
  lamps: Lamp[] = [];
  score = 0;
  private start: ReturnType<RoomSite['mark']>;
  constructor(readonly site: RoomSite, readonly style: HomeStyle, readonly have: ReadonlyMap<Slot, readonly Body[]>, readonly ceilingLit: boolean, readonly curtains: boolean) { this.start = site.mark(); }
  end(): void { this.site.rewind(this.start); }

  // ---- pieces ---------------------------------------------------------------------------------------------------------
  /** The style's model for a slot, a given one, or the usual one; `size` stretches it. */
  piece(slot: Slot, model?: string, size?: [number, number, number]): Piece {
    const st = this.style, named = model ?? (slot === 'floor_lamp' ? st.lamps.floor : slot === 'table_lamp' ? st.lamps.table : slot === 'pendant' ? st.lamps.dining ?? st.lamps.pendant : (st.models as Record<string, string | undefined>)[slot]);
    if (slot === 'tv') return { slot, type: 'tv', size: size ?? [1.25, 0.08, 0.72], natural: false };
    if (slot === 'small_plant') return { slot, type: 'plant', model: model ?? 'lib:plant-snake', size: size ?? [0.15, 0.16, 0.36], natural: false };
    if (slot === 'doormat') return { slot, type: 'rug', model: 'rugDoormat', size: size ?? [0.9, 0.55, 0.01], natural: false };
    if (slot === 'books' && model === 'books') return { slot, type: 'box', model, size: size ?? [0.3, 0.2, 0.2], natural: false };
    let id = named ?? USUAL[slot]!;
    if (!libraryFootprint(`lib:${id}`)?.size) id = USUAL[slot]!;
    const own = libraryFootprint(`lib:${id}`)!.size!, grown = slot === 'plant' ? PLANT_SIZE[id] : undefined, type = slot === 'side_table' && id === 'side-table-tray' || /-round$/.test(id) && slot !== 'rug' && slot !== 'mirror' ? 'round_table' : TYPE[slot] ?? 'box';
    return { slot, type, model: `lib:${id}`, size: (size ?? grown ?? own).map(r3) as [number, number, number], natural: !size && !grown };
  }
  has(slot: Slot): boolean { return !!this.have.get(slot)?.length || this.placed.some((p) => p.piece.slot === slot); }
  of(slot: Slot): Body[] { return [...(this.have.get(slot) ?? []), ...this.placed.filter((p) => p.piece.slot === slot).map((p) => p.body)]; }

  // ---- putting -----------------------------------------------------------------------------------------------------------
  /** Put a piece just there; null, with nothing changed, when it does not fit or shuts a way. */
  put(piece: Piece, at: P2, rot: number, o: PutOptions = {}): Body | null {
    const r = this.attempt(piece, at, rot, o);
    return typeof r === 'string' ? null : r;
  }
  private attempt(piece: Piece, at: P2, rot: number, o: PutOptions): Body | 'fit' | 'way' {
    const s = this.site, body = s.body({ type: piece.type, model: piece.model, size: piece.size, at: at.map(r3) as P2, rot: turn(rot), ...(o.z ?? piece.z ? { z: o.z ?? piece.z } : {}) });
    if (s.fits(body, o.on)) return 'fit';
    const front = o.front ? strip(body, o.front) : null;
    if (front && !s.clear(front, o.on)) return 'fit';
    const m = s.mark();
    s.place(body);
    if (front) s.zone(front, 0.9);
    const floor = body.z0 < 1.9 && !body.covering && !(o.on?.length && body.z0 > 0.05);
    if (floor && o.way !== false) {
      if (Array.isArray(o.way)) s.needWay(o.way); else s.needWay(o.way === 'any' || !o.way ? [body.shape] : [strip(body, 0.3)]);
      if (!s.ways()) { s.rewind(m); return 'way'; }
    }
    this.placed.push({ piece, body, look: { ...this.look(piece), ...(o.look ?? {}) }, ...(o.name ? { name: o.name } : {}), value: o.value ?? 0 });
    this.score += o.value ?? 0;
    return body;
  }
  /** The best of the places given, and the piece on it; else it is left out (unless `quiet`). */
  best(piece: Piece, spots: readonly Spot[], o: PutOptions & { quiet?: boolean; least?: number } = {}): Body | null {
    const list = spots.filter((p) => p.score > (o.least ?? -50)).sort((a, b) => b.score - a.score || a.at[0] - b.at[0] || a.at[1] - b.at[1] || a.rot - b.rot);
    let ways = 0, tries = 0;
    for (const p of list) {
      if (ways >= 14 || tries++ > 500) break;
      const r = this.attempt(piece, p.at, p.rot, o);
      if (r === 'way') { ways++; continue; }
      if (typeof r !== 'string') { this.score += Math.max(-1, Math.min(1, p.score)) * 0.2; return r; }
    }
    if (!o.quiet) this.miss(piece.slot, ways ? 'way' : 'room');
    return null;
  }
  miss(slot: Slot, why: LeftOut['why'] = 'room'): void { if (!this.left.some((l) => l.slot === slot)) this.left.push({ slot, why }); }
  mark() { return { site: this.site.mark(), placed: this.placed.length, left: this.left.length, lamps: this.lamps.length, score: this.score }; }
  rewind(m: ReturnType<Layout['mark']>): void { this.site.rewind(m.site); this.placed.length = m.placed; this.left.length = m.left; this.lamps.length = m.lamps; this.score = m.score; }

  // ---- places --------------------------------------------------------------------------------------------------------------
  /** Along every wall face with its back to it (`side`: turned a quarter, its right side to the wall). */
  alongWalls(piece: Piece, score: (s: Omit<Spot, 'score'> & { face: Face; along: number; ends: [number, number] }) => number, o: { side?: boolean; hung?: boolean; faces?: readonly Face[]; z?: number; gap?: number } = {}): Spot[] {
    const out: Spot[] = [], w = o.side ? piece.size[1] : piece.size[0], d = o.side ? piece.size[0] : piece.size[1], z0 = o.z ?? piece.z ?? 0, z1 = z0 + piece.size[2];
    for (const f of o.faces ?? this.site.faces) {
      if (f.top !== undefined && f.top < z1) continue;
      const from = w / 2 + (o.hung ? 0.05 : 0.02), to = f.len - w / 2 - (o.hung ? 0.05 : 0.02);
      if (to < from - 1e-9) continue;
      const step = 0.1, slots = new Set([from, to, (from + to) / 2, ...f.windows.map((x) => (x.from + x.to) / 2)].map(r3));
      for (let x = from + step; x < to; x += step) slots.add(r3(x));
      for (const x of slots) {
        if (x < from - 1e-6 || x > to + 1e-6) continue;
        const a = x - w / 2, b = x + w / 2, over = (q: { from: number; to: number }, by = 0) => q.from - by < b && q.to + by > a;
        if (o.hung && f.windows.some((q) => over(q, 0.28) && q.sill < z1 && q.head > z0)) continue;
        let gap = o.gap ?? (o.hung ? 0.004 : 0.02);
        if (!o.hung) {
          if (this.curtains && f.windows.some((q) => over(q, 0.25) && z1 > q.sill - 0.3)) gap = Math.max(gap, 0.13);      // clear of a curtain
          for (const q of f.radiators) if (over(q)) gap = Math.max(gap, q.out + 0.05);
        }
        const at = add(add(f.a, f.t, x), f.n, gap + d / 2), rot = turn(f.rot + (o.side ? 90 : 0));
        const v = score({ at, rot, face: f, along: x, ends: [a, f.len - b] });
        if (v > -50) out.push({ at, rot, score: v, face: f, along: x });
      }
    }
    return out;
  }
  /** Whether a radiator would stand behind a closed piece there. */
  overRadiator(f: Face, along: number, w: number): boolean { return f.radiators.some((q) => q.from < along + w / 2 && q.to > along - w / 2); }
  /** Points of the room on a grid, `step` apart. */
  grid(step: number, score: (at: P2) => number, rot: (at: P2) => number = () => 0): Spot[] {
    const [x0, y0, x1, y1] = this.site.geom.bounds, out: Spot[] = [];
    for (let x = x0 + step / 2; x < x1; x += step) for (let y = y0 + step / 2; y < y1; y += step) if (this.site.geom.contains([x, y])) out.push({ at: [x, y], rot: rot([x, y]), score: score([x, y]) });
    return out;
  }
  /** On top of a piece, at a place in its own frame. */
  onTop(piece: Piece, host: Body, x: number, y: number, o: PutOptions & { turned?: number } = {}): Body | null {
    return this.put(piece, local(host.at, host.rot, x, y), host.rot + (o.turned ?? 0), { z: r3(host.z1), ...o, on: [host] });
  }

  // ---- colours ---------------------------------------------------------------------------------------------------------------
  /** The style's colours for a piece, by the part of the model they go on. */
  look(piece: Piece): Record<string, StyleMaterial> {
    const st = this.style, x = st.textiles, wood = st.woods[0]!, second = st.woods[1] ?? wood, trim = st.rooms.default.trim, out: Record<string, StyleMaterial | undefined> = {};
    switch (piece.slot) {
      case 'sofa': case 'footstool': out.fabric = x.sofa; out.frame = wood; break;
      case 'daybed': out.fabric = x.bedding?.[1]; out.soft = x.cushions?.[0]; out.frame = trim; break;
      case 'armchair': out.fabric = x.armchair ?? x.sofa; out.frame = wood; break;
      case 'bean_bag': out.fabric = x.cushions?.[1] ?? x.armchair; break;
      case 'coffee_table': case 'side_table': case 'dining_table': case 'dining_chair': case 'tv_bench': case 'sideboard': case 'desk': case 'bench': case 'console': case 'hall_bench': case 'bedside': case 'pictures': case 'chest':
        out.frame = wood; out.metal = st.metal; if (piece.slot === 'dining_chair') out.fabric = x.armchair ?? x.sofa; if (piece.slot === 'hall_bench') out.fabric = x.cushions?.[1]; if (piece.slot === 'pictures') out.fabric = x.cushions?.[1]; break;
      case 'bookcase': out.frame = second; out.metal = st.metal; break;
      case 'wardrobe': case 'shoe_cabinet': case 'drawer_unit': out.frame = trim; out.metal = st.metal; break;
      case 'toys': out.frame = trim; out.fabric = x.cushions?.[1]; out.soft = x.cushions?.[0]; break;
      case 'kids_table': out.frame = trim; out.fabric = x.cushions?.[2] ?? x.cushions?.[1]; break;
      case 'bed': out.frame = wood; out.soft = x.bedding?.[0]; out.fabric = x.bedding?.[1] ?? x.bedding?.[0]; break;
      case 'rug': out.fabric = x.rug; break;
      case 'cushions': out.soft = x.cushions?.[0]; out.fabric = x.cushions?.[1] ?? x.cushions?.[0]; break;
      case 'throw': out.fabric = x.throw; break;
      case 'desk_chair': break;
      case 'table_lamp': out.soft = trim; out.metal = st.metal; break;
      case 'floor_lamp': case 'desk_lamp': case 'pendant': case 'mirror': out.metal = st.metal; break;
      default: break;
    }
    return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined)) as Record<string, StyleMaterial>;
  }
}

/** How far a face runs free of windows and doors, as stretches [from, to]. */
export function blank(f: Face, z0 = 0, z1 = 2): [number, number][] {
  const cuts = f.windows.filter((w) => w.sill < z1 && w.head > z0).sort((a, b) => a.from - b.from), out: [number, number][] = [];
  let at = 0;
  for (const c of cuts) { if (c.from > at) out.push([at, c.from]); at = Math.max(at, c.to); }
  if (at < f.len) out.push([at, f.len]);
  return out;
}
/** Where a line from `p` along `d` meets the end of the room, metres. */
export function ray(site: RoomSite, p: P2, d: P2, most = 12): number {
  let u = 0.05;
  while (u < most) { const q = add(p, d, u); if (!site.geom.contains(q) || site.toWall(q) < 0.02) return u; u += 0.02; }
  return most;
}
export const alongFace = (f: Face, p: P2) => dot(sub(p, f.a), f.t);
export { dist, local, strip, add, sub, dot, turn };
