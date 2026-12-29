import { piece, rod, put, tube } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'coat-stand', name: 'Coat stand', sv: 'Klädhängare, fristående', category: 'Hall', words: 'coat tree rack hat hallway klädträd rockhängare hall', type: 'box', plan: 'stand', paint: { frame: 'oak' } },
  (m, p) => { rod(m, [0, 0, 0.1], [0, 0, 1.78], 0.02, p.frame, 0.016, 10); m.ball(0, 0, 1.785, 0.024, p.frame, 1, 5, 10); for (const a of [0, 90, 180, 270]) put(m, 0, 0, 0, a, (t) => { tube(t, [[0.01, 0, 0.22], [0.12, 0, 0.13], [0.26, 0, 0.012]], 0.014, p.frame, 6); tube(t, [[0.01, 0, 1.6], [0.12, 0, 1.63], [0.16, 0, 1.72]], [0.011, 0.01, 0.009], p.frame, 6); }); for (const a of [45, 135, 225, 315]) put(m, 0, 0, 0, a, (t) => tube(t, [[0.01, 0, 1.38], [0.09, 0, 1.4], [0.12, 0, 1.47]], [0.01, 0.009, 0.008], p.frame, 6)); });
