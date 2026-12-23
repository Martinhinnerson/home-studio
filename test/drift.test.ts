import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { drift, driftHealth, driftProposals, driftSummary } from '../src/core/drift.ts';
import { healthReport } from '../src/core/health.ts';
import { modelFromHouse } from '../src/core/home-graph-model.ts';
import { applyPlan, deployedManifest, makePlan } from '../src/io/publish-flow.ts';
import { LocalTarget } from '../src/io/publish-target.ts';
import { planHash } from '../src/core/publish-plan.ts';
import { makeDraft } from '../src/cli/publish.ts';
import { runDrift } from '../src/cli/drift.ts';

const tmp: string[] = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'hs-drift-')); tmp.push(d); return d; };
afterAll(() => tmp.forEach((d) => rmSync(d, { recursive: true, force: true })));

const HOUSE = `house: Drift
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0]}
      - {from: [6, 0], to: [6, 4]}
      - {from: [6, 4], to: [0, 4]}
      - {from: [0, 4], to: [0, 0]}
    rooms:
      - {key: studio, name: Studio, rects: [[0, 0, 6, 4]], floor: wood_floor, area: studio}
    lamps:
      - {id: ceiling, entity: light.ceiling, kind: ceiling, at: [3, 2], name: Ceiling}
    devices:
      - {id: therm, type: tv, entity: sensor.temp, kind: screen, at: [1, 1]}
`;
const NOW = '2026-12-23T12:00:00Z', ago = (h: number) => new Date(Date.parse(NOW) - h * 3600e3).toISOString();
const E = (entity_id: string, o: Record<string, unknown> = {}) => ({ entity_id, id: `reg-${entity_id}`, unique_id: `u-${entity_id}`, name: entity_id, domain: entity_id.split('.')[0], platform: 'hue',
  device_id: null, area_id: null, area_source: null, labels: [], device_class: null, unit: null, entity_category: null, hidden: false, disabled: false, has_state: true, ...o });
const S = (entity_id: string, state = 'on', changed = ago(1), more: Record<string, unknown> = {}) => ({ entity_id, state, attributes: {}, last_changed: changed, last_updated: changed, ...more });
function snap(entities: any[], states: any[]) {
  return { schema: 'home-studio/ha-snapshot', version: 1, instance: { id: 'ha:x' }, revision: 1, fetchedAt: NOW, updatedAt: NOW, connection: { status: 'connected' }, stale: false,
    capabilities: { entities: { status: 'available' } }, areas: [], devices: [], entities, states };
}
const GOOD = () => snap([E('light.ceiling', { device_id: 'dev1' }), E('sensor.temp')], [S('light.ceiling'), S('sensor.temp', '21', ago(1))]);

function setup(text = HOUSE) {
  const d = dir(), file = join(d, 'house.yaml');
  writeFileSync(file, text);
  const l = loadHouse(text, { dir: d, lenient: true });
  return { d, file, model: modelFromHouse(l.house, l.document.raw(), 'r1') };
}
const cats = (r: ReturnType<typeof drift>) => r.findings.map((f) => `${f.category}:${f.entity}`).sort();

