// Labels beside what is selected (#344): its width along its own front edge, its depth along a side, and its height
// (in 3D beside a vertical edge, in the plan with the width). Several things: the box round them. A narrow view
// gets one label. Walls, openings and rooms have their own dimensions. Follows the Dimensions setting; where a
// label would cover another measurement it takes the far side, or is left out (overlay.ts).
import * as THREE from 'three';
import type { Block, Item, Stair } from '../core/spec.ts';
import type { Editor, Selection } from './editor.ts';
import { prismEdges } from './overlay.ts';
import { anyApprox, blockBox, commonBox, compactText, corners, itemBox, point, sizeText, stairBox, type Box, type Measured, type P } from './size-box.ts';
import { t } from './i18n.ts';
import { standing } from '../geom/outdoor-level.ts';

/** Below this width of the view there is room for one label only. */
const NARROW = 520;
type P3 = [number, number, number];

/** The model of a thing, measured in its own frame: what is drawn, when the file does not say. */
export function measure(ed: Editor, uid: string): Measured | null {
  const vp = ed.vp;
  const objs = vp.objectsWhere((x) => x.uid === uid || String(x.uid ?? '').startsWith(uid + '/'));
  const base = objs.find((o) => o.userData.uid === uid) ?? objs[0];
  if (!base) return null;
  vp.root.updateMatrixWorld(true);
  const inverse = vp.root.matrixWorld.clone().invert();
  const frame = inverse.clone().multiply(base.matrixWorld), local = frame.clone().invert().multiply(inverse);
  const box = new THREE.Box3(), part = new THREE.Box3();
  for (const o of objs) o.traverse((c) => {
    const m = c as THREE.Mesh;
    if (!m.isMesh || ![m.material].flat().some((x) => x.visible)) return;
    if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
    box.union(part.copy(m.geometry.boundingBox!).applyMatrix4(local.clone().multiply(m.matrixWorld)));
  });
  if (box.isEmpty()) return null;
  const size = box.getSize(new THREE.Vector3()), low = box.getCenter(new THREE.Vector3()).setZ(box.min.z).applyMatrix4(frame);
  return { w: size.x, d: size.y, h: size.z, z0: low.z, at: [low.x, low.y] };
}

class SizeLabels {
  /** where a drag or turn has things now, before the file says so (tool-move.ts) */
  private poses = new Map<string, { at: P; rot: number }>();
  private on = false;
  constructor(private ed: Editor) {}

  /** The labels are on (Dimensions). */
  get showing(): boolean { return this.on; }

  pose(poses: [string, { at: P; rot: number }][]): void {
    if (!poses.length && !this.poses.size) return;
    this.poses = new Map(poses);
    this.draw(this.on);
  }

  boxOf(s: Selection): Box | null {
    const ed = this.ed, house = ed.house!, vp = ed.vp;
    if (vp.site) {
      if (s.path[0] !== 'site' || s.path[1] !== 'outdoor') return null;
      const item = house.site.outdoor.find((i) => (s.uid ? i.uid === s.uid : i.src === s.src));
      return item ? this.item(standing(house, item), house.site.grade) : null;
    }
    if (s.path[2] === 'chimneys') { const f = house.floors[vp.floor], b = f?.blocks?.find((x) => x.src === s.src); return b ? blockBox(b, f!.z, f!.height) : null; }   // on every floor it passes (#859)
    if (s.path[0] !== 'floors' || s.path[1] !== vp.floor) return null;
    const floor = house.floors[vp.floor], list = String(s.path[2]);
    if (!floor || s.path.length !== 4) return null;
    const find = <T extends { src: string }>(l: T[] | undefined) => l?.find((x) => x.src === s.src);
    if (list === 'stairs') { const st = find<Stair>(floor.stairs); return st ? stairBox(st, floor.z, floor.height) : null; }
    if (list === 'blocks') { const b = find<Block>(floor.blocks); return b ? blockBox(b, floor.z, floor.height) : null; }
    if (list !== 'furniture' && list !== 'devices' && list !== 'lamps') return null;
    const item = (floor[list] as Item[]).find((i) => (s.uid ? i.uid === s.uid : i.src === s.src));
    if (!item || item.kind === 'listening') return null;      // a listening position has no body
    return this.item(list === 'lamps' ? { ...item, type: 'lamp' } : item, floor.z);
  }
  private item(item: Item, base: number): Box | null {
    const pose = this.poses.get(item.uid);
    return itemBox(pose ? { ...item, rect: undefined, at: pose.at, rot: pose.rot, ...(item.rect && !item.at ? { size: [Math.abs(item.rect[2] - item.rect[0]), Math.abs(item.rect[3] - item.rect[1]), ...(item.size?.slice(2) ?? [])] } : {}) } : item, base, measure(this.ed, item.uid));
  }

  draw(show: boolean): void {
    const ed = this.ed, vp = ed.vp;
    this.on = show;
    ed.overlay.clearLabels('size:');
    ed.overlay.set('size-box', null);
    if (!show || !ed.doc || !ed.house || !ed.selection || vp.roof || ed.bare) return;
    const boxes = ed.selected.map((s) => this.boxOf(s));
    if (boxes.some((b) => !b)) return;
    const many = boxes.length > 1, b = many ? commonBox(boxes as Box[]) : boxes[0]!;
    const flat = vp.drafting, z = flat ? vp.floorZ() + 0.03 : b.z0;
    const at = (u: number, v: number, dz = 0): P3 => [...point(b, u, v), z + dz];
    const legend = anyApprox(b) ? t('Approximate') : '';
    const title = (approx: boolean) => (approx ? t('Approximate') : '');
    if (many) ed.overlay.set('size-box', prismEdges(corners(b), z, flat || b.h === null ? z : z + b.h));
    if (vp.el.clientWidth < NARROW) {
      const around = corners(b).flatMap(([x, y]): P3[] => [[x, y, z], [x, y, flat ? z : z + (b.h ?? 0)]]);
      ed.overlay.label('size:all', compactText(b), [...b.at, z], { className: 'dim size', around, title: title(anyApprox(b)), sub: legend });
      return;
    }
    const height = b.h === null || !flat ? '' : t('height {length}', { length: sizeText(b.h, b.approx.h) });
    const from: P3 = [...b.at, z];
    // the middle of the front, then the back, then nearer the ends (a clearance is told at the middle)
    ed.overlay.label('size:w', sizeText(b.w, b.approx.w), from, { className: 'dim size', from, title: title(b.approx.w), sub: [height, legend].filter(Boolean).join(' · '),
      sides: [at(0, 1), at(0, -1), at(.6, 1), at(-.6, 1), at(.6, -1), at(-.6, -1)], nearest: !flat });
    ed.overlay.label('size:d', sizeText(b.d, b.approx.d), from, { className: 'dim size', from, title: title(b.approx.d),
      sides: [at(1, 0), at(-1, 0), at(1, .6), at(1, -.6), at(-1, .6), at(-1, -.6)], nearest: !flat });
    if (flat || b.h === null) return;
    const mid: P3 = [...b.at, z + b.h / 2];
    ed.overlay.label('size:h', sizeText(b.h, b.approx.h), mid, { className: 'dim size', from: mid, title: title(b.approx.h), widest: true,
      sides: [at(-1, -1, b.h / 2), at(1, -1, b.h / 2), at(1, 1, b.h / 2), at(-1, 1, b.h / 2)] });
  }
}

const made = new WeakMap<Editor, SizeLabels>();
export function sizeLabels(ed: Editor): SizeLabels {
  let s = made.get(ed);
  if (!s) made.set(ed, s = new SizeLabels(ed));
  return s;
}
