import { piece } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'firewood-rack', name: 'Firewood rack', sv: 'Vedställ', category: 'Garden', words: 'log store wood pile ved vedförvaring', type: 'box', plan: 'shelves', paint: { metal: 'black', frame: 'oak' } },
  (m, p) => { for (const x of [-0.6, 0.6]) { for (const y of [-0.15, 0.15]) m.box(x - 0.012, y - 0.012, x + 0.012, y + 0.012, 0, 1.1, p.metal); for (const z of [0.09, 1.076]) m.box(x - 0.012, -0.138, x + 0.012, 0.138, z, z + 0.024, p.metal); } for (const y of [-0.12, 0.12]) m.box(-0.588, y - 0.012, 0.588, y + 0.012, 0.09, 0.114, p.metal);
    let k = 0; for (let j = 0; j < 6; j++) for (let i = 0; i < 7 - (j % 2); i++) { k++; const r = 0.077 + ((k * 7) % 5) * 0.0014; m.hcyl(-0.495 + i * 0.165 + (j % 2) * 0.0825, ((k * 3) % 5) * 0.006 - 0.012, 0.19 + j * 0.142, r, 0.32, k % 3 ? p.frame : p.frame_dark, 'y', 7); } });
