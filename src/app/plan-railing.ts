// A railing of its own (#762, site.features type railing) in a plan: the site plan and the plan of the floor that holds it.

import type { SiteFeature } from '../core/spec.ts';
import { fencePosts, shapeOf } from '../geom/site-features.ts';
import type { P } from '../geom/site-shape.ts';

const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const f3 = (n: number) => Number(n.toFixed(3));
const d = (p: P[], closed: boolean) => 'M' + p.map(([x, y]) => `${f3(x)} ${f3(y)}`).join(' L') + (closed ? 'Z' : '');

/** A railing of its own (#762) in a plan: a heavy line with a short tick across it at each post. `at`: its data attributes. */
export function railingPlanSvg(f: SiteFeature, at = '', ink = '#3b3e41'): string {
  const line = shapeOf(f), ticks: string[] = [];
  for (const p of fencePosts(f)) {
    // across the line at the post: the direction of the nearest segment
    let best: P = [1, 0], bd = Infinity;
    const segs = f.closed ? line.length : line.length - 1;
    for (let i = 0; i < segs; i++) {
      const a = line[i], b = line[(i + 1) % line.length], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
      if (l2 < 1e-12) continue;
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
      const dd = Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1]);
      if (dd < bd) { bd = dd; const l = Math.sqrt(l2); best = [-dy / l, dx / l]; }
    }
    const k = 0.07;
    ticks.push(`M${f3(p[0] - best[0] * k)} ${f3(p[1] - best[1] * k)} L${f3(p[0] + best[0] * k)} ${f3(p[1] + best[1] * k)}`);
  }
  return `<g data-railing="${esc(f.uid)}"><path ${at} d="${d(line, f.closed)}" fill="none" stroke="${ink}" stroke-width=".06" stroke-linecap="round" stroke-linejoin="round"/>` +
    (ticks.length ? `<path d="${ticks.join(' ')}" fill="none" stroke="${ink}" stroke-width=".025"/>` : '') + '</g>';
}

