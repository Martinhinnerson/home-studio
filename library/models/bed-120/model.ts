import { piece } from '../../../tools/library/parts.ts';
import { bedding, bedFrame } from '../../../tools/library/seats.ts';

export const { meta, defaults, build } = piece({
  id: 'bed-120', name: 'Bed, 120 cm', sv: 'Säng, 120 cm', category: 'Bedroom', words: 'small double teenager bed ungdomssäng 120', type: 'bed', plan: 'bed', paint: { frame: 'white', soft: 'bedding', fabric: 'fabric' } },
  (m, p) => { bedFrame(m, p, 1.2, 2, 0.85, 0); bedding(m, p, -0.595, -0.995, 0.595, 0.985, 0.25); });
