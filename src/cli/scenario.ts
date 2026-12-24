// home-studio scenario <house> [name|file] [--automations f.yaml] [--date D] [--json]   (Q5, #327)
// Runs the house's automation drafts (and exported HA automations) through synthetic scenarios, isolated: nothing here
// imports the Home Assistant client or opens a connection. The logic is core/scenario.ts.
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parse } from 'yaml';
import { resolveDraft } from '../core/automation-draft.ts';
import { sunTimes, zonedMinutes, zonedTime } from '../core/solar.ts';
import {
  BUILTIN_TEXT, BUILTINS, builtinScenarios, readAutomations, readScenario, runScenario, scenarioText, ScenarioError,
  type Rule, type Scenario, type ScenarioReport,
} from '../core/scenario.ts';
import { openProject } from '../io/project.ts';
import { listDrafts, loadFor, readStored, type Loaded } from './automation.ts';
import { CliFailure } from './failure.ts';

export const HELP = `usage: home-studio scenario <house.yaml> [name|file.yaml] [--automations f.yaml] [--date YYYY-MM-DD] [--json]
       home-studio scenario [<house.yaml>] --list
Runs the house's automation drafts (and --automations, an exported automations.yaml) against synthetic state changes
and checks the expected calls, states and notifications. Simulated: nothing is sent to Home Assistant.
No name: every built-in and every scenarios/*.yaml of the project. Exit 1 when an expectation fails.
Built-ins (made from the house's bindings): ${BUILTINS.join(', ')}.
Scenario file: {title, date?, start: "17:55", until: "18:30", sun?: {sunrise, sunset}, states: {entity: state},
  timeline: [{at: "18:02", set: {binary_sensor.front_door: "on"}, note?}],
  expect: [{by: "18:05", service: light.turn_on, target: light.hall} | {by, state: {entity: state}} | {by, notify: text|true}
           (+ after: HH:MM, not: true)]}`;

const fail = (status: number, code: string, message: string) => new CliFailure(status, { code, message });

/** The project's scenarios folder: <project>/scenarios, or scenarios/ beside a loose house. */
export const scenarioDir = (houseFile: string) => join(openProject(houseFile).root, 'scenarios');

function readYaml(file: string): unknown {
  if (lstatSync(file).isSymbolicLink()) throw fail(2, 'path_refused', `${file} is a symlink`);
  try { return parse(readFileSync(file, 'utf8')); } catch (e) { throw fail(1, 'read_failed', `cannot read ${file}: ${(e as Error).message}`); }
}

function projectScenarios(l: Loaded): string[] {
  const dir = scenarioDir(l.file);
  if (!existsSync(dir) || lstatSync(dir).isSymbolicLink()) return [];
  return readdirSync(dir).filter((f) => /^[a-z0-9][a-z0-9_-]*\.ya?ml$/.test(f)).sort().map((f) => join(dir, f));
}

/** Every draft resolved to its HA automation. */
export function draftRules(l: Loaded): { rules: Rule[]; names: Record<string, string>; notes: string[] } {
  const rules: Rule[] = [], names: Record<string, string> = {}, notes: string[] = [];
  for (const d of listDrafts(l)) {
    const r = resolveDraft(l.house, l.raw, readStored(l, d.name), l.ix);
    Object.assign(names, r.names);
    if (!r.ok) notes.push(`draft ${d.name} has problems; run as resolved: ${r.problems.filter((p) => p.severity === 'error').map((p) => p.message).join('; ')}`.slice(0, 300));
    rules.push({ id: d.name, title: r.title, source: 'draft', config: r.automation });
  }
  return { rules, names, notes };
}

/** Sunrise and sunset on `date` at the house's site (UTC offset from the longitude), or undefined without a location. */
export function siteSun(l: Loaded, date: string): { sunrise: string; sunset: string; from: string } | undefined {
  const { latitude: lat, longitude: lon } = l.house.site;
  if (lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)) return undefined;
  const tz = Math.round(lon / 15);
  const t = sunTimes(new Date(zonedTime(date, 0, tz)), lat, lon);
  const hm = (d: Date | null, fallback: string) => { if (!d) return fallback; const m = Math.round(zonedMinutes(d.getTime(), tz)) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
  return { sunrise: hm(t.sunrise, t.state === 'midnight-sun' ? '00:00' : '12:00'), sunset: hm(t.sunset, t.state === 'midnight-sun' ? '23:59' : '12:00'), from: `the site (${lat.toFixed(2)}, ${lon.toFixed(2)}, UTC${tz >= 0 ? '+' : ''}${tz})` };
}

