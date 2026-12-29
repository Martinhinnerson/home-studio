// The building round the home (#917, site.within) in the editor: in 3D as the viewer draws it (viewer/within.ts), and in
// the plan as an outline with a pale area. It lives beside the model, never in it, so nothing in it can be picked,
// and it is made anew only when its own shape changes: an edit of the furniture leaves it alone. How it is shown is
// within-mode.ts's choice; a floor's own view always ends under that floor. The editor's own 3D and Side by side's 3D
// pane each have one, of the same class.
import * as THREE from 'three';
import type { House } from '../core/spec.ts';
import { toOwn } from '../core/frame.ts';
import type { WithinMode } from '../core/within.ts';
import { withinData } from '../geom/within.ts';
import { withinObject, type WithinObject } from '../viewer/within.ts';
import type { Editor } from './editor.ts';
import type { Viewport } from './viewport.ts';
import { onWithinMode, setWithinMode, withinMode } from './within-mode.ts';

/** The 3D view it stands in. */
export interface WithinHost {
  /** what holds the house, in house coordinates */
  root: THREE.Object3D;
  /** whether the view is a 3D one now */
  solid: () => boolean;
  /** its shape changed, or how it is shown (`mode`): the sun reaches over it anew */
  changed: (mode: boolean) => void;
}

const texts = new WeakMap<House, string>();
/** Its shape as text, worked out once for all views of a house. */
function shapeKey(house: House): string {
  let key = texts.get(house);
  if (key === undefined) { const data = withinData(house); texts.set(house, key = data ? JSON.stringify(data) : ''); }
  return key;
}

export class WithinView {
  private readonly frameOf = new THREE.Group();        // the open building's own coordinates (#603)
  private readonly world = new THREE.Group();          // the viewer's axes (y up) inside the root's (z up)
  private object: WithinObject | null = null;
  private house: House | null | undefined;
  private key = '';
  /** Times its shape was made (for tests: a furniture edit makes none). */
  stats = { built: 0 };

  private readonly offMode: () => void;

  constructor(private ed: Editor, private vp: Viewport, private host: WithinHost) {
    this.world.rotation.x = Math.PI / 2;
    this.world.name = 'Building round the home';
    this.frameOf.add(this.world);
    this.offMode = onWithinMode(() => host.changed(true));
  }

  /** Its box in house coordinates, while it is shown. */
  box(): THREE.Box3 | null {
    this.sync();
    if (!this.object || withinMode() === 'off') return null;
    const { min, max } = this.object.box;
    return new THREE.Box3(new THREE.Vector3(min.x, -max.z, min.y), new THREE.Vector3(max.x, -min.z, max.y));
  }

  /** Made anew when the house on screen has another shape of it. */
  sync(): void {
    const house = this.ed.house ?? null;
    if (house === this.house) return;
    this.house = house;
    const data = house && withinData(house), key = house ? shapeKey(house) : '';
    if (key === this.key) return;
    this.key = key;
    this.object?.dispose();
    this.object = data ? withinObject(data) : null;
    if (this.object) { this.world.add(this.object.group); this.stats.built++; }
    this.host.changed(false);
  }

  /** Before each frame of its view. */
  frame(): void {
    this.sync();
    const vp = this.vp;
    if (!this.object) { this.frameOf.removeFromParent(); return; }
    if (!this.frameOf.parent) this.host.root.add(this.frameOf);
    const outside = vp.site || vp.roof;
    this.world.visible = this.host.solid() && (outside || vp.showContext);
    if (!this.world.visible) return;
    const [x, y] = toOwn(vp.placedAs, [0, 0]), [ex, ey] = toOwn(vp.placedAs, [1, 0]);
    this.frameOf.position.set(x, y, 0);
    this.frameOf.rotation.z = Math.atan2(ey - y, ex - x);
    const mode = withinMode();
    // the home's own roof is worked on with what is above it gone
    this.object.show({ mode: vp.roof && mode === 'whole' ? 'cut' : mode, floor: outside ? null : vp.floors[vp.floor]?.id ?? null });
  }

  dispose(): void {
    this.offMode();
    this.object?.dispose();
    this.object = null;
    this.frameOf.removeFromParent();
  }

  /** Another way to show it, as Show's choice (for tests and the console). */
  mode(next: WithinMode): void { setWithinMode(next); }

  /** What is drawn (for tests). */
  held(): (ReturnType<WithinObject['shown']> & { built: number }) | null {
    return this.object ? { ...this.object.shown(), visible: this.object.shown().visible && this.world.visible, built: this.stats.built } : null;
  }
}

/** The building in a plan, to lie under the home's rooms. On a floor's plan (y flipped as the drawings are) a faint area
 *  and edge; on the whole plot, where it stands on a lawn, a light solid area with a firm thin edge. */
export function withinPlanSvg(house: House, plot = false): string {
  const w = house.site.within;
  if (!w || withinMode() === 'off') return '';
  const d = `M${w.outline.map((p) => p.join(' ')).join('L')}Z`;
  const look = plot ? 'fill="#ece9e2" fill-opacity=".94" stroke="#6b6f73" stroke-width=".09"'
    : 'transform="scale(1 -1)" fill="#b9b3a4" fill-opacity=".2" stroke="#77736a" stroke-opacity=".6" stroke-width=".05"';
  return `<path class="plan-within" pointer-events="none" d="${d}" ${look} stroke-linejoin="round"/>`;
}
