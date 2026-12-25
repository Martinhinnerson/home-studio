#!/usr/bin/env bun
// home-studio on the command line.
//   check   <house.yaml> [--strict]   load, validate and normalize; print a summary
//   build   <house.yaml> [--out DIR] [--register register.json]
//                                                 house.glb, twin.json and building.json (no Blender)
//   convert <house3d.yaml> [--out house.yaml]     an ha-house3d house file -> format 1

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { stairwellProblems } from '../core/overlay.ts';
import { unknownMaterials, unknownMaterialText } from '../core/ops/material.ts';
import { unrecognized } from '../core/unrecognized.ts';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HouseDocument, loadHouse, problemText } from '../core/index.ts';
import { stripLocation } from '../io/project-format.ts';
import { build, neighbours, structureErrors, writeHouseGlb } from '../build.ts';
import { stringify } from 'yaml';
import { DISPLAY_UNITS, isDisplayUnits, setDisplayUnits } from '../core/display-units.ts';
import { exportReader, houseArgs, openProject } from '../io/project.ts';

const USAGE = `usage:
  home-studio edit    <house.yaml> [--expect REV] [--dry-run | --write] < batch.json
  home-studio do      <house.yaml> <centre-window|against|match-pad> ...  (do --help)
  home-studio propose <house.yaml> <create|list|show|check|accept|reject|undo> ...  (propose --help)
  home-studio recipe  <list|show|run>  (kitchen, bathroom, stairs, terrace, garage; recipe --help)
  home-studio register <house.yaml> --control "x,y=E,N" ...   |   import-parcel <house.yaml> <outline>  (register --help)
  home-studio geo     <house.yaml> <show|set|from-registration|fetch-context>  (place it on the map; geo --help)
  home-studio terrain import <house.yaml> <file> --origin E,N  (terrain --help)
  home-studio preview <house.yaml> --out view.png [--floor ID] [--focus UID] [--view iso|plan] [--fast] [--profile draft|studio|presentation]
  home-studio marks   <legend.marks.json...> [--house house.yaml] [N...]  (what the numbers on a marked preview are)
  home-studio inspect <house.yaml> [filters]  (inspect --help for examples)
  home-studio query   <house.yaml> <contents|near|clearance|violations|ground|profile> ...  (query --help)
  home-studio find    <house.yaml> "west-facing open windows" [--snapshot f.json] [--json]  (spatial language, EN/SV; find --help)
  home-studio constraints <house.yaml> [--json]  (kept relationships: centred windows, gaps, terrace offsets; add/release with edit ops constraint.add/remove)
  home-studio dimensions <house.yaml> [--json]  (saved dimensions on walls, openings, rooms; broken ones flagged; edit ops dimension.add/set/remove)
  home-studio collection <house.yaml> list|save|show|preview|confirm|authorize   saved dynamic collections (collection --help)
  home-studio palette <import|list|search|remove> ...  (palette --help)
  home-studio materials <house.yaml> [--search q] [--kind K] [--used] [--usage ID] [--swatch ID -o f.png]  (catalogue; materials --help)
  home-studio new     <Name.hstudio|house.yaml> [--template villa] [--width 10 --depth 8 --storeys 2 --roof gable --bedrooms 3 ...]  (new --help)
  home-studio templates [--json]  (villa, two-storey, hillside, apartment, cottage, garage, empty and their parameters)
  home-studio project new <Name.hstudio> [--name N] [--from house.yaml] | info <path> [--json]  (a project folder; project --help)
  home-studio project migrate <house.yaml> [--to Name.hstudio] [--dry-run] [--move] | unmigrate <Name.hstudio> [--to DIR]
  home-studio pack    <house.yaml|folder> [--out x.hstudio] [--private] [--history]  /  unpack <x.hstudio> [--out DIR] [--force]
  home-studio assets  <house.yaml> [--json]  /  relink <house.yaml> --from X --to Y [--dry-run]
  home-studio sensors <house.yaml> list|preview [--snapshot f.json] [--json]  (user-defined spatial sensors, O5)
  home-studio quantities <house.yaml> [--room R] [--alternative A] [--shopping] [--json|--csv]  (floor, wall paint, ceiling, skirting, items per room with prices: and a shopping list; quantities --help)
  home-studio cost    <house.yaml|house.glb> [--profile phone|tablet|desktop] [--compare] [--json] [--frame]  (draw calls, triangles, textures vs device budgets; cost --help)
  home-studio entities <house.yaml> [--snapshot f.json] [--target dir:<path>] [--json]  (opt-in HA entities the house exposes, K8)
  home-studio publish <house.yaml> plan|apply --approve HASH|rollback|status --target dir:<path>  (matched model + viewer; publish --help)
  home-studio measure <house.yaml> start|next|record <target> <value>|skip|status|apply [--dry-run]  (guided measurement session in <house>.measure.yaml)
  home-studio certainty <house.yaml> [--floor F] [--json]  (confirmed / guessed / unmarked measurements; what to measure next)
  home-studio confidence <house.yaml> [--floor F] [--top N] [--json]  (share of wall lengths/heights/openings confirmed or measured, with denominators; most uncertain geometry)
  home-studio confirm|guess|unmark <house.yaml> <id> <q,q|all> [--dry-run]  (mark how sure a measurement is; certainty --help)
  home-studio replace <house.yaml> <element> --entity light.new [--date D] [--note T]  /  confirm <house.yaml> <element>  /  history <house.yaml> <element>  (a device replaced in a fixture's place; replace --help)
  home-studio inventory due <house.yaml> [--within 90d]  (warranties ending, services due)
  home-studio records <house.yaml> list|show <id>|set <id> key=value...|orphans [--json]  (private object records in <house>.records.yaml)
  home-studio mcp     <project folder> [--write]  (MCP server on stdio, docs/mcp.md)
  home-studio drift   <house.yaml> --snapshot f.json [--target dir:<path>|--manifest m.json] [--json]  (model vs HA vs deployed build)
  home-studio completeness <house.yaml> --snapshot f.json [--json]  (how complete the model is as a twin of the home; ha: none marks uninstrumented)
  home-studio related <house.yaml> <id|name> [--snapshot f.json] [--json]  (physical, logical and automation neighbours of a room, thing, entity or device)
  home-studio health  <house.yaml> [--snapshot f] [--since REV] [--json]
  home-studio tour    <house.yaml> [-o DIR] [--json] [--max N] [--ignore ids] [--no-images]  (ranked defects with thumbnails)
  home-studio troubleshoot <house.yaml> --snapshot f.json [--json]  (unavailable/stale/low-battery devices: where, observations, likely causes)
  home-studio views <house.yaml> list | export-path <id> [--fps 30] [--json]  (saved views and walkthrough keyframes, views --help)
  home-studio annotations <house.yaml> [list|show <id>] [--all] [--json]  (the owner's circles, arrows and notes with their targets, annotations --help)
  home-studio electrical <house.yaml> [--max-points 10] [--json]  (circuits: points, lamps, switch links; warnings; plan: drawing --electrical)
  home-studio section|elevation <house.yaml> <id|wall> [-o f.pdf] [--scale 1:50]  (measured section, wall elevation)
  home-studio profile <house.yaml> --from x,y --to x,y [-o f.svg]  (ground height along a line: paths, walls, buildings)
  home-studio sheets  <house.yaml> -o set.pdf  (the sheets: list, views at fixed scales; sheets --help)
  home-studio handbook <house.yaml> -o DIR [--pdf f.pdf] [--copy contractor]  (house handbook, HTML + PDF)
  home-studio lighting <house.yaml> [--floor F] [--room R] [--plane 0.8] [--json]  (room lux min/avg/max/uniformity from lamps with lumens, advisory targets)
  home-studio heatloss <house.yaml> [--room R] [--outdoor -18] [--indoor 21] [--ach 0.5] [--history f.json] [--json]  (heat loss per room: W, W/m², share per element, assumed U-values; heatloss --help)
  home-studio feasible <house.yaml> island --room R --size 2.0x0.9 [--clearance 1.1] | widen-door <opening id> --width 1.0 | --compare altA,altB [--json]  (renovation feasibility, feasible --help)
  home-studio cutfill <from.yaml> <to.yaml> [--boundary "x,y;..."] [--step M] [--json]  (cut and fill m³, cutfill --help)
  home-studio ha sync <house.yaml> --from old.json --to new.json [--json]  (renamed/moved/removed/new HA entities, proposed rebinds; ha sync --help)
  home-studio place-guide <house.yaml> --snapshot f list|next|skip <id>|unskip <id>|place <id> --at x,y [--floor f]  (HA devices not yet in the house, room by room; place-guide --help)
  home-studio notes   list|done <N> "text"|ask <N> "text" --register register.json | --todo todo.x  (wishes left in the viewer; notes --help)
  home-studio commission <house.yaml> --snapshot f [--json] [--approve id,id|--approve-all-above 0.8] [--dry-run]  (commission --help)
  home-studio runoff  <house.yaml> [--step M] [--json]  (slope, downhill flow, depressions, doors at risk from runoff)
  home-studio suggest-walls <house.yaml> [--max-slope PCT] [--accept id|all] [--json]  (steep ground beside pads/paths: suggested retaining walls, preview by default)
  home-studio foundation <house.yaml> [--compare slab,piers] [--json]  (house meets sloping ground: exposed height, cut/fill, door thresholds, piers)
  home-studio automation <house.yaml> <list|new|show|explain|resolve|simulate|install> [name]  (automations drafted by place; automation --help)
  home-studio scenario <house.yaml> [name|file] [--automations f.yaml] [--json] | --list  (automations vs synthetic arrival, leak, outage...; simulated)
  home-studio schedule <house.yaml> [rooms|finishes|openings|items|all] [--csv f] [--html f]  (room, finish, opening and item schedules, printable page, schedule --help)
  home-studio hidden <house.yaml> list [--floor F]|at <wall-id> <along> <height> [--clearance m]|section <wall-id> [--json]  (hidden wiring, pipes, studs; drill check)
  home-studio sun     <house.yaml> [--date YYYY-MM-DD] [--lat N --lon E] [--north DEG] [--json]  (hours of direct sun per window)
  home-studio seasons <house.yaml> -o sheet.png [--all] [--date-time ISO ...]  (simulated seasons side by side, one camera)
  home-studio capture <house.yaml> import <scan.json|plan.csv>|list|confirm <id> [value]|adopt  (assisted capture: suggestions from a room scan or measured plan, adopted as an alternative)
  home-studio snapshot <house> [create --name N|list|diff <id>|restore <id> [--to P]|prune --keep N]  (named snapshots, restore as a copy)
  home-studio alt create|list|compare|adopt|apply-preview <house.yaml> ...  (design alternatives against a base revision, compare, adopt)
  home-studio timeline <house.yaml> [--at 2031-06 [-o plan.png|.glb]]  (dated past and planned changes; the house at a date; timeline --help)
  home-studio trial run|compare|list|adopt|propose|discard <house.yaml> <set> ...  (isolated layout trials from one revision: compare clearance, collisions, storage, structure)
  home-studio coverage <house.yaml> [--floor F] [--kind motion|camera] [--json]  (sensor/camera coverage per room, candidate positions)
  home-studio audio <house.yaml> [--room R] [--states f.json] [--json]  (speakers and listening positions: angles, distances, blocked paths)
  home-studio task    <list|show|add|take|note|done|drop|next> ...  (task --help)
  home-studio investigate <house.yaml> --history f.json [--traces f.json] why <entity> [--at ISO] | room <R> --from ISO --to ISO [--json]  (K7: recorded vs inferred causes)
  home-studio playback <history.json> [--at TIME] [--tz ZONE] [--changes] [--json]  (read-only replay, playback --help)
  home-studio check   <house.yaml> [--strict]
  home-studio build   <house.yaml> [--out DIR] [--register register.json] [--strict] [--ifc] [--share] [--profile phone|tablet]   (+ sun.json with ha_entities.sun)
  home-studio library [--json]   (materials and furniture types, for ha-house3d)
  home-studio convert <house3d.yaml> [--out house.yaml]
  home-studio migrate <house.yaml> [--write]   (an older file to the current form: the roofs onto the roof level; prints it without --write)
A project folder (Name.hstudio/ with project.yaml) can stand wherever <house.yaml> does.`;

