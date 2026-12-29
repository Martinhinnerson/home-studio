import { piece, soft, loft, leaning, type V2, type V3 } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'armchair-bentwood', name: 'Lounge chair, bent wood', sv: 'Fåtölj i böjträ', category: 'Living', words: 'armchair easy chair springy wooden vilstol fåtölj länstol', type: 'armchair', plan: 'armchair', paint: { fabric: 'fabric_light', frame: 'oak' } },
  (m, p) => {
    // each side: a flat wooden band from the back foot forward along the floor, up in front and back as the armrest
    for (const s of [-1, 1]) {
      const path: V2[] = [[-0.36, 0.012], [0.3, 0.012], ...[-60, -30, 0, 30, 60].map((a): V2 => { const r = (a * Math.PI) / 180; return [0.31 + Math.cos(r) * 0.09, 0.3 + Math.sin(r) * 0.29]; }), [0.27, 0.592], [-0.24, 0.55]];
      const w = 0.032, t = 0.011, x = s * 0.3, rings = path.map((q, i): V3[] => { const a = path[Math.max(0, i - 1)]!, b = path[Math.min(path.length - 1, i + 1)]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]), nx = -(b[1] - a[1]) / l, nz = (b[0] - a[0]) / l; return [[x - w, q[0] + nx * t, q[1] + nz * t], [x + w, q[0] + nx * t, q[1] + nz * t], [x + w, q[0] - nx * t, q[1] - nz * t], [x - w, q[0] - nx * t, q[1] - nz * t]]; });
      loft(m, rings.map((r) => [...r].reverse()), p.frame, [true, true], true);
      soft(m, x - 0.022, -0.36, 0.26, x + 0.022, 0.37, 0.3, 0.006, p.frame);
    }
    for (const y of [-0.3, 0.3]) m.box(-0.28, y - 0.02, 0.28, y + 0.02, 0.262, 0.298, p.frame);
    leaning(m, 7, 0.3, 0.4, (t) => soft(t, -0.27, -0.24, 0.33, 0.27, 0.37, 0.43, 0.035, p.fabric));
    leaning(m, 24, -0.24, 0.34, (t) => { soft(t, -0.27, -0.33, 0.24, 0.27, -0.22, 0.99, 0.035, p.fabric); });
  });
