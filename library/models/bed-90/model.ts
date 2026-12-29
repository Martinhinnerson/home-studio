import { piece } from '../../../tools/library/parts.ts';
import { bedding, bedFrame } from '../../../tools/library/seats.ts';

export const { meta, defaults, build } = piece({
  id: 'bed-90', name: 'Bed, 90 cm', sv: 'Säng, 90 cm', category: 'Bedroom', words: 'single bed wooden enkelsäng träsäng 90', type: 'bed', plan: 'bed', paint: { frame: 'oak', soft: 'bedding', fabric: 'fabric_light' } },
  (m, p) => { bedFrame(m, p, 0.9, 2, 0.8, 0.42); bedding(m, p, -0.445, -0.995, 0.445, 0.985, 0.25); });
