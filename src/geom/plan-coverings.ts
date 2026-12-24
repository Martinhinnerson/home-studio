// The plan's mark for a window covering (#479): one thin line along the window on the side it hangs, a
// wave for curtains. Pure; plan coordinates (metres, y north), like the other plan symbols.

import type { Floor, P2 } from '../core/spec.ts';
import { coverPlace } from './coverings.ts';

const n = (v: number) => Math.round(v * 1000) / 1000;
/** How far outside the wall's face the line runs, metres. */
const CLEAR = 0.07;

export interface CoveringMark { src: string; type: string; points: P2[] }

export function coveringMarks(f: Pick<Floor, 'walls' | 'rooms'>): CoveringMark[] {
  return f.walls.flatMap((w) => w.ops.filter((o) => o.covering).map((op) => {
    const p = coverPlace(f, w, op), a = (p.rot * Math.PI) / 180;
    const along: P2 = [Math.cos(a), Math.sin(a)], across: P2 = [-Math.sin(a), Math.cos(a)];
    const off = p.face * (p.thickness / 2 + CLEAR);
    const curtain = op.covering!.type === 'curtain';
    const width = curtain ? p.width + 0.3 : p.width;
    const steps = curtain ? Math.max(6, Math.round(width / 0.09)) : 1;
    const points = Array.from({ length: steps + 1 }, (_, k): P2 => {
      const u = -width / 2 + (width * k) / steps, v = off + (curtain && k % 2 ? p.face * 0.05 : 0);
      return [n(p.at[0] + along[0] * u + across[0] * v), n(p.at[1] + along[1] * u + across[1] * v)];
    });
    return { src: w.src, type: op.covering!.type, points };
  }));
}

export function coveringSvg(f: Pick<Floor, 'walls' | 'rooms'>, ink = '#222'): string {
  return coveringMarks(f).map((m) => `<path class="plan-covering" data-covering="${m.type}" d="M${m.points.map((p) => p.join(' ')).join('L')}" ` +
    `fill="none" stroke="${ink}" stroke-opacity=".6" stroke-width=".018" stroke-linejoin="round" pointer-events="none"/>`).join('');
}