describe('HA side', () => {
  test('no drift', () => {
    const { model } = setup();
    const r = drift({ model, snapshot: GOOD() });
    expect(r.findings).toEqual([]);
    expect(r.counts.ok).toBe(2);
    expect(driftSummary(r).clean).toBe(true);
  });
  test('renamed: same registry id, new entity_id; proposal rebinds the lamp and undoes', () => {
    const { model } = setup();
    const s = snap([E('light.ceiling_new', { id: 'reg-light.ceiling', unique_id: 'u-light.ceiling' }), E('sensor.temp')], [S('light.ceiling_new'), S('sensor.temp', '21')]);
    const r = drift({ model, snapshot: s, previous: GOOD() });
    expect(cats(r)).toEqual(['renamed:light.ceiling']);
    const f = r.findings[0];
    expect(f.to).toBe('light.ceiling_new');
    expect(f.action.target).toBe('commission');
    const [p] = driftProposals(r, model);
    expect(p.ops).toEqual([{ op: 'lamp.set', id: f.subject, entity: 'light.ceiling_new' }]);
    expect(p.undo).toEqual([{ op: 'lamp.set', id: f.subject, entity: 'light.ceiling' }]);
  });
  test('renamed by a confirmed link carrying the unique_id', () => {
    const { model } = setup();
    const s = snap([E('light.ceiling', { unique_id: 'u1' }), E('sensor.temp'), E('light.porch_new', { unique_id: 'u-porch', id: 'r-porch' })], [S('light.ceiling'), S('sensor.temp', '1'), S('light.porch_new')]);
    const r = drift({ model, snapshot: s, links: [{ from: 'model:main/studio', entity: 'light.porch', unique_id: 'u-porch', platform: 'hue' }] });
    expect(cats(r)).toEqual(['renamed:light.porch']);
    expect(r.findings[0].source).toBe('link');
    expect(driftProposals(r, model)[0].ops).toEqual([]);
  });
  test('removed: gone from registry and states, no identity match', () => {
    const { model } = setup();
    const r = drift({ model, snapshot: snap([E('sensor.temp')], [S('sensor.temp', '1')]) });
    expect(cats(r)).toEqual(['removed:light.ceiling']);
    expect(r.findings[0].severity).toBe('warning');
    expect(driftProposals(r, model)[0].ops[0]).toMatchObject({ op: 'lamp.set', entity: null, drop_refs: true });
    expect(driftHealth(r)[0].code).toBe('drift-removed');
  });
  test('removed is not judged when the registry was not read', () => {
    const { model } = setup();
    const s = snap([], []); s.capabilities.entities = { status: 'denied' } as never;
    const r = drift({ model, snapshot: s });
    expect(r.findings).toEqual([]);
    expect(r.notes.join()).toContain('not read');
  });
  test('new: an unbound entity on a bound device, and one in the room area', () => {
    const { model } = setup();
    const s = GOOD(); s.entities.push(E('light.ceiling_ring', { device_id: 'dev1' }), E('light.desk', { area_id: 'studio' }), E('sensor.rssi', { device_id: 'dev1', entity_category: 'diagnostic' }), E('sensor.elsewhere', { area_id: 'studio' }));
    const r = drift({ model, snapshot: s });
    expect(cats(r)).toEqual(['new:light.ceiling_ring', 'new:light.desk']);
    expect(r.findings.every((f) => f.severity === 'info' && f.action.target === 'commission')).toBe(true);
  });
  test('stale vs temporarily unavailable', () => {
    const { model } = setup();
    const s = snap([E('light.ceiling'), E('sensor.temp')], [S('light.ceiling', 'unavailable', ago(0.5)), S('sensor.temp', 'unavailable', ago(30))]);
    const r = drift({ model, snapshot: s });
    expect(cats(r)).toEqual(['stale:sensor.temp', 'temporarily-unavailable:light.ceiling']);
    // a sensor that is "on" but silent for a day is stale too
    const q = drift({ model, snapshot: snap([E('light.ceiling'), E('sensor.temp')], [S('light.ceiling'), S('sensor.temp', '20', ago(30))]) });
    expect(cats(q)).toEqual(['stale:sensor.temp']);
  });
  test('health source drift: warnings, with the info kept', () => {
    const { model } = setup();
    const r = drift({ model, snapshot: snap([E('sensor.temp')], [S('sensor.temp', '1')]) });
    const h = healthReport({ drift: driftHealth(r) });
    expect(h.issues.map((i) => [i.source, i.severity, i.code])).toEqual([['drift', 'warning', 'drift-removed']]);
    expect(h.strictFails).toBe(false);
  });
});

