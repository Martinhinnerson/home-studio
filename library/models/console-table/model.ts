import { piece, soft } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'console-table', name: 'Console table', sv: 'Avlastningsbord', category: 'Hall', words: 'hallway narrow entry table konsolbord hallbord smalt', type: 'table', plan: 'table', paint: { frame: 'oak', metal: 'black' } },
  (m, p) => { soft(m, -0.55, -0.17, 0.75, 0.55, 0.17, 0.78, 0.004, p.frame); soft(m, -0.525, -0.15, 0.18, 0.525, 0.15, 0.2, 0.003, p.frame); for (const x of [-0.52, 0.52]) { for (const y of [-0.145, 0.145]) m.box(x - 0.011, y - 0.011, x + 0.011, y + 0.011, 0, 0.75, p.metal); for (const z of [0.156, 0.728]) m.box(x - 0.011, -0.134, x + 0.011, 0.134, z, z + 0.022, p.metal); } });
