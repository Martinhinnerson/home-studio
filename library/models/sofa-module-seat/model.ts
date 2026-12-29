import { piece } from '../../../tools/library/parts.ts';
import { feet, SOFA, sofaRun } from '../../../tools/library/seats.ts';

export const { meta, defaults, build } = piece({
  id: 'sofa-module-seat', name: 'Sofa module, seat', sv: 'Soffmodul, sits', category: 'Living', words: 'couch sectional armless modular modulsoffa sektion', type: 'sofa', plan: 'model', paint: { fabric: 'fabric', frame: 'oak' } },
  (m, p) => { sofaRun(m, p, -0.4, 0.4, 1); feet(m, p, -0.4, -SOFA.d / 2, 0.4, SOFA.d / 2 - 0.02); });
