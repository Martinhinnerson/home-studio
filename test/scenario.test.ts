// Q5 (#327): the isolated scenario simulator. Scenarios read and run against drafts and exported automations; the
// built-ins are made from any house's bindings; and it is isolated: no import reaches src/ha or the network, and
// every built-in runs with fetch and WebSocket made to throw.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { modelIndex } from '../src/core/automation-draft.ts';
import { builtinScenarios, BUILTINS, readAutomations, readScenario, runScenario, ScenarioError, unsupportedParts, type Rule } from '../src/core/scenario.ts';

const ROOT = resolve(import.meta.dir, '..');
const FIX = resolve(import.meta.dir, 'fixtures/scenario');
const MAIN = resolve(ROOT, 'src/cli/main.ts');
const AUTOS = join(FIX, 'automations.yaml');
const ixOf = (file: string) => { const l = loadHouse(readFileSync(file, 'utf8'), { dir: dirname(file), lenient: true }); return modelIndex(l.house, l.document.raw()); };
const rule = (id: string, config: Record<string, any>): Rule => ({ id, title: id, source: 'test', config });
const opts = { date: '2026-12-24', sun: { sunrise: '08:00', sunset: '16:00', from: 'test' } };

describe('read', () => {
  test('a scenario file: times, on/off from YAML booleans, expectations', () => {
    const s = readScenario({ start: '17:55', until: '18:30', states: { 'binary_sensor.d': false },
      timeline: [{ at: '18:02', set: { 'binary_sensor.d': true }, note: 'door' }],
      expect: [{ by: '18:05', service: 'light.turn_on', target: 'light.h' }, { state: { 'light.h': 'on' } }, { notify: 'door', not: true }] }, 'x');
    expect(s.states).toEqual({ 'binary_sensor.d': 'off' });
    expect(s.timeline).toEqual([{ at: '18:02', set: { 'binary_sensor.d': 'on' }, note: 'door' }]);
    expect(s.expect[2]).toEqual({ notify: 'door', not: true });
    expect(() => readScenario({ timeline: [{ at: '25:00', set: {} }] }, 'bad')).toThrow(ScenarioError);
    expect(() => readScenario({ expect: [{ by: '18:00' }] }, 'bad')).toThrow(/service, state or notify/);
  });

  test('exported automations: a list, {automation: [...]} or one', () => {
    expect(readAutomations([{ id: 'a', alias: 'A' }], 'f').map((r) => r.id)).toEqual(['a']);
    expect(readAutomations({ automation: [{ alias: 'B' }] }, 'f')[0]).toMatchObject({ id: 'f#1', title: 'B' });
    expect(readAutomations({ id: 'c', triggers: [] }, 'f')).toHaveLength(1);
  });

  test('unsupported parts are named, not guessed', () => {
    expect(unsupportedParts({ triggers: [{ trigger: 'template', value_template: '{{ x }}' }], actions: [] })).toEqual(['templates in triggers or conditions', 'trigger 1: template triggers']);
    expect(unsupportedParts({ triggers: [{ trigger: 'state', entity_id: 'a.b', attribute: 'x' }], actions: [{ choose: [] }], mode: 'queued' }))
      .toEqual(['mode queued', 'trigger 1: state with attribute', 'action 1: choose actions']);
    expect(unsupportedParts({ triggers: [{ trigger: 'time', at: 'input_datetime.x' }], actions: [{ action: 'light.turn_on', target: { area_id: 'hall' } }] }))
      .toEqual(['trigger 1: time at an entity', 'action 1: targets by area, device, floor or label']);
    expect(unsupportedParts({ triggers: [{ platform: 'numeric_state', entity_id: 'sensor.t', above: 3, for: '5m' }], conditions: [{ condition: 'not', conditions: [{ condition: 'time', weekday: ['sat'] }] }],
      actions: [{ condition: 'state', entity_id: 'a.b', state: 'on' }, { delay: '00:01:00' }, { service: 'notify.x', data: { message: '{{ now() }}' } }] })).toEqual([]);
  });
});

