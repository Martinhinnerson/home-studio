import { piece } from '../../../tools/library/parts.ts';
import { curtainPair } from '../../../tools/library/lived.ts';

// a pair of curtains drawn to the sides on a round rod, 1.8 metres wide; stretched it keeps its folds as folds
export const { meta, defaults, build } = piece({
  id: 'curtains-floor', name: 'Curtains to the floor', sv: 'Gardiner till golvet', category: 'Decor', words: 'curtains drapes rod window pair gardiner gardinstång fönster längder', type: 'box', plan: 'rail', z: 0,
  paint: { fabric: '#e6dfd3', metal: 'brass' } },
  (m, p) => curtainPair(m, p.metal, p.fabric, 1.8, 0, 2.45));
