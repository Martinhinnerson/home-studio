// home-studio health <house.yaml> [--snapshot f]... [--since REV] [--json]   (D6, #237)
// One report from the existing checks: load/strict warnings, geometry and clearance (query violations), the asset
// inventory, terrain warnings and, with a snapshot, Home Assistant binding problems. The logic is core/health.ts.
import { slopeProblems } from '../geom/path-profile.ts';
import { groundAt, solveTerrain } from '../geom/terrain.ts';
import { setbackReport } from '../geom/setbacks.ts';
import { checkLimits } from '../geom/building-figures.ts';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { loadHouse, problemText, type Loaded } from '../core/index.ts';
import { stairwellProblems } from '../core/overlay.ts';
import { houseChecks, openingOverlaps, sameOutlines } from '../core/house-checks.ts';
import { houseDoorFormIssues } from '../core/door-form-checks.ts';
import { houseIgnore, setAside } from '../core/inspect/index.ts';
import { ownLevel, type RuleId } from '../core/rules.ts';
import { healthReport, newSince, type HealthInput, type HealthIssue, type HealthReport } from '../core/health.ts';
import { unknownMaterials, unknownMaterialText } from '../core/ops/material.ts';
import { inventory } from '../io/asset-inventory.ts';
import { troubleInput, troubleshoot } from '../core/troubleshoot.ts';
import { drift, driftHealth } from '../core/drift.ts';
import { completeness, completenessHealth } from '../core/completeness.ts';
import { isOwnEntity } from '../core/own-entities.ts';
import { pathLabel, usedEntities } from '../ha/match.ts';
import { modelFromHouse } from '../core/home-graph-model.ts';
import { graphQuery } from './graph-query.ts';
import { libraryEntries, walk } from './assets.ts';
import { violationsOf } from './query.ts';
import { CliFailure } from './failure.ts';
import { loadSnapshot, saveSnapshot, type Snapshot } from './revision-store.ts';
import { inEveryState } from '../core/part-states.ts';

const HELP = `usage: home-studio health <house.yaml> [--snapshot f.json]... [--since REV] [--json]
One health report: check/--strict warnings, geometry and clearance, assets (missing, unsafe, duplicate, unused),
terrain warnings and, with --snapshot, Home Assistant binding problems. Each issue has a severity, affected ids,
a suggested action and a goto target. --since REV lists only issues that are new since that revision's health run
(health remembers every run, keyed by the file's revision). Never writes the house. Exit 2 when there are errors.
Publishing readiness has no check yet.`;

const fmtGoto = (g: HealthIssue['goto']) => g.kind === 'id' ? `id ${g.id}${g.floor ? ` (floor ${g.floor})` : ''}` : g.kind === 'floor' ? `floor ${g.floor}` : g.kind === 'file' ? `file ${g.path}` : `yaml ${g.path}`;

/** The layout and terrain-pad warnings `check` prints, one list for check and health. */
export async function layoutWarnings(house: Loaded['house']) {
  const { layoutFindings } = await import('../core/inspect/layout.ts');
  const { CATALOGUE } = await import('../app/catalogue.ts');
  const { padPathFindings } = await import('../core/inspect/terrain.ts');
  const lay = inEveryState(house, h => layoutFindings(h, { nominal: (t: string) => CATALOGUE.find(c => c.type === t)?.size }), f => f.key).sort((a, b) => b.score - a.score);
  return { lay, pads: inEveryState(house, h => padPathFindings(h), f => f.key) };
}

/** What is wrong with the owner's limits (#687), as `check` and `health` list it. */
export const limitIssues = (house: Loaded['house']): NonNullable<HealthInput['limits']> =>
  inEveryState(house, (h) => checkLimits(h).flatMap((l) => l.findings.map((f) => ({ code: f.status === 'missing' ? 'limit-no-building' as const : f.status === 'unknown' ? 'limit-unknown' as const : 'limit-not-met' as const,
    message: f.message, ids: f.buildings.map((b) => `building:${b}`) }))), (x) => x.message);

