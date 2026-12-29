// What the selection and the hover are drawn as (#373): the meshes highlight.ts outlines, or a stand-in
// solid where the model has no mesh of its own (a wall, a door or window in its wall). Device symbols and
// an area in the drawn site plan keep their strokes. Also the objects a box or a list selects from.
import { wallShape } from './snap.ts';
import { ExtrudeGeometry, Group, Mesh, Object3D, Shape, ShapeGeometry, Vector2 } from 'three';
import { FEATURE_TYPES } from '../core/site-features.ts';
import type { Editor, Selection } from './editor.ts';
import { floorWalls } from './edits.ts';
import { roofAt } from '../core/roof-level.ts';
import { boxRing, roofShapes } from './plan-roof.ts';
import type { Mark } from './highlight.ts';
import { selectionPrism } from './overlay.ts';
import { isPointPath, SYMBOL_R } from './electrical-mark.ts';
import { allPlants, isPlantingPath } from './planting-logic.ts';
import { deviceSymbols } from './plan-devices.ts';
import { floorObjects, refOf, siteObjects, type P, type PlanObject } from './selection-set.ts';

/** The objects of the level being viewed, without the hidden ones and the plan's hidden layers. */
export function visibleObjects(ed: Editor): PlanObject[] {
  const house = ed.house, vp = ed.vp;
  if (!house || !ed.doc) return [];
  if (vp.roof) return [];                                 // the roof level: roofs are picked one by one
  const floor = house.floors[vp.floor];
  const all = vp.site ? siteObjects(house) : floor ? floorObjects(ed.raw, floor, vp.floor) : [];
  return all.filter((o) => !ed.states.hides(o.ref) && !(vp.mode === 'plan' && o.layer !== 'site' && vp.hiddenLayers.has(o.layer)));
}

/** The footprints of selected things on this level, by ref. */
export function footprints(ed: Editor, sels: Selection[]): Map<string, P[][]> {
  const want = new Set(sels.map(refOf));
  return new Map(want.size ? visibleObjects(ed).filter((o) => want.has(o.ref)).map((o) => [o.ref, o.polys]) : []);
}

/** Garden areas and ways that are ground to stand on, not things (#366). */
const GROUND = new Set(['lawn', 'paving', 'bed', 'path', 'road', 'driveway']);

/** A floor or ground surface: a room, or garden ground (a feature, or paving among the garden things).
 *  The Select tool takes one by a double click. */
export function isSurface(ed: Editor, s: Selection | null): boolean {
  if (!s) return false;
  if (s.kind === 'room') return true;
  return s.path[0] === 'site' && (s.path[1] === 'features' || s.path[1] === 'outdoor') && s.path.length === 3 && GROUND.has(String((ed.doc?.get(s.path) as any)?.type));
}

/** A solid on a footprint, from z0 to z1 (flat when they are equal), standing in for a mesh. */
function solid(poly: [number, number][], z0: number, z1: number, lowered = false): Mesh {
  const shape = new Shape(poly.map(([x, y]) => new Vector2(x, y)));
  const geometry = z1 > z0 ? new ExtrudeGeometry(shape, { depth: z1 - z0, bevelEnabled: false }) : new ShapeGeometry(shape);
  geometry.translate(0, 0, z0);
  const mesh = new Mesh(geometry);
  mesh.userData = { solid: true, cutPatched: lowered };
  return mesh;
}

function meshesOf(objs: Object3D[]): Mesh[] {
  const out = new Set<Mesh>();
  for (const o of objs) o.traverse((c) => {
    const m = c as Mesh;
    if (m.isMesh && [m.material].flat().some((x) => x.visible)) out.add(m);
  });
  return [...out];
}

/** The view the marks are made for: the editor's, or the split's 3D pane (split-companion.ts). */
export type MarkView = Pick<Editor['vp'], 'mode' | 'wholeWalls' | 'drafting' | 'site' | 'roof' | 'floorZ' | 'objectsWhere' | 'hiddenLayers'>;