function args(argv: string[]) {
  const pos: string[] = [], opt: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--strict') opt.strict = '';
    else if (argv[i] === '--ifc') opt.ifc = '';
    else if (argv[i] === '--share') opt.share = '';
    else if (argv[i] === '--write') opt.write = '';
    else if (argv[i].startsWith('--')) opt[argv[i].slice(2)] = argv[++i] ?? '';
    else pos.push(argv[i]);
  }
  return { pos, opt };
}

const LIBRARY = resolve(dirname(fileURLToPath(import.meta.url)), '../../library');

/** Models: relative to the house file, or "library:<path>" in home-studio's library/. */
export function fileReader(dir: string) {
  return async (p: string) => new Uint8Array(await readFile(p.startsWith('library:') ? join(LIBRARY, p.slice(8)) : resolve(dir, p)));
}

/** Strict (--strict): schema problems fail before anything is normalized, and so do warnings (keys read no more).
 *  Otherwise the load is lenient, so normalize's own errors are not hidden behind schema problems. */
async function load(path: string, strict = false) {
  const text = await readFile(path, 'utf8');
  let loaded;
  try { loaded = loadHouse(text, { dir: dirname(path), lenient: !strict }); }
  catch (e) { console.error(`${path}: ${e instanceof Error ? e.message : e}`); process.exit(2); }
  if (loaded.problems.length) { console.error(`${path}: ${problemText(loaded.problems)}`); process.exit(2); }
  for (const w of loaded.warnings) console.warn(`${path}: ${w}`);
  if (strict && loaded.warnings.length) { console.error(`${path}: --strict: ${loaded.warnings.length} warning(s)`); process.exit(2); }
  const odd = unrecognized(loaded.document.raw());
  for (const u of odd) console.warn(`${path}: ${u}`);
  if (strict) {
    const bad = unknownMaterials(loaded.document.raw());
    if (bad.length) { console.error(`${path}: --strict: ${bad.length} unknown material(s)\n  ${bad.map(unknownMaterialText).join('\n  ')}`); process.exit(2); }
  }
  if (strict && odd.length) { console.error(`${path}: --strict: ${odd.length} unknown furniture type(s) or key(s)`); process.exit(2); }
  return loaded;
}

