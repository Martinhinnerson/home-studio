// The construction guides of an editor (#211): the session's list and how they are drawn in the plan.
// Shown, and snapped to, only in a floor's plan view. Nothing here touches the house document.
import * as THREE from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import type { Editor } from './editor.ts';
import { floorId } from './edits.ts';
import { guideLine, GuideSet, type Guide, type GuideSpec } from './guides.ts';
import { ACCENT } from './overlay.ts';

export const GUIDE = '#a02cc0';
const FAR = 200;       // metres each way from the wall: past the edge of any plan

/** A guide drawn at height z, with a width and dashes in screen pixels: dashed at rest, solid when `on`. */
export function guideStroke(g: GuideSpec, z: number, on: boolean, metresPerPixel: () => number): LineSegments2 {
  const { o, u } = guideLine(g);
  const geometry = new LineSegmentsGeometry().setPositions([o[0] - u[0] * FAR, o[1] - u[1] * FAR, z, o[0] + u[0] * FAR, o[1] + u[1] * FAR, z]);
  const material = new LineMaterial({ color: on ? ACCENT : GUIDE, linewidth: on ? 2.5 : 1.5, dashed: !on, dashSize: 8, gapSize: 5,
    depthTest: false, depthWrite: false, transparent: true, toneMapped: false });
  const line = new LineSegments2(geometry, material);
  line.computeLineDistances();
  const resize = line.onBeforeRender;
  line.onBeforeRender = (...a) => { resize.apply(line, a); material.dashScale = 1 / metresPerPixel(); };
  return line;
}

export class GuideLayer {
  readonly guides = new GuideSet();
  /** The guide the Guides tool has selected. */
  selected: string | null = null;
  private hot = '';
  /** Out of sight (every floor's), and then nothing snaps to them (#376). */
  hidden = false;
  /** The Guides tool, while it is on. */
  onHide: (() => void) | null = null;
  private box: HTMLInputElement | null = null;

  constructor(private ed: Editor) {}

  get floor(): string { return floorId(this.ed.raw, this.ed.vp.floor); }
  /** The guides on screen now: those of the viewed floor, in plan. */
  shown(): readonly Guide[] {
    return !this.hidden && this.ed.doc && !this.ed.alternative && this.ed.vp.mode === 'plan' && !this.ed.vp.site ? this.guides.list(this.floor) : [];
  }

  /** Hide or show the guides, without clearing them. */
  hide(on: boolean): void {
    this.hidden = on;
    if (on) { this.selected = null; this.hot = ''; }
    if (this.box) this.box.checked = !on;
    this.draw();
    this.onHide?.();
  }
  /** The Layers menu's checkbox. */
  mount(box: HTMLInputElement): void {
    this.box = box;
    box.checked = !this.hidden;
    box.onchange = () => this.hide(!box.checked);
  }

  /** Light up the guides the pointer snaps to. */
  highlight(ids: string[]): void {
    const key = ids.join('|');
    if (key === this.hot) return;
    this.hot = key;
    this.draw();
  }

  clear(): void {
    this.guides.clear();
    this.selected = null;
    this.hot = '';
    this.hide(false);
  }

  draw(): void {
    const { vp } = this.ed, group = new THREE.Group(), z = vp.floorZ() + 0.04, hot = this.hot.split('|');
    for (const g of this.shown()) {
      const on = g.id === this.selected || hot.includes(g.id);
      group.add(guideStroke(g, z, on, () => vp.metresPerPixel()));
    }
    this.ed.overlay.set('guides', group.children.length ? group : null);
  }
}

const layers = new WeakMap<Editor, GuideLayer>();
/** The guides of this editor (made on first use). */
export function guideLayer(ed: Editor): GuideLayer {
  let l = layers.get(ed);
  if (!l) { l = new GuideLayer(ed); layers.set(ed, l); }
  return l;
}
