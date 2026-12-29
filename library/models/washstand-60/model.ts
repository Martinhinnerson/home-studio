import { piece } from '../../../tools/library/parts.ts';
import { washstand } from '../../../tools/library/bath.ts';

export const { meta, defaults, build } = piece({
  id: 'washstand-60', name: 'Washstand, two drawers', sv: 'Kommod, två lådor', category: 'Bathroom', words: 'vanity unit basin sink bathroom cabinet tvättställ handfat badrumsskåp', type: 'washbasin', plan: 'washbasin', paint: { frame: 'white', soft: 'porcelain', metal: 'steel', soft_metal: 'steel' } },
  (m, p) => washstand(m, p, 0.6, 1));
