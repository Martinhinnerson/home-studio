import { piece } from '../../../tools/library/parts.ts';
import { cubes } from '../../../tools/library/storage.ts';

export const { meta, defaults, build } = piece({
  id: 'cube-shelf-4x4', name: 'Cube shelf, 4 × 4', sv: 'Kubhylla, 4 × 4', category: 'Storage', words: 'bookcase cube shelving unit room divider kuber hylla bokhylla rumsavdelare', type: 'bookcase', plan: 'bookcase', paint: { frame: 'white' } },
  (m, p) => cubes(m, p, 4, 4));
