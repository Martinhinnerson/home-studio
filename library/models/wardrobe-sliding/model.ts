import { piece, soft, cabinet } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'wardrobe-sliding', name: 'Wardrobe, sliding doors', sv: 'Garderob med skjutdörrar', category: 'Bedroom', words: 'closet cupboard clothes mirror 200 skåp kläder spegel skjutdörrsgarderob', type: 'wardrobe', plan: 'wardrobe', paint: { frame: 'white', metal: 'steel', glass: 'steel' } },
  (m, p) => {
    const w = 2, d = 0.66, h = 2.36;
    m.box(-w / 2, -d / 2, w / 2, d / 2 - 0.03, 0, 0.05, p.frame);
    cabinet(m, { w, d: 0.58, h: h - 0.05, y: -0.04, z: 0.05, columns: [{ cells: [{ is: 'open', shelves: 1 }] }, { cells: [{ is: 'open', shelves: 3 }] }], body: p.frame });
    // two doors on two tracks: the near one a mirror in a thin frame, the far one plain
    m.box(-w / 2, d / 2 - 0.08, w / 2, d / 2, h - 0.03, h, p.metal); m.box(-w / 2, d / 2 - 0.08, w / 2, d / 2, 0.05, 0.065, p.metal);
    soft(m, 0, d / 2 - 0.074, 0.065, w / 2 - 0.004, d / 2 - 0.046, h - 0.03, 0.003, p.frame);
    const a = -w / 2 + 0.004, b = 0.04, f = 0.03, y0 = d / 2 - 0.036, y1 = d / 2 - 0.008;
    m.box(a, y0, a + f, y1, 0.065, h - 0.03, p.metal); m.box(b - f, y0, b, y1, 0.065, h - 0.03, p.metal);
    m.box(a + f, y0, b - f, y1, 0.065, 0.065 + f, p.metal); m.box(a + f, y0, b - f, y1, h - 0.03 - f, h - 0.03, p.metal);
    m.box(a + f, y0 + 0.004, b - f, y1 - 0.006, 0.065 + f, h - 0.03 - f, p.glass);
  });
