// A lighter scene for a device profile (#309, roadmap N6): `home-studio build --profile tablet`.
//   merge     every static part of a floor (not bound to HA, not tappable, not named by twin.json or building.json,
//             not looked up by name in the viewer) is baked into one node per kind (role, upper, shell), and so into
//             one draw call per material, instead of one per part and material.
//   simplify  trees, hedges and bushes with many triangles lose detail by vertex clustering (cell size from the profile,
//             larger for larger ones, never over a quarter of their thinnest side). Other site things (flower beds,
//             stones, furniture) are many small parts that clustering would erase, so they are only merged.
// Interactive nodes keep their names, extras and transforms, so twin.json and building.json still resolve.
// Works on the SceneNode tree, before the GLB writer. The same input gives the same output.

import { Mesh } from '../geom/mesh.ts';
import type { Material } from '../geom/materials.ts';
import type { SceneNode } from '../geom/scene.ts';
import { categoryOf, isInteractive, type Profile } from './cost.ts';

export interface OptimizeReport {
  merged: { parts: number; into: number };
  simplified: { nodes: number; before: number; after: number };
}

/** Extras keys a static part may carry; anything else (entity_id, kind, room, element ...) keeps it apart. */
const STATIC_KEYS = new Set(['role', 'src', 'uid', 'upper', 'shell', 'level']);
/** Roles the merge may touch: furniture, garden things. Walls, doors, windows, floors, lamps, roofs stay as built. */
const MERGE_ROLES = new Set(['furniture', 'ground_item', 'deck']);

function isStatic(n: SceneNode, named: Set<string>): boolean {
  const x = n.extras ?? {};
  if (!MERGE_ROLES.has(String(x.role ?? ''))) return false;
  if (Object.keys(x).some((k) => !STATIC_KEYS.has(k))) return false;
  if (isInteractive(x, n.name, named)) return false;
  const sub = (c: SceneNode): boolean => !isInteractive(c.extras ?? {}, c.name, named) && Object.keys(c.extras ?? {}).every((k) => STATIC_KEYS.has(k)) && (c.children ?? []).every(sub);
  return (n.children ?? []).every(sub);
}

/** A node and its descendants as one mesh in the node's parent's coordinates. */
function bake(n: SceneNode, into: Mesh): void {
  const local = new Mesh();
  if (n.mesh) local.add(n.mesh);
  for (const c of n.children ?? []) bake(c, local);
  into.add(local, n.loc ?? [0, 0, 0], n.rot ?? 0, n.scale ?? [1, 1, 1]);
}

