import { piece, block, cabinet } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'tv-bench', name: 'TV bench', sv: 'Tv-bänk', category: 'Living', words: 'media unit television stand low mediabänk tv-möbel låg', type: 'sideboard', plan: 'cabinet', paint: { frame: 'oak', metal: 'steel' } },
  (m, p) => {
    cabinet(m, { w: 1.8, d: 0.42, h: 0.34, z: 0.14, columns: [{ w: 1, cells: [{ is: 'drawer' }] }, { w: 1.1, cells: [{ is: 'open', shelves: 1 }] }, { w: 1, cells: [{ is: 'drawer' }] }], t: 0.022, body: p.frame, pulls: p.metal, grip_long: 0.16 });
    for (const x of [-0.78, 0.78]) { for (const y of [-0.14, 0.13]) block(m, x, y, 0, 0.03, 0.03, 0.14, 0.004, p.metal); m.box(x - 0.012, -0.125, x + 0.012, 0.115, 0.115, 0.14, p.metal); }
  });