describe('run', () => {
  const scenario = (over: Record<string, any>) => readScenario({ start: '18:00', until: '19:00', ...over }, 't');

  test('state with for, numeric crossing, cascade, notify, expected vs actual', () => {
    const rules = [
      rule('door-open', { triggers: [{ trigger: 'state', entity_id: 'binary_sensor.door', to: 'on', for: '00:05:00' }], actions: [{ action: 'notify.phone', data: { message: 'Door open' } }] }),
      rule('cold', { triggers: [{ trigger: 'numeric_state', entity_id: 'sensor.temp', below: 18 }], actions: [{ action: 'switch.turn_on', target: { entity_id: 'switch.heater' } }] }),
      // a call from one rule triggers another
      rule('heater-light', { triggers: [{ trigger: 'state', entity_id: 'switch.heater', to: 'on' }], conditions: [{ condition: 'sun', after: 'sunset' }], actions: [{ action: 'light.turn_on', target: { entity_id: 'light.lamp' } }] }),
    ];
    const s = scenario({
      states: { 'binary_sensor.door': 'off', 'sensor.temp': '20', 'switch.heater': 'off', 'light.lamp': 'off' },
      timeline: [
        { at: '18:01', set: { 'binary_sensor.door': 'on' } }, { at: '18:03', set: { 'binary_sensor.door': 'off' } },   // closed before 5 min: no notify
        { at: '18:10', set: { 'binary_sensor.door': 'on' } },                                                            // stays open
        { at: '18:20', set: { 'sensor.temp': '19' } }, { at: '18:21', set: { 'sensor.temp': '17.5' } }, { at: '18:22', set: { 'sensor.temp': '17' } },   // crosses once
      ],
      expect: [
        { by: '18:16', notify: 'door' }, { by: '18:09', notify: true, not: true },
        { by: '18:25', service: 'light.turn_on', target: 'light.lamp' }, { by: '18:25', state: { 'switch.heater': 'on', 'light.lamp': 'on' } },
        { by: '18:20', service: 'switch.*' },   // too early: fails
      ],
    });
    const r = runScenario(s, rules, opts);
    expect(r.calls.map((c) => `${c.at.slice(11, 16)} ${c.rule} ${c.service}`)).toEqual(['18:15 door-open notify.phone', '18:21 cold switch.turn_on', '18:21 heater-light light.turn_on']);
    expect(r.expectations.map((e) => e.pass)).toEqual([true, true, true, true, false]);
    expect(r.expectations[4]).toMatchObject({ text: 'switch.* by 18:20', actual: 'no such call (1 other call(s))' });
    expect(r.pass).toBe(false);
    expect(r.steps.find((x) => x.kind === 'fire' && x.rule === 'cold')!.text).toBe('sensor.temp is 17.5, below 18');
    expect(r.rules.map((x) => x.fired)).toEqual([1, 1, 1]);
  });

  test('conditions block with a reason; sun and time triggers use the day; restart; unavailable targets are lost', () => {
    const rules = [
      rule('sunset', { triggers: [{ trigger: 'sun', event: 'sunset', offset: '-00:30:00' }], actions: [{ action: 'light.turn_on', target: { entity_id: 'light.porch' } }] }),
      rule('motion', { mode: 'restart', triggers: [{ trigger: 'state', entity_id: 'binary_sensor.m', to: 'on' }], conditions: [{ condition: 'numeric_state', entity_id: 'zone.home', above: 0 }],
        actions: [{ action: 'light.turn_on', target: { entity_id: 'light.hall' } }, { delay: '00:05:00' }, { action: 'light.turn_off', target: { entity_id: 'light.hall' } }] }),
      rule('tpl', { triggers: [{ trigger: 'template', value_template: '{{ true }}' }], actions: [] }),
    ];
    const s = readScenario({ start: '15:00', until: '16:00', states: { 'zone.home': 0, 'binary_sensor.m': 'off', 'light.hall': 'off', 'light.porch': 'unavailable' },
      timeline: [{ at: '15:10', set: { 'binary_sensor.m': 'on' } }, { at: '15:11', set: { 'binary_sensor.m': 'off', 'zone.home': 1 } },
        { at: '15:20', set: { 'binary_sensor.m': 'on' } }, { at: '15:21', set: { 'binary_sensor.m': 'off' } }, { at: '15:23', set: { 'binary_sensor.m': 'on' } }] }, 't');
    const r = runScenario(s, rules, opts);
    expect(r.steps.filter((x) => x.kind === 'blocked').map((x) => x.text)).toEqual(['binary_sensor.m → on, but people home is 0, not above 0']);
    expect(r.steps.filter((x) => x.kind === 'restart')).toHaveLength(1);
    expect(r.calls.map((c) => `${c.at.slice(11, 16)} ${c.service} ${c.targets.join()}${c.lost ? ' lost' : ''}`)).toEqual([
      '15:20 light.turn_on light.hall', '15:23 light.turn_on light.hall', '15:28 light.turn_off light.hall', '15:30 light.turn_on light.porch lost']);
    expect(r.rules.find((x) => x.id === 'tpl')).toMatchObject({ supported: false, fired: 0 });
    expect(r.final['light.porch']).toBe('unavailable');
    expect(r.notes).toContain('1 rule(s) not run: unsupported (see rules)');
  });

  test('a time before the start is the next day', () => {
    const r = runScenario(readScenario({ start: '23:50', until: '00:30', states: { 'light.x': 'on' }, timeline: [{ at: '00:10', set: { 'light.x': 'off' } }] }, 't'), [], opts);
    expect(r.steps[0].at).toBe('2026-12-25T00:10:00');
    expect(r.notes[0]).toContain('no automations');
  });
});

