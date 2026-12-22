// bun tools/library/import-glb.ts <folder of .glb files>: brings the owner's reusable models into library/models/<id>/
// (model.glb + model.json, no generator: they were modelled in Blender). Re-runnable. The folder is an argument, so no
// path of anyone's machine is kept here. What it does to each file: reads it, joins its objects into one, gives every
// material an English name and a role, calls a lamp's glow material plain "Glow" (the item's `lamp: light.x` names it
// when placed), and writes a glb that stands on z 0 with its own materials kept (`keep_materials` in model.json).
// Left out on purpose (house-specific building geometry, or needs a feature the library has not got): see docs/library-house-models.md.
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readGlb } from '../../src/io/glb-read.ts';
import { Mesh } from '../../src/geom/mesh.ts';
import type { Material } from '../../src/geom/materials.ts';
import { MODELS, glbOf, sizeOf, buildAll } from './build.ts';

/** Swedish material name -> [English name, role]. Roles paint the model when an item sets `keep_materials: false`. */
const MAT: Record<string, [string, string]> = {
  'Avfuktare': ['Casing', 'soft'], 'Lampskärm': ['Dark trim', 'dark'], 'Vit': ['White', 'soft'], 'Elcentral': ['Panel', 'soft_metal'],
  'Diskmaskin': ['Front, dark', 'frame_dark'], 'Vattenkokare': ['Kettle body', 'soft'], 'Svart': ['Black', 'dark'],
  'Köksluckor mörka': ['Cabinet fronts, dark', 'frame_dark'], 'Köksluckor': ['Cabinet fronts', 'soft'], 'Ek': ['Oak', 'frame'], 'Stål': ['Steel', 'metal'],
  'Zaptec': ['Charger body', 'dark'], 'Gräsklippare': ['Mower body', 'soft'], 'Klippare lampa': ['Mower light', 'lamp'], 'Däck': ['Tyre', 'dark'],
  'Laddstation': ['Dock body', 'soft'], 'Sockel': ['Dock base', 'dark'], 'Skärm TV': ['Screen', 'dark'],
  'Ventil': ['Valve', 'metal'], 'Mässing': ['Brass', 'metal'], 'Slang': ['Hose', 'plant'],
  'Skivetikett': ['Label', 'frame'], 'Skivglans': ['Disc', 'dark'], 'Gummimatta': ['Rubber mat', 'dark'],
  'Piano': ['Piano black', 'dark'], 'Ek ljus': ['Oak, light', 'frame'], 'Fåtölj tyg': ['Upholstery', 'fabric'], 'Ram svart': ['Frame, black', 'dark'],
  'Glas': ['Glass', 'glass'], 'Kruka': ['Pot', 'frame'], 'Växt': ['Plant', 'plant'], 'Barnrum accent': ['Accent', 'fabric'],
  'Verktygstavla': ['Pegboard', 'frame'], 'Krok': ['Hook', 'dark'], 'Julgransfot': ['Tree stand', 'fabric'], 'Granstam': ['Trunk', 'frame'],
  'Granbarr': ['Needles', 'plant'], 'Stjärna guld': ['Star', 'metal'], 'Soptunna': ['Bin body', 'dark'], 'Soptunna lock': ['Bin lid', 'dark'],
  'Pallkrage': ['Pallet collar', 'frame'], 'Jord': ['Soil', 'frame_dark'], 'Löv ljus': ['Leaves, light', 'plant'], 'Löv': ['Leaves', 'plant'],
  'Buske mörk': ['Shrub, dark', 'plant'], 'Blomma 0': ['Flower, violet', 'fabric'], 'Blomma 1': ['Flower, yellow', 'fabric'], 'Blomma 2': ['Flower, pink', 'fabric'],
  'Blomma 3': ['Flower, white', 'fabric'], 'Blomma 4': ['Flower, red', 'fabric'], 'Rhododendron': ['Rhododendron leaves', 'plant'], 'Rhododendron blom': ['Rhododendron flower', 'fabric'],
  'Dörrmatta': ['Door mat', 'dark'],
  'Kantsten': ['Stone rim', 'soft_metal'], 'Damm vatten': ['Water', 'glass'],
  'Plåt svart': ['Sheet metal, black', 'dark'], 'Ljusstake': ['Candlestick', 'dark'],
  'Bil': ['Paint', 'dark'], 'Bilruta': ['Window', 'glass'], 'Bil list': ['Trim', 'dark'], 'Strålkastare': ['Headlight', 'lamp'], 'Baklykta': ['Tail light', 'lamp'], 'Fälg': ['Rim', 'metal'],
};

