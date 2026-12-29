import { piece } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'mirror-round', name: 'Mirror, round', sv: 'Spegel, rund', category: 'Hall', words: 'wall mirror hallway bathroom väggspegel spegel badrum', type: 'box', plan: 'mirror', z: 1.2, paint: { metal: 'brass', glass: 'steel' } },
  (m, p) => { m.hcyl(0, 0, 0.35, 0.35, 0.02, p.metal, 'y', 36); m.hcyl(0, 0.012, 0.35, 0.335, 0.008, p.glass, 'y', 36); });
