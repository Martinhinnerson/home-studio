import { piece, soft } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'dining-bench', name: 'Bench', sv: 'Bänk', category: 'Dining', words: 'dining seat wooden sittbänk matbänk trä', type: 'box', plan: 'bench', paint: { frame: 'oak' } },
  (m, p) => { soft(m, -0.7, -0.17, 0.415, 0.7, 0.17, 0.45, 0.006, p.frame); for (const x of [-0.58, 0.58]) for (const y of [-0.13, 0.13]) soft(m, x - 0.022, y - 0.022, 0, x + 0.022, y + 0.022, 0.415, 0.004, p.frame); for (const x of [-0.58, 0.58]) m.box(x - 0.012, -0.108, x + 0.012, 0.108, 0.35, 0.415, p.frame); m.box(-0.568, -0.012, 0.568, 0.012, 0.35, 0.39, p.frame); });
