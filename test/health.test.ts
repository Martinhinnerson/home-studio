import { afterEach, beforeEach, expect, test } from 'bun:test';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { healthReport, newSince } from '../src/core/health.ts';

const fx = join(import.meta.dir, 'fixtures/health');
const main = join(import.meta.dir, '../src/cli/main.ts');
let dir: string, file: string, snap: string, env: Record<string, string | undefined>;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'health-'));
  file = join(dir, 'house.yaml'); snap = join(dir, 'snap.json');
  copyFileSync(join(fx, 'house.yaml'), file); copyFileSync(join(fx, 'snap.json'), snap);
  env = { ...process.env, HOME_STUDIO_CACHE: join(dir, 'cache') };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const hs = (args: string[]) => {
  const p = Bun.spawnSync([process.execPath, main, ...args], { env });
  return { status: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
};

test('core: severity, ids, action and goto for each source; duplicates are folded', () => {
  const r = healthReport({
    warnings: ['site.terrain.lines[0] (A) and site.terrain.lines[1] (B) cross', 'floors[0].foo: not read'],
    unknownMaterials: [{ text: 'bad', at: 'floors[0].furniture[0].material' }],
    violations: [{ floor: 'f', overlaps: [{ a: 'x', b: 'y', depth: 0.1 }], walls: [{ code: 'gap', severity: 'error', walls: ['w1'], message: 'gap' }] }],
    inventory: { assets: [{ path: 'a.glb', usedAt: ['p.a'], status: 'missing' }, { path: 'b.glb', usedAt: ['p.b'], status: 'ok', duplicateOf: ['c.glb'] }, { path: 'c.glb', usedAt: ['p.c'], status: 'ok', duplicateOf: ['b.glb'] }], library: [], unused: [] },
    graph: { ambiguous: [], unresolved: [{ from: 'model:lamp', to: 'ha:?:entity:light.x', type: 'binds' }], stale: [], warnings: [] },
  });
  const by = (code: string) => r.issues.filter(i => i.code === code);
  expect(by('terrain-warning')[0]).toMatchObject({ source: 'terrain', severity: 'warning', goto: { kind: 'yaml', path: 'site.terrain.lines[0]' } });
  expect(by('load-warning')).toHaveLength(1);
  expect(by('unknown-material')[0].severity).toBe('error');
  expect(by('overlap')[0]).toMatchObject({ ids: ['x', 'y'], goto: { kind: 'id', id: 'x', floor: 'f' } });
  expect(by('wall-gap')[0].severity).toBe('error');
  expect(by('asset-missing')[0].goto).toEqual({ kind: 'yaml', path: 'p.a' });
  expect(by('asset-duplicate')).toHaveLength(1);
  expect(by('ha-unknown-entity')[0].ids).toEqual(['lamp', 'light.x']);
  expect(r.counts).toEqual({ error: 3, warning: 4, info: 1, total: 8 });
  expect(r.strictFails).toBe(true);
  expect(r.issues.every(i => i.action && i.id)).toBe(true);
  expect(r.issues[0].severity).toBe('error');
  expect(healthReport({}).issues).toEqual([]);
  expect(newSince(r, r.issues.slice(2).map(i => i.id))).toMatchObject({ issues: [r.issues[0], r.issues[1]], resolved: 0 });
});

test('cli: the fixture with known failures; --json and text agree; HA only with a snapshot', () => {
  const j = JSON.parse(hs(['health', file, '--snapshot', snap, '--json']).out);
  const codes = j.issues.map((i: any) => i.code).sort();
  expect(codes).toEqual(['asset-missing', 'drift-new', 'drift-new', 'ha-device-problem', 'ha-graph-warning', 'ha-unknown-entity', 'ha-unknown-entity', 'outside-rooms', 'overlap', 'terrain-warning', 'twin-completeness', 'unknown-material']);
  expect(j.counts).toMatchObject({ error: 2, warning: 6 });
  const text = hs(['health', file, '--snapshot', snap]);
  expect(text.status).toBe(2);
  expect(text.out).toContain('2 error(s), 6 warning(s)');
  for (const c of codes) expect(text.out).toContain(c);
  const noHa = JSON.parse(hs(['health', file, '--json']).out);
  expect(noHa.issues.some((i: any) => i.source === 'ha')).toBe(false);
  // check --strict agrees that the house is not clean
  expect(hs(['check', file, '--strict']).status).toBe(2);
});

test('cli: --since lists only new issues, and says so when the revision is unknown', () => {
  const a = JSON.parse(hs(['health', file, '--json']).out);
  writeFileSync(file, readFileSync(file, 'utf8').replace('at: [12, 7]', 'at: [4, 1]').replace('{id: far-chair', '{id: extra-chair, type: box, name: Extra, at: [3.2, 3], size: [1, 1, 1]}\n      - {id: far-chair'));
  const d = JSON.parse(hs(['health', file, '--since', a.revision, '--json']).out);
  expect(d.mode).toBe('delta');
  expect(d.issues.map((i: any) => i.code)).toEqual(['overlap', 'overlap']);
  expect(d.resolved).toBe(1);                              // far-chair is inside a room now
  expect(d.totalIssues).toBeGreaterThan(d.issues.length);
  const u = JSON.parse(hs(['health', file, '--since', 'nope', '--json']).out);
  expect(u).toMatchObject({ mode: 'full' });
  expect(u.note).toContain('unknown');
  expect(u.issues.length).toBe(u.counts.total);
});

const inc = { id: 'integration:tuya', cause: 'integration outage', confidence: 'high', summary: 'tuya: 2 of 2 devices unavailable', evidence: [], devices: ['g1', 'g2'] };
const tdev = (device: string, entity: string, incident?: string) => ({ device, name: device, place: { floor: 'ground', room: 'garage' }, observations: [{ entity, kind: 'unavailable', text: `${entity} unavailable` }], causes: [{ cause: 'x', confidence: 'low', ...(incident ? { incident } : {}) }] });

test('troubleshoot source: one issue per incident, a lone device its own, no double report of a missing entity', () => {
  const r = healthReport({
    troubleshoot: { incidents: [inc], devices: [tdev('g1', 'light.a', inc.id), tdev('g2', 'light.b', inc.id), tdev('s1', 'sensor.c'), tdev('s2', 'sensor.gone')] },
    graph: { ambiguous: [], stale: [], warnings: [], unresolved: [{ from: 'model:lamp', to: 'ha:x:entity:sensor.gone', type: 'binds' }] },
  });
  const t = r.issues.filter(i => i.source === 'troubleshoot');
  expect(t.map(i => i.code).sort()).toEqual(['ha-device-problem', 'ha-incident']);
  expect(t.find(i => i.code === 'ha-incident')!.ids).toEqual(['light.a', 'light.b']);
  expect(t.find(i => i.code === 'ha-device-problem')!.ids).toEqual(['sensor.c']);
  expect(r.issues.filter(i => i.code === 'ha-unknown-entity')).toHaveLength(1);
  expect(r.strictFails).toBe(false);
  // an incident whose every entity is already reported missing is dropped
  const only = healthReport({ troubleshoot: { incidents: [{ ...inc, devices: ['s2'] }], devices: [tdev('s2', 'sensor.gone', inc.id)] }, graph: { ambiguous: [], stale: [], warnings: [], unresolved: [{ from: 'model:lamp', to: 'sensor.gone', type: 'binds' }] } });
  expect(only.issues.some(i => i.source === 'troubleshoot')).toBe(false);
});

test('cli: health with a snapshot adds the troubleshoot issues', () => {
  const now = Date.now(), iso = (m: number) => new Date(now - m * 60e3).toISOString();
  const st = (id: string, dev: string, m: number) => ({ entity_id: id, device_id: dev, platform: 'tuya', state: 'unavailable', last_changed: iso(m), last_updated: iso(m) });
  writeFileSync(snap, JSON.stringify({ instance: 'x', fetchedAt: iso(0), areas: [], devices: [{ id: 'g1', name: 'g1', integration: 'tuya' }, { id: 'g2', name: 'g2', integration: 'tuya' }], entities: [st('light.t1', 'g1', 30), st('light.t2', 'g2', 31)] }));
  const j = JSON.parse(hs(['health', file, '--snapshot', snap, '--json']).out);
  expect(j.issues.filter((i: any) => i.source === 'troubleshoot').map((i: any) => i.code)).toEqual(['ha-incident']);
});
