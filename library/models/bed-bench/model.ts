import { piece, soft, legs } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'bed-bench', name: 'Bench for the foot of the bed', sv: 'Sängbänk', category: 'Bedroom', words: 'end of bed ottoman upholstered seat sittbänk pall sovrum', type: 'box', plan: 'model', paint: { fabric: 'grey', frame: 'oak' } },
  (m, p) => { soft(m, -0.6, -0.2, 0.34, 0.6, 0.2, 0.47, 0.035, p.fabric); m.box(-0.56, -0.165, 0.56, 0.165, 0.31, 0.342, p.frame); legs(m, 0.52, 0.13, 0.32, 0.018, p.frame, 0.03, 0.012); });
