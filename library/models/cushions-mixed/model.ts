import { piece } from '../../../tools/library/parts.ts';
import { cushionUp } from '../../../tools/library/lived.ts';

// four loose cushions in three colours, as they lie on a sofa: three against the back, a smaller long one in front
export const { meta, defaults, build } = piece({
  id: 'cushions-mixed', name: 'Scatter cushions, mixed', sv: 'Prydnadskuddar, blandade', category: 'Decor', words: 'cushions pillows sofa throw pillows colours kuddar soffkuddar prydnadskuddar', type: 'box', plan: 'model', z: 0.45, paint: { fabric: 'fabric_warm', soft: '#d8cfc0', dark: '#7d8a7a' } },
  (m, p) => {
    cushionUp(m, -0.5, 0.12, 0, 0.46, 0.46, p.soft, 20);
    cushionUp(m, -0.06, 0.1, 0, 0.44, 0.44, p.dark, 16);
    cushionUp(m, 0.38, 0.12, 0, 0.42, 0.42, p.fabric, 22);
    cushionUp(m, 0.12, 0.2, 0, 0.42, 0.26, p.soft, 12, 0.12);
  });
