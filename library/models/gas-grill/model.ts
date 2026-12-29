import { piece, soft, loft, type V2, type V3 } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'gas-grill', name: 'Gas grill', sv: 'Gasolgrill', category: 'Garden', words: 'barbecue bbq outdoor cooking grill grilla altan', type: 'box', plan: 'grill', paint: { dark: 'black', metal: 'steel' } },
  (m, p) => {
    soft(m, -0.32, -0.24, 0.1, 0.32, 0.22, 0.72, 0.006, p.dark); for (const s of [-1, 1]) { soft(m, s > 0 ? 0.004 : -0.31, 0.22, 0.13, s > 0 ? 0.31 : -0.004, 0.235, 0.7, 0.004, p.metal); m.cyl(s * 0.035, 0.25, 0.006, 0.36, 0.58, p.dark, 6); for (const z of [0.38, 0.56]) m.hcyl(s * 0.035, 0.242, z, 0.005, 0.02, p.dark, 'y', 6); }
    soft(m, -0.34, -0.26, 0.72, 0.34, 0.26, 0.88, 0.01, p.metal); for (let i = 0; i < 4; i++) m.hcyl(-0.225 + i * 0.15, 0.272, 0.8, 0.026, 0.028, p.dark, 'y', 12);
    const arc = [180, 150, 120, 90, 60, 30, 0].map((a): V2 => [Math.cos(a / 57.2958) * 0.25, 0.885 + Math.sin(a / 57.2958) * 0.27]); loft(m, [-0.34, 0.34].map((x) => arc.map(([y, z]): V3 => [x, y, z])), p.dark, [true, true]); m.box(-0.33, -0.24, 0.33, 0.24, 0.88, 0.886, p.dark); m.hcyl(0, 0.265, 0.975, 0.011, 0.5, p.metal, 'x', 8); for (const x of [-0.2, 0.2]) m.hcyl(x, 0.245, 0.975, 0.008, 0.05, p.metal, 'y', 6);
    for (const s of [-1, 1]) { soft(m, s > 0 ? 0.34 : -0.65, -0.24, 0.85, s > 0 ? 0.65 : -0.34, 0.24, 0.88, 0.006, p.metal); for (const y of [-0.18, 0.18]) { m.hcyl(s * 0.27, y, 0.05, 0.05, 0.03, p.dark, 'x', 12); m.box(s * 0.27 - 0.02, y - 0.012, s * 0.27 + 0.02, y + 0.012, 0.05, 0.11, p.dark); } }
  });
