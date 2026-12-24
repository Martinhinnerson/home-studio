// home-studio automation <house> new|list|show|explain|resolve|simulate|install   (K9, #286)
// Automation drafts chosen by place, kept in the project's private automations folder (private/automations/ of a
// project folder, `<stem>.automations/` beside a loose house). Nothing here contacts Home Assistant: `install`
// writes the reviewed YAML to a file and says how to add it. The logic is core/automation-draft.ts and -sim.ts.
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parse } from 'yaml';
import { loadHouse, problemText } from '../core/index.ts';
import { openProject } from '../io/project.ts';
import { CliFailure } from './failure.ts';
import {
  ACTIONS, automationYaml, canonicalize, CONDITIONS, draftYaml, modelIndex, NAME_RE, readDraft, resolveDraft, TRIGGERS,
  type Draft, type ModelIndex, type Problem, type Resolved,
} from '../core/automation-draft.ts';
import { simulate, SimError, simText, type SimInput, type SimReport } from '../core/automation-sim.ts';
import type { House } from '../core/spec.ts';

export const HELP = `usage: home-studio automation <house.yaml> <command> [name] [options]
Automation drafts chosen by place: the trigger is a thing in the model, the targets are things, rooms or floors.
Drafts are private files of the project (private/automations/<name>.yaml; a loose house: <house>.automations/).
Nothing here contacts Home Assistant.

  list                          the drafts, each with its trigger and whether it resolves
  new <name> --when T [--when T] [--if C]... --do A [--do A]... [--title TEXT] [--force]
  new <name> --from draft.yaml  [--force]     (a draft file as is; places may be names)
  show <name>                   the draft file
  explain <name> [--json]       what it will do, in words, and what does not resolve
  resolve <name> [--out f.yaml] [--json]      the Home Assistant automation, entity ids from the model's bindings;
                                exit 2 when a reference was removed, is unbound or an action is unsupported
  simulate <name> --events f.json [--quiet] [--json]   what it would do when, for a list of state changes; no live effects
  install <name> --reviewed HASH [--out f.yaml]  write the reviewed YAML (HASH from resolve) to a file and print how to
                                add it to Home Assistant. Refused when the rule changed since the review or has problems.

Places: a model id (ground/hall, hall-ceiling, ground.front-door, floor:ground), a room key or a name ("Hall").
  --when motion:<place> | occupied:<place>[,for=2m] | vacant:<place>,for=10m | opened:<door> | closed:<door>[,for=5m]
         pressed:<thing> | sun:sunset[,offset=-30m] | time:07:00
  --if   between:sunset..23:00 | dark:<room><30 (or dark:<room>,below=30[,sensor=<thing>]) | someone-home | nobody-home
  --do   turn_on:<place>[+<place>][,for=5m][,brightness=80][,only=lamp|any] | turn_off:... | toggle:...
         (a room or floor means its lamps; only=any adds other switchable things)
Events (--events): {"start"?, "until"?, "sun": {"sunrise": "08:40", "sunset": "14:50"}, "states": {entity: value},
  "events": [{"at": "2026-12-24T17:00", "entity_id": "binary_sensor.x" | "thing": "<model id>", "state": "on"}]}
  or a recorded {"history": {entity: [{"state", "at"}]}} (GET /api/ha/history). Local times, no zone.`;

const fail = (status: number, code: string, message: string) => new CliFailure(status, { code, message });

export interface Loaded { file: string; house: House; raw: any; ix: ModelIndex; dir: string }

export function loadFor(houseFile: string): Loaded {
  const file = resolve(houseFile);
  let text: string;
  try { text = readFileSync(file, 'utf8'); } catch (e) { throw fail(1, 'read_failed', `cannot read ${houseFile}: ${(e as Error).message}`); }
  const loaded = loadHouse(text, { dir: dirname(file), lenient: true });
  if (loaded.problems.length) throw fail(2, 'invalid_house', `${houseFile}: ${problemText(loaded.problems)}`);
  const raw = loaded.document.raw();
  return { file, house: loaded.house, raw, ix: modelIndex(loaded.house, raw), dir: openProject(file).paths.automations };
}

