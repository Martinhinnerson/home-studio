import { piece, rod } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'drying-rack', name: 'Clothes drying rack', sv: 'Torkställning', category: 'Laundry', words: 'airer laundry washing tvätt torkställ tvättställning', type: 'box', plan: 'rack', paint: { metal: 'white', fabric: 'fabric', soft: 'bedding' } },
  (m, p) => {
    const z = 0.92; for (const s of [-1, 1]) { rod(m, [-0.5, s * 0.27, z], [0.5, s * 0.27, z], 0.009, p.metal, 0.009, 6); for (const k of [-1, 1]) { rod(m, [k * 0.5, s * 0.27, z], [k * 0.88, s * 0.27, z + 0.1], 0.008, p.metal, 0.008, 6); rod(m, [k * 0.42, s * 0.27, z], [-k * 0.36, s * 0.27, 0.01], 0.009, p.metal, 0.009, 6); } }
    for (const x of [-0.36, 0.36]) rod(m, [x, -0.27, 0.01], [x, 0.27, 0.01], 0.009, p.metal, 0.009, 6); for (const k of [-1, 1]) for (const u of [0.5, 0.64, 0.76, 0.88]) rod(m, [k * u, -0.27, z + ((u - 0.5) * 0.1) / 0.38], [k * u, 0.27, z + ((u - 0.5) * 0.1) / 0.38], u === 0.88 ? 0.008 : 0.004, p.metal, u === 0.88 ? 0.008 : 0.004, 5); for (let i = 1; i < 9; i++) rod(m, [-0.5 + i / 9, -0.27, z], [-0.5 + i / 9, 0.27, z], 0.004, p.metal, 0.004, 4);
    for (const [x, w, l, c] of [[-0.278, 0.4, 0.42, 1], [0.167, 0.3, 0.3, 0], [0.389, 0.36, 0.5, 1]] as const) { const f = c ? p.fabric : p.soft; m.box(x - 0.014, -w / 2, x - 0.006, w / 2, z - l, z + 0.006, f); m.box(x + 0.006, -w / 2, x + 0.014, w / 2, z - l * 0.8, z + 0.006, f); m.box(x - 0.014, -w / 2, x + 0.014, w / 2, z + 0.006, z + 0.012, f); }
  });