/** Commands that take a folder as a folder; every other command reads a project folder argument as its house file. */
const FOLDER_AWARE = new Set(['mcp', 'pack', 'unpack', 'task', 'library', 'project', 'new', 'templates']);

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  // lengths and areas in the units a person reads (#496): `--display-units m|cm|mm|ft-in|ft` or HOME_STUDIO_UNITS; metres by default
  const du = rest.indexOf('--display-units');
  const wanted = du >= 0 ? rest.splice(du, 2)[1] : process.env.HOME_STUDIO_UNITS;
  if (wanted) { if (!isDisplayUnits(wanted)) { console.error(`--display-units: ${DISPLAY_UNITS.join(', ')}`); process.exit(1); } setDisplayUnits(wanted); }
  if (!FOLDER_AWARE.has(cmd)) rest.splice(0, rest.length, ...houseArgs(rest));   // a project folder names its house (#398)
  if (cmd === 'mcp') return (await import('./mcp/server.ts')).runMcp(rest);
  if (cmd === 'terrain') return (await import('./terrain-import.ts')).runTerrainImport(rest);
  if (cmd === 'geo') { process.exitCode = await (await import('./geo.ts')).runGeo(rest); return; }
  if (cmd === 'register' || cmd === 'import-parcel') { process.exitCode = await (await import('./register.ts')).runRegister(rest, cmd); return; }
  if (cmd === 'do') return (await import('./do.ts')).runDo(rest);
  if (cmd === 'propose') { process.exitCode = await (await import('./propose.ts')).runPropose(rest); return; }
  if (cmd === 'recipe') return (await import('./recipe.ts')).runRecipeCli(rest);
  if (cmd === 'edit') return (await import('./edit.ts')).runEdit(rest);
  if (cmd === 'marks') { process.exitCode = await (await import('./mark-refs.ts')).runMarks(rest); return; }
  if (cmd === 'preview') return (await import('./preview.ts')).runPreview(rest);
  if (cmd === 'palette') { process.exitCode = await (await import('./palette.ts')).runPalette(rest); return; }
  if (cmd === 'new') { process.exitCode = await (await import('./new.ts')).runNew(rest); return; }
  if (cmd === 'templates') { process.exitCode = (await import('./new.ts')).runTemplates(rest); return; }
  if (cmd === 'project') { process.exitCode = await (await import('./project.ts')).runProject(rest); return; }
  if (cmd === 'pack' || cmd === 'unpack') { process.exitCode = await (await import('./archive.ts')).runArchive(cmd, rest); return; }
  if (cmd === 'assets' || cmd === 'relink') { process.exitCode = await (await import('./assets.ts')).runAssets(cmd, rest); return; }
  if (cmd === 'sensors') { process.exitCode = await (await import('./sensors.ts')).runSensors(rest); return; }
  if (cmd === 'cost') { process.exitCode = await (await import('./cost.ts')).runCost(rest); return; }
  if (cmd === 'entities') { process.exitCode = await (await import('./entities.ts')).runEntities(rest); return; }
  if (cmd === 'publish') { process.exitCode = await (await import('./publish.ts')).runPublish(rest); return; }
  if (cmd === 'measure') { process.exitCode = await (await import('./measure.ts')).runMeasure(rest); return; }
  if (cmd === 'confidence') { process.exitCode = await (await import('./confidence.ts')).runConfidence(rest); return; }
  if (cmd === 'certainty') { process.exitCode = await (await import('./certainty.ts')).runCertainty(rest); return; }
  if (cmd === 'replace' || cmd === 'history' || (cmd === 'confirm' && rest.filter((a) => !a.startsWith('--')).length === 2 && !rest.includes('--unlock'))) {
    process.exitCode = await (await import('./install.ts')).runInstall(cmd as 'replace' | 'confirm' | 'history', rest); return;   // installation history (#319)
  }
  if (cmd === 'confirm' || cmd === 'guess' || cmd === 'unmark') { process.exitCode = await (await import('./certainty.ts')).runMark(cmd, rest); return; }
  if (cmd === 'inventory') { process.exitCode = await (await import('./inventory.ts')).runInventory(rest); return; }
  if (cmd === 'records') { process.exitCode = await (await import('./records.ts')).runRecords(rest); return; }
  if (cmd === 'ha' && rest[0] === 'sync') { process.exitCode = await (await import('./ha-sync.ts')).runHaSync(rest.slice(1)); return; }
  if (cmd === 'place-guide') { process.exitCode = await (await import('./place-guide.ts')).runPlaceGuide(rest); return; }
  if (cmd === 'notes') { process.exitCode = await (await import('./notes.ts')).runNotes(rest); return; }
  if (cmd === 'commission') { process.exitCode = await (await import('./commission.ts')).runCommission(rest); return; }
  if (cmd === 'troubleshoot') { process.exitCode = await (await import('./troubleshoot.ts')).runTroubleshoot(rest); return; }
  if (cmd === 'views') { process.exitCode = await (await import('./views.ts')).runViews(rest); return; }
  if (cmd === 'annotations') { process.exitCode = await (await import('./annotations.ts')).runAnnotations(rest); return; }
  if (cmd === 'feasible' || cmd === 'feasibility') { process.exitCode = await (await import('./feasible.ts')).runFeasible(rest); return; }
  if (cmd === 'electrical') { process.exitCode = await (await import('./electrical.ts')).runElectrical(rest); return; }
  if (cmd === 'lighting') { process.exitCode = await (await import('./lighting.ts')).runLighting(rest); return; }
  if (cmd === 'heatloss') { process.exitCode = await (await import('./heatloss.ts')).runHeatloss(rest); return; }
  if (cmd === 'cutfill') { process.exitCode = (await import('./cutfill.ts')).runCutFill(rest); return; }
  if (cmd === 'drift') { process.exitCode = await (await import('./drift.ts')).runDrift(rest); return; }
  if (cmd === 'completeness') { process.exitCode = await (await import('./completeness.ts')).runCompleteness(rest); return; }
  if (cmd === 'related') { process.exitCode = await (await import('./related.ts')).runRelated(rest); return; }
  if (cmd === 'tour') { process.exitCode = await (await import('./tour.ts')).runTour(rest); return; }
  if (cmd === 'health') { process.exitCode = await (await import('./health.ts')).runHealth(rest); return; }
  if (cmd === 'playback') { process.exitCode = await (await import('./playback.ts')).runPlayback(rest); return; }
  if (cmd === 'investigate') { process.exitCode = await (await import('./investigate.ts')).runInvestigate(rest); return; }
  if (cmd === 'runoff') { process.exitCode = (await import('./runoff.ts')).runRunoff(rest); return; }
  if (cmd === 'suggest-walls') { process.exitCode = await (await import('./suggest-walls.ts')).runSuggestWalls(rest); return; }
  if (cmd === 'foundation') { process.exitCode = (await import('./foundation.ts')).runFoundation(rest); return; }
  if (cmd === 'scenario') { process.exitCode = await (await import('./scenario.ts')).runScenarioCli(rest); return; }
  if (cmd === 'automation') { process.exitCode = await (await import('./automation.ts')).runAutomation(rest); return; }
  if (cmd === 'quantities') { process.exitCode = await (await import('./quantities.ts')).runQuantities(rest); return; }
  if (cmd === 'materials') { process.exitCode = await (await import('./materials.ts')).runMaterials(rest); return; }
  if (cmd === 'schedule') { process.exitCode = (await import('./schedule.ts')).runSchedule(rest); return; }
  if (cmd === 'hidden') { process.exitCode = await (await import('./hidden.ts')).runHidden(rest); return; }
  if (cmd === 'seasons') { process.exitCode = await (await import('./seasons.ts')).runSeasons(rest); return; }
  if (cmd === 'sun') { process.exitCode = await (await import('./sun.ts')).runSun(rest); return; }
  if (cmd === 'capture') { process.exitCode = await (await import('./capture.ts')).runCapture(rest); return; }
  if (cmd === 'snapshot') { process.exitCode = await (await import('./snapshot.ts')).runSnapshot(rest); return; }
  if (cmd === 'alt') { process.exitCode = await (await import('./alt.ts')).runAlt(rest); return; }
  if (cmd === 'trial') { process.exitCode = await (await import('./trial.ts')).runTrial(rest); return; }
  if (cmd === 'coverage') { process.exitCode = await (await import('./coverage.ts')).runCoverage(rest); return; }
  if (cmd === 'audio') { process.exitCode = await (await import('./audio.ts')).runAudio(rest); return; }
  if (cmd === 'task') return (await import('./task.ts')).runTaskCli(rest);
  if (cmd === 'library') return (await import('./library.ts')).runLibrary(rest);
  if (cmd === 'query') return (await import('./query.ts')).runQuery(rest);
  if (cmd === 'find') { process.exitCode = await (await import('./find.ts')).runFind(rest); return; }
  if (cmd === 'dimensions') { process.exitCode = await (await import('./dimensions.ts')).runDimensions(rest); return; }
  if (cmd === 'constraints') { process.exitCode = await (await import('./constraints.ts')).runConstraints(rest); return; }
  if (cmd === 'collection') { process.exitCode = await (await import('./collection.ts')).runCollection(rest); return; }
  if (cmd === 'inspect') return (await import('./inspect.ts')).runInspect(rest);
  if (cmd === 'timeline') { process.exitCode = await (await import('./timeline.ts')).runTimeline(rest); return; }   // Q6 (#328)
  if (cmd === 'renovation') { process.exitCode = await (await import('./renovation.ts')).runRenovation(rest); return; }
  if (cmd === 'drawing') return (await import('./drawing.ts')).runDrawing(rest);
  if (cmd === 'section') { process.exitCode = await (await import('./section.ts')).runSection(rest); return; }
  if (cmd === 'elevation') { process.exitCode = await (await import('./section.ts')).runElevation(rest); return; }
  if (cmd === 'profile') { process.exitCode = await (await import('./profile.ts')).runProfile(rest); return; }
  if (cmd === 'handbook') { process.exitCode = await (await import('./handbook.ts')).runHandbook(rest); return; }
  if (cmd === 'sheets') { process.exitCode = await (await import('./sheets.ts')).runSheets(rest); return; }
  if (cmd === 'drawings') { process.exitCode = await (await import('./drawings.ts')).runDrawings(rest); return; }
  if (cmd === '--help') return console.log(USAGE);
  const { pos, opt } = args(rest);
  if (!cmd || !pos[0]) { console.log(USAGE); process.exit(cmd ? 1 : 0); }
  const file = resolve(pos[0]);

  if (cmd === 'check') {
    const { house } = await load(file, 'strict' in opt);
    for (const f of house.floors) {
      console.log(`${f.id.padEnd(10)} ${f.name.padEnd(16)} z ${f.z.toFixed(2).padStart(6)}  ${f.walls.length} walls, ${f.doors.length} doors, ` +
        `${f.rooms.length} rooms, ${f.furniture.length + f.devices.length} things, ${f.lamps.length} lamps`);
    }
    const L = house.roofLevel;
    if (L) console.log(`${L.id.padEnd(10)} ${L.name.padEnd(16)} z ${L.z.toFixed(2).padStart(6)}  roof level: ${house.site.roofs.length} roof(s)${L.src ? '' : ' (site.roofs: home-studio migrate moves them here)'}`);
    const sw = stairwellProblems(house);
    for (const p of sw) console.log(`warning: ${p.message}`);
    // layout (#498): blocked doors and walkways, covered windows, things through walls; all of them: home-studio tour
    const { layoutFindings } = await import('../core/inspect/layout.ts');
    const { CATALOGUE } = await import('../app/catalogue.ts');
    const lay = layoutFindings(house, { nominal: (t: string) => CATALOGUE.find(c => c.type === t)?.size }).sort((a, b) => b.score - a.score);
    for (const f of lay.slice(0, 20)) console.log(`warning: ${f.reason} [${f.ref}]`);
    if (lay.length > 20) console.log(`warning: and ${lay.length - 20} more (home-studio tour)`);
    // a path crossing a flat terrain pad at another height dips or bumps there (#528)
    const { padPathFindings } = await import('../core/inspect/terrain.ts');
    const pads = padPathFindings(house);
    for (const f of pads) console.log(`warning: ${f.reason} [${f.ref}]`);
    const n = sw.length + lay.length + pads.length;
    console.log(`site: ${house.site.outdoor.length} outdoor things; ${n ? n + ' warning(s)' : 'ok'}`);
    // what the build would refuse (a dormer window under the roof, a roof with no slope there): errors, not warnings (#511)
    const broken = structureErrors(house);
    if (broken.length) { for (const m of broken) console.error(`error: ${m}`); console.error(`${file}: ${broken.length} build error(s)`); process.exit(2); }
    return;
  }

  if (cmd === 'build') {
    let { house } = await load(file, 'strict' in opt);
    if ('share' in opt) {   // for sharing (#411): no coordinates in twin.json, house.glb or house.ifc
      const s = stripLocation(await readFile(file, 'utf8'));
      if (s.removed.length) house = loadHouse(s.text, { dir: dirname(file), lenient: true }).house;
    }
    const out = resolve(opt.out ?? openProject(file).paths.out);
    const register = opt.register ? JSON.parse(await readFile(opt.register, 'utf8')) : null;
    const base = dirname(file);
    const t0 = performance.now();
    let r = await build(house, { readFile: exportReader(file, fileReader(base)), register });
    if (opt.profile) {   // a lighter house.glb for a dashboard device (#309): static parts merged, trees simplified
      const { DEVICE_PROFILES, namedIn } = await import('../export/cost.ts');
      const p = DEVICE_PROFILES[opt.profile];
      if (!p) { console.error(`unknown profile "${opt.profile}" (${Object.keys(DEVICE_PROFILES).join(', ')})`); process.exit(1); }
      const o = (await import('../export/optimize.ts')).optimizeScene(r.nodes, p, namedIn(r.twin, r.building));
      let triangles = 0, objects = 0;
      const walk = (n: (typeof o.nodes)[number]) => { objects++; if (n.mesh) triangles += n.mesh.triangles(); (n.children ?? []).forEach(walk); };
      o.nodes.forEach(walk);
      r = { ...r, nodes: o.nodes, stats: { triangles, objects } };
      console.log(`profile ${opt.profile}: merged ${o.report.merged.parts} static parts into ${o.report.merged.into}, ` +
        `simplified ${o.report.simplified.nodes} trees and hedges (${o.report.simplified.before} -> ${o.report.simplified.after} triangles)`);
    }
    await mkdir(out, { recursive: true });
    const glb = writeHouseGlb(r);
    await writeFile(join(out, 'house.glb'), glb);
    await writeFile(join(out, 'twin.json'), JSON.stringify(r.twin, null, 1));
    await writeFile(join(out, 'building.json'), JSON.stringify(r.building, null, 1));
    // K10 (#287): the sun table for HA beside the build, when the house opts in (not for sharing: that drops the location)
    if (house.ha_entities?.sun?.length && !('share' in opt)) {
      const { sunTable, SUN_FILE } = await import('../core/sun-table.ts');
      const t = sunTable(house, HouseDocument.parse(await readFile(file, 'utf8')).raw(), { neighbours: await neighbours(house, exportReader(file, fileReader(base))) });
      if (t) await writeFile(join(out, SUN_FILE), JSON.stringify(t, null, 1));
    }
    if ('ifc' in opt) await writeFile(join(out, 'house.ifc'), (await import('../export/ifc.ts')).writeIfc(house, r, { name: house.name || 'house' }));
    console.log(`built ${house.floors.length} floors, ${r.stats.objects} objects, ${r.stats.triangles} triangles, ` +
      `${Math.round(glb.byteLength / 1024)} kB in ${Math.round(performance.now() - t0)} ms -> ${out}`);
    return;
  }

  if (cmd === 'migrate') {
    // an older file to the current form: the roofs from site.roofs (or site.roof) onto the roof level (#368)
    const { migrateRoofLevel } = await import('../migrate/roof-level.ts');
    const before = await readFile(file, 'utf8');
    const { text, moved } = migrateRoofLevel(before);
    if (!moved) { console.log(`${file}: nothing to migrate (already the current form)`); return; }
    HouseDocument.parse(text).house();   // it still loads
    if ('write' in opt) { await writeFile(file, text); console.log(`${file}: moved ${moved} roof${moved === 1 ? '' : 's'} from site to the roof level (floors, kind: roof)`); }
    else { process.stdout.write(text); console.error(`(dry run: --write rewrites ${file}; ${moved} roof${moved === 1 ? '' : 's'} to the roof level)`); }
    return;
  }

  if (cmd === 'convert') {
    const { convertHouse3d } = await import('../migrate/house3d.ts');
    const raw = HouseDocument.parse(await readFile(file, 'utf8')).raw();
    const { migrateRoofLevel } = await import('../migrate/roof-level.ts');
    const text = migrateRoofLevel(stringify(convertHouse3d(raw), { lineWidth: 140, flowCollectionPadding: false })).text;   // the roofs on the roof level (#368)
    if (opt.out) { await writeFile(opt.out, text); console.log(`wrote ${opt.out}`); } else process.stdout.write(text);
    return;
  }

  console.log(USAGE);
  process.exit(1);
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
