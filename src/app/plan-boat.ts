// A boat's plan symbol (#852), from the same lines as its 3D shape: the hull with its bow, the edge of the well, the
// windscreen, and the bathing platform or motor at the stern. In a box from (0, 0) to (w, d), the bow at d.
import { boatPlan } from '../geom/boats.ts';

export function boatSymbol(type: string, w: number, d: number, hull = '#faf9f5'): string {
  const plan = boatPlan(type), n = (v: number) => Number(v.toFixed(4));
  const path = (pts: [number, number][], fill: string, close = 'Z') => `<path d="${pts.map(([u, v], i) => `${i ? 'L' : 'M'}${n(u * w)} ${n(v * d)}`).join('')}${close}" fill="${fill}"/>`;
  return path(plan.stern, type === 'sport_boat' ? '#e8e6df' : '#6b7075') + path(plan.hull, hull) + path(plan.well, '#e8e6df') + path(plan.screen, 'none', '');
}
