// The catalogue's material kinds (#256), apart so the ops and the catalogue share them without a cycle.
export const MATERIAL_KINDS = ['paint', 'tile', 'wood', 'laminate', 'stone', 'brick', 'concrete', 'plaster', 'metal', 'glass',
  'fabric', 'carpet', 'roofing', 'cladding', 'ground', 'plant', 'colour', 'other'] as const;
export type MaterialKind = (typeof MATERIAL_KINDS)[number];
