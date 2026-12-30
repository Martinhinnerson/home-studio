import { piece, turned, tube } from '../../../tools/library/parts.ts';

// a wide bowl with apples, oranges and a bunch of bananas
export const { meta, defaults, build } = piece({
  id: 'fruit-bowl', name: 'Fruit bowl', sv: 'Fruktskål', category: 'Kitchen', words: 'fruit bowl apples oranges bananas table fruktskål frukt äpplen apelsiner', type: 'box', plan: 'model', z: 0.74,
  paint: { soft: '#e9e4da', fabric: '#b8473b', frame: '#e3923b', plant: '#e6c84f' } },
  (m, p) => {
    turned(m, 0, 0, [[0.05, 0], [0.06, 0.01], [0.14, 0.06], [0.15, 0.075], [0.143, 0.075], [0.13, 0.064], [0.05, 0.018], [0.001, 0.018]], p.soft, 22, 1, 1, [true, false]);
    for (const [x, y, z, r, k] of [[-0.05, -0.04, 0.06, 0.042, 0], [0.04, -0.05, 0.06, 0.04, 1], [0.0, 0.05, 0.06, 0.045, 1], [-0.02, 0.0, 0.11, 0.04, 0]] as const) m.ball(x, y, z, r, k ? p.frame : p.fabric, 0.95, 7, 10);
    for (let i = 0; i < 3; i++) tube(m, [[0.06, -0.03 + i * 0.03, 0.12], [0.11, -0.02 + i * 0.03, 0.1], [0.15, 0.0 + i * 0.03, 0.12]], [0.014, 0.017, 0.012], p.plant, 7);
  });
