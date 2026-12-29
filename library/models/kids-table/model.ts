import { piece, soft, posts, put } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'kids-table', name: "Children's table with two chairs", sv: 'Barnbord med två stolar', category: 'Children', words: 'kids play set small lekbord barnrum litet bord stol', type: 'table', plan: 'table_two', paint: { frame: 'white', fabric: 'plant_light' } },
  (m, p) => {
    soft(m, -0.3, -0.24, 0.45, 0.3, 0.24, 0.48, 0.008, p.fabric); posts(m, 0.26, 0.2, 0, 0.45, 0.04, p.frame);
    for (const s of [-1, 1]) put(m, s * 0.5, 0, 0, s > 0 ? 90 : -90, (t) => { soft(t, -0.14, -0.14, 0.25, 0.14, 0.14, 0.275, 0.006, p.fabric); posts(t, 0.12, 0.12, 0, 0.25, 0.028, p.frame); for (const x of [-0.12, 0.12]) t.box(x - 0.012, -0.138, x + 0.012, -0.114, 0.275, 0.53, p.frame); soft(t, -0.14, -0.14, 0.42, 0.14, -0.112, 0.54, 0.008, p.fabric); });
  });
