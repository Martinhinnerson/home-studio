import { piece, soft, legs, leaning } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'chair-upholstered', name: 'Chair, upholstered', sv: 'Stol, klädd', category: 'Dining', words: 'dining padded fabric chair matstol stoppad tygklädd', type: 'chair', plan: 'chair', paint: { fabric: 'grey', frame: 'oak' } },
  (m, p) => { soft(m, -0.235, -0.2, 0.38, 0.235, 0.27, 0.48, 0.035, p.fabric); leaning(m, 9, -0.2, 0.4, (t) => soft(t, -0.225, -0.24, 0.39, 0.225, -0.17, 0.86, 0.034, p.fabric)); legs(m, 0.18, 0.18, 0.39, 0.02, p.frame, 0.03, 0.013, 0.03); });
