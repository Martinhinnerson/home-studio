// The files beside house.glb and twin.json (building.json #497, the sensor files #490): the panel's Publish gets the
// same ones as `home-studio publish`.
// Here the page's own path (no worker); test/browser/panel-publish.ts goes through the build worker.
import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PairBuilder } from '../src/app/render-build.ts';
import { makeDraft } from '../src/cli/publish.ts';
import { HouseDocument } from '../src/core/document.ts';
import { HA_PUBLISH_FILES } from '../src/io/publish-target.ts';
import { sensorHouse } from './ha-files-fixture.ts';

const tmp: string[] = [];
afterAll(() => tmp.forEach((d) => rmSync(d, { recursive: true, force: true })));
const dec = (b: Uint8Array) => new TextDecoder().decode(b);
const EXTRA = ['building.json', 'derived-entities.json', 'sun.json'];
// a square east of the south window, 30 m high
const NEIGHBOURS = JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: { height: 30 },
  geometry: { type: 'Polygon', coordinates: [[[18.1002, 59.2999], [18.1004, 59.2999], [18.1004, 59.3001], [18.1002, 59.3001], [18.1002, 59.2999]]] } }] });

async function both(text: string, neighbours = true) {
  const dir = mkdtempSync(join(tmpdir(), 'hs-ha-files-'));
  tmp.push(dir);
  const file = join(dir, 'house.yaml');
  writeFileSync(file, text);
  writeFileSync(join(dir, 'neighbours.geojson'), NEIGHBOURS);
  const cli = await makeDraft(file);
  const house = HouseDocument.parse(text).house({ dir: '.' });
  const readFile = async (p: string) => { if (!neighbours) throw new Error(`${p}: not kept`); return new Uint8Array(await Bun.file(join(dir, p)).arrayBuffer()); };
  const pair = await new PairBuilder(null).build(house, readFile, { text, now: statSync(file).mtime.toISOString() });
  const names = EXTRA.filter((n) => cli.files.has(n));
  return { cli, pair, names, page: [...pair.ha!.files.keys()].sort() };
}

for (const [what, text, expected] of [
  ['with a location and every opt-in', sensorHouse(), EXTRA],
  ['with neighbours that shade', sensorHouse({ context: true }), EXTRA],
  ['without a location', sensorHouse({ geo: false }), EXTRA],
  ['with room sensors only', sensorHouse({ entities: 'ha_entities:\n  room: [area]\n' }), ['building.json', 'derived-entities.json']],
  ['with a published spatial sensor only', sensorHouse({ entities: 'ha_sensors:\n  - {id: open, name: Open windows, kind: count, select: {element: window}, publish: true}\n' }), ['building.json', 'derived-entities.json']],
  ['without any opt-in', sensorHouse({ entities: '' }), ['building.json']],
] as const) {
  test(`the page makes the same files as the CLI, ${what}`, async () => {
    const r = await both(text);
    expect(r.names).toEqual([...expected]);
    expect(r.page).toEqual([...expected]);
    for (const n of r.names) {
      expect(dec(r.pair.ha!.files.get(n)!)).toBe(dec(r.cli.files.get(n)!));
      expect((HA_PUBLISH_FILES as readonly string[]).includes(n)).toBe(true);
      if (n !== 'building.json') expect(JSON.parse(dec(r.pair.ha!.files.get(n)!)).revision).toBe(r.pair.buildId);
    }
    expect(r.pair.buildId).toBe(r.cli.manifest.buildId);
  });
}

test('what could not be counted is reported: no location, no neighbours, names that match nothing', async () => {
  expect((await both(sensorHouse({ geo: false }))).pair.ha!.sunUnavailable).toMatch(/no location/);
  expect((await both(sensorHouse({ context: true }), false)).pair.ha!.contextLeftOut).toBe('neighbours.geojson');
  expect((await both(sensorHouse({ context: true }))).pair.ha!.contextLeftOut).toBeUndefined();
  expect((await both(sensorHouse({ entities: 'ha_entities:\n  sun: [attic]\n' }))).pair.ha!.unresolved).toEqual(['attic']);
});

test('a pair asked for without them (Render) has none', async () => {
  const house = HouseDocument.parse(sensorHouse()).house({ dir: '.' });
  expect((await new PairBuilder(null).build(house, async () => new Uint8Array())).ha).toBeUndefined();
});
