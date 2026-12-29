// The fixed lists of what a shared view may say about the model (#631): model.ts copies by them when a view is made,
// link.ts when one is read from somewhere else (#645).
import { COVERING_TYPES } from '../geom/coverings.ts';
import { COVER, LIBRARY } from '../geom/materials.ts';

/** The builder's own names (the viewer goes by some of them); anything else becomes "Part". */
export const NODE_NAMES = ['Walls outside', 'Walls', 'Wall upper outside', 'Wall upper', 'Window frames upper', 'Window glass upper',
  'Window frames', 'Window glass', 'Ceiling low', 'Ceiling', 'Floor', 'Room', 'Stairs', 'Door', 'Lamp', 'Base slab', 'Foundation', 'Earth', 'Roof',
  'Corner boards upper', 'Corner boards'];
export const MATERIAL_NAMES = new Set([...Object.values(LIBRARY).map((e) => e[0]), 'Leaves', 'Leaves light', 'Hedge', 'Conifer', 'Slabs', 'Stone',
  'Trunk', 'Birch bark', 'Lawn', 'Water', 'Asphalt', 'Concrete', 'Steps', 'Concrete steps']);
export const ROLES = new Set(['walls', 'wall_upper', 'facade', 'window', 'door', 'trim', 'floor', 'stairs', 'ground', 'ground_item', 'deck',
  'furniture', 'lamp', 'electrical', 'ceiling', 'ceiling_low', 'roof', 'foundation', 'retaining', 'base_slab', 'balcony']);
export const MOVING = new Set(['door', 'slide', 'lift']);
export const COVERS = new Set<string>(COVERING_TYPES);
export const COVER_PARTS = new Set(['panel', 'bar', 'slat', 'left', 'right']);
export const COVER_KINDS = new Set(Object.values(COVER).concat(['grass', 'leaf', 'roof', 'paved']));
/** Extras that are numbers (or yes/no) and say only how the model looks and moves. */
export const NUMBERS = ['upper', 'shell', 'well', 'void', 'block', 'ceiling', 'stretch', 'stair_cut', 'swing', 'slide', 'lift', 'cover_h', 'cover_top', 'cover_n', 'cover_i', 'floor_z'];
