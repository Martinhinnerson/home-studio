// `site trees` (#726): trees from a canopy height model GeoTIFF (Skogsstyrelsen's "Trädhöjd laserdata") and an
// OpenStreetMap GeoJSON export become site trees with real positions, heights and crowns. A dry run unless --write.
// Nothing leaves the computer: the files are downloaded by hand (docs/format.md, "Trees from open data").
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { HouseDocument } from '../core/document.ts';
import { normalize } from '../core/normalize.ts';
import { systemId, systemOf } from '../io/crs.ts';
import { MAX_FILE } from '../io/heights-file.ts';
import { parseGeoTiff } from '../io/terrain-tiff.ts';
import { chmTrees, osmTrees, planTrees, type FoundTree } from '../geom/chm-trees.ts';
import { commitHouse, CommitConflict } from './commit.ts';

const HELP = `home-studio site <house.yaml> within ...   the building an apartment is in (site within --help)
home-studio site trees <house.yaml> --chm file.tif [--osm file.geojson] [--min-height 3] [--conifers pine|spruce] [--replace-guessed] [--all]
                       [--crs EPSG:3006] [--units dm|m] [--write] [--json]
Trees from open data, at their real places with their real heights and crowns (the house must be placed: geo set).
  --chm     a canopy height model GeoTIFF (heights above the ground), such as Skogsstyrelsen's "Trädhöjd laserdata"
            (1 m cells, SWEREF 99 TM). Whole-number samples are decimetres (--units m if not); the nodata value is skipped.
            --crs when the file names no system (default SWEREF 99 TM).
  --osm     an OpenStreetMap GeoJSON export: natural=tree points become trees (height and crown from their tags);
            natural=wood areas are counted, not filled.
Tree tops are the highest points around, at --min-height (m, default 3) or more; the crown is the region round a top at
half its height or more; a narrow crown for its height is a conifer, else a birch or a round tree. A conifer is written as a spruce
(shape: conifer) unless --conifers pine; heights cannot tell them apart, but a tree OpenStreetMap names (Pinus, pine,
tall) is a pine either way. Tops on buildings,
paving, decks, roads, hedges and water are left out, and outside the plot unless --all. New trees get source: chm (or
osm); a later run replaces them. Trees marked guessed: all are replaced only with --replace-guessed; trees placed by
hand are always kept, and a found tree within 2 m of one is left out.
A dry run unless --write: it prints what would be added, replaced, kept and left out.`;