describe('built-ins', () => {
  test('made from the house: the front door, the hall light and motion, the leak sensor and valve', () => {
    const list = builtinScenarios(ixOf(join(FIX, 'house.yaml')), { sun: { sunrise: '08:15', sunset: '16:00' } });
    expect(list.map((s) => s.name)).toEqual([...BUILTINS]);
    expect(list.filter((s) => s.skipped)).toEqual([]);
    const by = Object.fromEntries(list.map((s) => [s.name, s]));
    expect(by.arrival.start).toBe('16:55');
    expect(by.arrival.expect).toEqual([{ by: '17:03', service: 'light.turn_on', target: 'light.hall_ceiling', note: 'Hall light' }]);
    expect(Object.keys(by.arrival.timeline.flatMap((c) => Object.keys(c.set)).reduce((a, k) => ({ ...a, [k]: 1 }), {}))).toEqual(['zone.home', 'binary_sensor.front_door', 'binary_sensor.hall_motion']);
    expect(by.bedtime.expect[0].state).toEqual({ 'light.hall_ceiling': 'off', 'light.living_ceiling': 'off' });   // not the bedroom lamp
    expect(by.leak.expect.map((e) => e.service ?? 'notify')).toEqual(['notify', 'valve.close_valve']);
    expect(by.outage.timeline[0].set).toEqual({ 'light.hall_ceiling': 'unavailable', 'light.living_ceiling': 'unavailable', 'light.bedroom_lamp': 'unavailable', 'media_player.tv': 'unavailable', 'valve.water_main': 'unavailable' });
    expect(by['device-loss'].timeline[0].set).toEqual({ 'binary_sensor.hall_motion': 'unavailable' });
  });

  test('a house without a leak sensor skips leak and says why', () => {
    const list = builtinScenarios(ixOf(resolve(import.meta.dir, 'fixtures/automation/house.yaml')));
    expect(list.find((s) => s.name === 'leak')!.skipped).toContain('no leak sensor');
    expect(list.filter((s) => !s.skipped).map((s) => s.name)).toEqual(['arrival', 'bedtime', 'door-left-open', 'outage', 'device-loss']);
  });
});

// ---- isolation ---------------------------------------------------------------------------------------

/** Local modules `entry` loads at run time (type-only imports are erased and skipped). */
function runtimeImports(entry: string): string[] {
  const seen = new Set<string>();
  const walk = (f: string) => {
    if (seen.has(f)) return;
    seen.add(f);
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(/^\s*(import|export)\s+(type\s+)?([^'";]*?)\s*from\s+['"]([^'"]+)['"]/gm)) {
      const [, , typeOnly, what, spec] = m;
      if (typeOnly || (/^\{[^}]*\}$/.test(what.trim()) && what.replace(/[{}]/g, '').split(',').map((x) => x.trim()).filter(Boolean).every((x) => x.startsWith('type ')))) continue;
      if (spec.startsWith('.')) walk(resolve(dirname(f), spec));
    }
    for (const m of src.matchAll(/import\(\s*['"]([^'"]+)['"]\s*\)/g)) if (m[1].startsWith('.')) walk(resolve(dirname(f), m[1]));
  };
  walk(resolve(ROOT, entry));
  return [...seen].map((f) => relative(ROOT, f)).sort();
}

