import { piece } from '../../../tools/library/parts.ts';
import { outdoorSeat } from '../../../tools/library/outdoor.ts';

export const { meta, defaults, build } = piece({
  id: 'outdoor-sofa-corner', name: 'Outdoor sofa module, corner', sv: 'Utesoffa, hörnmodul', category: 'Garden', words: 'garden lounge patio modular terrace loungesoffa altan uteplats modulsoffa', type: 'sofa', plan: 'model', mirror: 'diagonal', paint: { frame: 'timber', fabric: 'fabric_light' } },
  (m, p) => outdoorSeat(m, p, 'corner'));
