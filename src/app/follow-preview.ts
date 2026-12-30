// What follows a drag because of a rule (#441): while something is dragged, the pieces a gap rule drags along and
// the doors and windows a centre rule moves are drawn where the release will put them. It runs the release's own
// commands and rules, on a small copy of the house (walls, rooms and only the things the rules are about), so it
// is quick enough to do once per frame.
import type { WallArc } from '../core/spec.ts';
import { wallShape } from './snap.ts';
import * as THREE from 'three';
import { applyCommands, type EditCommand } from './commands.ts';
import { HouseDocument } from './document.ts';
import { refusalWords, type Editor } from './editor.ts';
import { floorWalls } from './edits.ts';
import { prismEdges, polyline } from './overlay.ts';
import { OK, toolOverlay, WARN } from './tool-overlay.ts';
import { assertCertainty, takeGrantedUnlocks } from '../core/certainty.ts';
import { constraintSnap, enforceConstraints, readConstraints, releaseGone, takePulled } from '../core/constraints.ts';
import { blockedWords, lookingElsewhere } from './rule-words.ts';
import { LISTS, uidKey, uids } from '../core/normalize.ts';
import { itemCorners } from '../core/ops/select.ts';
import { t } from './i18n.ts';
import { worktopsWith } from './worktop-parts.ts';

type P = [number, number];
export interface FollowedItem { uid: string; name: string; by: P; ring: P[]; floor: number | null }
export interface FollowedOpening { floor: number; wall: number; index: number; offset: number; width: number; type: string; from: P; to: P; thickness: number; arc?: WallArc }
export interface FollowedWall { floor: number; wall: number; from: P; to: P; thickness: number; arc?: WallArc }
export interface FollowedStair { floor: number; stair: number; rect: number[] }
export interface Followers { items: FollowedItem[]; openings: FollowedOpening[]; walls: FollowedWall[]; stairs: FollowedStair[]; refusal: string | null }

const NONE: Followers = { items: [], openings: [], walls: [], stairs: [], refusal: null };
const linked = (c: { kind: string }) => c.kind === 'parallel' || c.kind === 'stair';
const ITEM_OPS = new Set(['move', 'turn']);

/** Every piece a chain of gap rules ties to one of `ids`. */
export function tiedTo(raw: any, ids: string[]): string[] {
  const gaps = readConstraints(raw).flatMap((c) => (c.kind === 'gap' ? [c] : []));
  const seen = new Set(ids), queue = [...ids];
  while (queue.length) {
    const u = queue.pop()!;
    for (const g of gaps) for (const [a, b] of [[g.a, g.b], [g.b, g.a]]) if (a === u && !seen.has(b!)) { seen.add(b!); queue.push(b!); }
  }
  return [...seen].filter((u) => !ids.includes(u));
}

type Need = 'items' | 'walls' | 'all';

/** Only what the commands and the rules need: a dragged piece needs no walls, a dragged wall no furniture, other
 *  floors and no rooms unless a rule is about a side of one. Lists a command names by place keep their places. */
function slim(raw: any, need: Need, keep: Set<string>, floor: string | null): any {
  const ids = uids(raw), rules = readConstraints(raw).filter((c) => c.kind !== 'offset' && c.kind !== 'area' && (need !== 'walls' || c.kind === 'centre') && (need !== 'items' || c.kind === 'gap'));
  const lists = (holder: any, section: string) => Object.fromEntries(need === 'walls' ? [] : LISTS.filter((l) => Array.isArray(holder?.[l])).map((l) => [l,
    holder[l].flatMap((e: any, i: number) => {
      if (need === 'all') return [e];
      const uid = ids.get(uidKey(section, l, i));
      return uid && keep.has(uid) ? [{ ...e, id: uid }] : [];
    })]));
  const rooms = need === 'all' || rules.some((c) => c.kind === 'centre' && c.on === 'room-side');
  // on a dragged wall's floor, only the walls that carry a ruled opening need their openings
  const ruled = new Set(rules.flatMap((c) => (c.kind === 'centre' ? [c.opening] : [])));
  const walls = (f: any) => (need !== 'walls' ? f.walls : (f.walls ?? []).map((w: any, i: number) => {
    if (Array.isArray(w) || !w?.openings?.length || w.openings.some((o: any, j: number) => ruled.has(o?.id) || ruled.has(`${f.id}.walls[${i}].openings[${j}]`))) return w;
    const { openings: _, ...bare } = w;
    return bare;
  }));
  const out: any = {};
  for (const k of ['house', 'units', 'defaults', 'materials', 'palette']) if (raw[k] !== undefined) out[k] = raw[k];
  out.floors = (raw.floors ?? []).map((f: any) => {
    const base = Object.fromEntries(Object.entries(f).filter(([k]) => ['id', 'name', 'z', 'height', 'ceiling', 'cut', 'sill', 'head', 'door_height', 'door_width', 'window_width', 'thickness', 'outer_thickness'].includes(k)));
    if (need === 'items' || (floor !== null && String(f.id) !== floor)) return { ...base, walls: [{ from: [0, 0], to: [1, 0] }], rooms: [], ...lists(f, String(f.id)) };   // what a floor must have
    return { ...base, walls: walls(f), rooms: rooms ? f.rooms ?? [] : [], ...(rules.some(linked) && f.stairs ? { stairs: f.stairs } : {}), ...lists(f, String(f.id)) };
  });
  if (raw.site && need !== 'walls') out.site = { ...(need === 'all' ? raw.site : {}), ...lists(raw.site, 'site') };
  out.constraints = rules;
  return out;
}