const num = (v: string | undefined, name: string, d: number) => {
  if (v === undefined) return d;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${name} must be a number of metres`);
  return n;
};

export async function runSite(argv: string[]): Promise<number> {
  if (argv[0] === 'within' || argv[1] === 'within') return (await import('./site-within.ts')).runWithin(argv.filter((a, i) => !(a === 'within' && i < 2)));
  try {
    const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
      chm: { type: 'string' }, osm: { type: 'string' }, 'min-height': { type: 'string' }, 'replace-guessed': { type: 'boolean' }, all: { type: 'boolean' }, conifers: { type: 'string' },
      crs: { type: 'string' }, units: { type: 'string' }, write: { type: 'boolean' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    } });
    if (values.help) { console.log(HELP); return 0; }
    const [sub, housePath] = positionals;
    if (sub !== 'trees' || !housePath || positionals.length > 2) { console.error(HELP); return 1; }
    if (!values.chm && !values.osm) throw new Error('site trees needs --chm file.tif or --osm file.geojson');
    if (values.units !== undefined && values.units !== 'dm' && values.units !== 'm') throw new Error('--units is dm or m');
    if (values.conifers !== undefined && values.conifers !== 'pine' && values.conifers !== 'spruce') throw new Error('--conifers is pine or spruce');
    const conifers = values.conifers === 'pine' ? 'pine' : 'conifer';
    const minHeight = num(values['min-height'], '--min-height', 3);

    const source = await readFile(housePath);
    const doc = HouseDocument.parse(source.toString('utf8'));
    const house = normalize(doc.raw());
    const geo = house.site.geo;
    if (!geo) throw new Error('the house is not placed on the map: home-studio geo <house.yaml> set --lat N --lon E [--north DEG] --write');

    const found: FoundTree[] = [];
    const report: Record<string, unknown> = { version: 1, command: 'site trees', dryRun: !values.write };
    const [px0, py0, px1, py1] = house.site.plot, m = 2;
    if (values.chm) {
      const bytes = new Uint8Array(await readFile(values.chm));
      if (bytes.length > MAX_FILE) throw new Error(`${values.chm}: larger than 64 MB; cut out the plot's surroundings`);
      const { grid, epsg, integer } = await parseGeoTiff(bytes);
      const id = epsg ? `EPSG:${epsg}` : systemId(values.crs ?? 'EPSG:3006');
      const system = values.crs ? systemOf(systemId(values.crs)) : systemOf(id);
      if (!system) throw new Error(`${values.chm}: its coordinate system ${id ?? values.crs} cannot be converted (--crs EPSG:3006)`);
      const dm = values.units ? values.units === 'dm' : integer;
      if (dm) for (let i = 0; i < grid.values.length; i++) grid.values[i] /= 10;
      const chm = chmTrees(grid, system, geo, minHeight, values.all ? undefined : [px0 - m, py0 - m, px1 + m, py1 + m], conifers);
      found.push(...chm.trees);
      report.chm = { file: values.chm, crs: system.id, units: dm ? 'dm' : 'm', cell: grid.dx, tops: chm.trees.length, merged: chm.merged };
    }
    if (values.osm) {
      let data: unknown;
      try { data = JSON.parse((await readFile(values.osm, 'utf8')).replace(/^\uFEFF/, '')); } catch (e) { throw new Error(`${values.osm}: not JSON (${(e as Error).message})`); }
      const osm = osmTrees(data, geo, conifers);
      found.push(...osm.trees);
      report.osm = { file: values.osm, trees: osm.trees.length, woods: osm.woods.count, woodArea: osm.woods.area };
    }

    const raw = (doc.get(['site', 'outdoor']) as unknown[] | undefined) ?? [];
    const plan = planTrees(house, raw, found, { sources: [...(values.chm ? ['chm' as const] : []), ...(values.osm ? ['osm' as const] : [])], replaceGuessed: values['replace-guessed'], all: values.all });
    Object.assign(report, { added: plan.add.length, replaced: plan.replaced, removedGuessed: plan.removedGuessed, kept: plan.kept, skipped: plan.skipped, unchanged: plan.unchanged, trees: plan.add });

    let written = false;
    if (values.write && !plan.unchanged) {
      if (!Array.isArray(doc.get(['site', 'outdoor']))) doc.set(['site', 'outdoor'], []);
      for (const i of [...plan.remove].sort((a, b) => b - a)) doc.remove(['site', 'outdoor', i]);
      const n = (doc.get(['site', 'outdoor']) as unknown[]).length;
      plan.add.forEach((t, k) => doc.insert(['site', 'outdoor'], n + k, t));
      normalize(doc.raw());   // the house still loads
      await commitHouse(housePath, source, doc.toString());
      written = true;
    }
    report.written = written;

    if (values.json) { console.log(JSON.stringify(report, null, 2)); return 0; }
    const chm = report.chm as any, osm = report.osm as any;
    if (chm) console.log(`canopy heights ${chm.file} (${chm.crs}, ${chm.units}, ${chm.cell} m cells): ${chm.tops} tree tops${chm.merged ? `, ${chm.merged} more in the same crowns` : ''}`);
    if (osm) console.log(`OpenStreetMap ${osm.file}: ${osm.trees} trees${osm.woods ? `; ${osm.woods} wood area(s), ${osm.woodArea} m², not filled` : ''}`);
    const skipped = Object.entries(plan.skipped).map(([k, v]) => `${v} ${k}`).join(', ');
    console.log(`${plan.add.length} added, ${plan.replaced} replaced, ${plan.removedGuessed} guessed removed; kept ${plan.kept.hand} by hand, ${plan.kept.guessed} guessed${plan.kept.other ? `, ${plan.kept.other} from other sources` : ''}; left out: ${skipped || 'none'}`);
    for (const t of plan.add.slice(0, 15) as any[]) console.log(`  ${(t.shape ?? 'round').padEnd(7)} at ${t.at[0].toFixed(1)}, ${t.at[1].toFixed(1)}  ${t.h} m high, crown r ${t.r} m  (${t.source})`);
    if (plan.add.length > 15) console.log(`  ... and ${plan.add.length - 15} more (--json)`);
    console.log(plan.unchanged ? 'no change: the same trees as before' : written ? `written to ${housePath}` : 'dry run: --write to change the house');
    return 0;
  } catch (e) {
    console.error((e as Error).message);
    return e instanceof CommitConflict ? 3 : 2;
  }
}
