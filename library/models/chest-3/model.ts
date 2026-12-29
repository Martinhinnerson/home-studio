import { piece } from '../../../tools/library/parts.ts';
import { chest } from '../../../tools/library/storage.ts';

export const { meta, defaults, build } = piece({
  id: 'chest-3', name: 'Chest of 3 drawers', sv: 'Byrå med 3 lådor', category: 'Bedroom', words: 'dresser drawers byrå låda sovrum', type: 'sideboard', plan: 'chest', paint: { frame: 'white', metal: 'steel' } },
  (m, p) => chest(m, p, 0.8, 0.78, [{ h: 1.2, n: 1 }, { h: 1.2, n: 1 }, { h: 1, n: 1 }]));
