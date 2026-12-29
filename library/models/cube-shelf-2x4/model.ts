import { piece } from '../../../tools/library/parts.ts';
import { cubes } from '../../../tools/library/storage.ts';

export const { meta, defaults, build } = piece({
  id: 'cube-shelf-2x4', name: 'Cube shelf, 2 × 4', sv: 'Kubhylla, 2 × 4', category: 'Storage', words: 'bookcase cube shelving unit room divider kuber hylla bokhylla', type: 'bookcase', plan: 'bookcase', paint: { frame: 'white' } },
  (m, p) => cubes(m, p, 2, 4));
