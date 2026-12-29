import { piece } from '../../../tools/library/parts.ts';
import { wardrobe } from '../../../tools/library/storage.ts';

export const { meta, defaults, build } = piece({
  id: 'wardrobe-50', name: 'Wardrobe, one door', sv: 'Garderob, en dörr', category: 'Bedroom', words: 'closet cupboard clothes 50 skåp kläder garderobsskåp', type: 'wardrobe', plan: 'wardrobe', paint: { frame: 'white', metal: 'steel' } },
  (m, p) => wardrobe(m, p, 0.5, 1));