/** What the rules do on top of `cmds`, or null when no rule can be touched by them. `free`: as a free document takes
 *  them (#914), where a rule that cannot hold is left unmet instead of refusing. */
export function followersOf(raw: any, cmds: readonly EditCommand[], free = false): Followers | null {
  const rules = readConstraints(raw).filter((c) => c.kind !== 'offset' && c.kind !== 'area');
  if (!rules.length || !cmds.length) return null;
  const gaps = rules.flatMap((c) => (c.kind === 'gap' ? [c.a, c.b] : []));
  const itemsOnly = cmds.every((c) => ITEM_OPS.has(c.op));
  const wallsOnly = cmds.every((c) => /^(wall|opening)\./.test(c.op));
  const named = new Set(cmds.map((c) => String((c as any).id ?? '')));
  if (itemsOnly && !gaps.some((u) => named.has(u))) return null;
  if (wallsOnly && !rules.some((c) => c.kind === 'centre' || linked(c))) return null;
  // a wall or stair rule needs the rooms, the stairs and every floor
  const need: Need = itemsOnly ? 'items' : wallsOnly && !rules.some(linked) ? 'walls' : 'all';
  // one floor, when every command names a wall or opening there
  const floors = new Set(cmds.map((c: any) => /^([^.\s]+)\.walls\[/.exec(String(c.wall ?? c.opening ?? ''))?.[1] ?? null));
  const floor = wallsOnly && need === 'walls' && floors.size === 1 ? [...floors][0]! : null;
  let doc: HouseDocument, snap: ReturnType<typeof constraintSnap>, plain: any, before: any;
  try {
    doc = HouseDocument.parse(JSON.stringify(slim(raw, need, new Set([...gaps, ...named]), floor), null, 1));
    doc.free = free;
    before = doc.raw();
    snap = constraintSnap(doc);
    applyCommands(doc, cmds);
    plain = doc.raw();
  } catch { return null; }                 // the tool's own preview says why
  try {
    if (snap) { releaseGone(doc, snap); enforceConstraints(doc, snap); }
    assertCertainty(before, doc.raw(), takeGrantedUnlocks(doc));
  } catch (e) { return { ...NONE, refusal: blockedWords(e, doc, takePulled(doc)) ?? refusalWords(e) }; }
  return difference(plain, doc.raw());
}

function difference(a: any, b: any): Followers {
  const out: Followers = { items: [], openings: [], walls: [], stairs: [], refusal: null };
  const holders: [any, any, string, number | null][] = (b.floors ?? []).map((f: any, i: number) => [a.floors[i], f, String(f.id), i]);
  if (b.site) holders.push([a.site, b.site, 'site', null]);
  const ids = uids(b);
  for (const [was, now, section, floor] of holders) {
    for (const list of LISTS) (now?.[list] ?? []).forEach((e: any, i: number) => {
      const old = was?.[list]?.[i];
      if (!old || JSON.stringify(old) === JSON.stringify(e)) return;
      const c = itemCorners(e), c0 = itemCorners(old), uid = ids.get(uidKey(section, list, i));
      if (!c || !c0 || !uid) return;
      const by: P = [c[0]![0] - c0[0]![0], c[0]![1] - c0[0]![1]];
      if (Math.hypot(...by) > 5e-4) out.items.push({ uid, name: String(e.name ?? e.type ?? uid), by, ring: c as P[], floor });
    });
    if (floor === null) continue;
    (now.walls ?? []).forEach((w: any, wi: number) => {
      if (JSON.stringify([w?.from ?? w, w?.to]) === JSON.stringify([was?.walls?.[wi]?.from ?? was?.walls?.[wi], was?.walls?.[wi]?.to])) return;
      const line = floorWalls(b, floor).find((x) => x.index === wi);
      if (line) out.walls.push({ floor, wall: wi, from: line.from, to: line.to, thickness: line.thickness, ...(line.arc ? { arc: line.arc } : {}) });
    });
    (now.stairs ?? []).forEach((s: any, k: number) => {
      if (JSON.stringify(s?.rect) !== JSON.stringify(was?.stairs?.[k]?.rect)) out.stairs.push({ floor, stair: k, rect: s.rect.map(Number) });
    });
    (now.walls ?? []).forEach((w: any, wi: number) => (Array.isArray(w) ? [] : w?.openings ?? []).forEach((o: any, j: number) => {
      const old = was?.walls?.[wi]?.openings?.[j];
      if (!old || old.offset === o.offset) return;
      const line = floorWalls(b, floor).find((x) => x.index === wi);
      if (line) out.openings.push({ floor, wall: wi, index: j, offset: +o.offset, width: +(o.width ?? (o.type === 'door' ? 0.9 : 1.2)), type: String(o.type ?? 'window'), from: line.from, to: line.to, thickness: line.thickness, ...(line.arc ? { arc: line.arc } : {}) });
    }));
  }
  return out;
}

interface Moved { uid: string; objs: { o: THREE.Object3D; x: number; y: number }[] }

/** The live drawing of followers, for one drag: at most one trial per animation frame. */
export class FollowPreview {
  /** what is drawn now; null when nothing follows */
  shown: Followers | null = null;
  private pending: readonly EditCommand[] | null = null;
  private frame = 0;
  private key = '';
  private moved: Moved[] = [];
  private noted = false;
  /** `drawn`: the drag itself is shown live (Editor.live), pieces and all; only the marks and the refusal are drawn here. */
  constructor(private ed: Editor, private name: string, private drawn = false) {}

  show(cmds: readonly EditCommand[]): void {
    this.pending = cmds;
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0;
      const next = this.pending;
      this.pending = null;
      if (next) this.draw(next);
    });
  }

  clear(): void {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.pending = null;
    this.key = '';
    this.erase();
  }

  private erase(): void {
    if (!this.shown) return;
    this.shown = null;
    for (const m of this.moved) {
      this.ed.vp.moveSymbol(m.uid, 0, 0);
      for (const { o, x, y } of m.objs) { o.position.x = x; o.position.y = y; }
    }
    this.moved = [];
    const ov = toolOverlay(this.ed.vp);
    ov.clear(this.name);
    if (this.noted) { this.noted = false; ov.note(null); }
    this.ed.vp.requestRender();
  }

  private draw(cmds: readonly EditCommand[]): void {
    const away = lookingElsewhere(this.ed), key = JSON.stringify([cmds, away || this.ed.doc?.free]);
    if (key === this.key) return;
    this.key = key;
    this.erase();
    if (away) return;
    const found = followersOf(this.ed.raw, cmds, this.ed.doc?.free);
    if (!found) return;
    const lockedPath = found.items.map((f) => this.ed.doc?.findItem(f.uid)?.path).find((p) => p && this.ed.states.isLocked(p));
    this.shown = lockedPath ? { ...NONE, refusal: t('A piece that would follow is locked. Unlock it to change it.') } : found;
    const ov = toolOverlay(this.ed.vp), vp = this.ed.vp, z = vp.floorZ();
    if (this.shown.refusal) { this.noted = true; ov.note(this.shown.refusal, 'error'); return void vp.requestRender(); }
    const tops = this.drawn ? new Map() : worktopsWith((p) => vp.objectsWhere(p), this.shown.items.map((f) => f.uid));      // a kitchen run's worktop goes with it (#944)
    for (const f of this.shown.items) {
      if (f.floor !== null && f.floor !== vp.floor) continue;
      const own = this.drawn ? new Set<THREE.Object3D>() : new Set(vp.objectsWhere((x) => x.uid === f.uid || String(x.uid ?? '').startsWith(f.uid + '/')));
      const objs = [...own].filter((o) => { for (let p = o.parent; p; p = p.parent) if (own.has(p)) return false; return true; }).concat(tops.get(f.uid) ?? [])
        .map((o) => ({ o, x: o.position.x, y: o.position.y }));
      this.moved.push({ uid: f.uid, objs });
      if (!this.drawn) vp.moveSymbol(f.uid, f.by[0], f.by[1]);
      for (const { o, x, y } of objs) { o.position.x = x + f.by[0]; o.position.y = y + f.by[1]; }
      ov.set(`${this.name}-${f.uid}`, polyline(f.ring.map(([x, y]): [number, number, number] => [x, y, z + 0.05]), OK, true));
      const mid = f.ring.reduce((s, p) => [s[0] + p[0] / f.ring.length, s[1] + p[1] / f.ring.length] as P, [0, 0] as P);
      ov.tag(`${this.name}-${f.uid}-tag`, t('{name} follows', { name: f.name }), [mid[0], mid[1], z + 0.3], 'ok');
    }
    for (const w of this.shown.walls) {
      if (w.floor !== vp.floor) continue;
      const length = w.arc?.length ?? Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]);
      ov.set(`${this.name}-w${w.wall}`, prismEdges(wallShape(w, w.thickness + 0.02, 0, length), z, z + 0.3, OK));
    }
    for (const s of this.shown.stairs) {
      if (s.floor !== vp.floor) continue;
      const [x0, y0, x1, y1] = s.rect as [number, number, number, number];
      ov.set(`${this.name}-s${s.stair}`, polyline(([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]).map(([x, y]): [number, number, number] => [x!, y!, z + 0.05]), OK, true));
    }
    for (const o of this.shown.openings) {
      if (o.floor !== vp.floor) continue;
      ov.set(`${this.name}-o${o.wall}-${o.index}`, prismEdges(wallShape(o, o.thickness + 0.08, o.offset, o.offset + o.width), z, z + 0.45, WARN));
    }
    vp.requestRender();
  }
}
