import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { loadHouse } from '../src/core/index.ts';
import { build, writeHouseGlb } from '../src/build.ts';
import { exportFilter, orphans, parseRecords, setField, writeRecords } from '../src/core/records.ts';
import { sidecarPath } from '../src/io/records-path.ts';
import { runRecords } from '../src/cli/records.ts';

const HOUSE = `house: T\nfloors:
  - id: ground
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0]}
      - {from: [6, 0], to: [6, 4]}
      - {from: [6, 4], to: [0, 4]}
      - {from: [0, 4], to: [0, 0]}
    rooms: []
    furniture:
      - {id: fridge, type: box, name: Fridge, at: [3, 2], size: [0.6, 0.6, 1.8]}
      - {id: sofa, type: box, name: Sofa, at: [1, 1], size: [2, 1, 0.8]}
`;
const SECRET = ['SN-884213', '12999', 'private note about the landlord'];
function tmp() {
  const dir = mkdtempSync(join(tmpdir(), 'records-'));
  const house = join(dir, 'house.yaml'); writeFileSync(house, HOUSE);
  return { dir, house, side: sidecarPath(house) };
}
const quiet = async <T>(f: () => Promise<T>): Promise<T> => { const l = console.log, e = console.error; console.log = () => {}; console.error = () => {}; try { return await f(); } finally { console.log = l; console.error = e; } };

describe('H4 records', () => {
  test('sidecar path', () => expect(sidecarPath('/a/house.yaml')).toBe('/a/house.records.yaml'));

  test('set, show, round trip keeping comments', async () => {
    const t = tmp();
    expect(await quiet(() => runRecords([t.house, 'set', 'fridge', 'maker=Bosch', 'serial=SN-884213', 'size=0.6x0.65x1.85', 'purchase.price=12999', 'purchase.currency=SEK', 'manuals+=docs/fridge.pdf', 'service+=2026-03-01: new filter', 'ha.entity_id=sensor.fridge', 'notes=private note about the landlord']))).toBe(0);
    writeFileSync(t.side, '# my records\n' + readFileSync(t.side, 'utf8').replace('maker: Bosch', 'maker: Bosch # kitchen'));
    expect(await quiet(() => runRecords([t.house, 'set', 'fridge', 'model=KGN']))).toBe(0);
    const text = readFileSync(t.side, 'utf8');
    expect(text).toContain('# my records'); expect(text).toContain('# kitchen');
    const { records } = parseRecords(text);
    expect(records.fridge).toMatchObject({ maker: 'Bosch', model: 'KGN', size: { w: 0.6, d: 0.65, h: 1.85 }, purchase: { price: 12999, currency: 'SEK' }, manuals: ['docs/fridge.pdf'], service: [{ date: '2026-03-01', note: 'new filter' }], ha: { entity_id: 'sensor.fridge' } });
    expect(parseRecords(writeRecords(parseRecords(text), records)).records).toEqual(records);
    expect(await quiet(() => runRecords([t.house, 'show', 'fridge']))).toBe(0);
    expect(await quiet(() => runRecords([t.house, 'set', 'nope', 'model=x']))).toBe(1);
    expect(() => setField({}, 'bogus=1')).toThrow();
    expect(() => setField({}, 'private.bogus=true')).toThrow();
    expect(setField({}, 'private.serial=false')).toEqual({ field_private: { serial: false } });
  });

  test('orphan after the instance is deleted', async () => {
    const t = tmp();
    await quiet(() => runRecords([t.house, 'set', 'sofa', 'model=Ekeby']));
    expect(await quiet(() => runRecords([t.house, 'orphans']))).toBe(0);
    writeFileSync(t.house, HOUSE.replace(/ +- \{id: sofa.*\n/, ''));
    expect(await quiet(() => runRecords([t.house, 'orphans']))).toBe(3);
    expect(orphans(parseRecords(readFileSync(t.side, 'utf8')).records, parse(readFileSync(t.house, 'utf8')))).toEqual(['sofa']);
  });

  test('export filter strips private, keeps public', () => {
    const recs = { a: { model: 'M', serial: 'S', notes: 'n' }, b: { model: 'M2', maker: 'K', serial: 'S2', field_private: { serial: false, maker: true } }, c: { serial: 'S3', purchase: { price: 5 } }, d: { model: 'hidden', private: true } };
    const out = exportFilter(recs);
    expect(out).toEqual({ a: { model: 'M' }, b: { model: 'M2', serial: 'S2' } });
    expect(JSON.stringify(out)).not.toMatch(/S3|"n"|hidden|"K"/);
    for (const t of ['house', 'glb', 'viewer', 'snapshot']) expect(exportFilter(recs, t)).toEqual(out);
  });

  test('house file and builds never carry record data', async () => {
    const t = tmp();
    await quiet(() => runRecords([t.house, 'set', 'fridge', 'serial=SN-884213', 'purchase.price=12999', 'notes=private note about the landlord']));
    expect(readFileSync(t.side, 'utf8')).toContain('SN-884213');
    const text = readFileSync(t.house, 'utf8');
    for (const s of SECRET) expect(text).not.toContain(s);
    const loaded = loadHouse(text, { dir: t.dir });
    expect(loaded.document.toString()).not.toContain('SN-884213');
    const r = await build(loaded.house, { readFile: async () => new Uint8Array() });
    const glb = Buffer.from(writeHouseGlb(r)).toString('latin1');
    const twin = JSON.stringify(r.twin), nodes = JSON.stringify(r.nodes), building = JSON.stringify(r.building);
    for (const s of SECRET) for (const blob of [glb, twin, nodes, building]) expect(blob).not.toContain(s);
  });
});
