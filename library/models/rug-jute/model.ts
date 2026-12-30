import { piece } from '../../../tools/library/parts.ts';
import { mark, rugBase } from '../../../tools/library/lived.ts';

// a jute rug of 1.6 by 2.3 metres: thick ridges of braided fibre along its length and a bound edge
export const { meta, defaults, build } = piece({
  id: 'rug-jute', name: 'Rug, jute', sv: 'Matta, jute', category: 'Decor', words: 'carpet jute sisal natural fibre braided matta jutematta sisal naturfiber', type: 'rug', plan: 'rug', paint: { fabric: '#c2a77d' } },
  (m, p) => {
    const w = 1.6, d = 2.3;
    rugBase(m, w, d, p.fabric_dark);
    for (let i = 0; i < 20; i++) { const x = -w / 2 + 0.05 + i * 0.075; mark(m, x, -d / 2 + 0.05, x + 0.06, d / 2 - 0.05, p.fabric); }
  });
