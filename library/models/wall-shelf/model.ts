import { piece, soft, rod } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'wall-shelf', name: 'Wall shelf', sv: 'Vägghylla', category: 'Storage', words: 'floating bracket hylla konsol hyllplan', type: 'box', plan: 'shelf', z: 1.4, paint: { frame: 'oak', metal: 'black' } },
  (m, p) => { soft(m, -0.5, -0.12, 0.15, 0.5, 0.12, 0.178, 0.004, p.frame); for (const x of [-0.34, 0.34]) { m.box(x - 0.012, -0.12, x + 0.012, -0.112, 0, 0.15, p.metal); m.box(x - 0.012, -0.112, x + 0.012, 0.09, 0.142, 0.15, p.metal); rod(m, [x, -0.112, 0.03], [x, 0.07, 0.142], 0.005, p.metal, 0.005, 6); } });
