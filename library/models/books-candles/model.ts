import { piece, soft, turned } from '../../../tools/library/parts.ts';

// for a coffee table or a sideboard: a stack of three books and two candle holders with candles
export const { meta, defaults, build } = piece({
  id: 'books-candles', name: 'Books and candles', sv: 'Böcker och ljus', category: 'Decor', words: 'books stack candles candlesticks coffee table decor böcker bokhög ljusstakar ljus soffbord', type: 'box', plan: 'model', z: 0.45,
  paint: { fabric: '#3e5a74', soft: '#e8e2d6', frame: '#8a4b3c', metal: 'brass' } },
  (m, p) => {
    const books: [number, number, number, number, typeof p.soft][] = [[0.3, 0.22, 0.035, 0, p.fabric], [0.27, 0.2, 0.03, 0.035, p.frame], [0.24, 0.17, 0.025, 0.065, p.soft]];
    for (const [w, d, h, z, mat] of books) { soft(m, -0.28 - w / 2, -d / 2, z, -0.28 + w / 2, d / 2, z + h, 0.004, mat); soft(m, -0.28 - w / 2 + 0.01, -d / 2 + 0.004, z + 0.004, -0.28 + w / 2 - 0.003, d / 2 - 0.004, z + h - 0.004, 0.002, p.soft); }
    for (const [x, tall] of [[0.06, 0.2], [0.16, 0.14]] as const) {
      turned(m, x, 0, [[0.04, 0], [0.04, 0.008], [0.012, 0.02], [0.016, tall * 0.5], [0.024, tall * 0.55], [0.018, tall * 0.6]], p.metal, 14);
      m.cyl(x, 0, 0.011, tall * 0.6 - 0.005, tall * 0.6 + 0.16, p.soft, 10);
    }
  });
