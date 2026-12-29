import { piece } from '../../../tools/library/parts.ts';
import { wardrobe } from '../../../tools/library/storage.ts';

export const { meta, defaults, build } = piece({
  id: 'wardrobe-75', name: 'Wardrobe, 75 cm', sv: 'Garderob, 75 cm', category: 'Bedroom', words: 'closet cupboard clothes two doors skåp kläder två dörrar', type: 'wardrobe', plan: 'wardrobe', paint: { frame: 'white', metal: 'steel' } },
  (m, p) => wardrobe(m, p, 0.75, 2));
