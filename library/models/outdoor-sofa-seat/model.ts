import { piece } from '../../../tools/library/parts.ts';
import { outdoorSeat } from '../../../tools/library/outdoor.ts';

export const { meta, defaults, build } = piece({
  id: 'outdoor-sofa-seat', name: 'Outdoor sofa module, seat', sv: 'Utesoffa, sittmodul', category: 'Garden', words: 'garden lounge patio modular terrace loungesoffa altan uteplats modulsoffa', type: 'sofa', plan: 'model', paint: { frame: 'timber', fabric: 'fabric_light' } },
  (m, p) => outdoorSeat(m, p, 'seat'));
