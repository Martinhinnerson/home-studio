import { piece } from '../../../tools/library/parts.ts';
import { curtainPair } from '../../../tools/library/lived.ts';

// a pair of curtains drawn to the sides on a round rod, 1.4 metres wide; stretched it keeps its folds as folds
export const { meta, defaults, build } = piece({
  id: 'curtains-sill', name: 'Curtains to the sill', sv: 'Gardiner till fönsterbänken', category: 'Decor', words: 'curtains drapes rod window pair gardiner gardinstång fönster längder', type: 'box', plan: 'rail', z: 1.05,
  paint: { fabric: '#e6dfd3', metal: 'brass' } },
  (m, p) => curtainPair(m, p.metal, p.fabric, 1.4, 0, 1.3));
