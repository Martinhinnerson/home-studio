import { piece } from '../../../tools/library/parts.ts';
import { outdoorSeat } from '../../../tools/library/outdoor.ts';

export const { meta, defaults, build } = piece({
  id: 'outdoor-sofa-table', name: 'Outdoor sofa module, table', sv: 'Utesoffa, bordsmodul', category: 'Garden', words: 'garden lounge patio modular low table stool terrace loungebord altan uteplats', type: 'table', plan: 'table', paint: { frame: 'timber' } },
  (m, p) => outdoorSeat(m, p, 'table'));
