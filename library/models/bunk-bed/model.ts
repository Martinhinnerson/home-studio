import { piece, soft } from '../../../tools/library/parts.ts';
import { bedding } from '../../../tools/library/seats.ts';

export const { meta, defaults, build } = piece({
  id: 'bunk-bed', name: 'Bunk bed', sv: 'Våningssäng', category: 'Children', words: 'kids two beds ladder barnsäng stege barnrum', type: 'bed', plan: 'bed', paint: { frame: 'white', soft: 'bedding', fabric: 'fabric_warm' } },
  (m, p) => {
    const x = 0.48, y = 1.03, T = 0.05, h = 1.62; for (const sx of [-1, 1]) for (const sy of [-1, 1]) soft(m, sx * (x - T / 2) - T / 2, sy * (y - T / 2) - T / 2, 0, sx * (x - T / 2) + T / 2, sy * (y - T / 2) + T / 2, h, 0.005, p.frame);
    const side = (z0: number, z1: number, s: number, a = -y + T, b = y - T) => m.box(s > 0 ? x - 0.035 : -x + 0.01, a, s > 0 ? x - 0.01 : -x + 0.035, b, z0, z1, p.frame), end = (z0: number, z1: number, s: number) => m.box(-x + T, s > 0 ? y - 0.035 : -y + 0.01, x - T, s > 0 ? y - 0.01 : -y + 0.035, z0, z1, p.frame);
    for (const z of [0.2, 1.15]) { for (const s of [-1, 1]) { side(z, z + 0.13, s); end(z, z + 0.13, s); } m.box(-x + 0.035, -y + 0.035, x - 0.035, y - 0.035, z + 0.03, z + 0.05, p.frame); bedding(m, p, -0.44, -0.985, 0.44, 0.985, z + 0.05, 0.13); }
    for (const z of [1.38, 1.52]) { side(z, z + 0.08, -1); side(z, z + 0.08, 1, -y + T, 0.42); for (const s of [-1, 1]) end(z, z + 0.08, s); } m.box(x - 0.034, 0.36, x - 0.011, 0.42, 1.28, 1.38, p.frame); m.box(x - 0.034, 0.36, x - 0.011, 0.42, 1.46, 1.52, p.frame);
    for (const s of [-1, 1]) for (const z of [0.42, 0.55]) end(z, z + 0.07, s);
    // the ladder stands against the side, at the foot
    for (const b of [0.5, 0.9]) soft(m, x - 0.01, b - 0.02, 0, x + 0.02, b + 0.02, 1.62, 0.003, p.frame); for (let i = 0; i < 5; i++) m.box(x - 0.006, 0.52, x + 0.016, 0.88, 0.22 + i * 0.26, 0.255 + i * 0.26, p.frame);
  });
