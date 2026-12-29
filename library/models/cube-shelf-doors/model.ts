import { piece } from '../../../tools/library/parts.ts';
import { cubes } from '../../../tools/library/storage.ts';

export const { meta, defaults, build } = piece({
  id: 'cube-shelf-doors', name: 'Cube shelf with doors, drawers and baskets', sv: 'Kubhylla med luckor, lådor och korgar', category: 'Storage', words: 'bookcase cube shelving inserts 2 × 4 kuber hylla inredning korg låda lucka', type: 'bookcase', plan: 'bookcase', paint: { frame: 'oak', fabric: 'fabric_warm', metal: 'steel' } },
  (m, p) => cubes(m, p, 2, 4, ['open', 'door', 'basket', 'open', 'open', 'drawers', 'door', 'basket']));
