// The chimneys through the floors (#859) in the measured drawings: cut or seen past the cut in a section (section.ts),
// and standing against a wall in its elevation (elevation.ts). The solid is geom/chimney.ts's. Pure.
import type { Floor, House, P2 } from '../core/spec.ts';
import type { SiteFrame } from '../core/frame.ts';
import { rectOutline, sectionLoops, sideFace } from '../geom/block-solid.ts';
import { CAP, chimneyStacks, type ChimneyStack } from '../geom/chimney.ts';
import { signedArea } from '../geom/mesh.ts';
import { clipConvex } from './section.ts';
import { INK, LW, THIN } from './sheet.ts';

type V3 = [number, number, number];
type SZ = [number, number];
interface Line { A: P2; B: P2; dir: P2; sOf(p: P2): number; dOf(p: P2): number }
/** What of section.ts this draws with. */
export interface SectionHost {
  length: number;
  cutIn(f: { frame?: SiteFrame }): Line;
  addPiece(kind: 'chimney', id: string, floor: string | undefined, pts: SZ[]): void;
  seeAll(segs: { p: V3; q: V3; w: number; c: string }[], frame?: SiteFrame): boolean;
  seen: { kind: any; id: string; cut: boolean }[];
}

/** A loop with its holes joined to it by a short level line each, so that it is one polygon. */
export function bridged(loops: SZ[][]): SZ[][] {
  const outer = loops.filter((l) => signedArea(l) > 0).map((l) => [...l]);
  const holes = loops.filter((l) => signedArea(l) < 0).sort((a, b) => Math.min(...a.map((p) => p[0])) - Math.min(...b.map((p) => p[0])));
  for (const hole of holes) {
    const i = hole.reduce((m, p, k) => (p[0] < hole[m]![0] ? k : m), 0), h = hole[i]!;
    let best: { ring: SZ[]; k: number; s: number } | null = null;
    for (const ring of outer) ring.forEach((p, k) => {
      const q = ring[(k + 1) % ring.length]!;
      if (Math.abs(p[0] - q[0]) > 1e-9 || p[0] > h[0] || Math.min(p[1], q[1]) > h[1] + 1e-9 || Math.max(p[1], q[1]) < h[1] - 1e-9) return;
      if (!best || p[0] > best.s) best = { ring, k, s: p[0] };
    });
    const b = best as { ring: SZ[]; k: number; s: number } | null;
    if (b) b.ring.splice(b.k + 1, 0, [b.s, h[1]], ...hole.slice(i), ...hole.slice(0, i), h, [b.s, h[1]]);
  }
  return outer;
}

/** The chimneys in a section. Returns the heights of those only seen, for the drawing's extent. */
export function chimneysInSection(house: House, host: SectionHost): number[] {
  const tops: number[] = [];
  for (const c of chimneyStacks(house)) {
    const line = host.cutIn(c), poly = rectOutline(c.rect), id = c.chimney.src, L = host.length;
    const t = clipConvex(line.A, line.B, poly);
    if (t) {
      const [s0, s1] = [t[0] * L, t[1] * L];
      const holes = c.cuts.flatMap((v) => { const h = clipConvex(line.A, line.B, v.foot); return h ? [{ foot: [[h[0] * L, v.z0], [h[1] * L, v.z0], [h[1] * L, v.z1], [h[0] * L, v.z1]] as P2[], z0: -1, z1: 1 }] : []; });
      for (const ring of bridged(sectionLoops([[s0, c.z0], [s1, c.z0], [s1, c.z1], [s0, c.z1]], holes, 0) as SZ[][])) host.addPiece('chimney', id, undefined, ring);
      const o = CAP.out, cap = c.capped && clipConvex(line.A, line.B, rectOutline([c.rect[0] - o, c.rect[1] - o, c.rect[2] + o, c.rect[3] + o]));
      if (cap) host.addPiece('chimney', id, undefined, [[cap[0] * L, c.z1], [cap[1] * L, c.z1], [cap[1] * L, c.z1 + CAP.h], [cap[0] * L, c.z1 + CAP.h]]);
      host.seen.push({ kind: 'chimney', id, cut: true });
      continue;
    }
    if (!host.seeAll(seenLines(c, line), c.frame)) continue;
    host.seen.push({ kind: 'chimney', id, cut: false });
    tops.push(c.z1 + (c.capped ? CAP.h : 0));
  }
  return tops;
}