/** The meshes to outline for one selected thing; strokes go into `strokes` instead. */
export function markOf(ed: Editor, s: Selection, strokes: Group, vp: MarkView = ed.vp): Mark | null {
  const doc = ed.doc!;
  /** How high a wall (or what is in it) is drawn above its floor. */
  const whole = vp.site || vp.roof || vp.wholeWalls;            // as wallsNow (cutaway.ts)
  const top = (f: { cut: number; height: number }) => whole || vp.mode === 'plan' ? f.height : Math.min(f.cut, f.height);
  if (s.kind === 'opening') {
    const fi = ed.floorOfSrc(s.wall!);
    const wl = floorWalls(ed.raw, fi).find((w) => w.src === s.wall);
    const op = doc.get(s.path) as any;
    const f = ed.house?.floors[fi];
    if (!wl || !op || !f) return null;
    const width = op.width ?? (op.type === 'door' ? ed.house!.defaults.door_width : ed.house!.defaults.window_width);
    const sill = op.type === 'door' || op.type === 'open' ? 0 : op.sill ?? f.sill;
    const head = op.head ?? (op.type === 'door' ? f.door_height : f.head);
    const poly = wallShape(wl, wl.thickness + 0.04, op.offset ?? 0, (op.offset ?? 0) + width);
    return { meshes: [solid(poly, f.z + Math.min(sill, top(f)), f.z + Math.min(head, top(f)), whole)] };
  }
  if (vp.roof && vp.drafting && s.kind === 'roof') {     // the roof plan has no meshes to outline
    const at = roofAt(s.path), shape = at && ed.house ? roofShapes(ed.house).find((x) => x.i === at.i) : null;
    if (!at || !shape) return null;
    const part = at.w !== undefined ? 'windows' : at.k !== undefined ? 'dormers' : at.solar !== undefined ? 'solar' : null;
    const box = part ? shape.parts.find((p) => p.src.endsWith(`.${part}[${at.w ?? at.k ?? at.solar}]`))?.box : shape.outline;
    if (box) strokes.add(selectionPrism(boxRing(box), vp.floorZ() + 0.03, vp.floorZ() + 0.03));
    return null;
  }
  if (isPlantingPath(s.path)) {          // a planting: its plants' meshes, or rings in the drawn plan
    if (!ed.house) return null;
    if (vp.drafting) {
      const z = ed.house.site.grade + 0.03;
      for (const q of allPlants(ed.house)[s.path[2] as number]?.instances ?? []) {
        const ring = Array.from({ length: 12 }, (_, i): [number, number] => [q.at[0] + q.r * Math.cos(i * Math.PI / 6), q.at[1] + q.r * Math.sin(i * Math.PI / 6)]);
        strokes.add(selectionPrism(ring, z, z));
      }
      return null;
    }
    const meshes = meshesOf(vp.objectsWhere((x) => String(x.src ?? '').startsWith(s.src + '#')));
    return meshes.length ? { meshes } : null;
  }
  const floor = ed.house?.floors[ed.floorIndex];
  if (vp.drafting && floor && isPointPath(s.path)) {      // a socket or switch: a ring round its symbol
    const q = vp.hiddenLayers.has('electrical') ? undefined : floor.electrical?.find((p) => p.src === s.src);
    if (q) {
      const c = [q.at[0] + q.normal[0] * SYMBOL_R * 1.6, q.at[1] + q.normal[1] * SYMBOL_R * 1.6];
      const ring = Array.from({ length: 24 }, (_, i): [number, number] => [c[0]! + SYMBOL_R * 1.8 * Math.cos(i * Math.PI / 12), c[1]! + SYMBOL_R * 1.8 * Math.sin(i * Math.PI / 12)]);
      strokes.add(selectionPrism(ring, floor.z + 0.02, floor.z + 0.02));
    }
    return null;
  }
  if (vp.drafting && floor && s.path[0] === 'floors' && s.path[1] === ed.floorIndex) {
    const symbol = deviceSymbols(floor).find(d => s.uid ? d.uid === s.uid : s.src && d.src === s.src);
    if (symbol) {
      for (const [x, y] of symbol.points) {
        const ring = Array.from({ length: 24 }, (_, i): [number, number] => {
          const angle = i * Math.PI / 12;
          return [x + 0.14 * Math.cos(angle), y + 0.14 * Math.sin(angle)];
        });
        strokes.add(selectionPrism(ring, floor.z + 0.02, floor.z + 0.02));
      }
      return null;
    }
  }
  // an area in the site plan: its own shape
  const area = vp.site && vp.mode === 'plan' && s.uid ? ed.house?.site.features?.find((f) => f.uid === s.uid) : undefined;
  if (area && FEATURE_TYPES[area.type]?.shape === 'area') {
    const z = ed.house!.site.grade + 0.02, group = new Group();
    group.name = 'selection-area';
    group.add(selectionPrism(area.points as [number, number][], z, z));
    strokes.add(group);
    return null;
  }
  const surface = isSurface(ed, s);
  let objs = vp.objectsWhere((x) => (s.uid ? x.uid === s.uid || String(x.uid ?? '').startsWith(s.uid + '/') : !!s.src && x.src === s.src));
  // a floor opening is its outline, with the balustrade round it where there is one (#486)
  if (s.kind === 'void') {
    const at = footprints(ed, [s]).get(refOf(s)), floor = vp.floorZ() + 0.01;
    // the plan has only the outline: the model's balustrade would stand where it was while a handle is dragged (#494)
    const meshes = [...(vp.drafting ? [] : meshesOf(objs)), ...(at ?? []).map((p) => solid(p, floor, floor))];
    return meshes.length ? { meshes } : null;
  }
  // the plan draws a whole stair, but its mesh there ends at the cut: the outline goes round all of it
  if (s.kind === 'stair' && vp.drafting) objs = [];
  // a room is its floor, not the unseen plate over it
  if (s.kind === 'room') objs = objs.filter((o) => o.userData.role === 'floor');
  // a wall's own meshes are its floor's shared ones: only what hangs in its windows and doors, such as a curtain hidden
  // while editing, carries its src (#594)
  if (s.kind === 'wall') objs = objs.filter((o) => o.userData.role !== 'window' && o.userData.role !== 'door');
  const meshes = meshesOf(objs);
  if (meshes.length) return { meshes, surface };
  const fi = s.src ? ed.floorOfSrc(s.src) : 0, f = ed.house?.floors[fi];
  if (s.kind === 'wall' && f) {
    const wl = floorWalls(ed.raw, fi).find((w) => w.src === s.src);
    if (wl) return { meshes: [solid(wallShape(wl), f.z, f.z + Math.min(f.walls.find((w) => w.src === wl.src)?.height ?? Infinity, top(f)), whole)] };
  }
  // anything else without a mesh (a room with no floor material): its footprint
  const polys = footprints(ed, [s]).get(refOf(s));
  if (!polys) return null;
  const z = vp.site ? ed.house!.site.grade : vp.floorZ();
  return { meshes: polys.map((p) => solid(p, z + 0.01, z + 0.01)), surface };
}

/** Outline the selection and what the pointer is over. */
export function showSelection(ed: Editor, bare = false): void {
  const strokes = new Group(), marks: Mark[] = [];
  let hover: Mark | null = null;
  if (ed.doc && !bare) {
    for (const s of ed.selected) { const m = markOf(ed, s, strokes); if (m) marks.push(m); }
    const m = ed.hovered && markOf(ed, ed.hovered, new Group());
    if (m) hover = { ...m, hover: true };
  }
  ed.vp.highlight.set(marks, hover);
  ed.overlay.set('selection', strokes.children.length ? strokes : null);
}
