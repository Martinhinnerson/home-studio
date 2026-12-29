import { piece, soft } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'cot', name: 'Cot', sv: 'Spjälsäng', category: 'Children', words: 'baby crib bed nursery barnsäng bebis spjäl', type: 'bed', plan: 'cot', paint: { frame: 'white', soft: 'bedding', fabric: 'fabric_light' } },
  (m, p) => {
    const x = 0.33, y = 0.62, T = 0.035, h = 0.85; for (const s of [-1, 1]) { for (const q of [-1, 1]) soft(m, q * (x - T / 2) - T / 2, s * (y - T / 2) - T / 2, 0, q * (x - T / 2) + T / 2, s * (y - T / 2) + T / 2, h, 0.005, p.frame); for (const [z, k] of [[0.26, 0.05], [h - 0.05, 0.05]] as const) { m.box(-x + T, s * (y - T / 2) - 0.012, x - T, s * (y - T / 2) + 0.012, z, z + k, p.frame); m.box(s * (x - T / 2) - 0.012, -y + T, s * (x - T / 2) + 0.012, y - T, z, z + k, p.frame); } }
    for (const s of [-1, 1]) { for (let i = 1; i < 13; i++) { const v = -y + T + (i * (2 * y - 2 * T)) / 13; m.box(s * (x - T / 2) - 0.007, v - 0.007, s * (x - T / 2) + 0.007, v + 0.007, 0.31, h - 0.05, p.frame); } for (let i = 1; i < 7; i++) { const u = -x + T + (i * (2 * x - 2 * T)) / 7; m.box(u - 0.007, s * (y - T / 2) - 0.007, u + 0.007, s * (y - T / 2) + 0.007, 0.31, h - 0.05, p.frame); } }
    m.box(-x + 0.03, -y + 0.03, x - 0.03, y - 0.03, 0.28, 0.295, p.frame); soft(m, -0.298, -0.598, 0.296, 0.298, 0.598, 0.4, 0.02, p.soft); soft(m, -0.29, -0.2, 0.36, 0.29, 0.59, 0.43, 0.025, p.fabric);
  });
