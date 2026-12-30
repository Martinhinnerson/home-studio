import { leaning, piece, pillow, soft } from '../../../tools/library/parts.ts';
import { cushionUp } from '../../../tools/library/lived.ts';

// a double bed made up, to lay on a 160 by 200 mattress: the duvet falling over the sides, two pillows, two cushions and a folded cover at the foot
export const { meta, defaults, build } = piece({
  id: 'bedding-made', name: 'Bedding, made up', sv: 'Bäddat, med överkast', category: 'Bedroom', words: 'bedding duvet pillows cushions bedspread made bed sängkläder täcke kuddar överkast bäddat', type: 'box', plan: 'flat', z: 0.3,
  paint: { soft: 'white', fabric: '#c8c0b2', dark: '#7d8a7a' } },
  (m, p) => {
    const w = 1.6, l = 2.0, y0 = -l / 2, drop = 0.2;
    soft(m, -w / 2 - 0.02, y0 + 0.45, 0, w / 2 + 0.02, l / 2 + 0.02, drop + 0.07, 0.05, p.soft);
    soft(m, -w / 2 - 0.03, l / 2 - 0.5, drop * 0.4, w / 2 + 0.03, l / 2 - 0.05, drop + 0.1, 0.03, p.fabric);
    for (const s of [-1, 1]) leaning(m, 14, y0 + 0.2, drop, (t) => pillow(t, s * 0.38, y0 + 0.2, drop + 0.07, 0.68, 0.46, 0.15, p.soft));
    cushionUp(m, -0.22, y0 + 0.58, drop + 0.05, 0.45, 0.45, p.dark, 24);
    cushionUp(m, 0.22, y0 + 0.58, drop + 0.05, 0.45, 0.45, p.fabric, 20);
  });
