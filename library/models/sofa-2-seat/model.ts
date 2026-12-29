import { piece } from '../../../tools/library/parts.ts';
import { arm, feet, SOFA, sofaRun } from '../../../tools/library/seats.ts';

export const { meta, defaults, build } = piece({
  id: 'sofa-2-seat', name: 'Sofa, 2 seats', sv: 'Soffa, 2-sits', category: 'Living', words: 'couch settee two seater tvåsits tvåsitssoffa', type: 'sofa', plan: 'sofa', paint: { fabric: 'fabric', frame: 'oak' } },
  (m, p) => { const w = 1.72, y = SOFA.d / 2; sofaRun(m, p, -w / 2 + SOFA.arm, w / 2 - SOFA.arm, 2); for (const s of [-1, 1]) arm(m, p, (s * (w - SOFA.arm)) / 2, -y, y - 0.02); feet(m, p, -w / 2, -y, w / 2, y - 0.02); });
