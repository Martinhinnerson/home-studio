import { piece, soft } from '../../../tools/library/parts.ts';
import { feet, SOFA } from '../../../tools/library/seats.ts';

export const { meta, defaults, build } = piece({
  id: 'sofa-module-corner', name: 'Sofa module, corner', sv: 'Soffmodul, hörn', category: 'Living', words: 'couch sectional modular modulsoffa sektion hörndel', type: 'sofa', plan: 'model', mirror: 'diagonal', paint: { fabric: 'fabric', frame: 'oak' } },
  (m, p) => {
    const h = SOFA.d / 2, b = SOFA.back;
    soft(m, -h + b, -h + b, SOFA.foot, h, h, 0.29, 0.015, p.fabric); soft(m, -h, -h, SOFA.foot, h, -h + b, 0.7, 0.03, p.fabric); soft(m, -h, -h + b, SOFA.foot, -h + b, h, 0.7, 0.03, p.fabric);
    soft(m, -h + b + 0.004, -h + b + 0.004, 0.292, h, h, 0.46, 0.035, p.fabric);
    soft(m, -h + b + 0.17, -h + b + 0.005, 0.462, h - 0.006, -h + b + 0.165, 0.84, 0.05, p.fabric); soft(m, -h + b + 0.005, -h + b + 0.17, 0.462, -h + b + 0.165, h - 0.006, 0.84, 0.05, p.fabric);
    feet(m, p, -h, -h, h, h);
  });
