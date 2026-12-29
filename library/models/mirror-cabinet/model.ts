import { piece, soft, cabinet } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'mirror-cabinet', name: 'Mirror cabinet', sv: 'Spegelskåp', category: 'Bathroom', words: 'medicine bathroom wall cabinet badrumsskåp spegel väggskåp', type: 'box', plan: 'cabinet', z: 1.2, paint: { frame: 'white', glass: 'steel' } },
  (m, p) => { cabinet(m, { w: 0.6, d: 0.12, h: 0.7, y: -0.015, columns: [{ cells: [{ is: 'open', shelves: 2 }] }], body: p.frame }); for (const s of [-1, 1]) { m.box(s > 0 ? 0.0015 : -0.3, 0.046, s > 0 ? 0.3 : -0.0015, 0.06, 0, 0.7, p.frame); soft(m, s > 0 ? 0.0015 : -0.3, 0.06, 0, s > 0 ? 0.3 : -0.0015, 0.066, 0.7, 0.003, p.glass); } });
