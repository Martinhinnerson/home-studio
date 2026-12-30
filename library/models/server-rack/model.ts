import { piece, soft } from '../../../tools/library/parts.ts';

// A small floor rack (19 inch units, about 60 x 60 x 120 cm) with a few things in it, their lights showing.
export const { meta, defaults, build } = piece({
  id: 'server-rack', name: 'Server rack', sv: 'Serverskåp', category: 'Tech', words: 'server rack network cabinet homelab serverrack nätverksskåp nätverk', type: 'box', plan: 'server', z: 0,
  paint: { frame: '#26282c', metal: '#8e9298', dark: '#0f1012', soft: '#3ddc84' } },
  (m, p) => {
    for (const x of [-0.3, 0.27]) for (const y of [-0.3, 0.27]) soft(m, x, y, 0, x + 0.03, y + 0.03, 1.185, 0.004, p.frame);
    for (const z of [0.02, 1.17]) soft(m, -0.3, -0.3, z, 0.3, 0.3, z + 0.03, 0.004, p.frame);
    for (const x of [-0.3, 0.29]) m.box(x, -0.27, x + 0.01, 0.27, 0.05, 1.17, p.frame);
    m.box(-0.27, -0.3, 0.27, -0.29, 0.05, 1.17, p.frame);
    // the units, from the foot up: height, colour
    let z = 0.05;
    for (const [h, mat] of [[0.18, p.dark], [0.09, p.metal], [0.09, p.dark], [0.045, p.metal], [0.135, p.dark]] as const) {
      soft(m, -0.275, -0.29, z, 0.275, 0.285, z + h - 0.008, 0.003, mat);
      for (let i = 0; i < 3; i++) m.box(0.16 + i * 0.03, 0.285, 0.172 + i * 0.03, 0.287, z + h / 2 - 0.01, z + h / 2, p.soft);
      z += h;
    }
  });
