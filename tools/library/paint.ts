// Which materials of a model each part key paints, for the models that keep their own colours (#995): `paint` in model.json,
// the main part first. library/paint-parts.json (paint-parts.ts) lists them for every model. An item with `keep_materials: painted` shows the keys it writes on those materials only.
// Without a line in PARTS a key paints every material of its role. Glass and what glows are never offered.

/** The keys that paint a part (the same as the roles of a model's materials). */
const KEYS = ['frame', 'fabric', 'soft', 'metal', 'soft_metal', 'dark', 'plant'];

/** Models whose roles are not enough: things of one role that are not one part (a car's body and its tyres), soil, screens
 *  and piano keys that stay as they are, or another main part than the first material. */
const PARTS: Record<string, Record<string, string[]>> = {
  'armchair-oak': { fabric: ['Upholstery'], frame: ['Oak, light'] },
  'bin-wheelie': { dark: ['Bin body', 'Bin lid'] },
  'car-electric': { dark: ['Paint'], metal: ['Rim'] },
  'christmas-tree': { plant: ['Needles'], fabric: ['Tree stand'], frame: ['Trunk'], metal: ['Star'] },
  'entry-storage': { soft: ['White'], frame: ['Oak'], fabric: ['Door mat'], dark: ['Hook'] },
  'ev-charger': { dark: ['Charger body'] },
  'flower-bed': { fabric: ['Flower, violet', 'Flower, yellow', 'Flower, pink', 'Flower, white', 'Flower, red', 'Rhododendron flower'],
    plant: ['Leaves, light', 'Shrub, dark', 'Rhododendron leaves'] },
  'garden-tap': { dark: ['Hose'], soft_metal: ['Valve'], metal: ['Brass'] },
  'home-gym': { dark: ['Black'], fabric: ['Rubber mat'], metal: ['Steel'] },
  'piano-upright': { dark: ['Piano black'] },
  'planter-pallet-large': { frame: ['Pallet collar'], plant: ['Leaves, light', 'Shrub, dark'] },
  'planter-pallet-medium': { frame: ['Pallet collar'], plant: ['Leaves, light', 'Shrub, dark'] },
  'planter-pallet-small': { frame: ['Pallet collar'], plant: ['Leaves, light'] },
  'record-disc': { dark: ['Black'] },
  'robot-mower': { soft: ['Mower body'], dark: ['Black'] },
  'robot-mower-dock': { soft: ['Dock body'], dark: ['Dock base'] },
  'sill-pots-lamp': { soft: ['soft'], plant: ['plant'], frame: ['frame'], metal: ['metal'] },
  'tv-wall': { dark: ['Black'] },
};

/** What each part key paints on a model, the main part first; {} when nothing on it has a colour of its own (a lamp that is
 *  all glow). `main` is the model's own word for it; else its wood, else its first part. */
export function paintParts(id: string, roles: Record<string, string>, main?: string): Record<string, string[]> {
  if (PARTS[id]) return PARTS[id];
  const found: Record<string, string[]> = {};
  for (const [name, role] of Object.entries(roles)) {
    const key = role.replace(/_dark$/, '');
    if (KEYS.includes(key)) (found[key] ??= []).push(name);
  }
  const first = main && found[main] ? main : null;
  return first ? { [first]: found[first]!, ...found } : found;
}
