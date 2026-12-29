import { piece, type V2 } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'desk-corner', name: 'Desk, corner', sv: 'Hörnskrivbord', category: 'Office', words: 'L-shaped work table vinkelskrivbord hörnbord arbetsbord', type: 'desk', plan: 'model', mirror: 'diagonal', paint: { frame: 'oak', metal: 'black' } },
  (m, p) => {
    // its corner is at the back, x = y = -0.8; both arms are 0.7 deep
    const o: V2[] = [[-0.8, -0.8], [0.8, -0.8], [0.8, -0.1], [0.05, -0.1], [-0.1, 0.05], [-0.1, 0.8], [-0.8, 0.8]], z0 = 0.71, z1 = 0.738;
    m.slab([[-0.8, -0.8], [0.8, -0.8], [0.8, -0.1], [0.05, -0.1]], z0, z1, p.frame); m.slab([[-0.8, -0.8], [0.05, -0.1], [-0.1, 0.05]], z0, z1, p.frame); m.slab([[-0.8, -0.8], [-0.1, 0.05], [-0.1, 0.8], [-0.8, 0.8]], z0, z1, p.frame); void o;
    for (const [x, y] of [[-0.76, -0.76], [0.75, -0.76], [0.75, -0.15], [-0.76, 0.75], [-0.15, 0.75], [-0.1, -0.1]] as const) m.box(x - 0.02, y - 0.02, x + 0.02, y + 0.02, 0, z0, p.metal);
    m.box(0.735, -0.74, 0.765, -0.17, z0 - 0.04, z0, p.metal); m.box(-0.74, 0.735, -0.17, 0.765, z0 - 0.04, z0, p.metal); m.box(-0.74, -0.775, 0.73, -0.745, z0 - 0.04, z0, p.metal); m.box(-0.775, -0.74, -0.745, 0.73, z0 - 0.04, z0, p.metal);
  });
