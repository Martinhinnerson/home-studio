import { piece } from '../../../tools/library/parts.ts';
import { washstand } from '../../../tools/library/bath.ts';

export const { meta, defaults, build } = piece({
  id: 'washstand-120', name: 'Washstand, double', sv: 'Kommod, dubbel', category: 'Bathroom', words: 'vanity unit two basins sinks bathroom cabinet tvättställ handfat badrumsskåp dubbelt', type: 'washbasin', plan: 'washstand', paint: { frame: 'oak', soft: 'porcelain', metal: 'steel', soft_metal: 'steel' } },
  (m, p) => washstand(m, p, 1.2, 2));
