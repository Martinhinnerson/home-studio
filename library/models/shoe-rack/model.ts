import { piece, soft } from '../../../tools/library/parts.ts';

// a low rack of two slatted shelves with shoes and boots on and under it
export const { meta, defaults, build } = piece({
  id: 'shoe-rack', name: 'Shoe rack with shoes', sv: 'Skohylla med skor', category: 'Hall', words: 'shoes rack boots hallway trainers skohylla skor stövlar hall', type: 'box', plan: 'rack',
  paint: { frame: 'oak', dark: '#2b2b2b', soft: '#e6e2da', fabric: '#6b4a32' } },
  (m, p) => {
    const w = 0.8, d = 0.3;
    for (const s of [-1, 1]) for (const y of [-d / 2 + 0.02, d / 2 - 0.02]) soft(m, s * (w / 2 - 0.02) - 0.015, y - 0.015, 0, s * (w / 2 - 0.02) + 0.015, y + 0.015, 0.48, 0.004, p.frame);
    for (const z of [0.2, 0.45]) for (let i = 0; i < 3; i++) { const y = -d / 2 + 0.04 + i * 0.11; soft(m, -w / 2, y - 0.02, z, w / 2, y + 0.02, z + 0.025, 0.004, p.frame); }
    // a shoe: a sole and an upper, toe to +y
    const shoe = (x: number, y: number, z: number, mat: typeof p.soft, high = 0.07) => {
      soft(m, x - 0.045, y - 0.13, z, x + 0.045, y + 0.13, z + 0.02, 0.008, p.dark);
      soft(m, x - 0.04, y - 0.12, z + 0.018, x + 0.04, y + 0.12, z + 0.06, 0.025, mat);
      soft(m, x - 0.039, y - 0.119, z + 0.0185, x + 0.039, y - 0.02, z + high, 0.025, mat);
    };
    for (const [x, mat] of [[-0.28, p.soft], [-0.17, p.soft], [0.05, p.fabric], [0.16, p.fabric]] as const) shoe(x, 0, 0.475, mat);
    for (const [x, mat] of [[-0.25, p.dark], [-0.14, p.dark]] as const) shoe(x, 0, 0.225, mat, 0.09);
    for (const x of [-0.12, -0.02]) shoe(x, 0.04, 0, p.fabric, 0.17);
  });
