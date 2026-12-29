import { piece } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'wine-rack', name: 'Wine rack', sv: 'Vinställ', category: 'Kitchen', words: 'bottles storage vin flaskor flaskställ hylla', type: 'box', plan: 'shelves', paint: { frame: 'oak', dark: 'shrub_dark' } },
  (m, p) => { for (const x of [-0.29, 0.29]) for (const y of [-0.11, 0.11]) m.box(x - 0.014, y - 0.014, x + 0.014, y + 0.014, 0, 0.84, p.frame); for (let j = 0; j < 5; j++) { const z = 0.1 + j * 0.16; for (const y of [-0.11, 0.11]) m.box(-0.276, y - 0.01, 0.276, y + 0.01, z, z + 0.026, p.frame); for (const [i, on] of [[0, j !== 3], [1, j < 4], [2, j !== 1], [3, j % 2 === 0]] as const) if (on) { const x = -0.2 + i * 0.133; m.hcyl(x, -0.03, z + 0.063, 0.037, 0.2, p.dark, 'y', 10); m.hcyl(x, 0.11, z + 0.063, 0.014, 0.08, p.dark, 'y', 8); } } for (const x of [-0.29, 0.29]) m.box(x - 0.009, -0.096, x + 0.009, 0.096, 0.78, 0.806, p.frame); });
