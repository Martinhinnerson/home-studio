// The building round the home (#917, twin.json site.within) in three.js: context, never picked. One mesh for its walls
// and roofs, one for its windows, one for the flat area of a view that ends under a floor, and its edges; all kept from
// mode to mode and floor to floor (only draw ranges change). The shape is geom/within-mesh.ts; the viewer (core.ts) and the
// editor's own 3D (app/within-view.ts) both draw it with this.
import * as THREE from 'three';
import { KINDS, withinShape, type Tris, type WithinData } from '../geom/within-mesh.ts';
import type { WithinMode } from '../core/within.ts';

export type { WithinData, WithinMode };
/** Whether twin.json's site.within is one this viewer can draw. */
export function isWithin(v: unknown): v is WithinData {
  const w = v as WithinData | null;
  return !!w && typeof w === 'object' && Array.isArray(w.outline) && w.outline.length >= 3 && Array.isArray(w.storeys) && w.storeys.some((s) => !s.attic) && !!w.roof;
}

/** What a view asks for: the mode, and the floor shown on its own (null: seen from outside). */
export interface WithinView { mode: WithinMode; floor?: string | null }
export interface WithinObject {
  group: THREE.Group;
  /** Show it as the view asks; true when something changed. */
  show(v: WithinView): boolean;
  /** What is drawn now: how many of the levels (storeys bottom up, then the roof), of how many. */
  shown(): { visible: boolean; levels: number; of: number; through: boolean; cap: boolean; triangles: number };
  /** Its box in the group's own axes (x east, y up, z south). */
  box: THREE.Box3;
  dispose(): void;
}

const EDGE = 0x9c978c;
/** A lamp in the home lights the home, not the storeys round it: the material takes the sun and the sky only. */
function noLamps(m: THREE.Material): void {
  m.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin.replaceAll('NUM_POINT_LIGHTS', '0').replaceAll('NUM_SPOT_LIGHTS', '0'));
  };
  m.customProgramCacheKey = () => 'within';
}

export function withinObject(data: WithinData): WithinObject {
  const shape = withinShape(data), group = new THREE.Group(), n = shape.levels.length;
  group.name = 'Building';
  const wall = new THREE.Color(data.color), mix = (to: number, k: number) => wall.clone().lerp(new THREE.Color(to), k);
  const colours = KINDS.map((k) => ({ wall, plinth: mix(0x8f8b83, 0.45), roof: mix(0x9a968e, 0.42), top: mix(0xd8d4ca, 0.5), glass: new THREE.Color(0x8fa3b0), frame: mix(0xffffff, 0.75) })[k]);
  const geometry = (parts: Tris[]): { geo: THREE.BufferGeometry; ends: number[] } => {
    const size = parts.reduce((s, p) => s + p.pos.length, 0), pos = new Float32Array(size), col = new Float32Array(size), ends: number[] = [];
    let at = 0;
    for (const p of parts) {
      for (let i = 0; i < p.pos.length; i += 3) {
        const c = colours[p.kind[i / 3]!]!;
        pos[at] = p.pos[i]!; pos[at + 1] = p.pos[i + 2]!; pos[at + 2] = -p.pos[i + 1]!;
        col[at] = c.r; col[at + 1] = c.g; col[at + 2] = c.b;
        at += 3;
      }
      ends.push(at / 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.computeVertexNormals();
    return { geo, ends };
  };
  const body = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  const glass = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0 });
  const line = new THREE.LineBasicMaterial({ color: EDGE, transparent: true, opacity: 0.7 });
  body.name = 'building'; glass.name = 'building_window';
  noLamps(body); noLamps(glass);
  const solids = geometry(shape.levels.map((l) => l.solid)), panes = geometry(shape.levels.map((l) => l.panes));
  const capKeys = [...shape.caps.keys()], caps = geometry(capKeys.map((k) => { const pos = shape.caps.get(k)!; return { pos, kind: new Array(pos.length / 3).fill(KINDS.indexOf('top')) }; }));
  const edgePos: number[] = [], edgeEnds: number[] = [];
  for (const l of shape.levels) { for (let i = 0; i < l.edges.length; i += 3) edgePos.push(l.edges[i]!, l.edges[i + 2]!, -l.edges[i + 1]!); edgeEnds.push(edgePos.length / 3); }
  const edgeGeo = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(edgePos, 3));

  const mesh = new THREE.Mesh(solids.geo, body), windows = new THREE.Mesh(panes.geo, glass), cap = new THREE.Mesh(caps.geo, body), edges = new THREE.LineSegments(edgeGeo, line);
  mesh.name = 'Building walls'; windows.name = 'Building windows'; cap.name = 'Building top'; edges.name = 'Building edges';
  mesh.castShadow = true;
  for (const m of [mesh, windows, cap]) m.receiveShadow = true;
  for (const o of [mesh, windows, cap, edges]) { o.raycast = () => {}; o.userData.context = 'building'; group.add(o); }
  solids.geo.computeBoundingBox();
  const box = solids.geo.boundingBox!.clone();

  let last = '', levels = n, seen = false, hasCap = false;
  const show = ({ mode, floor }: WithinView): boolean => {
    const own = floor ? shape.home.find((h) => h.floors.includes(floor)) : undefined, over = shape.home.at(-1);
    const upTo = own ? own.level : mode === 'cut' && over ? Math.min(over.level + 1, n - 1) : n, key = `${mode}|${upTo}`;
    if (key === last) return false;
    last = key;
    levels = upTo; seen = mode !== 'off';
    group.visible = seen;
    const range = (g: THREE.BufferGeometry, ends: number[], from: number, to: number) => { const a = from ? ends[from - 1]! : 0; g.setDrawRange(a, (to ? ends[to - 1]! : 0) - a); };
    range(solids.geo, solids.ends, 0, upTo);
    range(panes.geo, panes.ends, 0, upTo);
    range(edgeGeo, edgeEnds, 0, upTo);
    const c = upTo < n ? capKeys.indexOf(upTo) : -1;
    cap.visible = hasCap = c >= 0;
    if (c >= 0) range(caps.geo, caps.ends, c, c + 1);
    // see-through: one thin skin, no shadow, and what lies behind it still drawn; where one floor is shown nothing is
    // in the way of it, so the rest stands as it is
    const through = mode === 'through' && !own;
    if (body.transparent !== through) {
      for (const m of [body, glass]) { m.transparent = through; m.depthWrite = !through; m.needsUpdate = true; }
      body.opacity = through ? 0.2 : 1;
      glass.opacity = through ? 0.3 : 1;
      body.side = through ? THREE.FrontSide : THREE.DoubleSide;
    }
    mesh.castShadow = !through;
    return true;
  };
  show({ mode: 'whole' });
  return {
    group, show, box,
    shown: () => ({ visible: seen, levels, of: n, through: body.transparent, cap: hasCap, triangles: seen ? (solids.geo.drawRange.count + panes.geo.drawRange.count + (hasCap ? caps.geo.drawRange.count : 0)) / 3 : 0 }),
    dispose: () => { for (const g of [solids.geo, panes.geo, caps.geo, edgeGeo]) g.dispose(); for (const m of [body, glass, line]) m.dispose(); group.removeFromParent(); },
  };
}
