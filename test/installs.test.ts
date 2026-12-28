// O4 · Persistent installation identity (#319): a fixture's place keeps its identity while the device and entity in it
// change. Replace a bulb -> unconfirmed -> nothing bound there -> confirm -> the new entity is bound; history survives a reload.
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HouseDocument, loadHouse, validate } from '../src/core/index.ts';
import { installProblems, replacementFor } from '../src/core/installs.ts';
import { confirmInstall, installHistory, replaceInstall } from '../src/core/ops/install.ts';
import { controllableEntities } from '../src/ha/control.ts';
import { usedEntities } from '../src/ha/match.ts';
import { build } from '../src/build.ts';
import { drift, driftProposals } from '../src/core/drift.ts';
import { modelFromHouse } from '../src/core/home-graph-model.ts';
import { reconcile } from '../src/ha/registry-sync.ts';
import { runInstall } from '../src/cli/install.ts';

const HOUSE = `format: 1
house: Installs
site: {ground: false}
floors:
  - id: ground
    z: 0
    walls:
      - [0, 0, 6, 0]
      - [6, 0, 6, 4]
      - [6, 4, 0, 4]
      - {from: [0, 4], to: [0, 0], openings: [{type: door, offset: 1, width: 0.9, door: {name: Front, entity: binary_sensor.front_door}}]}
    rooms:
      - {key: hall, rects: [[0, 0, 6, 4]], area: hall}
    lamps:
      - {entity: light.hall, kind: ceiling, at: [3, 2]}   # the ceiling point
    devices:
      - {id: tv, type: tv, at: [1, 1], entity: media_player.tv, kind: screen}
`;
const none = async () => { throw new Error('no files'); };
const twinOf = async (doc: HouseDocument) => (await build(doc.house(), { readFile: none })).twin as any;
const tmp: string[] = [];
afterAll(() => tmp.forEach((d) => rmSync(d, { recursive: true, force: true })));

describe('installation history', () => {
  test('an element with only entity: works as before', async () => {
    const doc = HouseDocument.parse(HOUSE);
    expect(controllableEntities(doc.raw())).toEqual(['light.hall', 'media_player.tv']);
    const twin = await twinOf(doc);
    expect(twin.lamps.map((l: any) => [l.entity, l.uid])).toEqual([['light.hall', 'ground:lamp:hall']]);
    expect(twin.installs).toBeUndefined();
    expect(installHistory(doc, 'ground:lamp:hall')).toMatchObject({ entity: 'light.hall', pending: null, history: [{ entity: 'light.hall' }] });
  });

  test('replace a bulb: unconfirmed, nothing bound; confirm: the new bulb is bound', async () => {
    const doc = HouseDocument.parse(HOUSE);
    const r = replaceInstall(doc, 'ground:lamp:hall', { entity: 'light.hall_2', date: '2026-03-02', note: 'new bulb' });
    expect(r).toMatchObject({ element: 'ground:lamp:hall', closed: 'light.hall', pending: 'light.hall_2', date: '2026-03-02' });
    expect(validate(doc.raw())).toEqual([]);
    // live controls and live states target neither the removed nor the unconfirmed bulb
    expect(controllableEntities(doc.raw())).toEqual(['media_player.tv']);
    expect([...usedEntities(doc.raw()).keys()]).not.toContain('light.hall_2');
    expect([...usedEntities(doc.raw()).keys()]).not.toContain('light.hall');
    let twin = await twinOf(doc);
    expect(twin.lamps).toEqual([]);
    expect(twin.installs).toEqual([expect.objectContaining({ uid: 'ground:lamp:hall', entity: null, pending: 'light.hall_2', replaced: '2026-03-02' })]);
    expect(doc.toString()).toContain('# the ceiling point');

    const c = confirmInstall(doc, 'ground:lamp:hall');   // the place keeps its uid although the entity changed
    expect(c).toMatchObject({ entity: 'light.hall_2', from: '2026-03-02' });
    expect(controllableEntities(doc.raw())).toEqual(['light.hall_2', 'media_player.tv']);
    twin = await twinOf(doc);
    expect(twin.lamps.map((l: any) => [l.entity, l.uid])).toEqual([['light.hall_2', 'ground:lamp:hall']]);
    expect(twin.installs[0]).toMatchObject({ entity: 'light.hall_2', pending: null, since: '2026-03-02', replaced: '2026-03-02' });
    expect(() => confirmInstall(doc, 'ground:lamp:hall')).toThrow(/no replacement waiting/);

    // history survives a reload
    const again = HouseDocument.parse(doc.toString());
    expect(installHistory(again, 'ground:lamp:hall').history).toEqual([
      { entity: 'light.hall', to: '2026-03-02' },
      { entity: 'light.hall_2', from: '2026-03-02', note: 'new bulb' },
    ]);
    expect(loadHouse(doc.toString()).house.floors[0].lamps[0].entity).toBe('light.hall_2');
  });

  test('the current binding is the latest confirmed install without to, whatever entity: says', () => {
    const text = HOUSE.replace('{entity: light.hall, kind: ceiling, at: [3, 2]}',
      '{name: hall, entity: light.stale, kind: ceiling, at: [3, 2], installs: [{entity: light.a, from: 2024-01-01, to: 2025-01-01}, {entity: light.b, from: 2025-01-01}, {entity: light.c, from: 2026-01-01, confirmed: false}]}');
    const doc = HouseDocument.parse(text);
    expect(controllableEntities(doc.raw())).toEqual(['light.b', 'media_player.tv']);
    expect(doc.house().floors[0].lamps[0].entity).toBe('light.b');
  });

  test('a door and a device by their place; bad entries are refused', () => {
    const doc = HouseDocument.parse(HOUSE);
    expect(replaceInstall(doc, 'ground.walls[3].openings[0]', { entity: 'binary_sensor.front_door_2', date: '2026-05-01' }).src).toBe('ground.walls[3].openings[0].door');
    expect(replaceInstall(doc, 'tv', { entity: 'media_player.tv_2', date: '2026-05-01' }).closed).toBe('media_player.tv');
    expect(doc.house().floors[0].doors.find((d: any) => d.name === 'Front')?.entity ?? null).toBeNull();
    expect(() => replaceInstall(doc, 'nope', { entity: 'light.x' })).toThrow(/is no lamp/);
    expect(() => replaceInstall(doc, 'tv', { entity: 'bad id' })).toThrow(/not an entity id/);
    expect(() => replaceInstall(doc, 'tv', { entity: 'light.x', date: '2.3.2026' })).toThrow(/not a date/);
    expect(installProblems({ floors: [{ id: 'g', lamps: [{ installs: [{ entity: 'light.a', from: 'soon' }] }] }] })).toEqual(['g.lamps[0].installs[0].from is a date like 2026-03-02']);
  });

  test('CLI: replace, confirm (no quantities), history', async () => {
    const d = mkdtempSync(join(tmpdir(), 'hs-installs-')); tmp.push(d);
    const file = join(d, 'house.yaml');
    writeFileSync(file, HOUSE);
    const log = console.log; const out: string[] = []; console.log = (s: string) => out.push(String(s));
    try {
      expect(await runInstall('replace', [file, 'ground:lamp:hall', '--entity', 'light.hall_2', '--date', '2026-03-02', '--json'])).toBe(0);
      expect(readFileSync(file, 'utf8')).toContain('confirmed: false');
      expect(await runInstall('confirm', [file, 'ground:lamp:hall'])).toBe(0);
      expect(await runInstall('history', [file, 'ground:lamp:hall'])).toBe(0);
    } finally { console.log = log; }
    expect(out.at(-1)).toContain('2026-03-02 –             light.hall_2');
    expect(readFileSync(file, 'utf8')).not.toContain('confirmed: false');
  });
});

