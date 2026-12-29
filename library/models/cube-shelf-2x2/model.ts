import { piece } from '../../../tools/library/parts.ts';
import { cubes } from '../../../tools/library/storage.ts';

export const { meta, defaults, build } = piece({
  id: 'cube-shelf-2x2', name: 'Cube shelf, 2 × 2', sv: 'Kubhylla, 2 × 2', category: 'Storage', words: 'bookcase cube shelving unit low kuber hylla bokhylla låg', type: 'bookcase', plan: 'bookcase', paint: { frame: 'white' } },
  (m, p) => cubes(m, p, 2, 2));
