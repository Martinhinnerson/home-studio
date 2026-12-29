import { piece, soft } from '../../../tools/library/parts.ts';
import { bedding } from '../../../tools/library/seats.ts';

export const { meta, defaults, build } = piece({
  id: 'loft-bed', name: 'Loft bed with desk', sv: 'Loftsäng med skrivbord', category: 'Children', words: 'high bed teenager student loftsäng ungdom höga sängen', type: 'bed', plan: 'bed', paint: { frame: 'black', soft: 'bedding', fabric: 'fabric', metal: 'oak' } },
  (m, p) => {
    const x = 0.49, y = 1.04, T = 0.04, h = 1.95; for (const sx of [-1, 1]) for (const sy of [-1, 1]) m.box(sx * (x - T / 2) - T / 2, sy * (y - T / 2) - T / 2, sx * (x - T / 2) + T / 2, sy * (y - T / 2) + T / 2, 0, h, p.frame);
    for (const s of [-1, 1]) { m.box(s * (x - 0.02) - 0.012, -y + T, s * (x - 0.02) + 0.012, y - T, 1.55, 1.63, p.frame); m.box(-x + T, s * (y - 0.02) - 0.012, x - T, s * (y - 0.02) + 0.012, 1.55, 1.63, p.frame); for (const z of [1.8, 1.915]) { if (s < 0) m.box(-x + 0.008, -y + T, -x + 0.032, y - T, z, z + 0.03, p.frame); else m.box(x - 0.032, -y + T, x - 0.008, 0.48, z, z + 0.03, p.frame); m.box(-x + T, s * (y - 0.02) - 0.012, x - T, s * (y - 0.02) + 0.012, z, z + 0.03, p.frame); } }
    m.box(x - 0.031, 0.45, x - 0.009, 0.48, 1.63, 1.8, p.frame); m.box(x - 0.031, 0.45, x - 0.009, 0.48, 1.83, 1.915, p.frame);
    m.box(-x + 0.032, -y + 0.032, x - 0.032, y - 0.032, 1.57, 1.59, p.frame); bedding(m, p, -0.445, -0.99, 0.445, 0.99, 1.59, 0.13);
    soft(m, -x + 0.035, -0.95, 0.72, x - 0.1, 0.42, 0.745, 0.004, p.metal); m.box(-x + 0.008, -y + T, -x + 0.032, y - T, 0.66, 0.72, p.frame); for (const yy of [-0.9, 0.37]) { m.box(x - 0.16, yy - 0.015, x - 0.13, yy + 0.015, 0, 0.72, p.frame); m.box(-x + 0.032, yy - 0.012, x - 0.16, yy + 0.012, 0.68, 0.72, p.frame); }
    for (const b of [0.55, 0.92]) m.box(x - 0.006, b - 0.015, x + 0.024, b + 0.015, 0, h, p.frame); for (let i = 0; i < 6; i++) m.box(x - 0.003, 0.565, x + 0.021, 0.905, 0.24 + i * 0.25, 0.265 + i * 0.25, p.frame);
  });
