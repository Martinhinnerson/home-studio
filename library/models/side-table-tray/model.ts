import { piece, turned } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'side-table-tray', name: 'Side table with tray top', sv: 'Brickbord, runt', category: 'Living', words: 'round end table metal tray sidobord avlastningsbord bricka', type: 'round_table', plan: 'round_table', paint: { metal: 'black' } },
  (m, p) => { turned(m, 0, 0, [[0.215, 0.5], [0.225, 0.505], [0.225, 0.545], [0.217, 0.545], [0.217, 0.512], [0.05, 0.51]], p.metal, 28); m.cyl(0, 0, 0.013, 0.012, 0.502, p.metal, 10); turned(m, 0, 0, [[0.16, 0], [0.165, 0.005], [0.16, 0.012], [0.02, 0.018]], p.metal, 28); });