describe('isolated from Home Assistant', () => {
  test('static: the simulator modules import nothing from src/ha and no network API', () => {
    for (const entry of ['src/core/scenario.ts', 'src/core/automation-sim.ts', 'src/cli/scenario.ts']) {
      const files = runtimeImports(entry);
      expect(files).toContain(entry);
      expect(files.filter((f) => f.startsWith('src/ha/'))).toEqual([]);
      const net = files.filter((f) => /\bfetch\s*\(|\bWebSocket\b|['"]node:(http|https|net|tls|dgram)['"]|['"](ws|undici)['"]/.test(readFileSync(resolve(ROOT, f), 'utf8')));
      expect({ entry, net }).toEqual({ entry, net: [] });
    }
  });

  test('loaded: the CLI module pulls in no src/ha module', () => {
    const out = Bun.spawnSync([process.execPath, '-e', "await import('./src/cli/scenario.ts'); console.log(JSON.stringify(Object.keys(require.cache)))"], { cwd: ROOT });
    const loaded: string[] = JSON.parse(out.stdout.toString());
    expect(loaded.some((f) => f.endsWith('src/cli/scenario.ts'))).toBe(true);
    expect(loaded.filter((f) => f.includes('/src/ha/'))).toEqual([]);
  });

  let dir = '';
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'hs-scenario-'));
    await copyFile(join(FIX, 'house.yaml'), join(dir, 'house.yaml'));
    await mkdir(join(dir, 'house.automations'));
    await writeFile(join(dir, 'house.automations', 'hall-motion.yaml'), `format: home-studio-automation\nversion: 1\nname: hall-motion\ntrigger: [{motion: ground/hall}]\nconditions: [{between: [sunset, '23:59']}, {dark: ground/hall, below: 30}, {someone_home: true}]\nactions: [{turn_on: ground/hall, for: 5m}]\n`);
  });
  afterAll(async () => { if (dir) await rm(dir, { recursive: true, force: true }); });

  test('runtime: every built-in runs with fetch and WebSocket made to throw, and none is touched', async () => {
    const g = globalThis as any, saved = { fetch: g.fetch, WebSocket: g.WebSocket };
    const touched: string[] = [];
    g.fetch = (...a: unknown[]) => { touched.push(`fetch ${String(a[0])}`); throw new Error('network is off in this test'); };
    g.WebSocket = class { constructor(u: string) { touched.push(`WebSocket ${u}`); throw new Error('network is off in this test'); } };
    try {
      const { runScenarios, runScenarioCli } = await import('../src/cli/scenario.ts');
      const run = runScenarios(join(dir, 'house.yaml'), { automations: AUTOS, date: '2026-12-24' });
      expect(run.reports.map((r) => r.name)).toEqual([...BUILTINS]);
      expect({ failed: run.failed, skipped: run.skipped, passed: run.passed }).toEqual({ failed: 0, skipped: 0, passed: 6 });
      expect(run.reports.flatMap((r) => r.calls).length).toBeGreaterThan(5);
      const log = console.log; console.log = () => {};
      try { for (const name of BUILTINS) expect(await runScenarioCli([join(dir, 'house.yaml'), name, '--date', '2026-12-24', '--json'])).toBeLessThan(2); }
      finally { console.log = log; }
    } finally { g.fetch = saved.fetch; g.WebSocket = saved.WebSocket; }
    expect(touched).toEqual([]);
  });

  test('CLI: list, a project scenario, text and JSON, exit codes', async () => {
    const hs = (...a: string[]) => { const p = Bun.spawnSync([process.execPath, MAIN, 'scenario', ...a], { cwd: dir }); return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() }; };
    await mkdir(join(dir, 'scenarios'));
    await writeFile(join(dir, 'scenarios', 'guest.yaml'), 'title: A guest at the door\nstart: "18:00"\nuntil: "18:30"\nstates: {zone.home: 1, binary_sensor.hall_motion: off, light.hall_ceiling: off, sensor.hall_illuminance: 3}\ntimeline:\n  - {at: "18:05", set: {binary_sensor.hall_motion: on}, note: a guest walks in}\nexpect:\n  - {by: "18:06", state: {light.hall_ceiling: on}}\n  - {by: "18:30", state: {light.hall_ceiling: on}}\n');
    expect(hs('--list').out).toContain('door-left-open');
    expect(hs('house.yaml', '--list').out).toContain('guest');
    const g = hs('house.yaml', 'guest', '--date', '2026-12-24');
    expect(g.code).toBe(1);   // the light goes off again after five minutes
    expect(g.out).toContain('18:05 ▶ [hall-motion] Hall motion sensor → on: conditions hold');
    expect(g.out).toContain('PASS Hall ceiling is on at 18:06');
    expect(g.out).toContain('FAIL Hall ceiling is on at 18:30 — got: Hall ceiling is off');
    expect(g.out).toContain('nothing was sent to Home Assistant');
    const j = JSON.parse(hs('house.yaml', 'leak', '--automations', AUTOS, '--date', '2026-12-24', '--json').out);
    expect(j).toMatchObject({ simulated: true, passed: 1, failed: 0 });
    expect(j.reports[0].calls.map((c: any) => c.service)).toEqual(['notify.mobile_app_phone', 'valve.close_valve']);
    expect(hs('house.yaml', 'nope').code).toBe(1);
    await writeFile(join(dir, 'bad.yaml'), 'timeline: [{at: "99:00", set: {a.b: on}}]\n');
    expect(hs('house.yaml', 'bad.yaml')).toMatchObject({ code: 2 });
    expect(hs('--help').out.split('\n').length).toBeLessThan(16);
  });
});
