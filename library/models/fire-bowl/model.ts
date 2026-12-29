import { piece, turned, rod, put } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'fire-bowl', name: 'Fire bowl', sv: 'Eldfat', category: 'Garden', words: 'fire pit outdoor campfire eldkorg brasa eldstad trädgård', type: 'box', plan: 'grill_round', paint: { dark: 'black', frame: 'trunk' } },
  (m, p) => { turned(m, 0, 0, [[0.1, 0.12], [0.28, 0.17], [0.38, 0.29], [0.4, 0.3], [0.37, 0.3], [0.26, 0.19], [0.05, 0.145]], p.dark, 26); for (let i = 0; i < 3; i++) { const a = (i * 120 + 90) / 57.2958; rod(m, [Math.cos(a) * 0.2, Math.sin(a) * 0.2, 0.15], [Math.cos(a) * 0.27, Math.sin(a) * 0.27, 0], 0.014, p.dark, 0.014, 6); } for (const [a, z] of [[15, 0.23], [75, 0.27], [135, 0.25]] as const) put(m, 0, 0, z, a, (t) => t.hcyl(0, 0.02, 0, 0.038, 0.46, p.frame, 'x', 8)); });
