import { piece } from '../../../tools/library/parts.ts';
import { chest } from '../../../tools/library/storage.ts';

export const { meta, defaults, build } = piece({
  id: 'chest-tall', name: 'Chest of 6 drawers, tall', sv: 'Byrå med 6 lådor, hög', category: 'Bedroom', words: 'dresser drawers byrå låda sovrum hall', type: 'sideboard', plan: 'chest', paint: { frame: 'white', metal: 'steel' } },
  (m, p) => chest(m, p, 0.8, 1.23, [{ h: 1.25, n: 1 }, { h: 1.25, n: 1 }, { h: 1.25, n: 1 }, { h: 1.25, n: 1 }, { h: 0.9, n: 2 }]));