/** The faces turned to the viewer, their openings, and the cap. */
function seenLines(c: ChimneyStack, line: Line): { p: V3; q: V3; w: number; c: string }[] {
  const out: { p: V3; q: V3; w: number; c: string }[] = [], had = new Set<string>();
  const add = (p: V3, q: V3, w = LW.seen, colour = INK) => { const k = [p, q].map(String).sort().join(); if (!had.has(k)) { had.add(k); out.push({ p, q, w, c: colour }); } };
  const faces = (r: readonly number[], z0: number, z1: number) => {
    const poly = rectOutline(r);
    poly.forEach((_, i) => {
      const f = sideFace(poly, i), b: P2 = [f.a[0] + f.u[0] * f.len, f.a[1] + f.u[1] * f.len];
      if (line.dOf([f.a[0] + f.n[0], f.a[1] + f.n[1]]) - line.dOf(f.a) > -1e-6) return;      // turned away
      add([...f.a, z0], [...f.a, z1]); add([...b, z0], [...b, z1]); add([...f.a, z1], [...b, z1]); add([...f.a, z0], [...b, z0]);
      if (r !== c.rect) return;
      for (const v of c.cuts) {
        const on = v.foot.filter((p) => Math.abs((p[0] - f.a[0]) * f.n[0] + (p[1] - f.a[1]) * f.n[1]) < 0.005).map((p) => (p[0] - f.a[0]) * f.u[0] + (p[1] - f.a[1]) * f.u[1]);
        if (on.length < 2 || Math.max(...on) - Math.min(...on) < 0.01) continue;
        const at = (s: number, z: number): V3 => [f.a[0] + f.u[0] * s, f.a[1] + f.u[1] * s, z], a = Math.min(...on), e = Math.max(...on);
        add(at(a, v.z0), at(e, v.z0), LW.ext, THIN); add(at(e, v.z0), at(e, v.z1), LW.ext, THIN); add(at(e, v.z1), at(a, v.z1), LW.ext, THIN); add(at(a, v.z1), at(a, v.z0), LW.ext, THIN);
      }
    });
  };
  faces(c.rect, c.z0, c.z1);
  if (c.capped) faces([c.rect[0] - CAP.out, c.rect[1] - CAP.out, c.rect[2] + CAP.out, c.rect[3] + CAP.out], c.z1, c.z1 + CAP.h);
  return out;
}

export interface AgainstWall { id: string; name: string; x0: number; x1: number; z0: number; z1: number }
/** The chimneys standing against a wall's face (or in the wall, out of that face) on its floor, each with the fireplace
 *  openings turned the same way: what elevation.ts lists as standing there. Heights above the floor. */
export function chimneysAgainst(f: Floor, o: { dist(p: P2): number; xOf(p: P2): number; length: number; top: number; reach: number; say(s: string): string }): AgainstWall[] {
  return (f.blocks ?? []).filter((b) => b.chimney).flatMap((b): AgainstWall[] => {
    const ds = b.points.map(o.dist), xs = b.points.map(o.xOf);
    if (Math.min(...ds) > o.reach || Math.max(...ds) < 0.05) return [];
    const x0 = Math.max(0, Math.min(...xs)), x1 = Math.min(o.length, Math.max(...xs));
    if (x1 - x0 < 0.05) return [];
    const front = Math.max(...ds), name = b.name && b.name !== 'Chimney' ? b.name : o.say('Chimney');
    const open = (b.cuts ?? []).flatMap((v): AgainstWall[] => {
      const face = v.foot.filter((p) => o.dist(p) > front - 0.005).map(o.xOf);
      if (face.length < 2 || Math.max(...face) - Math.min(...face) < 0.01) return [];
      return [{ id: b.src, name: o.say('Fireplace opening'), x0: Math.max(0, Math.min(...face)), x1: Math.min(o.length, Math.max(...face)), z0: Math.max(0, v.z0), z1: Math.min(o.top, v.z1) }];
    });
    return [{ id: b.src, name, x0, x1, z0: 0, z1: Math.min(o.top, b.height ?? o.top) }, ...open];
  });
}
