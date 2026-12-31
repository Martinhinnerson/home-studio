// `home-studio import <kitchen.bmproj> --into <house>` (#1025): a kitchen planner project's cabinets, fitted to one floor
// of a house, as edit ops on stdout (pipe them to `edit --write`); what was fitted and left out goes to stderr.
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { HouseDocument } from '../core/document.ts';
import { markedElements } from '../core/certainty.ts';
import { fitKitchen, kitchenOps, place, PlannerError, readPlannerProject } from '../io/kitchen-planner.ts';

const HELP = `usage:
  home-studio import <kitchen.bmproj> --into <house.yaml | Name.hstudio> [--floor ID] [--near X,Y] [--replace] [--prefix P]
      [--material M] [--worktop M] [--handle H] [--front flat|framed]
Reads a kitchen planner project (the planner's own JSON file, .bmproj) and prints the edit ops that put its cabinets into
the house: each base, wall and tall cabinet as a kitchen_unit with its size, the sink, the hob (and its own extractor),
the dishwasher, drawers, blind corners, fridge and oven cabinets (and a microwave), cover panels, fillers, and the worktop
over dead corners; the worktop's boards (overhangs and all) and the plinth and riser runs as drawn; no handles on fronts
with push openers; and a material for each colour of the fronts, worktop and plinth the file gives (--material, --worktop
and --handle are for what it does not say). The kitchen is turned and moved so that
the most cabinet backs stand against the floor's walls; --near X,Y keeps its middle within 2.5 m of that point.
--replace also deletes the floor's kitchen_units where the new kitchen stands. Apply the ops with
  home-studio edit <house> --write --expect <revision> < ops.json`;

export async function runKitchenImport(argv: string[]): Promise<number> {
  const val = (k: string) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
  if (argv.includes('--help') || argv.includes('-h')) { console.log(HELP); return 0; }
  const into = val('--into'), plan = argv.find((a, i) => !a.startsWith('-') && !argv[i - 1]?.startsWith('--'));
  if (!into || !plan) { console.error(HELP); return 1; }
  const floorId = val('--floor') ?? 'main', near = val('--near')?.split(',').map(Number) as [number, number] | undefined;
  if (near && (near.length !== 2 || near.some((n) => !Number.isFinite(n)))) { console.error('import: --near needs X,Y'); return 1; }
  try {
    const kitchen = readPlannerProject(await readFile(plan, 'utf8'));
    const file = (await stat(into)).isDirectory() ? join(into, 'house.yaml') : into;
    const doc = HouseDocument.parse(await readFile(file, 'utf8')), house = doc.house();
    const held = new Set(markedElements(doc.raw()).filter((e) => e.kind === 'item' && e.confirmed.size).map((e) => e.id));
    let kept: string[] = [];
    const floor = house.floors.find((f) => f.id === floorId);
    if (!floor) { console.error(`import: no floor ${floorId}`); return 1; }
    const fit = fitKitchen(kitchen, floor.walls.map((w) => w.rect), near);
    if (!fit) { console.error('import: the kitchen fits nowhere against these walls'); return 2; }
    const front = val('--front');
    const ops = kitchenOps(kitchen, fit, { floor: floorId, items: floor.furniture, replace: argv.includes('--replace'), held, kept: (ids) => { kept = ids; }, prefix: val('--prefix') ?? 'kitchen',
      materials: Object.keys(doc.raw().materials ?? {}), material: val('--material'), worktop: val('--worktop'), handle: val('--handle') }).map((o) => (front && o.op === 'item.add' ? { ...o, front_style: front } : o));
    const items = ops.filter((o) => o.op === 'item.add');
    console.log(JSON.stringify(ops, null, 1));
    const corner = place([0, 0], fit);
    console.error(`fitted: turned ${fit.turn}°, the planner's 0,0 at ${corner.join(', ')}; ${fit.against} of ${fit.of} cabinets have their back against a wall`);
    const gone = ops.filter((o) => o.op === 'item.delete').length, mats = ops.filter((o) => o.op === 'material.add');
    console.error(`brought in: ${items.length} pieces${gone ? `; deleted ${gone} kitchen_units` : ''}${kept.length ? `; kept ${kept.length} confirmed: ${kept.join(', ')}` : ''}${mats.length ? `; new materials ${mats.map((m) => `${m.id} ${m.color}`).join(', ')}` : ''}`);
    if (kitchen.left.length) console.error(`left out: ${kitchen.left.join('; ')}`);
    return 0;
  } catch (e) {
    console.error(`import: ${e instanceof Error ? e.message : e}`);
    return e instanceof PlannerError ? 1 : 2;
  }
}