interface Spec { id: string; src: string; name: string; category: string; note?: string; glow?: boolean }
const S = (id: string, src: string, name: string, category: string, extra: Partial<Spec> = {}): Spec => ({ id, src, name, category, ...extra });
export const SPECS: Spec[] = [
  S('dehumidifier', 'avfuktare', 'Dehumidifier, portable', 'Appliances'),
  S('heat-pump-ground', 'bergvarmepump', 'Ground-source heat pump, indoor unit', 'Appliances'),
  S('electrical-panel', 'elcentral', 'Electrical panel, wall-mounted', 'Appliances'),
  S('dishwasher-front', 'diskmaskin', 'Dishwasher, built-in (front panel)', 'Appliances'),
  S('kettle', 'vattenkokare', 'Electric kettle', 'Appliances'),
  S('cooker-hood', 'koksflakt', 'Cooker hood', 'Appliances'),
  S('oven-cabinet', 'ugnsskap', 'Tall cabinet with built-in oven', 'Appliances'),
  S('tv-wall', 'tv', 'TV, flat, wall-mounted', 'Appliances'),
  S('ev-charger', 'laddbox', 'EV charger, wall box', 'Appliances'),
  S('robot-mower', 'grasklippare', 'Robot lawn mower', 'Garden'),
  S('robot-mower-dock', 'laddstation-grasklippare', 'Robot lawn mower, charging dock', 'Garden'),
  S('utility-sink', 'tvattho', 'Utility sink with cabinet', 'Bathroom'),
  S('garden-tap', 'vattenkran', 'Garden tap with hose', 'Garden'),
  S('record-disc', 'skivtallrik', 'Vinyl record', 'Decor'),
  S('home-gym', 'gym', 'Home gym corner, rubber mat and rack', 'Living'),
  S('piano-upright', 'piano', 'Piano, upright', 'Living'),
  S('armchair-oak', 'fatolj', 'Armchair, oak and upholstery', 'Living'),
  S('dresser-oak', 'byra', 'Dresser, six drawers', 'Bedroom'),
  S('shelf-tall-black', 'hylla', 'Shelf, tall, black frame', 'Storage'),
  S('display-cabinet', 'vitrinskap', 'Display cabinet, glass, with plant', 'Storage'),
  S('desk-long', 'skrivbord', 'Desk, long', 'Office'),
  S('bed-child', 'spjalsang', 'Child bed, slatted', 'Bedroom'),
  S('mattress', 'madrass-junis-rum', 'Mattress, single', 'Bedroom'),
  S('utility-counter', 'stadrum-bank', 'Utility counter with doors', 'Storage'),
  S('workbench', 'verkstad', 'Workbench with pegboard', 'Storage'),
  S('entry-storage', 'entre-forvaring', 'Built-in bench with storage, entrance', 'Storage'),
  S('hat-shelf', 'entre-hatthylla', 'Hat shelf with hooks', 'Storage'),
  S('bin-wheelie', 'karl-1', 'Waste bin, wheeled', 'Garden'),
  S('planter-pallet-small', 'pallkrage-3', 'Pallet-collar planter, small', 'Garden'),
  S('planter-pallet-medium', 'pallkrage-1', 'Pallet-collar planter, medium', 'Garden'),
  S('planter-pallet-large', 'pallkrage-2', 'Pallet-collar planter, large', 'Garden'),
  S('flower-bed', 'rabatt-1', 'Flower bed, shrubs and flowers', 'Garden'),
  S('garden-pond', 'damm', 'Garden pond with stone rim and plants', 'Garden'),
  S('car-electric', 'ev6', 'Car, electric hatchback', 'Garden'),
  S('christmas-tree', 'julgran', 'Christmas tree with lights', 'Decor', { glow: true }),
  S('lamp-ceiling-round', 'lampa-taklampa-entre', 'Ceiling lamp, round, flush', 'Lamps', { glow: true }),
  S('lamp-window-dome', 'lampa-fonsterlampa', 'Window lamp, dome', 'Lamps', { glow: true }),
  S('lamp-globe', 'lampa-jordglob', 'Globe lamp', 'Lamps', { glow: true }),
  S('lamp-star', 'lampa-julstjarna', 'Paper star lamp', 'Lamps', { glow: true }),
  S('lamp-candlestick', 'lampa-ljusstake', 'Candlestick lamp', 'Lamps', { glow: true }),
  S('lamp-pendant-dining', 'lampa-matbord', 'Pendant lamp, brass', 'Lamps', { glow: true }),
  S('lamp-mushroom', 'lampa-svampen', 'Mushroom lamp', 'Lamps', { glow: true }),
  S('lamp-wall-small', 'lampa-vagglampa', 'Wall lamp, small', 'Lamps', { glow: true }),
  S('lamp-counter-strip', 'lampa-bankbelysning', 'Under-cabinet light, strip', 'Lamps', { glow: true }),
  S('lamp-tube', 'lampa-banklampa', 'Under-cabinet light, tube', 'Lamps', { glow: true }),
  S('lamp-spot-rail', 'lampa-vardagsrum-spottar', 'Spot rail, ceiling', 'Lamps', { glow: true }),
  S('lamp-garden-spot', 'lampa-spot-dammen', 'Garden spot light', 'Lamps', { glow: true }),
];

