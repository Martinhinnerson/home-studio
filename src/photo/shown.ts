// A picture "as in the 3D view now" (#835): the built house with what that view does not show taken away. What is shown
// floor by floor is decided by the editor's own rule (viewport.ts applyVisibility), run on the builder's nodes; walls
// folded down towards the camera are cut by the very boxes the view cuts them with (cutaway.ts). Pure; house metres.
import type * as THREE from 'three';
import { ObjectStates } from '../app/object-states.ts';
import { roofBuildings, withoutHidden } from '../app/building-view.ts';
import { applyVisibility } from '../app/viewport.ts';
import { toOwn } from '../core/frame.ts';
import type { House } from '../core/spec.ts';
import { Mesh, type V3 } from '../geom/mesh.ts';
import type { SceneNode } from '../geom/scene.ts';
import type { PhotoShown } from './wish.ts';

export interface AsShown { /** the house to build */ house: House; /** its nodes, as the view shows them */ view(nodes: readonly SceneNode[]): readonly SceneNode[] }

/** A node as applyVisibility reads and marks it: the parts of an Object3D it uses. */
interface Shim { userData: Record<string, unknown>; visible: boolean; scale: { z: number }; children: Shim[]; node: SceneNode }
const shim = (node: SceneNode): Shim => ({ userData: { ...(node.extras ?? {}) }, visible: true, scale: { z: 1 }, children: (node.children ?? []).map(shim), node });

/** Where a node stands: turned about z, placed and scaled (as scene.ts puts it together). */
type At = { c: number; s: number; loc: V3; k: V3 };
const place = (m: At, x: number, y: number, z: number): V3 => { const a = x * m.k[0], b = y * m.k[1]; return [m.loc[0] + a * m.c - b * m.s, m.loc[1] + a * m.s + b * m.c, m.loc[2] + z * m.k[2]]; };
const under = (up: At, n: SceneNode): At => {
  const r = (n.rot ?? 0) * Math.PI / 180, c = Math.cos(r), s = Math.sin(r), k = n.scale ?? [1, 1, 1];
  return { c: up.c * c - up.s * s, s: up.s * c + up.c * s, loc: place(up, ...(n.loc ?? [0, 0, 0])), k: [up.k[0] * k[0], up.k[1] * k[1], up.k[2] * k[2]] };
};

/** A corner: where it is on screen (0-2), then in the mesh (3-5), then its normal (6-8). */
type Corner = number[];
/** The part of a flat polygon where `side` × (v[axis] − at) is at most 0. */
function half(poly: Corner[], axis: number, at: number, side: 1 | -1): Corner[] {
  const out: Corner[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!, b = poly[(i + 1) % poly.length]!, da = side * (a[axis]! - at), db = side * (b[axis]! - at);
    if (da <= 0) out.push(a);
    if ((da < 0 && db > 0) || (da > 0 && db < 0)) out.push(a.map((v, j) => v + (b[j]! - v) * (da / (da - db))));
  }
  return out;
}

/** The mesh without what lies in the boxes; `screen` says where a corner of it is in the view's metres. */
function without(mesh: Mesh, boxes: PhotoShown['lowered'], screen: (x: number, y: number, z: number) => V3): Mesh {
  const out = new Mesh();
  for (const [material, g] of mesh.groups) {
    const pos: number[] = [], nrm: number[] = [];
    for (let i = 0; i + 8 < g.pos.length; i += 9) {
      let polys: Corner[][] = [[0, 3, 6].map((k) => { const p = g.pos.slice(i + k, i + k + 3); return [...screen(p[0]!, p[1]!, p[2]!), ...p, ...g.nrm.slice(i + k, i + k + 3)]; })];
      for (const [x0, y0, x1, y1, z0, z1] of boxes) {
        const planes = [[0, x0, -1], [0, x1, 1], [1, y0, -1], [1, y1, 1], [2, z0 - 0.02, -1], [2, z1, 1]] as const;   // from a little under: the upper part's underside lies on the cut face
        const left: Corner[][] = [];
        for (let rest of polys) {
          if (planes.some(([axis, at, side]) => rest.every((v) => side * (v[axis]! - at) >= 0))) { left.push(rest); continue; }
          for (const [axis, at, side] of planes) {
            const outside = half(rest, axis, at, side === 1 ? -1 : 1);       // beyond this face of the box: it stays
            if (outside.length > 2) left.push(outside);
            rest = half(rest, axis, at, side);
            if (rest.length < 3) break;
          }
        }
        polys = left;
      }
      for (const p of polys) for (let k = 1; k + 1 < p.length; k++) for (const v of [p[0]!, p[k]!, p[k + 1]!]) { pos.push(v[3]!, v[4]!, v[5]!); nrm.push(v[6]!, v[7]!, v[8]!); }
    }
    if (pos.length) out.groups.set(material, { material, pos, nrm });
  }
  return out;
}

export function asShown(house: House, shown: PhotoShown | undefined): AsShown {
  if (!shown) return { house, view: (nodes) => nodes };
  const there = ObjectStates.of(shown.hidden).shown(house), hidden = new Set(shown.hiddenBuildings);
  if (shown.outside) return { house: withoutHidden(there, hidden), view: (nodes) => nodes };
  const floor = there.floors.findIndex((f) => f.id === shown.floor);
  if (floor < 0) throw new Error(`no floor ${shown.floor}`);
  return {
    house: there,
    view(nodes) {
      const model = { children: nodes.map(shim) };
      applyVisibility(model as unknown as THREE.Object3D, {
        floors: there.floors.map((f) => ({ id: f.id, name: f.name, z: f.z, cut: f.cut, height: f.height, building: f.building ?? null,
          siteLamps: new Set(f.lamps.filter((l) => l.kind === 'bollard' || l.kind === 'lantern' || l.kind === 'spot').map((l) => l.src)) })),
        floor, outside: false, isolated: shown.alone, wholeOwn: shown.whole, roofs: roofBuildings(there), hidden,
      });
      const lowDoor = (p: V3) => { const [x, y] = toOwn(shown.frame, p); return shown.doors.some((d) => Math.hypot(d[0] - x, d[1] - y, d[2] - p[2]) < 0.02); };
      const screen = (at: At) => (x: number, y: number, z: number): V3 => { const p = place(at, x, y, z); return [...toOwn(shown.frame, p), p[2]]; };
      const walk = (o: Shim, up: At, outer: boolean): SceneNode[] => {
        if (!o.visible) return [];
        const n = o.node, x = o.userData, at = under(up, n), facade = outer || x.exterior !== undefined;
        let { mesh, extras } = n;
        // scene.ts stands a door at full height where `stretch` is left on it
        if (x.stretch && (o.scale.z === 1 || (x.role === 'door' && lowDoor(at.loc)))) { const { stretch: _, ...rest } = extras!; extras = rest; }
        if (mesh && !facade && shown.lowered.length && x.upper && (x.role === 'wall_upper' || x.role === 'window')) mesh = without(mesh, shown.lowered, screen(at));
        return [{ ...n, mesh, extras, ...(n.children ? { children: o.children.flatMap((c) => walk(c, at, facade)) } : {}) }];
      };
      return model.children.flatMap((o) => walk(o, { c: 1, s: 0, loc: [0, 0, 0], k: [1, 1, 1] }, false));
    },
  };
}