/** The health report of a loaded house (the file, or text staged in memory) whose assets live in `dir`. Writes nothing. */
export async function reportOf(loaded: Loaded, dir: string, revision: string, snapshots: string[] = []): Promise<HealthReport & { setAside: number }> {
  const raw = loaded.document.raw();
  const input: HealthInput = { warnings: loaded.warnings };
  input.unknownMaterials = unknownMaterials(raw).map(u => ({ text: unknownMaterialText(u), at: u.at.map((p, i) => (typeof p === 'number' ? `[${p}]` : i ? `.${p}` : p)).join('') }));
  input.violations = violationsOf(loaded);
  const every = <T extends object>(check: (h: Loaded['house']) => T[]): T[] => inEveryState(loaded.house, check, (x) => JSON.stringify(x));      // today's house and the planned one, never both at once (#935)
  const off = (id: RuleId) => ownLevel(loaded.house, id) === 'off';      // a rule the house turned off (#827)
  const sw = off('stairs') ? [] : every(stairwellProblems);
  if (sw.length) input.stairwells = sw;
  input.checks = every((h) => houseChecks(h)).filter(c => !off(c.code)).map(c => c.code !== 'floor-overlap' ? { code: c.code, message: c.message, ids: [c.id], floor: c.floor } : { code: c.code, message: c.message, ids: [c.lower, c.upper] });
  const df = off('door-form') ? [] : every(houseDoorFormIssues);
  if (df.length) input.doorForms = df;
  const oo = off('opening-overlap') ? [] : every((h) => openingOverlaps(h));
  if (oo.length) input.openingOverlaps = oo;
  const same = every((h) => sameOutlines(h));
  if (same.length) input.sameRooms = same;
  const lw = await layoutWarnings(loaded.house);
  // outside-rooms already reports a thing outside every room; what the house sets aside (inspect.ignore) is left out, as in check (#671)
  const ignore = houseIgnore(raw), listed = setAside([...lw.lay.filter(f => !f.key.endsWith(':outside')), ...(off('ground') ? [] : lw.pads)], ignore);
  // the same for the things outside every room: the tour's finding decides, a device (which the tour does not name) goes by its id (#925)
  const out = lw.lay.filter(f => f.key.endsWith(':outside')), left = setAside(out, ignore), quiet = new Set([...ignore, ...out.filter(f => !left.kept.includes(f)).flatMap(f => f.ids)]);
  input.violations = input.violations.map(v => ({ ...v, outside: v.outside?.filter(o => !quiet.has(o.id)) }));
  input.layout = listed.kept.map(f => ({ message: `${f.reason}`, ref: String(f.ref) }));
  const names = walk(dir), files = new Map<string, Uint8Array>();
  for (const p of names) if (/\.(glb|gltf|png|jpe?g|webp|svg|ktx2|hdr|exr|pdf|json|csv|bin)$/i.test(p)) files.set(p, new Uint8Array(readFileSync(join(dir, p))));
  const sb = off('setback') || !loaded.house.site.parcel ? null : every((h) => setbackReport(h)?.buildings ?? []);
  if (sb) input.parcel = sb.map(b => { const e = b.edges.reduce((m, x) => (x.short > m.short ? x : m), b.edges[0]); return { building: b.building, status: b.status, minDistance: b.minDistance, nearestEdge: b.nearestEdge, short: e.short, setback: e.setback }; });
  if (loaded.house.site.limits && !off('building-limits')) input.limits = limitIssues(loaded.house);
  const grid = solveTerrain(loaded.house.site), sl = every((h) => slopeProblems(h.site.features, grid ? (x, y) => groundAt(grid, x, y) - h.site.grade : undefined));
  if (sl.length && !off('path-slope')) input.slopes = sl;
  input.inventory = inventory(raw, files, libraryEntries(), names);
  if (snapshots.length) input.graph = (await graphQuery(loaded.house, raw, revision, { sub: 'problems', snapshots })).result;
  if (snapshots.length) {
    // the same snapshots through the spatial troubleshooter; a snapshot it cannot read is the graph check's to report
    const parts: NonNullable<HealthInput['troubleshoot']>[] = [];
    for (const f of snapshots) {
      try { const r = troubleshoot(loaded.house, raw, troubleInput(JSON.parse(await readFile(f, 'utf8')))); parts.push({ incidents: r.incidents, devices: r.devices }); } catch { /* not a troubleshoot-readable snapshot */ }
    }
    if (parts.length) input.troubleshoot = { incidents: parts.flatMap(p => p.incidents), devices: parts.flatMap(p => p.devices) };
    try { input.drift = driftHealth(drift({ model: modelFromHouse(loaded.house, raw, revision), snapshot: JSON.parse(readFileSync(snapshots[0], 'utf8')) })); } catch { /* an unreadable snapshot is reported by the graph */ }
    // a link to one of Home Studio's own sensors is a circle: kept, and said (#285)
    try {
      const own = new Set((JSON.parse(readFileSync(snapshots[0], 'utf8')).entities as { entity_id: string; own?: boolean; platform?: string; unique_id?: string }[]).filter(isOwnEntity).map((e) => e.entity_id));
      for (const [entity, paths] of usedEntities(raw)) if (own.has(entity)) (input.drift ??= []).push({ code: 'ha-own-output', severity: 'warning', ids: [entity],
        message: `${entity} (${paths.map((p) => pathLabel(raw, p)).join(', ')}) is a sensor Home Studio makes itself, so the house is linked to its own output`,
        action: 'The link is kept. Bind a sensor of your own instead, or unlink it.' });
    } catch { /* an unreadable snapshot is reported by the graph */ }
    try { input.completeness = completenessHealth(completeness(modelFromHouse(loaded.house, raw, revision), JSON.parse(readFileSync(snapshots[0], 'utf8')), raw)); } catch { /* an unreadable snapshot is reported by the graph */ }
  }
  return { ...healthReport(input), setAside: listed.aside + left.aside };
}

