import { piece, soft, legs } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'footstool', name: 'Footstool', sv: 'Fotpall', category: 'Living', words: 'ottoman stool pall puff sittpall', type: 'armchair', plan: 'model', paint: { fabric: 'fabric', frame: 'oak' } },
  (m, p) => { soft(m, -0.32, -0.24, 0.17, 0.32, 0.24, 0.28, 0.015, p.fabric); soft(m, -0.325, -0.245, 0.282, 0.325, 0.245, 0.43, 0.04, p.fabric); legs(m, 0.25, 0.17, 0.18, 0.018, p.frame, 0.02, 0.012); });
