import type { Editor } from './editor.ts';
import { r3, type P } from './snap.ts';

/** One arrow press on the ground: a snap step (Shift: ten, Alt: 1 cm), along the axis nearest the key on the screen. */
export function arrowStep(ed: Pick<Editor, 'vp' | 'gridStep'>, e: { key: string; altKey: boolean; shiftKey: boolean }): P | null {
  const v = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, P>)[e.key];
  if (!v) return null;
  const step = (e.altKey ? 0.01 : ed.gridStep || 0.05) * (e.shiftKey ? 10 : 1);
  const { right, up } = ed.vp.groundAxes();
  const g: P = [right[0] * v[0] + up[0] * v[1], right[1] * v[0] + up[1] * v[1]];
  const ax: P = Math.abs(g[0]) >= Math.abs(g[1]) ? [Math.sign(g[0]), 0] : [0, Math.sign(g[1])];
  return [r3(ax[0] * step), r3(ax[1] * step)];
}
