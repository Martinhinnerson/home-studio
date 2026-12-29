import { piece } from '../../../tools/library/parts.ts';
import { chest } from '../../../tools/library/storage.ts';

export const { meta, defaults, build } = piece({
  id: 'chest-8', name: 'Chest of 8 drawers', sv: 'Byrå med 8 lådor', category: 'Bedroom', words: 'dresser drawers wide byrå låda sovrum bred', type: 'sideboard', plan: 'chest', paint: { frame: 'white', metal: 'steel' } },
  (m, p) => chest(m, p, 1.6, 1, [{ h: 1.2, n: 2 }, { h: 1.2, n: 2 }, { h: 1.2, n: 2 }, { h: 1, n: 2 }]));