export async function importOne(dir: string, s: Spec): Promise<void> {
  const m = await readGlb(new Uint8Array(await readFile(join(dir, s.src + '.glb'))), { name: s.src });
  const mesh = new Mesh();
  const roles: Record<string, string> = {}, materials: Record<string, unknown> = {};
  const rename = (mat: Material): Material => {
    let en: string, role: string;
    if (/^Gl[öo]d /.test(mat.name)) { en = 'Glow'; role = 'lamp'; }
    else {
      const t = MAT[mat.name];
      if (!t) throw new Error(`${s.src}: no English name for material "${mat.name}"`);
      [en, role] = t;
    }
    roles[en] = role;
    materials[en] = { color: mat.color, rough: mat.rough, ...(mat.metal ? { metal: mat.metal } : {}), ...(mat.alpha !== 1 ? { alpha: mat.alpha } : {}), role,
      ...(en === 'Glow' ? { note: 'a lamp\'s glowing part; an item with a `lamp:` link makes it that light\'s glow' } : {}) };
    return { ...mat, key: 'lib:' + s.id + ':' + en, name: en, extras: {} };
  };
  for (const n of m.nodes) mesh.add(n.mesh, [0, 0, 0], 0, [1, 1, 1], rename);
  const b = mesh.bounds()!;
  // stand on z 0, centred on x and y (the box the item stretches it to is centred, so nothing moves in a house)
  const moved = new Mesh();
  moved.add(mesh, [-(b.min[0] + b.max[0]) / 2, -(b.min[1] + b.max[1]) / 2, -b.min[2]]);
  const size = sizeOf(moved);
  const out = join(MODELS, s.id);
  await mkdir(out, { recursive: true });
  await Bun.write(join(out, 'model.glb'), glbOf(moved, s.id));
  const info = {
    id: s.id, name: s.name, category: s.category, size, facing: 'n', roles, default_materials: {}, materials, keep_materials: true,
    copy_of: '', measured: true, source: 'modelled by the owner in Blender (a script) for their own house; measured from the model',
    variants: {}, licence: 'CC0-1.0', author: 'home-studio', generator: 'import-glb.ts (tools/library)', imported: true, triangles: moved.triangles(),
  };
  await writeFile(join(out, 'model.json'), JSON.stringify(info, null, 2) + '\n');
}

if (import.meta.main) {
  const dir = process.argv[2];
  if (!dir) { console.error('usage: bun tools/library/import-glb.ts <folder of the owner\'s .glb files>'); process.exit(2); }
  for (const s of SPECS) { await importOne(dir, s); console.log('imported lib:' + s.id); }
  await buildAll([]);
}
