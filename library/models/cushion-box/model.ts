import { piece, soft } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'cushion-box', name: 'Cushion box', sv: 'Dynbox', category: 'Garden', words: 'garden storage chest patio dynlåda förvaring altan', type: 'sideboard', plan: 'chest', paint: { frame: 'grey', metal: 'steel' } },
  (m, p) => { soft(m, -0.62, -0.28, 0.02, 0.62, 0.28, 0.52, 0.008, p.frame); soft(m, -0.65, -0.3, 0.522, 0.65, 0.31, 0.6, 0.018, p.frame); for (let i = 0; i < 4; i++) m.box(-0.6, 0.28, 0.6, 0.29, 0.05 + i * 0.115, 0.15 + i * 0.115, p.frame_dark); for (const x of [-0.55, 0.55]) for (const y of [-0.22, 0.22]) m.box(x - 0.03, y - 0.03, x + 0.03, y + 0.03, 0, 0.021, p.frame); m.box(-0.06, 0.31, 0.06, 0.318, 0.53, 0.56, p.metal); });
