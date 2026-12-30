import { piece } from '../../../tools/library/parts.ts';
import { mark, rugBase, fringe } from '../../../tools/library/lived.ts';

// a plain wool rug of 1.7 by 2.4 metres with a fringe at its ends and a narrow border in a darker tone of the same colour
export const { meta, defaults, build } = piece({
  id: 'rug-wool', name: 'Rug, plain wool', sv: 'Matta, enfärgad ull', category: 'Decor', words: 'carpet wool plain border living room matta ullmatta enfärgad vardagsrum', type: 'rug', plan: 'rug', paint: { fabric: '#ddd5c7' } },
  (m, p) => {
    const w = 1.7, d = 2.4, b = 0.05, e = 0.06;
    rugBase(m, w, d, p.fabric);
    fringe(m, w, d, p.fabric);
    mark(m, -w / 2 + e, -d / 2 + e, w / 2 - e, -d / 2 + e + b, p.fabric_dark);
    mark(m, -w / 2 + e, d / 2 - e - b, w / 2 - e, d / 2 - e, p.fabric_dark);
    mark(m, -w / 2 + e, -d / 2 + e + b + 0.001, -w / 2 + e + b, d / 2 - e - b - 0.001, p.fabric_dark);
    mark(m, w / 2 - e - b, -d / 2 + e + b + 0.001, w / 2 - e, d / 2 - e - b - 0.001, p.fabric_dark);
  });
