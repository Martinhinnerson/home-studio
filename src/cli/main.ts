#!/usr/bin/env bun
// home-studio on the command line.
//   check   <house.yaml> [--strict]   load, validate and normalize; print a summary
//   build   <house.yaml> [--out DIR] [--register register.json]
//                                                 house.glb, twin.json and building.json (no Blender)
//   convert <house3d.yaml> [--out house.yaml]     an ha-home-studio house file -> format 1

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { stairwellProblems } from '../core/overlay.ts';
import { unknownMaterials, unknownMaterialText } from '../core/ops/material.ts';
import { unrecognized } from '../core/unrecognized.ts';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HouseDocument, loadHouse, problemText } from '../core/index.ts';
import { CommitConflict } from './commit.ts';
import { stripLocation } from '../io/project-format.ts';
import { build, neighbours, structureErrors, writeHouseGlb } from '../build.ts';
import { stringify } from 'yaml';
import { DISPLAY_UNITS, isDisplayUnits, setDisplayUnits } from '../core/display-units.ts';
import { exportReader, houseArgs, openProject } from '../io/project.ts';
import { everything, isCommand, NO_HELP, overview, unknownText, usageOf } from './help.ts';
import { inEveryState } from '../core/part-states.ts';

function args(argv: string[]) {
  const pos: string[] = [], opt: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--strict') opt.strict = '';
    else if (argv[i] === '--json') opt.json = '';
    else if (argv[i] === '--ifc') opt.ifc = '';
    else if (argv[i] === '--ha-names') opt['ha-names'] = '';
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
const FOLDER_AWARE = new Set(['mcp', 'pack', 'unpack', 'task', 'library', 'project', 'new', 'import', 'templates', 'share']);

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  // lengths and areas in the units a person reads (#496): `--display-units m|cm|mm|ft-in|ft` or HOME_STUDIO_UNITS; metres by default
  const du = rest.indexOf('--display-units');
  const wanted = du >= 0 ? rest.splice(du, 2)[1] : process.env.HOME_STUDIO_UNITS;
  if (wanted) { if (!isDisplayUnits(wanted)) { console.error(`--display-units: ${DISPLAY_UNITS.join(', ')}`); process.exit(1); } setDisplayUnits(wanted); }
  // help (#576): everyday commands first, the rest by group (help.ts)
  if (!cmd) return console.log(overview());
  if (cmd === '--help' || cmd === '-h' || cmd === 'help') {
    const [topic, ...more] = rest;
    if (!topic) return console.log(overview());
    if (topic === '--all' || topic === 'all') return console.log(everything());
    if (!isCommand(topic)) {
      const op = (await import('./op-help.ts')).opTopic(topic);   // `help wall.add`: an edit op or family, not a command
      return op ? console.log(`${topic} is for edit batches (home-studio edit --help ${topic}):\n${op}`) : unknown(topic);
    }
    if (NO_HELP.has(topic)) return console.log(usageOf(topic));
    process.argv.splice(2, process.argv.length - 2, topic, '--help', ...more);
    return main();
  }
  if (!isCommand(cmd)) return unknown(cmd);
  if (NO_HELP.has(cmd) && rest.includes('--help') && !(cmd === 'ha' && (rest[0] === 'sync' || rest[0] === 'draft'))) return console.log(usageOf(cmd));   // ha sync/draft --help: their own
  if (!FOLDER_AWARE.has(cmd)) rest.splice(0, rest.length, ...houseArgs(rest));   // a project folder names its house (#398)
  if (cmd === 'mcp') return (await import('./mcp/server.ts')).runMcp(rest);
  if (cmd === 'terrain') return (await import('./terrain-import.ts')).runTerrainImport(rest);
  if (cmd === 'geo') { process.exitCode = await (await import('./geo.ts')).runGeo(rest); return; }
  if (cmd === 'site') { process.exitCode = await (await import('./site.ts')).runSite(rest); return; }
  if (cmd === 'register' || cmd === 'import-parcel') { process.exitCode = await (await import('./register.ts')).runRegister(rest, cmd); return; }
  if (cmd === 'do') return (await import('./do.ts')).runDo(rest);
  if (cmd === 'propose') { process.exitCode = await (await import('./propose.ts')).runPropose(rest); return; }
  if (cmd === 'building') { process.exitCode = await (await import('./building.ts')).runBuilding(rest); return; }
  if (cmd === 'recipe') return (await import('./recipe.ts')).runRecipeCli(rest);
  if (cmd === 'edit') return (await import('./edit.ts')).runEdit(rest);
  if (cmd === 'marks') { process.exitCode = await (await import('./mark-refs.ts')).runMarks(rest); return; }
  if (cmd === 'preview') return (await import('./preview.ts')).runPreview(rest);
  if (cmd === 'photo') { process.exitCode = await (await import('./photo.ts')).runPhoto(rest); return; }
  if (cmd === 'film') { process.exitCode = await (await import('./film.ts')).runFilm(rest); return; }
  if (cmd === 'palette') { process.exitCode = await (await import('./palette.ts')).runPalette(rest); return; }
  if (cmd === 'new') { process.exitCode = await (await import('./new.ts')).runNew(rest); return; }
  if (cmd === 'import') { process.exitCode = await (await import('./import.ts')).runImport(rest); return; }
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
  if (cmd === 'ha' && rest[0] === 'draft') { process.exitCode = await (await import('./ha-draft.ts')).runHaDraft(rest.slice(1)); return; }
  if (cmd === 'ha' && rest[0] === 'status') { process.exitCode = await (await import('./ha-status.ts')).runHaStatus(rest.slice(1)); return; }
  if (cmd === 'ha' && rest[0] === 'sync') { process.exitCode = await (await import('./ha-sync.ts')).runHaSync(rest.slice(1)); return; }
  if (cmd === 'place-guide') { process.exitCode = await (await import('./place-guide.ts')).runPlaceGuide(rest); return; }
  if (cmd === 'notes') { process.exitCode = await (await import('./notes.ts')).runNotes(rest); return; }
  if (cmd === 'card-info') { process.exitCode = await (await import('./card-info.ts')).runCardInfo(rest); return; }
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
  if (cmd === 'rules') { process.exitCode = await (await import('./rules.ts')).runRules(rest); return; }
  if (cmd === 'health') { process.exitCode = await (await import('./health.ts')).runHealth(rest); return; }
  if (cmd === 'playback') { process.exitCode = await (await import('./playback.ts')).runPlayback(rest); return; }
  if (cmd === 'investigate') { process.exitCode = await (await import('./investigate.ts')).runInvestigate(rest); return; }
  if (cmd === 'runoff') { process.exitCode = (await import('./runoff.ts')).runRunoff(rest); return; }
  if (cmd === 'suggest-walls') { process.exitCode = await (await import('./suggest-walls.ts')).runSuggestWalls(rest); return; }
  if (cmd === 'foundation') { process.exitCode = (await import('./foundation.ts')).runFoundation(rest); return; }
  if (cmd === 'scenario') { process.exitCode = await (await import('./scenario.ts')).runScenarioCli(rest); return; }
  if (cmd === 'automation') { process.exitCode = await (await import('./automation.ts')).runAutomation(rest); return; }
  if (cmd === 'style') { process.exitCode = await (await import('./style.ts')).runStyle(rest); return; }
  if (cmd === 'kitchen') { process.exitCode = await (await import('./kitchen.ts')).runKitchen(rest); return; }
  if (cmd === 'quantities') { process.exitCode = await (await import('./quantities.ts')).runQuantities(rest); return; }
  if (cmd === 'materials') { process.exitCode = await (await import('./materials.ts')).runMaterials(rest); return; }
  if (cmd === 'schedule') { process.exitCode = (await import('./schedule.ts')).runSchedule(rest); return; }
  if (cmd === 'garden') { process.exitCode = await (await import('./garden.ts')).runGarden(rest); return; }   // #1014
  if (cmd === 'hidden') { process.exitCode = await (await import('./hidden.ts')).runHidden(rest); return; }
  if (cmd === 'seasons') { process.exitCode = await (await import('./seasons.ts')).runSeasons(rest); return; }
  if (cmd === 'sun') { process.exitCode = await (await import('./sun.ts')).runSun(rest); return; }
  if (cmd === 'solar') { process.exitCode = await (await import('./solar.ts')).runSolar(rest); return; }
  if (cmd === 'capture') { process.exitCode = await (await import('./capture.ts')).runCapture(rest); return; }
  if (cmd === 'snapshot') { process.exitCode = await (await import('./snapshot.ts')).runSnapshot(rest); return; }
  if (cmd === 'alt') { process.exitCode = await (await import('./alt.ts')).runAlt(rest); return; }
  if (cmd === 'trial') { process.exitCode = await (await import('./trial.ts')).runTrial(rest); return; }
  if (cmd === 'mesh') { process.exitCode = await (await import('./mesh.ts')).runMesh(rest); return; }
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
  if (cmd === 'share') { process.exitCode = await (await import('./share.ts')).runShare(rest); return; }
  if (cmd === 'handbook') { process.exitCode = await (await import('./handbook.ts')).runHandbook(rest); return; }
  if (cmd === 'sheets') { process.exitCode = await (await import('./sheets.ts')).runSheets(rest); return; }
  if (cmd === 'drawings') { process.exitCode = await (await import('./drawings.ts')).runDrawings(rest); return; }
  const { pos, opt } = args(rest);
  if (!pos[0]) { console.log(usageOf(cmd)); process.exit(1); }
  const file = resolve(pos[0]);

  if (cmd === 'check') {
    const loaded = await load(file, 'strict' in opt);
    const { house } = loaded, json = 'json' in opt;
    const out: string[] = [];
    for (const f of house.floors) {
      out.push(`${f.id.padEnd(10)} ${f.name.padEnd(16)} z ${f.z.toFixed(2).padStart(6)}  ${f.walls.length} walls, ${f.doors.length} doors, ` +
        `${f.rooms.length} rooms, ${f.furniture.length + f.devices.length} things, ${f.lamps.length} lamps`);
    }
    const L = house.roofLevel;
    if (L) out.push(`${L.id.padEnd(10)} ${L.name.padEnd(16)} z ${L.z.toFixed(2).padStart(6)}  roof level: ${house.site.roofs.length} roof(s)${L.src ? '' : ' (site.roofs: home-studio migrate moves them here)'}`);
    const warnings: string[] = [];
    const { ownLevel } = await import('../core/rules.ts');      // a rule the house turned off (#827)
    const sw = ownLevel(house, 'stairs') === 'off' ? [] : inEveryState(house, stairwellProblems, (p) => p.message);
    for (const p of sw) warnings.push(p.message);
    // layout (#498): blocked doors and walkways, covered windows, things through walls; all of them: home-studio tour
    const { layoutWarnings, limitIssues, reportOf } = await import('./health.ts');
    const found = await layoutWarnings(house);
    // what the house sets aside (inspect.ignore) is left out as in the tour (#668); the checks below are not tour findings
    const { houseIgnore, setAside } = await import('../core/inspect/index.ts');
    const ignore = houseIgnore(loaded.document.raw());
    const l = setAside(found.lay, ignore), p = setAside(found.pads, ignore);
    const lay = l.kept, pads = p.kept, aside = l.aside + p.aside;
    for (const f of lay.slice(0, 20)) warnings.push(`${f.reason} [${f.ref}]`);
    if (lay.length > 20) warnings.push(`and ${lay.length - 20} more (home-studio tour)`);
    // a path crossing a flat terrain pad at another height dips or bumps there (#528)
    for (const f of pads) warnings.push(`${f.reason} [${f.ref}]`);
    // far off the plot or house, floors in the same height (#580)
    const { houseChecks } = await import('../core/house-checks.ts');
    const checks = inEveryState(house, (h) => houseChecks(h), (c) => c.message).filter((c) => ownLevel(house, c.code) !== 'off');
    for (const c of checks.slice(0, 20)) warnings.push(c.message);
    if (checks.length > 20) warnings.push(`and ${checks.length - 20} more`);
    const limits = ownLevel(house, 'building-limits') === 'off' ? [] : limitIssues(house);      // the owner's limits (#687)
    for (const l of limits) warnings.push(l.message);
    // site.context names a file that is not there (#740)
    const { contextWarnings } = await import('./project.ts');
    const noContext = contextWarnings(await readFile(file, 'utf8'), dirname(file));
    for (const m of noContext) warnings.push(m);
    const n = sw.length + noContext.length + lay.length + pads.length + checks.length + limits.length;
    // what the build would refuse (a dormer window under the roof, a roof with no slope there): errors, not warnings (#511)
    // and every error `health` reports (a duplicate or zero-length wall, ...): the same list (#623)
    const errors = structureErrors(house);
    const report = await reportOf(loaded, dirname(file), '');
    const healthErrors = report.issues.filter(i => i.severity === 'error' && i.source !== 'strict');   // strict-only findings fail under --strict, in load()
    for (const i of healthErrors) errors.push(`${i.code}: ${i.message}`);
    // placed garden things that can be drawn ones (#861): said once, as information
    const { placedDrawnNote } = await import('../core/ops/item-to-feature.ts');
    const drawn = placedDrawnNote(house, loaded.document.raw()), info = drawn ? [drawn.message] : [];
    const summary = `site: ${house.site.outdoor.length} outdoor things; ${n ? n + ' warning(s)' : 'ok'}`;
    if (json) {
      console.log(JSON.stringify({ file, ok: !errors.length, floors: house.floors.map(f => ({ id: f.id, name: f.name, z: f.z, walls: f.walls.length, doors: f.doors.length, rooms: f.rooms.length, things: f.furniture.length + f.devices.length, lamps: f.lamps.length })), warnings, info, errors, healthErrors, setAside: aside, outdoor: house.site.outdoor.length }));
      if (errors.length) process.exitCode = 2;
      return;
    }
    for (const l of out) console.log(l);
    for (const w of warnings) console.log(`warning: ${w}`);
    for (const m of info) console.log(`info: ${m}`);
    if (aside) console.log(`${aside} set aside in inspect.ignore`);
    console.log(summary);
    if (errors.length) { for (const m of errors) console.error(`error: ${m}`); console.error(`${file}: ${errors.length} build error(s)`); process.exit(2); }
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
    if ('ifc' in opt) await writeFile(join(out, 'house.ifc'), (await import('../export/model-file.ts')).houseIfc(house, r, undefined, 'ha-names' in opt));
    console.log(`built ${house.floors.length} floors, ${r.stats.objects} objects, ${r.stats.triangles} triangles, ` +
      `${Math.round(glb.byteLength / 1024)} kB in ${Math.round(performance.now() - t0)} ms -> ${out}`);
    return;
  }

  if (cmd === 'migrate') { process.exitCode = await (await import('./migrate.ts')).runMigrate(file, 'write' in opt); return; }

  if (cmd === 'convert') {
    const { convertHouse3d } = await import('../migrate/house3d.ts');
    const { existingFile, writeOver } = await import('./commit.ts');
    const old = opt.out ? await existingFile(opt.out) : null;   // read first, so a change to it meanwhile is noticed
    const raw = HouseDocument.parse(await readFile(file, 'utf8')).raw();
    const { migrateRoofLevel } = await import('../migrate/roof-level.ts');
    const text = migrateRoofLevel(stringify(convertHouse3d(raw), { lineWidth: 140, flowCollectionPadding: false })).text;   // the roofs on the roof level (#368)
    if (opt.out) { await writeOver(opt.out, old, text); console.log(`wrote ${opt.out}`); } else process.stdout.write(text);
    return;
  }

  console.log(usageOf(cmd));
  process.exit(1);
}

function unknown(cmd: string) {
  console.error(unknownText(cmd));
  process.exitCode = 1;
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(e instanceof CommitConflict ? 3 : 1); });
