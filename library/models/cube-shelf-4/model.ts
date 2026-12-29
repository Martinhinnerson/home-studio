import { piece } from '../../../tools/library/parts.ts';
import { cubes } from '../../../tools/library/storage.ts';

export const { meta, defaults, build } = piece({
  id: 'cube-shelf-4', name: 'Cube shelf, 1 × 4', sv: 'Kubhylla, 1 × 4', category: 'Storage', words: 'bookcase cube shelving unit narrow kuber hylla bokhylla smal', type: 'bookcase', plan: 'bookcase', paint: { frame: 'white' } },
  (m, p) => cubes(m, p, 1, 4));
