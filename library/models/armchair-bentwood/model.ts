import { piece, soft, loft, leaning, type V2, type V3 } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'armchair-bentwood', name: 'Lounge chair, bent wood', sv: 'Fåtölj i böjträ', category: 'Living', words: 'armchair easy chair springy wooden vilstol fåtölj länstol', type: 'armchair', plan: 'armchair', paint: { fabric: 'fabric_light', frame: 'oak' } },
  (m, p) => {
    // each side is a closed frame: a band bent round two corners, from the front foot up, back as the armrest and down to the
    // back foot, with a rail between the legs under the seat. Three crossbars join the two sides
    const y = (a: number, r: number, c: number) => c + Math.cos((a * Math.PI) / 180) * r, z = (a: number, r: number, c: number) => c + Math.sin((a * Math.PI) / 180) * r;
    const path: V2[] = [[0.398, 0], ...[0, 22.5, 45, 67.5, 90].map((a): V2 => [y(a, 0.11, 0.25), z(a, 0.11, 0.47)]), ...[90, 112.5, 135, 157.5, 180].map((a): V2 => [y(a, 0.11, -0.25), z(a, 0.11, 0.43)]), [-0.44, 0]];
    for (const s of [-1, 1]) {
      const w = 0.025, t = 0.013, x = s * 0.307, rings = path.map((q, i): V3[] => { const a = path[Math.max(0, i - 1)]!, b = path[Math.min(path.length - 1, i + 1)]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]), end = i === 0 || i === path.length - 1, nx = end ? (i ? -1 : 1) : -(b[1] - a[1]) / l, nz = end ? 0 : (b[0] - a[0]) / l; return [[x - w, q[0] + nx * t, q[1] + nz * t], [x + w, q[0] + nx * t, q[1] + nz * t], [x + w, q[0] - nx * t, q[1] - nz * t], [x - w, q[0] - nx * t, q[1] - nz * t]]; });
      loft(m, rings, p.frame, [true, true], true);
      soft(m, x - 0.018, -0.4, 0.255, x + 0.018, 0.38, 0.3, 0.006, p.frame);
    }
    for (const c of [-0.32, 0, 0.32]) m.box(-0.295, c - 0.018, 0.295, c + 0.018, 0.262, 0.297, p.frame);
    leaning(m, 7, 0.3, 0.4, (t) => soft(t, -0.27, -0.24, 0.33, 0.27, 0.37, 0.43, 0.035, p.fabric));
    leaning(m, 24, -0.24, 0.34, (t) => { soft(t, -0.27, -0.33, 0.24, 0.27, -0.22, 0.989, 0.035, p.fabric); });
  });
