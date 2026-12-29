import { piece, turned, rod, tilted, tube } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'umbrella-stand', name: 'Umbrella stand', sv: 'Paraplyställ', category: 'Hall', words: 'umbrella holder hallway paraply hall', type: 'box', plan: 'round', paint: { metal: 'black', fabric: 'fabric', frame: 'walnut' } },
  (m, p) => { turned(m, 0, 0, [[0.11, 0], [0.115, 0.005], [0.115, 0.5], [0.107, 0.5], [0.105, 0.03]], p.metal, 18); for (const [x, y, a] of [[-0.04, 0.02, 8], [0.045, -0.02, -7]] as const) tilted(m, a, x, 0.03, (t) => { turned(t, x, y, [[0.006, 0.03], [0.02, 0.12], [0.032, 0.6], [0.01, 0.68]], p.fabric, 8); rod(t, [x, y, 0.67], [x, y, 0.78], 0.008, p.frame, 0.008, 6); tube(t, [[x, y, 0.77], [x, y + 0.01, 0.82], [x, y + 0.035, 0.84], [x, y + 0.06, 0.82], [x, y + 0.062, 0.79]], 0.01, p.frame, 6); }); });