/** The report as `--json` prints it, the same as text, and whether it has errors. Throws CliFailure when the house does not load. */
export async function healthOf({ file, snaps = [], since = '' }: { file: string; snaps?: string[]; since?: string }) {
  const dir = dirname(file);
  const bytes = await readFile(file);
  const revision = createHash('sha256').update(bytes).digest('base64url');
  const loaded = loadHouse(bytes.toString('utf8'), { dir, lenient: true });
  if (loaded.problems.length) throw new CliFailure(2, { code: 'invalid_input', message: `${file}: ${problemText(loaded.problems)}` });
  const report = await reportOf(loaded, dir, revision, snaps);

  let base: Snapshot | undefined, note = '';
  if (since) {
    const l = since === revision ? undefined : loadSnapshot(file, since);
    if (since === revision) note = 'same revision';
    else if (l && 'found' in l && l.found.health) base = l.found;
    else note = `no health run remembered for ${since}${l && 'missing' in l ? ` (${l.missing})` : ''}: showing everything`;
  }
  // a run of the same revision before this one is the base too: remember it before overwriting
  const prior = since === revision ? loadSnapshot(file, revision) : undefined;
  const known = since === revision ? (prior && 'found' in prior ? prior.found.health : undefined) : base?.health;
  const delta = known ? newSince(report, known) : undefined;
  const shown = delta ? delta.issues : report.issues;

  try { saveSnapshot({ revision, file, rows: {}, rooms: {}, warnings: [], health: report.issues.map(i => i.id) }); } catch { /* best effort */ }

  const json = { revision, ...report, issues: shown, ...(since ? { since, mode: delta ? 'delta' : 'full', ...(delta ? { resolved: delta.resolved, totalIssues: report.counts.total } : {}), ...(note ? { note } : {}) } : {}) };
  const c = report.counts;
  const lines = [`${c.error} error(s), ${c.warning} warning(s), ${c.info} info${report.strictFails ? '; check --strict would fail' : ''}${delta ? `; ${shown.length} new, ${delta.resolved} resolved since ${since}` : ''}${note ? `; ${note}` : ''}`,
    ...(report.setAside ? [`${report.setAside} set aside in inspect.ignore`] : []),
    ...shown.map((i) => `${i.severity.toUpperCase().padEnd(7)} ${i.source.padEnd(9)} ${i.code}: ${i.message}\n          -> ${i.action}  [goto ${fmtGoto(i.goto)}]${i.ids.length ? `  ids: ${i.ids.join(', ')}` : ''}`)];
  return { json, text: lines.join('\n'), errors: c.error };
}

export async function runHealth(argv: string[]): Promise<number> {
  const pos: string[] = [], snaps: string[] = []; let json = false, since = '';
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') json = true;
    else if (a === '--snapshot') snaps.push(argv[++i] ?? '');
    else if (a === '--since') since = argv[++i] ?? '';
    else if (a === '--help') { console.log(HELP); return 0; }
    else if (a.startsWith('-')) { console.error(`health: unknown flag ${a}\n${HELP}`); return 1; }
    else pos.push(a);
  }
  if (pos.length !== 1 || snaps.some(s => !s) || (argv.includes('--since') && !since)) { console.error(HELP); return 1; }
  try {
    const r = await healthOf({ file: resolve(pos[0]), snaps, since });
    console.log(json ? JSON.stringify(r.json) : r.text);
    return r.errors ? 2 : 0;
  } catch (e) { console.error(e instanceof Error ? e.message : e); return e instanceof CliFailure ? e.status : 1; }
}
