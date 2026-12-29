import { piece, soft } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'hall-bench', name: 'Hall bench with shoe rack', sv: 'Hallbänk med skohylla', category: 'Hall', words: 'entry seat shoes hallway sittbänk skor skoställ', type: 'box', plan: 'bench', paint: { frame: 'oak', fabric: 'grey', metal: 'black' } },
  (m, p) => { soft(m, -0.45, -0.17, 0.42, 0.45, 0.17, 0.445, 0.004, p.frame); soft(m, -0.44, -0.16, 0.446, 0.44, 0.16, 0.49, 0.018, p.fabric); for (const x of [-0.42, 0.42]) { for (const y of [-0.15, 0.15]) m.box(x - 0.011, y - 0.011, x + 0.011, y + 0.011, 0, 0.42, p.metal); for (const z of [0.1, 0.26]) m.box(x - 0.009, -0.139, x + 0.009, 0.139, z, z + 0.018, p.metal); } for (const z of [0.109, 0.269]) for (let i = 0; i < 5; i++) m.box(-0.411, -0.13 + i * 0.056, 0.411, -0.094 + i * 0.056, z + 0.009, z + 0.022, p.frame); });
