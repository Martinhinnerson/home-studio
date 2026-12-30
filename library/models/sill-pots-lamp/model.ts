import { leaf, piece, pot, turned } from '../../../tools/library/parts.ts';

// what stands in a window: three pots with green plants and a small lamp with a white dome
export const { meta, defaults, build } = piece({
  id: 'sill-pots-lamp', name: 'Window sill, pots and a lamp', sv: 'Fönsterbräda, krukor och lampa', category: 'Decor', words: 'window sill plants pots lamp windowsill fönsterbräda krukväxter krukor fönsterlampa', type: 'box', plan: 'shelf', z: 0.9, lamp: true,
  paint: { soft: '#e9e4da', dark: 'soil', plant: 'plant', frame: '#b97a56', metal: 'brass', lamp: '#fff1d0' }, light: [[0.3, 0, 0.27]] },
  (m, p) => {
    const plant = (x: number, r: number, h: number, mat: typeof p.soft, n: number, up: number) => {
      pot(m, x, 0, r, h, mat, p.dark);
      for (let i = 0; i < n; i++) leaf(m, x, 0, h * 0.9, (i * 360) / n + 15 * (i % 2), r * 1.6, up * (0.7 + 0.3 * (i % 3) / 2), 0.07, p.plant, 0.35);
    };
    plant(-0.33, 0.065, 0.12, p.soft, 7, 0.22);
    plant(-0.12, 0.05, 0.1, p.frame, 6, 0.14);
    plant(0.06, 0.055, 0.11, p.soft, 5, 0.3);
    turned(m, 0.3, 0, [[0.05, 0], [0.05, 0.012], [0.012, 0.02], [0.008, 0.2]], p.metal, 14);
    turned(m, 0.3, 0, [[0.1, 0.19], [0.085, 0.25], [0.05, 0.29], [0.012, 0.305]], p.lamp, 18, 1, 1, [true, true]);
  });
