import { piece, soft, disc, tube } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'shower-corner', name: 'Shower corner, glass', sv: 'Duschhörna i glas', category: 'Bathroom', words: 'shower cabin enclosure screen dusch duschkabin duschvägg', type: 'shower', plan: 'shower', paint: { frame: 'steel', soft: 'porcelain', glass: 'glass', metal: 'steel' } },
  (m, p) => {
    const q = 0.45, H = 2; soft(m, -q, -q, 0, q, q, 0.04, 0.008, p.soft); m.cyl(-0.05, -0.05, 0.04, 0.04, 0.044, p.metal, 12);
    // the walls of the room are behind it and on its left as the file has it (-x); glass at the front and the right
    for (const [x, y] of [[q - 0.012, q - 0.012], [-q + 0.012, q - 0.012], [q - 0.012, -q + 0.012]] as const) m.box(x - 0.011, y - 0.011, x + 0.011, y + 0.011, 0.04, H, p.frame);
    m.box(-q + 0.023, q - 0.016, q - 0.023, q - 0.008, 0.065, H - 0.02, p.glass); m.box(q - 0.016, -q + 0.023, q - 0.008, q - 0.023, 0.065, H - 0.02, p.glass);
    for (const [z, k] of [[0.04, 0.025], [H - 0.02, 0.02]] as const) { m.box(-q + 0.023, q - 0.021, q - 0.023, q - 0.003, z, z + k, p.frame); m.box(q - 0.021, -q + 0.023, q - 0.003, q - 0.023, z, z + k, p.frame); }
    m.cyl(0.12, q + 0.02, 0.008, 0.95, 1.2, p.metal, 8); for (const z of [0.97, 1.18]) m.hcyl(0.12, q + 0.006, z, 0.006, 0.03, p.metal, 'y', 6);
    tube(m, [[-0.05, -q + 0.03, 1.05], [-0.05, -q + 0.03, 2.05], [-0.05, -q + 0.1, 2.12], [-0.05, -q + 0.28, 2.12]], 0.01, p.metal, 8); disc(m, -0.05, -q + 0.28, 0.11, 2.095, 2.11, p.metal, 20); m.hcyl(-0.05, -q + 0.035, 1.1, 0.022, 0.26, p.metal, 'x', 10); for (const x of [-0.12, 0.02]) m.hcyl(x, -q + 0.015, 1.1, 0.012, 0.03, p.metal, 'y', 8);
  });