describe('replacement suggestions (never applied)', () => {
  const E = (entity_id: string, o: Record<string, unknown> = {}) => ({ entity_id, id: `reg-${entity_id}`, unique_id: `u-${entity_id}`, name: entity_id, domain: entity_id.split('.')[0], platform: 'hue',
    device_id: null, area_id: 'hall', area_source: null, labels: [], device_class: null, unit: null, entity_category: null, hidden: false, disabled: false, has_state: true, ...o });
  const S = (entity_id: string) => ({ entity_id, state: 'on', attributes: {}, last_changed: '2026-12-23T11:00:00Z', last_updated: '2026-12-23T11:00:00Z' });
  const snap = (entities: any[], revision = 1) => ({ schema: 'home-studio/ha-snapshot', version: 1, instance: { id: 'ha:x' }, revision, fetchedAt: '2026-12-23T12:00:00Z', updatedAt: '2026-12-23T12:00:00Z',
    connection: { status: 'connected' }, stale: false, capabilities: { entities: { status: 'available' } }, areas: [], devices: [], entities, states: entities.map((e) => S(e.entity_id)) }) as any;
  const before = () => snap([E('light.hall'), E('media_player.tv'), E('binary_sensor.front_door')]);
  const after = () => snap([E('light.hall_bulb_2'), E('media_player.tv'), E('binary_sensor.front_door')], 2);

  test('replacementFor: same domain and area, one candidate only', () => {
    expect(replacementFor({ entity: 'light.a', area: 'hall' }, [E('light.b'), E('switch.c')] as any)?.entity).toBe('light.b');
    expect(replacementFor({ entity: 'light.a', area: 'hall' }, [E('light.b'), E('light.c')] as any)).toBeNull();
    expect(replacementFor({ entity: 'light.a', area: 'hall' }, [E('light.b', { area_id: 'kitchen' })] as any)).toBeNull();
    expect(replacementFor({ entity: 'light.a', area: null }, [E('light.b')] as any)).toBeNull();
  });

  test('drift and registry sync suggest the replacement; the house is not changed', () => {
    const l = loadHouse(HOUSE, { lenient: true });
    const model = modelFromHouse(l.house, l.document.raw(), 'r1');
    const r = drift({ model, snapshot: after(), previous: before() });
    const f = r.findings.find((x) => x.category === 'removed' && x.entity === 'light.hall')!;
    expect(f.replacement?.entity).toBe('light.hall_bulb_2');
    expect(f.action.text).toContain('home-studio replace');
    expect(driftProposals(r, model).find((p) => p.from === 'light.hall')?.replace).toEqual({ entity: 'light.hall_bulb_2', command: { op: 'install.replace', id: 'ground:lamp:hall', entity: 'light.hall_bulb_2' } });
    const rec = reconcile(before(), after(), model);
    expect(rec.proposals.find((p) => p.kind === 'replace')).toMatchObject({ target: 'ground:lamp:hall', entity: 'light.hall', to: 'light.hall_bulb_2', ops: [{ op: 'install.replace' }] });
    expect(rec.proposals.some((p) => p.kind === 'flag-removed' && p.entity === 'light.hall')).toBe(true);
  });
});
