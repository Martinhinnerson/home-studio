import { piece } from '../../../tools/library/parts.ts';
import { wardrobe } from '../../../tools/library/storage.ts';

export const { meta, defaults, build } = piece({
  id: 'wardrobe-100', name: 'Wardrobe, framed doors', sv: 'Garderob med ramdörrar', category: 'Bedroom', words: 'closet cupboard clothes two doors 100 skåp kläder två dörrar', type: 'wardrobe', plan: 'wardrobe', paint: { frame: 'white', metal: 'steel' } },
  (m, p) => wardrobe(m, p, 1, 2, true));