/** The drafts folder, refusing a link anywhere in it (it is private and written to). */
function draftDir(l: Loaded, create = false): string {
  if (existsSync(l.dir)) {
    if (lstatSync(l.dir).isSymbolicLink()) throw fail(2, 'path_refused', 'the automations folder is a symlink');
  } else if (create) mkdirSync(l.dir, { recursive: true, mode: 0o700 });
  return l.dir;
}
const checkName = (name: string | undefined): string => {
  if (!name || !NAME_RE.test(name)) throw fail(2, 'invalid_input', 'a draft name is lower case letters, digits and -, up to 64 characters (hall-motion-lights)');
  return name;
};
const draftFile = (l: Loaded, name: string) => join(draftDir(l), `${checkName(name)}.yaml`);

export function readStored(l: Loaded, name: string): Draft {
  const f = draftFile(l, name);
  if (!existsSync(f)) throw fail(1, 'not_found', `no draft '${name}'. automation <house> list shows them`);
  if (lstatSync(f).isSymbolicLink()) throw fail(2, 'path_refused', `draft '${name}' is a symlink`);
  let v: unknown;
  try { v = parse(readFileSync(f, 'utf8')); } catch (e) { throw fail(2, 'invalid_draft', `${name}: ${(e as Error).message}`); }
  return readDraft(v, name).draft;
}

export function listDrafts(l: Loaded): { name: string; title: string; ok: boolean; errors: number; warnings: number; explain: string }[] {
  const dir = draftDir(l);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith('.yaml') && !f.endsWith('.ha.yaml') && NAME_RE.test(f.slice(0, -5))).sort().map((f) => {
    const name = f.slice(0, -5);
    const r = resolveDraft(l.house, l.raw, readStored(l, name), l.ix);
    return { name, title: r.title, ok: r.ok, errors: r.problems.filter((p) => p.severity === 'error').length, warnings: r.problems.filter((p) => p.severity === 'warning').length, explain: r.explain.split('\n')[0] };
  });
}

/** Store a draft (its places turned into model ids). Refuses one that does not read or names unknown places. */
export function saveDraft(l: Loaded, value: unknown, name: string, force = false): { file: string; draft: Draft; resolved: Resolved } {
  checkName(name);
  const { draft, problems } = readDraft({ ...(value as object), name }, name);
  const all: Problem[] = [...problems, ...canonicalize(draft, l.ix)];
  const bad = all.filter((p) => p.severity === 'error');
  if (bad.length) throw new CliFailure(2, { code: 'invalid_draft', message: bad.map((p) => `${p.at}: ${p.message}`).join('; ').slice(0, 1200), problems: bad });
  const file = join(draftDir(l, true), `${name}.yaml`);
  if (existsSync(file) && !force) throw fail(1, 'exists', `draft '${name}' exists; --force replaces it`);
  if (existsSync(file) && lstatSync(file).isSymbolicLink()) throw fail(2, 'path_refused', `draft '${name}' is a symlink`);
  writeFileSync(file, draftYaml(draft), { mode: 0o600 });
  return { file, draft, resolved: resolveDraft(l.house, l.raw, draft, l.ix) };
}

/** `kind:value[,key=value]...` from the command line. */
function spec(text: string, kinds: readonly string[], what: string): Record<string, any> {
  const i = text.indexOf(':');
  const kind = (i < 0 ? text : text.slice(0, i)).replace(/-/g, '_'), rest = i < 0 ? '' : text.slice(i + 1);
  if (!kinds.includes(kind)) throw fail(2, 'invalid_input', `unknown ${what} '${kind}'. One of: ${kinds.join(', ')}`);
  const [value, ...opts] = kind === 'time' ? [rest] : rest.split(',');
  const out: Record<string, any> = {};
  if (kind === 'someone_home' || kind === 'nobody_home') out[kind] = true;
  else if (kind === 'between') out.between = value.split('..');
  else if (kind === 'dark' && value.includes('<')) { const [p, b] = value.split('<'); out.dark = p; out.below = Number(b); }
  else if (ACTIONS.includes(kind as any)) { const ts = value.split('+').filter(Boolean); out[kind] = ts.length === 1 ? ts[0] : ts; }
  else out[kind] = value;
  for (const o of opts) {
    const [k, v] = o.split('=');
    if (!k || v === undefined) throw fail(2, 'invalid_input', `'${o}' is not key=value`);
    out[k] = /^-?\d+(\.\d+)?$/.test(v) && k !== 'for' && k !== 'offset' ? Number(v) : v;
  }
  return out;
}

