// K9 (#286): automation drafts by place. The hall-motion lighting rule resolves to the model's entity ids, explains
// itself, flags a removed target and simulates; install is a separate reviewed step against a fake, never HA.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { runJob } from '../src/cli/mcp/job.ts';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import { loadHouse } from '../src/core/index.ts';
import { automationYaml, betweenCondition, canonicalize, modelIndex, readDraft, resolveDraft, seconds, type Draft } from '../src/core/automation-draft.ts';
import { simulate, SimError } from '../src/core/automation-sim.ts';
import { installResolved, type InstallAdapter } from '../src/cli/automation.ts';
import { isPrivatePath, openProject } from '../src/io/project.ts';

const FIXTURE = resolve(import.meta.dir, 'fixtures/automation/house.yaml');   // public, synthetic
const MAIN = resolve(import.meta.dir, '../src/cli/main.ts');
const load = (text = readFileSync(FIXTURE, 'utf8')) => { const l = loadHouse(text, { dir: resolve(import.meta.dir, 'fixtures/automation'), lenient: true }); return { house: l.house, raw: l.document.raw() }; };
const withoutWallLamp = (text: string) => text.replace(/^ {6}- \{id: hall-wall,.*\n/m, '');

/** "Turn on the hall lights when someone walks in", as an agent would draft it: by place, by name. */
const hallRule = (): Draft => readDraft({
  name: 'hall-motion-lights', title: 'Hall lights on motion',
  trigger: [{ motion: 'Hall' }],
  conditions: [{ between: ['sunset', '23:00'] }, { dark: 'Hall', below: 30 }, 'someone_home'],
  actions: [{ turn_on: 'the Hall', for: '5m' }],
}).draft;

describe('resolve', () => {
  test('the hall-motion rule resolves to the entities the model binds', () => {
    const { house, raw } = load(), ix = modelIndex(house, raw), d = hallRule();
    expect(canonicalize(d, ix)).toEqual([]);
    expect(d.trigger).toEqual([{ motion: 'ground/hall' }]);
    expect(d.names).toEqual({ 'ground/hall': 'Hall' });
    const r = resolveDraft(house, raw, d, ix);
    expect(r.ok).toBe(true);
    expect(r.automation.mode).toBe('restart');
    expect(r.automation.triggers).toEqual([{ trigger: 'state', entity_id: ['binary_sensor.hall_motion'], to: 'on' }]);
    expect(r.automation.conditions).toEqual([
      { condition: 'and', conditions: [{ condition: 'sun', after: 'sunset' }, { condition: 'time', before: '23:00:00' }] },
      { condition: 'numeric_state', entity_id: 'sensor.hall_illuminance', below: 30 },
      { condition: 'numeric_state', entity_id: 'zone.home', above: 0 },
    ]);
    const lamps = ['light.hall_ceiling', 'light.hall_mirror', 'light.hall_wall'];
    expect(r.automation.actions).toEqual([
      { action: 'light.turn_on', target: { entity_id: lamps } }, { delay: '00:05:00' }, { action: 'light.turn_off', target: { entity_id: lamps } }]);
    // the unbound lamp in the hall is named, not silently dropped; the living room's lamp is not in it
    expect(r.problems).toEqual([expect.objectContaining({ severity: 'warning', code: 'unbound', ref: 'hall-spare' })]);
    expect(JSON.stringify(r.automation)).not.toContain('living');
    // HA reads YAML 1.1: "on" must be quoted
    const yaml = automationYaml(r);
    expect(yaml).toContain('to: "on"');
    expect(parse(yaml, { version: '1.1' })[0].triggers[0].to).toBe('on');
  });

  test('explain says what it will do in plain words', () => {
    const { house, raw } = load(), d = hallRule();
    canonicalize(d, modelIndex(house, raw));
    expect(resolveDraft(house, raw, d).explain.split('\n')[0]).toBe('When motion is detected in the Hall, if it is between sunset and 23:00, the Hall is darker than 30 lx and someone is home: '
      + 'turn on the 3 lamps in the Hall for 5 minutes, then turn them off again. A new trigger while it waits starts the wait again.');
  });

  test('a removed target is flagged by the name it had, and the rule is not ready', () => {
    const { house, raw } = load(), d = readDraft({ name: 'hall-two', trigger: [{ opened: 'Front door' }], actions: [{ turn_on: ['Hall ceiling', 'Hall wall lamp'] }] }).draft;
    expect(canonicalize(d, modelIndex(house, raw))).toEqual([]);
    expect(d.trigger).toEqual([{ opened: 'ground.front-door' }]);
    expect(resolveDraft(house, raw, d).ok).toBe(true);
    const after = load(withoutWallLamp(readFileSync(FIXTURE, 'utf8')));
    const r = resolveDraft(after.house, after.raw, d);
    expect(r.ok).toBe(false);
    expect(r.problems).toEqual([{ severity: 'error', code: 'removed', at: 'actions[0]', ref: 'hall-wall', message: "'Hall wall lamp' (hall-wall) is no longer in the model" }]);
    expect(r.explain).toContain("Not ready: 'Hall wall lamp' (hall-wall) is no longer in the model");
    expect(r.automation.actions).toEqual([{ action: 'light.turn_on', target: { entity_id: ['light.hall_ceiling'] } }]);
    expect(r.automation.triggers).toEqual([{ trigger: 'state', entity_id: ['binary_sensor.front_door'], to: 'on' }]);
  });

  test('unsupported actions, unbound things and unknown places are flagged', () => {
    const { house, raw } = load(), ix = modelIndex(house, raw);
    const lock = readDraft({ name: 'x', trigger: [{ time: '07:00' }], actions: [{ lock: 'ground.front-door' }] });
    expect(lock.problems).toEqual([expect.objectContaining({ code: 'unsupported', at: 'actions[0]' })]);
    const sensor = resolveDraft(house, raw, readDraft({ name: 'x', trigger: [{ time: '07:00' }], actions: [{ turn_on: 'hall-lux' }] }).draft, ix);
    expect(sensor.ok).toBe(false);
    expect(sensor.problems[0]).toEqual(expect.objectContaining({ severity: 'error', code: 'unsupported', ref: 'sensor.hall_illuminance' }));
    const spare = resolveDraft(house, raw, readDraft({ name: 'x', trigger: [{ pressed: 'hall-button' }], actions: [{ turn_on: 'hall-spare' }] }).draft, ix);
    expect(spare.problems.map((p) => [p.severity, p.code])).toEqual([['warning', 'unbound'], ['error', 'unbound']]);
    expect(spare.automation.triggers).toEqual([{ trigger: 'state', entity_id: ['event.hall_button'], not_to: ['unavailable', 'unknown'] }]);
    const dark = resolveDraft(house, raw, readDraft({ name: 'x', trigger: [{ time: '07:00' }], conditions: [{ dark: 'ground/living', below: 10 }], actions: [{ turn_on: 'ground/living' }] }).draft, ix);
    expect(dark.problems.map((p) => p.code)).toEqual(['no-sensor']);
    const d = readDraft({ name: 'x', trigger: [{ motion: 'Attic' }], actions: [{ turn_on: 'Hall' }] }).draft;
    expect(canonicalize(d, ix)).toEqual([expect.objectContaining({ code: 'not-found', ref: 'Attic' })]);
  });

  test('time windows across midnight become an or', () => {
    expect(betweenCondition('sunset', '06:00')).toEqual({ condition: 'or', conditions: [{ condition: 'sun', after: 'sunset' }, { condition: 'time', before: '06:00:00' }] });
    expect(betweenCondition('22:00', '06:00')).toEqual({ condition: 'time', after: '22:00:00', before: '06:00:00' });
    expect(betweenCondition('sunrise', 'sunset')).toEqual({ condition: 'sun', after: 'sunrise', before: 'sunset' });
    expect(betweenCondition('sunset', 'sunrise')).toEqual({ condition: 'or', conditions: [{ condition: 'sun', after: 'sunset' }, { condition: 'sun', before: 'sunrise' }] });
    expect([seconds('5m'), seconds('1h30m'), seconds('00:05:00'), seconds('-30m'), seconds('x')]).toEqual([300, 5400, 300, -1800, NaN]);
  });
});

describe('simulate', () => {
  const ready = () => { const { house, raw } = load(), d = hallRule(); canonicalize(d, modelIndex(house, raw)); return resolveDraft(house, raw, d); };
  const motion = (at: string, state: string) => ({ at: `2026-12-24T${at}`, entity_id: 'binary_sensor.hall_motion', state });

  test('the hall rule: blocked in daylight, on at dusk, restarted by new motion, off five minutes after the last', () => {
    const r = ready();
    const rep = simulate(r.automation, {
      sun: { sunrise: '08:40', sunset: '14:50' }, states: { 'sensor.hall_illuminance': 5, 'zone.home': 1 },
      events: [motion('14:00', 'on'), motion('14:01', 'off'), { at: '2026-12-24T17:00', thing: 'ground:motion:0', state: 'on' }, motion('17:01', 'off'),
        motion('17:03', 'on'), motion('17:04', 'off'), motion('23:30', 'on')],
    }, { names: r.names, things: { 'ground:motion:0': 'binary_sensor.hall_motion' } });
    const acts = rep.steps.filter((s) => s.kind !== 'event').map((s) => `${s.at.slice(11, 16)} ${s.kind}`);
    expect(acts).toEqual(['14:00 blocked', '17:00 trigger', '17:00 call', '17:00 wait', '17:03 restart', '17:03 call', '17:03 wait', '17:08 call', '17:08 done', '23:30 blocked']);
    expect(rep.steps.find((s) => s.kind === 'blocked')!.text).toBe('Hall motion sensor → on, but it is 14:00, not after sunset');
    expect(rep.steps.filter((s) => s.kind === 'call').map((s) => s.text)).toEqual([
      'turn on Hall ceiling, Hall mirror light, Hall wall lamp (light.turn_on)', 'turn on Hall ceiling, Hall mirror light, Hall wall lamp (light.turn_on)',
      'turn off Hall ceiling, Hall mirror light, Hall wall lamp (light.turn_off)']);
    expect([rep.runs, rep.calls, rep.blocked]).toEqual([2, 3, 2]);
    expect(rep.final['light.hall_ceiling']).toBe('off');
    expect(rep.notes).toEqual([]);
  });

  test('a bright hall or an empty house blocks it; a recorded history works as events', () => {
    const r = ready();
    const bright = simulate(r.automation, { sun: { sunrise: '08:40', sunset: '14:50' }, states: { 'sensor.hall_illuminance': 120, 'zone.home': 1 }, events: [motion('17:00', 'on')] }, { names: r.names });
    expect(bright.steps.at(-1)!.text).toBe('Hall motion sensor → on, but Hall light sensor is 120, not below 30');
    const away = simulate(r.automation, { states: { 'sensor.hall_illuminance': 5, 'zone.home': 0 },
      history: { 'binary_sensor.hall_motion': [{ state: 'off', at: '2026-12-24T18:59:00' }, { state: 'on', at: '2026-12-24T19:00:00' }] } }, { names: r.names });
    expect(away.steps.at(-1)!.text).toBe('Hall motion sensor → on, but people home is 0, not above 0');
    expect(away.notes[0]).toContain('assumed sunrise 06:00 and sunset 18:00');
    expect(() => simulate(r.automation, { start: '2026-12-24T10:00', events: [{ at: '2026-12-24T17:00+01:00', entity_id: 'x.y', state: 'on' }] })).toThrow(SimError);
  });

  test('vacant for, time triggers and single mode', () => {
    const { house, raw } = load();
    const d = readDraft({ name: 'x', trigger: [{ vacant: 'Hall', for: '10m' }, { time: '23:30' }], actions: [{ turn_off: 'Hall' }] }).draft;
    canonicalize(d, modelIndex(house, raw));
    const r = resolveDraft(house, raw, d);
    expect(r.automation.mode).toBe('single');
    expect(r.automation.triggers[0]).toEqual({ trigger: 'state', entity_id: ['binary_sensor.hall_motion'], to: 'off', for: '00:10:00' });
    const rep = simulate(r.automation, { states: { 'binary_sensor.hall_motion': 'on' }, until: '2026-12-24T23:59', events: [motion('20:00', 'off'), motion('20:05', 'on'), motion('20:06', 'off')] }, { names: r.names });
    expect(rep.steps.filter((s) => s.kind === 'trigger').map((s) => `${s.at.slice(11, 16)} ${s.text}`)).toEqual(['20:16 Hall motion sensor → off for 10 minutes', '23:30 it is 23:30']);
  });
});

describe('install is a separate reviewed step', () => {
  test('only the reviewed rule, only when ready (fake HA adapter)', async () => {
    const got: { id: string; yaml: string }[] = [];
    const a: InstallAdapter = { describe: 'fake HA', async put(id, yaml) { got.push({ id, yaml }); } };
    const { house, raw } = load(), d = hallRule();
    canonicalize(d, modelIndex(house, raw));
    const r = resolveDraft(house, raw, d);
    await expect(installResolved(r, undefined, a)).rejects.toThrow(/--reviewed/);
    await expect(installResolved(r, 'abcdefabcdef', a)).rejects.toThrow(/changed since the review/);
    expect(got).toEqual([]);
    expect(await installResolved(r, r.review, a)).toEqual({ id: 'home_studio_hall_motion_lights', review: r.review, to: 'fake HA' });
    expect(got[0].yaml).toBe(automationYaml(r));
    const broken = resolveDraft(house, raw, { ...d, actions: [{ turn_on: 'gone-lamp' }] });
    await expect(installResolved(broken, broken.review, a)).rejects.toThrow(/has problems/);
    expect(got.length).toBe(1);
  });
});

describe('cli', () => {
  let base: string, house: string;
  beforeAll(async () => { base = await mkdtemp(join(tmpdir(), 'hs-auto-')); house = join(base, 'house.yaml'); await copyFile(FIXTURE, house); });
  afterAll(() => rm(base, { recursive: true, force: true }));
  const run = (...args: string[]) => {
    const p = Bun.spawnSync([process.execPath, MAIN, 'automation', house, ...args], { cwd: base, env: { ...process.env, HOME_STUDIO_CACHE: join(base, 'cache') } });
    return { status: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
  };

  test('new, list, explain, resolve, simulate, install', async () => {
    const made = run('new', 'hall-motion-lights', '--title', 'Hall lights on motion', '--when', 'motion:Hall', '--if', 'between:sunset..23:00', '--if', 'dark:Hall<30', '--if', 'someone-home', '--do', 'turn_on:Hall,for=5m');
    expect(made.status).toBe(0);
    const file = join(base, 'house.automations', 'hall-motion-lights.yaml');
    expect(parse(await readFile(file, 'utf8'))).toEqual(expect.objectContaining({ trigger: [{ motion: 'ground/hall' }], actions: [{ turn_on: 'ground/hall', for: '5m' }] }));
    expect(isPrivatePath(openProject(house), file)).toBe(true);
    expect(run('new', 'hall-motion-lights', '--when', 'motion:Hall', '--do', 'turn_on:Hall').status).toBe(1);   // exists
    expect(run('list').out).toContain('hall-motion-lights  ready, 1 warning(s)');
    expect(run('explain', 'hall-motion-lights').out).toContain('turn on the 3 lamps in the Hall for 5 minutes');
    const j = JSON.parse(run('resolve', 'hall-motion-lights', '--json').out);
    expect(j.automation.actions[0].target.entity_id).toEqual(['light.hall_ceiling', 'light.hall_mirror', 'light.hall_wall']);
    await writeFile(join(base, 'ev.json'), JSON.stringify({ sun: { sunrise: '08:40', sunset: '14:50' }, states: { 'sensor.hall_illuminance': 3, 'zone.home': 2 },
      events: [{ at: '2026-12-24T17:00', thing: 'ground:motion:0', state: 'on' }] }));
    const sim = run('simulate', 'hall-motion-lights', '--events', 'ev.json', '--quiet');
    expect(sim.status).toBe(0);
    expect(sim.out).toContain('2026-12-24 17:05:00  → turn off Hall ceiling, Hall mirror light, Hall wall lamp (light.turn_off)');
    expect(run('install', 'hall-motion-lights').status).toBe(2);
    const inst = run('install', 'hall-motion-lights', '--reviewed', j.review);
    expect(inst.status).toBe(0);
    expect(inst.out).toContain('Edit in YAML');
    expect(await readFile(join(base, 'house.automations', 'hall-motion-lights.ha.yaml'), 'utf8')).toContain('id: home_studio_hall_motion_lights');
    expect(run('list').out.match(/^\S+ {2}/gm)).toEqual(['hall-motion-lights  ']);   // the installed YAML is not a draft
    // removing a lamp the draft names makes resolve fail with exit 2
    expect(run('new', 'two', '--when', 'pressed:Hall button', '--do', 'toggle:hall-wall+hall-ceiling').status).toBe(0);
    await writeFile(house, withoutWallLamp(await readFile(house, 'utf8')));
    const gone = run('resolve', 'two');
    expect(gone.status).toBe(2);
    expect(gone.err).toContain("removed     actions[0]: 'Hall wall lamp' (hall-wall) is no longer in the model");
  });

  test('a project folder keeps drafts in private/automations', async () => {
    const dir = join(base, 'P.hstudio');
    await mkdir(dir);
    await writeFile(join(dir, 'project.yaml'), 'format: home-studio-project\nversion: 1\nid: p-test\nhouse: house.yaml\n');
    await copyFile(FIXTURE, join(dir, 'house.yaml'));
    expect(openProject(dir).paths.automations).toBe(join(dir, 'private', 'automations'));
    const p = Bun.spawnSync([process.execPath, MAIN, 'automation', dir, 'new', 'x', '--when', 'time:07:00', '--do', 'turn_on:Hall'], { cwd: base });
    expect(p.exitCode).toBe(0);
    expect(existsSync(join(dir, 'private', 'automations', 'x.yaml'))).toBe(true);
  });
});

describe('mcp tool', () => {
  let root: string;
  beforeAll(async () => { root = await realpath(await mkdtemp(join(tmpdir(), 'hs-auto-mcp-'))); await copyFile(FIXTURE, join(root, 'house.yaml')); });
  afterAll(() => rm(root, { recursive: true, force: true }));
  const call = async (args: Record<string, any>) => {
    const r = await runJob({ tool: 'automation', args, root });
    return { error: r.isError, text: r.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n') };
  };

  test('an agent drafts "turn on the hall lights when someone walks in" and never touches the house or HA', async () => {
    const before = await readFile(join(root, 'house.yaml'), 'utf8');
    expect((await call({ action: 'help' })).text).toContain('Triggers: motion');
    const made = await call({ action: 'draft', name: 'hall-motion-lights', draft: { trigger: [{ motion: 'Hall' }], actions: [{ turn_on: 'Hall', for: '5m' }] } });
    expect(made.error).toBeUndefined();
    expect(JSON.parse(made.text)).toEqual(expect.objectContaining({ ok: true, explain: expect.stringContaining('When motion is detected in the Hall: turn on the 3 lamps in the Hall for 5 minutes') }));
    expect(JSON.parse((await call({ action: 'list' })).text).drafts.map((d: any) => d.name)).toEqual(['hall-motion-lights']);
    const res = await call({ action: 'resolve', name: 'hall-motion-lights' });
    expect(res.text).toContain('- light.hall_wall');
    expect(res.text).toContain('not available here');
    const sim = JSON.parse((await call({ action: 'simulate', name: 'hall-motion-lights', events: { events: [{ at: '2026-12-24T17:00', thing: 'ground:motion:0', state: 'on' }] } })).text);
    expect(sim.calls).toBe(2);
    const bad = await call({ action: 'draft', name: 'x', draft: { trigger: [{ motion: 'Attic' }], actions: [{ turn_on: 'Hall' }] } });
    expect(bad.error).toBe(true);
    expect(JSON.parse(bad.text).error.code).toBe('invalid_draft');
    expect((await call({ action: 'install', name: 'x' })).error).toBe(true);   // no install over MCP
    expect(await readFile(join(root, 'house.yaml'), 'utf8')).toBe(before);
    expect(existsSync(join(root, 'house.automations', 'hall-motion-lights.yaml'))).toBe(true);
  });
});
