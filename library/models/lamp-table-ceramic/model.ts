import { piece, turned } from '../../../tools/library/parts.ts';

// a table lamp with a round ceramic foot and a straight drum shade of linen
export const { meta, defaults, build } = piece({
  id: 'lamp-table-ceramic', name: 'Table lamp, ceramic foot', sv: 'Bordslampa med keramikfot', category: 'Lamps', words: 'table lamp ceramic drum shade sideboard bedside bordslampa keramik lampskärm', type: 'box', plan: 'lamp', lamp: true, z: 0.75,
  paint: { soft: '#c9b9a0', metal: 'brass', lamp: '#fff3dc' }, light: [[0, 0, 0.42]] },
  (m, p) => {
    turned(m, 0, 0, [[0.06, 0], [0.09, 0.03], [0.11, 0.12], [0.1, 0.2], [0.06, 0.26], [0.025, 0.28], [0.02, 0.3]], p.soft, 20);
    m.cyl(0, 0, 0.006, 0.3, 0.37, p.metal, 8);
    turned(m, 0, 0, [[0.17, 0.34], [0.17, 0.56], [0.164, 0.56], [0.164, 0.34]], p.lamp, 28, 1, 1, [false, false]);
    turned(m, 0, 0, [[0.165, 0.5], [0.165, 0.503]], p.lamp, 28);
  });
