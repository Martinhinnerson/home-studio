import { piece } from '../../../tools/library/parts.ts';
import { chest } from '../../../tools/library/storage.ts';

export const { meta, defaults, build } = piece({
  id: 'chest-6', name: 'Chest of 6 drawers, wide', sv: 'Byrå med 6 lådor, bred', category: 'Bedroom', words: 'dresser drawers low byrå låda sovrum låg', type: 'sideboard', plan: 'chest', paint: { frame: 'oak', metal: 'steel' } },
  (m, p) => chest(m, p, 1.6, 0.78, [{ h: 1.2, n: 2 }, { h: 1.2, n: 2 }, { h: 1, n: 2 }]));