/** Vertex clustering: vertices in the same cell become their average; triangles that collapse go. Normals are kept. */
export function simplifyMesh(m: Mesh, cell: number): Mesh {
  const out = new Mesh();
  if (!(cell > 0)) { out.add(m); return out; }
  const key = (x: number, y: number, z: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
  const sum = new Map<string, [number, number, number, number]>();
  for (const g of m.groups.values()) for (let i = 0; i < g.pos.length; i += 3) {
    const k = key(g.pos[i], g.pos[i + 1], g.pos[i + 2]);
    const s = sum.get(k);
    if (s) { s[0] += g.pos[i]; s[1] += g.pos[i + 1]; s[2] += g.pos[i + 2]; s[3]++; } else sum.set(k, [g.pos[i], g.pos[i + 1], g.pos[i + 2], 1]);
  }
  for (const g of m.groups.values()) {
    const dst = { material: g.material as Material, pos: [] as number[], nrm: [] as number[] };
    out.groups.set(g.material, dst);
    for (let i = 0; i < g.pos.length; i += 9) {
      const ks = [0, 1, 2].map((v) => key(g.pos[i + 3 * v], g.pos[i + 3 * v + 1], g.pos[i + 3 * v + 2]));
      if (ks[0] === ks[1] || ks[1] === ks[2] || ks[0] === ks[2]) continue;
      for (let v = 0; v < 3; v++) {
        const s = sum.get(ks[v])!;
        dst.pos.push(s[0] / s[3], s[1] / s[3], s[2] / s[3]);
        dst.nrm.push(g.nrm[i + 3 * v] ?? 0, g.nrm[i + 3 * v + 1] ?? 0, g.nrm[i + 3 * v + 2] ?? 1);
      }
    }
  }
  return out;
}

/** The clustering cell for a mesh: the profile's, coarser for big things (1/14 of the diagonal), but never more than
 *  a quarter of its thinnest side (a long hedge keeps its thickness). */
function cellFor(m: Mesh, min: number): number {
  const b = m.bounds();
  if (!b) return min;
  const d = [0, 1, 2].map((k) => b.max[k] - b.min[k]);
  return Math.min(Math.max(min, Math.hypot(d[0], d[1], d[2]) / 14), Math.min(...d) / 4);
}

/** The scene for a device profile. `named`: node names twin.json and building.json use (kept apart, unchanged).
 *  The input nodes are not changed. */
export function optimizeScene(roots: SceneNode[], profile: Profile, named: Set<string>): { nodes: SceneNode[]; report: OptimizeReport } {
  const report: OptimizeReport = { merged: { parts: 0, into: 0 }, simplified: { nodes: 0, before: 0, after: 0 } };
  const { merge, simplifyMinTriangles, simplifyCell } = profile.build;
  const used = new Set<string>();
  const collect = (n: SceneNode) => { used.add(n.name); (n.children ?? []).forEach(collect); };
  roots.forEach(collect);
  const fresh = (base: string) => { let name = base, i = 1; while (used.has(name) || named.has(name)) name = `${base} ${++i}`; used.add(name); return name; };

  const simplify = (n: SceneNode): SceneNode => {
    const x = n.extras ?? {};
    const cat = categoryOf(x, n.name);
    let mesh = n.mesh;
    if (mesh && simplifyCell > 0 && cat === 'trees' && !isInteractive(x, n.name, named)) {
      const before = mesh.triangles();
      if (before >= simplifyMinTriangles) {
        const s = simplifyMesh(mesh, cellFor(mesh, simplifyCell));
        const after = s.triangles();
        if (after > 0 && after < before) { mesh = s; report.simplified.nodes++; report.simplified.before += before; report.simplified.after += after; }
      }
    }
    return { ...n, ...(mesh ? { mesh } : {}), ...(n.children ? { children: n.children.map(simplify) } : {}) };
  };

  // a floor root or its exterior group: merge its static children
  const pass = (n: SceneNode): SceneNode => {
    const x = n.extras ?? {};
    const kids = (n.children ?? []).map(pass);
    if (!merge || (x.floor === undefined && x.exterior === undefined)) return { ...n, ...(n.children ? { children: kids } : {}) };
    const keep: SceneNode[] = [], groups = new Map<string, { extras: Record<string, unknown>; parts: SceneNode[] }>();
    for (const c of kids) {
      if (!(c.mesh || c.children?.length) || !isStatic(c, named)) { keep.push(c); continue; }
      const e = c.extras ?? {};
      const extras: Record<string, unknown> = {};
      for (const k of ['role', 'upper', 'shell', 'level']) if (e[k] !== undefined) extras[k] = e[k];
      const k = JSON.stringify(extras);
      const g = groups.get(k);
      if (g) g.parts.push(c); else groups.set(k, { extras, parts: [c] });
    }
    for (const g of groups.values()) {
      if (g.parts.length < 2) { keep.push(...g.parts); continue; }
      const mesh = new Mesh();
      for (const p of g.parts) bake(p, mesh);
      report.merged.parts += g.parts.length; report.merged.into++;
      keep.push({ name: fresh(`Static ${String(g.extras.role).replace('_', ' ')}${g.extras.upper ? ' upper' : ''}`), mesh, extras: { ...g.extras, merged: g.parts.length } });
    }
    return { ...n, children: keep };
  };
  const nodes = roots.map(simplify).map(pass);
  return { nodes, report };
}