export function explainOf(l: Loaded, name: string) {
  const r = resolveDraft(l.house, l.raw, readStored(l, name), l.ix);
  return { name, title: r.title, ok: r.ok, explain: r.explain, problems: r.problems, review: r.review };
}

/** A simulation's events from parsed JSON, against a stored draft. */
export function simulateDraft(l: Loaded, name: string, input: SimInput): { resolved: Resolved; report: SimReport } {
  const resolved = resolveDraft(l.house, l.raw, readStored(l, name), l.ix);
  const things: Record<string, string> = {};
  for (const t of l.ix.things.values()) if (t.entities[0]) things[t.id] = t.entities[0];
  try { return { resolved, report: simulate(resolved.automation, input, { names: resolved.names, things }) }; }
  catch (e) { if (e instanceof SimError) throw fail(2, 'invalid_events', e.message); throw e; }
}

/** Where an install puts a rule. Home Assistant itself is not an adapter here: adding it there is the owner's step. */
export interface InstallAdapter { describe: string; put(id: string, yaml: string, config: Record<string, any>): Promise<void> }
export const fileAdapter = (path: string): InstallAdapter => ({
  describe: path,
  async put(_id, yaml) { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, yaml, { mode: 0o600 }); },
});

/** The reviewed step: only the rule whose review hash the owner saw, and only without problems. */
export async function installResolved(r: Resolved, reviewed: string | undefined, adapter: InstallAdapter): Promise<{ id: string; review: string; to: string }> {
  if (!r.ok) throw new CliFailure(2, { code: 'not_ready', message: `${r.name} has problems: ${r.problems.filter((p) => p.severity === 'error').map((p) => p.message).join('; ')}`.slice(0, 1200) });
  if (!reviewed) throw fail(2, 'review_required', `install needs --reviewed ${r.review}: run resolve first, read the rule, then install it`);
  if (reviewed !== r.review) throw fail(2, 'review_stale', `the rule changed since the review (it is ${r.review} now, the review was ${reviewed}); resolve it again and review it`);
  await adapter.put(r.automation.id, automationYaml(r), r.automation);
  return { id: r.automation.id, review: r.review, to: adapter.describe };
}

const INSTALL_HOW = (file: string, id: string) => `To add it to Home Assistant (a step this program does not take):
  - Settings → Automations & scenes → Create automation → ⋮ → Edit in YAML, paste the entry from ${file} (without the leading "- "), Save; or
  - append the entry to automations.yaml in the HA config folder, then Developer tools → YAML → Reload automations.
Its id is ${id}; installing it again replaces it. Disable or delete it in HA to undo.`;

function problemsText(ps: Problem[]): string {
  return ps.map((p) => `  ${p.severity === 'error' ? 'error' : 'warn '} ${p.code.padEnd(11)} ${p.at}: ${p.message}`).join('\n');
}

