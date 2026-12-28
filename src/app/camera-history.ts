// Camera back and forward (#347), without DOM: the viewpoints looked from, newest last. Apart from the undo history.
import type { ViewCamera } from '../viewer/contract.ts';
import { relens } from './lens-logic.ts';

export interface Viewpoint {
  mode: 'floor' | 'plan';
  /** 'site', 'roof' or a floor's id */
  level: string;
  camera: ViewCamera;
  /** The person's own lens then (#832), when the camera had it: it comes back with the one they have now. */
  lens?: number;
}

/** The viewpoint as it looks with the lens now. */
export const underLens = (v: Viewpoint, lens?: number): Viewpoint =>
  (lens === undefined || v.lens === undefined || v.camera.fov !== v.lens ? v : { ...v, lens, camera: relens(v.camera, lens) });

export const LIMIT = 30;

/** So close that going between the two would hardly show. */
export function near(a: Viewpoint, b: Viewpoint): boolean {
  if (a.mode !== b.mode || a.level !== b.level) return false;
  const gap = (p: readonly number[], q: readonly number[]) => Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!, p[2]! - q[2]!);
  const x = underLens(a, b.lens).camera, y = b.camera;
  const span = x.ortho ?? gap(x.position, x.target);
  const slack = Math.max(0.05, span * 0.02);
  if (gap(x.target, y.target) > slack || gap(x.position, y.position) > slack) return false;
  return Math.abs((x.ortho ?? 0) - (y.ortho ?? 0)) <= slack && Math.abs((x.fov ?? 0) - (y.fov ?? 0)) < 1;
}

export class CameraHistory {
  private past: Viewpoint[] = [];
  private future: Viewpoint[] = [];
  current: Viewpoint | null = null;

  /** The view came to rest here. */
  settle(v: Viewpoint): void {
    if (this.current && near(this.current, v)) { this.current = v; return; }
    if (this.current) this.past.push(this.current);
    if (this.past.length > LIMIT) this.past.shift();
    this.future = [];
    this.current = v;
  }

  get back(): number { return this.past.length; }
  get forward(): number { return this.future.length; }

  /** The viewpoint before (-1) or after (1) this one, which becomes the current; those `valid` refuses are dropped. */
  step(dir: -1 | 1, valid: (v: Viewpoint) => boolean = () => true): Viewpoint | null {
    const from = dir < 0 ? this.past : this.future, to = dir < 0 ? this.future : this.past;
    let next = from.pop();
    while (next && (!valid(next) || (this.current && near(next, this.current)))) next = from.pop();
    if (!next) return null;
    if (this.current) to.push(this.current);
    this.current = next;
    return next;
  }

  clear(): void {
    this.past = [];
    this.future = [];
    this.current = null;
  }
}
