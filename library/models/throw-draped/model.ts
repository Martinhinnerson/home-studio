import { loft, piece, type V3 } from '../../../tools/library/parts.ts';

// a knitted throw laid over the arm or back of a sofa: falling down both sides, its ends a little uneven
export const { meta, defaults, build } = piece({
  id: 'throw-draped', name: 'Throw over an arm', sv: 'Pläd över armstöd', category: 'Decor', words: 'blanket plaid knitted sofa arm cosy filt pläd mysfilt soffa', type: 'box', plan: 'flat', z: 0.32, paint: { fabric: '#cdbfa9' } },
  (m, p) => {
    const t = 0.014, top = 0.3, half = 0.11;
    const ring = (x: number, k: number): V3[] => {
      const path: [number, number][] = [[-half - 0.07, 0.02 * k], [-half - 0.03, top * 0.55], [-half, top - 0.04], [-half * 0.5, top], [half * 0.5, top], [half, top - 0.04], [half + 0.03, top * 0.6], [half + 0.06, 0.05 + 0.02 * k]];
      const out = path.map(([y, z]) => [x, y, z] as V3), inn = path.map(([y, z], i) => [x, y + (i < 4 ? t : -t) * (i === 0 || i === 7 ? 0 : 1), z - (z > top * 0.5 ? t : 0)] as V3).reverse();
      return [...out, ...inn];
    };
    loft(m, [ring(-0.3, 0), ring(-0.1, 1), ring(0.1, 0.3), ring(0.3, 1.2)], p.fabric);
  });