export async function runAutomation(argv: string[]): Promise<number> {
  const pos: string[] = [], when: string[] = [], ifs: string[] = [], dos: string[] = [];
  const opt: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { console.log(HELP); return 0; }
    if (a === '--when') when.push(argv[++i] ?? '');
    else if (a === '--if') ifs.push(argv[++i] ?? '');
    else if (a === '--do') dos.push(argv[++i] ?? '');
    else if (['--title', '--from', '--out', '--events', '--reviewed'].includes(a)) opt[a.slice(2)] = argv[++i] ?? '';
    else if (['--json', '--force', '--quiet'].includes(a)) opt[a.slice(2)] = true;
    else if (a.startsWith('--')) { console.error(`automation: unknown flag ${a}\n${HELP}`); return 2; }
    else pos.push(a);
  }
  const [house, cmd, name] = pos;
  if (!house || !cmd) { console.error(HELP); return 2; }
  const json = opt.json === true;
  try {
    const l = loadFor(house);
    if (cmd === 'list') {
      const rows = listDrafts(l);
      console.log(json ? JSON.stringify({ version: 1, drafts: rows }) : rows.map((r) => `${r.name}  ${r.ok ? 'ready' : `${r.errors} problem(s)`}${r.warnings ? `, ${r.warnings} warning(s)` : ''}\n  ${r.explain}`).join('\n') || `no drafts in ${l.dir}`);
      return 0;
    }
    if (!name) throw fail(2, 'invalid_input', `${cmd} needs a draft name`);
    if (cmd === 'new') {
      let value: Record<string, any>;
      if (typeof opt.from === 'string') {
        if (when.length || ifs.length || dos.length) throw fail(2, 'invalid_input', '--from takes the whole draft; leave out --when, --if and --do');
        try { value = parse(readFileSync(opt.from, 'utf8')) ?? {}; } catch (e) { throw fail(1, 'read_failed', `cannot read ${opt.from}: ${(e as Error).message}`); }
      } else {
        if (!when.length || !dos.length) throw fail(2, 'invalid_input', 'new needs --when and --do (or --from a draft file)');
        value = { trigger: when.map((w) => spec(w, TRIGGERS, 'trigger')), conditions: ifs.map((c) => spec(c, CONDITIONS, 'condition')), actions: dos.map((d) => spec(d, ACTIONS, 'action')) };
      }
      if (typeof opt.title === 'string') value.title = opt.title;
      const { file, resolved } = saveDraft(l, value, name, opt.force === true);
      if (json) console.log(JSON.stringify({ version: 1, file, name, ok: resolved.ok, explain: resolved.explain, problems: resolved.problems, review: resolved.review }));
      else console.log(`saved ${file}\n${resolved.explain}`);
      return resolved.ok ? 0 : 2;
    }
    if (cmd === 'show') { process.stdout.write(draftYaml(readStored(l, name))); return 0; }
    if (cmd === 'explain') {
      const r = explainOf(l, name);
      console.log(json ? JSON.stringify({ version: 1, ...r }) : `${r.title}\n${r.explain.split('\n')[0]}${r.problems.length ? `\n${problemsText(r.problems)}` : ''}`);
      return r.ok ? 0 : 2;
    }
    if (cmd === 'resolve') {
      const r = resolveDraft(l.house, l.raw, readStored(l, name), l.ix);
      const yaml = automationYaml(r);
      if (typeof opt.out === 'string') writeFileSync(opt.out, yaml);
      if (json) console.log(JSON.stringify({ version: 1, name, ok: r.ok, review: r.review, problems: r.problems, automation: r.automation }));
      else {
        if (typeof opt.out !== 'string') process.stdout.write(yaml);
        console.error(`${r.ok ? 'ready' : 'NOT READY'} · review ${r.review}${typeof opt.out === 'string' ? ` · written to ${opt.out}` : ''}${r.problems.length ? `\n${problemsText(r.problems)}` : ''}${r.ok ? `\ninstall: home-studio automation ${house} install ${name} --reviewed ${r.review}` : ''}`);
      }
      return r.ok ? 0 : 2;
    }
    if (cmd === 'simulate') {
      if (typeof opt.events !== 'string') throw fail(2, 'invalid_input', 'simulate needs --events f.json');
      let input: SimInput;
      try { input = JSON.parse(readFileSync(opt.events, 'utf8')); } catch (e) { throw fail(1, 'read_failed', `cannot read ${opt.events}: ${(e as Error).message}`); }
      const { resolved, report } = simulateDraft(l, name, input);
      if (json) console.log(JSON.stringify({ version: 1, name, ok: resolved.ok, problems: resolved.problems, ...report }));
      else console.log(`${resolved.title} (simulated; nothing is sent to Home Assistant)\n${simText(report, { events: opt.quiet !== true })}${resolved.problems.length ? `\n${problemsText(resolved.problems)}` : ''}`);
      return 0;
    }
    if (cmd === 'install') {
      const r = resolveDraft(l.house, l.raw, readStored(l, name), l.ix);
      const out = typeof opt.out === 'string' ? resolve(opt.out) : join(draftDir(l, true), `${name}.ha.yaml`);
      const done = await installResolved(r, typeof opt.reviewed === 'string' ? opt.reviewed : undefined, fileAdapter(out));
      console.log(json ? JSON.stringify({ version: 1, ...done, file: out }) : `wrote ${out} (review ${done.review})\n${INSTALL_HOW(out, done.id)}`);
      return 0;
    }
    throw fail(2, 'invalid_input', `unknown command '${cmd}'. One of: list, new, show, explain, resolve, simulate, install`);
  } catch (e) {
    if (e instanceof CliFailure) { console.error(json ? JSON.stringify(e.body) : `automation: ${e.message}`); return e.status; }
    console.error(`automation: ${e instanceof Error ? e.message : e}`);
    return 1;
  }
}