describe('model side and build identity', () => {
  test('not deployed, then in sync after publishing, then changed after an edit', async () => {
    const { d, file, model } = setup();
    const t = new LocalTarget(join(d, 'target'));
    const at = '2026-12-23T00:00:00Z';
    let draft = await makeDraft(file, { at });
    expect(drift({ model, snapshot: GOOD(), draft: draft.manifest, deployed: null }).model.status).toBe('not-deployed');
    await applyPlan(t, draft, planHash(await makePlan(t, draft)));
    const deployed = await deployedManifest(t);
    const same = drift({ model, snapshot: GOOD(), draft: (await makeDraft(file, { at: '2027-01-01T00:00:00Z' })).manifest, deployed });
    expect(same.model.status).toBe('in-sync');
    expect(same.findings).toEqual([]);
    // edit the house: move the lamp and rebind the sensor
    const edited = HOUSE.replace('at: [3, 2]', 'at: [4, 2]').replace('sensor.temp', 'sensor.temp2');
    writeFileSync(file, edited);
    const l = loadHouse(edited, { dir: d, lenient: true });
    const m2 = modelFromHouse(l.house, l.document.raw(), 'r2');
    draft = await makeDraft(file, { at });
    const r = drift({ model: m2, snapshot: snap([E('light.ceiling'), E('sensor.temp'), E('sensor.temp2')], [S('light.ceiling'), S('sensor.temp', '1'), S('sensor.temp2', '1')]), draft: draft.manifest, deployed });
    expect(r.model.status).toBe('changed');
    expect(r.model.files.changed).toContain('twin.json');
    expect(r.model.bindings).toEqual({ added: ['sensor.temp2'], removed: ['sensor.temp'] });
    const f = r.findings.find((x) => x.category === 'unpublished-model-change')!;
    expect(f.action.target).toBe('publish');
    expect(driftSummary(r).text).toContain('model changed');
  });
  test('a deployed binding that HA no longer has is reported against publish', async () => {
    const { d, file, model } = setup();
    const t = new LocalTarget(join(d, 'target'));
    const draft = await makeDraft(file);
    await applyPlan(t, draft, planHash(await makePlan(t, draft)));
    const deployed = await deployedManifest(t);
    const m2 = { ...model, nodes: model.nodes.map((n) => ({ ...n, entities: (n.entities ?? []).filter((e) => e.entity !== 'sensor.temp') })) };
    const r = drift({ model: m2, snapshot: snap([E('light.ceiling')], [S('light.ceiling')]), deployed });
    expect(r.findings.filter((f) => f.source === 'deployed').map((f) => [f.category, f.entity, f.action.target])).toEqual([['removed', 'sensor.temp', 'publish']]);
  });
});

describe('cli', () => {
  test('drift --json with --target; exit 2 on warnings, 0 when clean', async () => {
    const { d, file } = setup();
    const t = new LocalTarget(join(d, 'target'));
    const draft = await makeDraft(file);
    await applyPlan(t, draft, planHash(await makePlan(t, draft)));
    const sf = join(d, 'snap.json');
    writeFileSync(sf, JSON.stringify(GOOD()));
    const run = async (...a: string[]) => {
      const logs: string[] = [], orig = console.log;
      console.log = (x: string) => logs.push(String(x));
      try { return { code: await runDrift(a), out: logs.join('\n') }; } finally { console.log = orig; }
    };
    const clean = await run(file, '--snapshot', sf, '--target', `dir:${join(d, 'target')}`, '--json');
    expect(clean.code).toBe(0);
    expect(JSON.parse(clean.out).model.status).toBe('in-sync');
    writeFileSync(sf, JSON.stringify(snap([E('sensor.temp')], [S('sensor.temp', '1')])));
    const bad = await run(file, '--snapshot', sf, '--target', `dir:${join(d, 'target')}`, '--json');
    expect(bad.code).toBe(2);
    const j = JSON.parse(bad.out);
    expect(j.findings[0].category).toBe('removed');
    expect(j.proposals).toHaveLength(1);
    expect(readFileSync(file, 'utf8')).toBe(HOUSE);
  });
});

test('two drafts of an unchanged house a second apart have the same version', async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(join(tmpdir(), 'hs-clock-'));
  const file = join(dir, 'house.yaml');
  writeFileSync(file, HOUSE);
  const a = await makeDraft(file);
  await new Promise((r) => setTimeout(r, 1100));
  const b = await makeDraft(file);
  expect(b.manifest.version).toBe(a.manifest.version);
});