export interface ScenarioRun { reports: ScenarioReport[]; passed: number; failed: number; skipped: number }

/** Run the named scenario (built-in, project scenario or file), or all of them. */
export function runScenarios(houseFile: string, opts: { name?: string; automations?: string; date: string }): ScenarioRun {
  const l = loadFor(houseFile);
  const { rules, names, notes } = draftRules(l);
  if (opts.automations) rules.push(...readAutomations(readYaml(opts.automations), basename(opts.automations)));
  const things: Record<string, string> = {};
  for (const t of l.ix.things.values()) {
    if (t.entities[0]) things[t.id] = t.entities[0];
    for (const e of t.entities) names[e] ??= l.ix.nameOf(e) ?? e;
  }
  const sun = siteSun(l, opts.date);
  const builtins = () => builtinScenarios(l.ix, { sun, rules });
  const fromFile = (f: string): Scenario => readScenario(readYaml(f), basename(f).replace(/\.ya?ml$/, ''));
  let list: Scenario[];
  if (!opts.name) list = [...builtins(), ...projectScenarios(l).map(fromFile)];
  else if (/\.(ya?ml|json)$/.test(opts.name)) {
    if (!existsSync(opts.name)) throw fail(1, 'not_found', `no file ${opts.name}`);
    list = [fromFile(opts.name)];
  } else {
    const own = projectScenarios(l).find((f) => basename(f).replace(/\.ya?ml$/, '') === opts.name);
    const b = builtins().find((s) => s.name === opts.name);
    if (!own && !b) throw fail(1, 'not_found', `no scenario '${opts.name}'. scenario ${houseFile} --list shows them`);
    list = [own ? fromFile(own) : b!];
  }
  const reports = list.map((s) => {
    const r = runScenario(s.skipped ? s : { ...s, notes: [...(s.notes ?? []), ...notes] }, rules, { date: opts.date, sun, names, things });
    if (!sun && !s.sun) r.notes.push('assumed sunrise 06:00 and sunset 18:00: the house has no site.latitude/longitude');
    return r;
  });
  return { reports, passed: reports.filter((r) => r.pass).length, failed: reports.filter((r) => !r.pass && !r.skipped).length, skipped: reports.filter((r) => r.skipped).length };
}

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export async function runScenarioCli(argv: string[]): Promise<number> {
  const pos: string[] = [], opt: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { console.log(HELP); return 0; }
    if (a === '--automations' || a === '--date') opt[a.slice(2)] = argv[++i] ?? '';
    else if (a === '--json' || a === '--list') opt[a.slice(2)] = true;
    else if (a.startsWith('--')) { console.error(`scenario: unknown flag ${a}\n${HELP}`); return 2; }
    else pos.push(a);
  }
  const json = opt.json === true;
  try {
    const [house, name] = pos;
    if (opt.list) {
      const own = house ? projectScenarios(loadFor(house)).map((f) => basename(f).replace(/\.ya?ml$/, '')) : [];
      const rows = [...BUILTINS.map((n) => ({ name: n, source: 'built-in', text: BUILTIN_TEXT[n] })), ...own.map((n) => ({ name: n, source: 'project', text: '' }))];
      console.log(json ? JSON.stringify({ version: 1, scenarios: rows }) : rows.map((r) => `${r.name.padEnd(16)} ${r.source === 'built-in' ? r.text : `(${house ? scenarioDir(house) : ''})`}`).join('\n'));
      return 0;
    }
    if (!house) { console.error(HELP); return 2; }
    const date = typeof opt.date === 'string' ? opt.date : today();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw fail(2, 'invalid_input', '--date is YYYY-MM-DD');
    const run = runScenarios(house, { name, automations: typeof opt.automations === 'string' ? opt.automations : undefined, date });
    if (json) console.log(JSON.stringify({ version: 1, simulated: true, ...run }));
    else console.log(`${run.reports.map(scenarioText).join('\n\n')}\n\n${run.passed} passed, ${run.failed} failed, ${run.skipped} skipped (simulated; nothing was sent to Home Assistant)`);
    return run.failed ? 1 : 0;
  } catch (e) {
    if (e instanceof ScenarioError) { console.error(json ? JSON.stringify({ code: 'invalid_scenario', message: e.message }) : `scenario: ${e.message}`); return 2; }
    if (e instanceof CliFailure) { console.error(json ? JSON.stringify(e.body) : `scenario: ${e.message}`); return e.status; }
    console.error(`scenario: ${e instanceof Error ? e.message : e}`);
    return 1;
  }
}
