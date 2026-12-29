import { piece, cabinet } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'tv-storage', name: 'TV storage with shelves', sv: 'Tv-förvaring med hyllor', category: 'Living', words: 'media wall unit television combination cabinet tv-möbel vägg bokhylla kombination', type: 'bookcase', plan: 'cabinet', paint: { frame: 'white', metal: 'steel' } },
  (m, p) => {
    const w = 2.4, d = 0.42, s = 0.4;
    m.box(-w / 2 + 0.02, -d / 2, w / 2 - 0.02, d / 2 - 0.05, 0, 0.05, p.frame);
    cabinet(m, { w: w - 2 * s, d, h: 0.43, z: 0.05, columns: [{ cells: [{ is: 'drawer' }] }, { cells: [{ is: 'drawer' }] }], body: p.frame, pulls: p.metal, grip_long: 0.16 });
    for (const x of [-1, 1]) cabinet(m, { w: s, d, h: 1.9, x: (x * (w - s)) / 2, z: 0.05, columns: [{ cells: [{ is: x > 0 ? 'door-left' : 'door-right', h: 0.43 }, { is: 'open', h: 1.47, shelves: 3 }] }], body: p.frame, pulls: p.metal });
    // a shelf across, above the television
    m.box(-w / 2 + s, -d / 2, w / 2 - s, -d / 2 + 0.3, 1.62, 1.65, p.frame); m.box(-w / 2 + s, -d / 2, w / 2 - s, -d / 2 + 0.3, 1.92, 1.95, p.frame); m.box(-0.015, -d / 2, 0.015, -d / 2 + 0.298, 1.65, 1.92, p.frame);
  });
