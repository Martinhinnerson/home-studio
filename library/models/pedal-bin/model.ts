import { piece, turned } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'pedal-bin', name: 'Pedal bin', sv: 'Pedalhink', category: 'Kitchen', words: 'waste rubbish trash kitchen bin sophink papperskorg soptunna', type: 'box', plan: 'round', paint: { metal: 'steel', dark: 'black' } },
  (m, p) => { turned(m, 0, 0, [[0.145, 0], [0.147, 0.005], [0.147, 0.03]], p.dark, 22); m.cyl(0, 0, 0.143, 0.03, 0.57, p.metal, 22); turned(m, 0, 0, [[0.149, 0.572], [0.149, 0.6], [0.13, 0.63], [0.06, 0.645]], p.dark, 22); m.box(-0.04, 0.13, 0.04, 0.19, 0.012, 0.024, p.dark); });
