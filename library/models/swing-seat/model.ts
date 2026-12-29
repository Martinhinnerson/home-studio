import { piece, soft, rod, leaning } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'swing-seat', name: 'Garden swing seat', sv: 'Hammock', category: 'Garden', words: 'outdoor swinging sofa canopy porch gungsoffa hammock trädgård', type: 'sofa', plan: 'swing', paint: { fabric: 'fabric', metal: 'white' } },
  (m, p) => {
    const X = 0.98; for (const s of [-1, 1]) { for (const y of [-1, 1]) rod(m, [s * X, y * 0.06, 1.62], [s * X, y * 0.58, 0.012], 0.02, p.metal, 0.02); rod(m, [s * X, -0.6, 0.02], [s * X, 0.6, 0.02], 0.02, p.metal, 0.02); rod(m, [s * X, 0, 1.6], [s * X, 0, 1.68], 0.02, p.metal, 0.02); } rod(m, [-X, 0, 1.62], [X, 0, 1.62], 0.022, p.metal, 0.022);
    soft(m, -1.05, -0.55, 1.68, 1.05, 0.55, 1.71, 0.01, p.fabric); for (const s of [-1, 1]) m.box(-1.04, s * 0.54 - 0.005, 1.04, s * 0.54 + 0.005, 1.56, 1.69, p.fabric);
    m.box(-0.83, -0.24, 0.83, 0.28, 0.4, 0.425, p.metal); for (const i of [-1, 0, 1]) { soft(m, i * 0.545 - 0.27, -0.2, 0.427, i * 0.545 + 0.27, 0.3, 0.53, 0.035, p.fabric); leaning(m, 14, -0.22, 0.45, (t) => soft(t, i * 0.545 - 0.27, -0.27, 0.46, i * 0.545 + 0.27, -0.17, 0.98, 0.035, p.fabric)); }
    leaning(m, 14, -0.24, 0.41, (t) => t.box(-0.83, -0.295, 0.83, -0.272, 0.41, 0.95, p.metal)); for (const s of [-1, 1]) { rod(m, [s * 0.84, 0.2, 0.41], [s * 0.84, 0.0, 1.61], 0.006, p.metal, 0.006, 5); rod(m, [s * 0.84, -0.22, 0.41], [s * 0.84, 0.0, 1.61], 0.006, p.metal, 0.006, 5); rod(m, [s * 0.835, -0.24, 0.66], [s * 0.835, 0.26, 0.66], 0.016, p.metal, 0.016, 6); rod(m, [s * 0.835, 0.25, 0.41], [s * 0.835, 0.25, 0.66], 0.012, p.metal, 0.012, 6); rod(m, [s * 0.835, -0.23, 0.41], [s * 0.835, -0.24, 0.66], 0.012, p.metal, 0.012, 6); }
  });
