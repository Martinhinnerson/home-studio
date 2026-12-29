// Wi-Fi, Zigbee and Thread coverage through walls (#589): the model's mechanics on small fictional houses.
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { compareMeasured, lqiToDbm, measuredOf, radioCoverage, radioNodes, RadioModel, wallLoss, slabLoss } from '../src/core/radio.ts';
import { runCoverage } from '../src/cli/coverage.ts';
import { stageCommands } from '../src/app/commands.ts';

const FIXTURE = join(import.meta.dir, 'fixtures/radio/house.yaml');
const load = (y: string) => loadHouse(y, { lenient: true }).house;

// two 5 x 4 m rooms side by side; the wall between them is given by `mid`
const two = (mid: string, devices: string, extra = '') => `house: T
site: {ground: false}
${extra}floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [10, 0], outer: true, thickness: 0.2, extend: false}
      - {from: [10, 0], to: [10, 4], outer: true, thickness: 0.2, extend: false}
      - {from: [10, 4], to: [0, 4], outer: true, thickness: 0.2, extend: false}
      - {from: [0, 4], to: [0, 0], outer: true, thickness: 0.2, extend: false}
      - {from: [5, 0], to: [5, 4], thickness: 0.15, extend: false${mid}}
    rooms:
      - {key: a, name: A, rects: [[0, 0, 5, 4]]}
      - {key: b, name: B, rects: [[5, 0, 10, 4]]}
    devices:
${devices}`;
const AP = '      - {id: ap, type: box, kind: access_point, at: [1, 2], z: 1}\n';

describe('wall and slab losses', () => {
  test('from the wall\'s radio:, its façade, its layers, else the inner/outer default', () => {
    const h = load(two(', radio: concrete', AP));
    const w = h.floors[0].walls;
    expect(wallLoss(w[4], h).cls).toBe('concrete');
    expect(wallLoss(w[4], h).db.wifi24).toBeCloseTo(13 * 0.15 / 0.2, 0);   // 15 cm of concrete: thinner than the 20 cm the table is for
    expect(wallLoss(w[0], h)).toMatchObject({ cls: 'exterior', assumed: true });
    const brick = load(two(', facade: brick', AP).replace('{from: [0, 0], to: [10, 0], outer: true', '{from: [0, 0], to: [10, 0], outer: true, facade: brick'));
    expect(wallLoss(brick.floors[0].walls[0], brick).cls).toBe('brick');
    const layered = load(two(', layers: [{name: Board, thickness: 0.013, material: gypsum}, {name: Core, thickness: 0.2, material: lättbetong}]', AP));
    expect(wallLoss(layered.floors[0].walls[4], layered).cls).toBe('aerated_concrete');
    const unknown = load(two(', radio: unobtainium', AP));
    expect(radioCoverage(unknown).skipped.join(' ')).toMatch(/radio class 'unobtainium' is not in the table/);
    const plain = load(two('', AP));
    expect(wallLoss(plain.floors[0].walls[4], plain)).toMatchObject({ cls: 'drywall', assumed: true });
  });

  test('a number is dB at 2.4 GHz and scales up for 5 and 6 GHz; radio.materials overrides the table', () => {
    const h = load(two(', radio: 10', AP, 'radio: {materials: {drywall: {wifi24: 1, wifi5: 2, wifi6e: 3}}}\n'));
    const l = wallLoss(h.floors[0].walls[4], h);
    expect(l.db.wifi24).toBe(10);
    expect(l.db.wifi5).toBeGreaterThan(10);
    const d = load(two('', AP, 'radio: {materials: {drywall: {wifi24: 1, wifi5: 2, wifi6e: 3}}}\n'));
    expect(wallLoss(d.floors[0].walls[4], d).db).toMatchObject({ wifi24: 1, wifi5: 2 });
  });

  test('a slab with concrete in its build-up is a concrete floor, else timber', () => {
    const h = load(FIXTURE.length ? readFileSync(FIXTURE, 'utf8') : '');
    expect(slabLoss(h.floors[1], h).cls).toBe('timber_floor');
    const c = load(readFileSync(FIXTURE, 'utf8').replace('  - id: upper\n    z: 2.8\n', '  - id: upper\n    z: 2.8\n    buildup: [{name: Slab, thickness: 0.2, material: concrete}]\n'));
    expect(slabLoss(c.floors[1], c).cls).toBe('concrete_floor');
  });

  test('bad radio values are refused when the house loads', () => {
    expect(() => load(two(', radio: {wifi7: 3}', AP))).toThrow(/radio/);
    expect(() => load(two('', '      - {type: box, at: [1, 1], radio: {tech: lora}}\n'))).toThrow(/radio.tech/);
    expect(() => load(two('', '      - {type: box, at: [1, 1], radio: {tech: zigbee, role: ap}}\n'))).toThrow(/radio.role/);
    expect(() => load(two('', AP, 'radio: {exponent: 9}\n'))).toThrow(/exponent/);
  });
});

describe('the path', () => {
  test('a heavier wall, a slab and a longer way each cost more; a door or window in the way costs its own', () => {
    const h = load(two('', AP)), m = new RadioModel(h);
    const ap = { at: [1, 2] as [number, number], z: 1, floor: 'main' };
    const near = m.path(ap, { at: [4, 2], z: 1, floor: 'main' }, 'wifi24', 20);
    const far = m.path(ap, { at: [9, 2], z: 1, floor: 'main' }, 'wifi24', 20);
    expect(near.walls).toBe(0);
    expect(far.walls).toBe(1);
    expect(far.dbm).toBeLessThan(near.dbm);
    const conc = new RadioModel(load(two(', radio: concrete', AP))).path(ap, { at: [9, 2], z: 1, floor: 'main' }, 'wifi24', 20);
    expect(conc.dbm).toBeLessThan(far.dbm - 5);
    expect(new RadioModel(load(two(', radio: concrete', AP))).path(ap, { at: [9, 2], z: 1, floor: 'main' }, 'wifi5', 20).dbm).toBeLessThan(conc.dbm);
    // a door in the concrete wall right on the line: the door's figure, not the wall's
    const door = new RadioModel(load(two(', radio: concrete, openings: [{type: door, offset: 1.5, width: 1}]', AP))).path(ap, { at: [9, 2], z: 1, floor: 'main' }, 'wifi24', 20);
    expect(door.crossings.find(c => c.what.endsWith('door'))?.cls).toBe('door');
    expect(door.dbm).toBeGreaterThan(conc.dbm);
  });

  test('the glass beside a door counts as a window, the leaf and what is over a transom as the door (#912)', () => {
    const lit = (extra = '') => new RadioModel(load(two(', radio: concrete, openings: [{type: door, offset: 1.1, width: 1.8, head: 2.3, style: lit}]', AP, `opening_styles: {lit: {like: flush, side_light: {side: both, width: 0.4, bar: 0.06}${extra}}}\n`)));
    const at = (m: RadioModel, y: number, z = 1) => m.path({ at: [1, y], z, floor: 'main' }, { at: [9, y], z, floor: 'main' }, 'wifi24', 20).crossings.filter((c) => c.what.startsWith('main.walls[4]')).map((c) => c.cls);
    expect([1.3, 2, 2.7].map((y) => at(lit(), y))).toEqual([['glass'], ['door'], ['glass']]);
    const over = lit(', transom: {height: 0.3, bar: 0.05}');
    expect([at(over, 1.3), at(over, 1.3, 2.2)]).toEqual([['glass'], ['door']]);
  });

  test('between floors the slab counts, and each storey\'s walls count where the line passes them', () => {
    const h = load(readFileSync(FIXTURE, 'utf8')), m = new RadioModel(h);
    const up = m.path({ at: [3, 4], z: 1, floor: 'ground' }, { at: [3, 4], z: 3.8, floor: 'upper' }, 'wifi24', 20);
    expect(up.slabs).toBe(1);
    expect(up.crossings.map(c => c.what)).toContain('upper slab');
    const same = m.path({ at: [3, 4], z: 1, floor: 'ground' }, { at: [3, 6.8], z: 1, floor: 'ground' }, 'wifi24', 20);
    expect(up.dbm).toBeLessThan(same.dbm);
  });
});

describe('the report', () => {
  test('radios by kind and by radio:; mains Zigbee devices route, battery ones are end devices', () => {
    const { nodes } = radioNodes(load(readFileSync(FIXTURE, 'utf8')));
    const role = (id: string) => nodes.find(n => n.id === id)?.role;
    expect(role('ap#wifi24')).toBe('ap');
    expect(role('ap#wifi5')).toBe('ap');
    expect(role('coord')).toBe('coordinator');
    expect(role('plug')).toBe('router');            // switch.*: mains
    expect(role('door_sensor')).toBe('end_device'); // binary_sensor.*: battery
    expect(role('br')).toBe('border_router');
    expect(nodes.find(n => n.id === 'plug')!.assumed).toContain('power');
  });

  test('a grid per floor with per-room levels; 5 GHz is weaker than 2.4 behind the concrete wall', () => {
    const rep = radioCoverage(load(readFileSync(FIXTURE, 'utf8')), { tech: 'wifi', floor: 'ground', full: true });
    expect(rep.techs.map(t => t.tech)).toEqual(['wifi24', 'wifi5']);
    const room = (t: number, k: string) => rep.techs[t].floors[0].rooms.find(r => r.room === k)!;
    expect(room(0, 'living').mean).toBeGreaterThan(room(0, 'store').mean + 10);
    expect(room(1, 'store').mean).toBeLessThan(room(0, 'store').mean);
    expect(room(1, 'store').weakPct).toBeGreaterThan(room(0, 'store').weakPct);
    expect(rep.techs[1].floors[0].weakSpots[0].room).toBe('store');
    expect(rep.techs[1].floors[0].grid!.length).toBe(rep.techs[1].floors[0].cellsTotal);
    expect(rep.assumptions.join(' ')).toMatch(/estimate/);
  });

  test('mesh: hop paths to the coordinator; an end device with no parent above the threshold is flagged', () => {
    const y = readFileSync(FIXTURE, 'utf8');
    const ok = radioCoverage(load(y), { tech: 'zigbee' }).techs[0].mesh!;
    const door = ok.nodes.find(n => n.id === 'door_sensor')!;
    expect(door.ok).toBe(true);
    expect(door.path.at(-1)).toBe('coord');
    expect(ok.nodes.find(n => n.id === 'plug')!.hops).toBe(1);
    // wrap the store in metal: the freezer sensor loses its parent
    const metal = load(y.replace('radio: concrete', 'radio: metal').replace('{from: [14, 0], to: [14, 8], outer: true, thickness: 0.3, facade: brick', '{from: [14, 0], to: [14, 8], outer: true, thickness: 0.3, radio: metal'));
    const bad = radioCoverage(metal, { tech: 'zigbee', weak: -80 }).techs[0].mesh!;
    const fr = bad.nodes.find(n => n.id === 'freezer')!;
    expect(fr.ok).toBe(false);
    expect(fr.note).toMatch(/no parent above -80 dBm/);
    expect(bad.problems.some(p => p.startsWith('freezer'))).toBe(true);
    // no coordinator at all
    const none = radioCoverage(load(y.replace('kind: coordinator', 'kind: meter')), { tech: 'zigbee' }).techs[0].mesh!;
    expect(none.problems[0]).toMatch(/no Zigbee coordinator/);
    expect(none.nodes.every(n => !n.ok)).toBe(true);
  });

  test('a router between makes a two-hop route where a direct link is too weak', () => {
    const dev = (s: string) => `      - ${s}\n`;
    const base = AP.replace('kind: access_point', 'kind: coordinator') + dev('{id: s, type: box, entity: binary_sensor.s, radio: {tech: zigbee, tx_dbm: 0}, at: [9.5, 2]}');
    const far = radioCoverage(load(two(', radio: metal', base)), { tech: 'zigbee', weak: -70 }).techs[0].mesh!;
    expect(far.nodes.find(n => n.id === 's')!.ok).toBe(false);
    const withRouter = radioCoverage(load(two(', radio: metal, openings: [{type: door, offset: 1.5, width: 1}]', base + dev('{id: r, type: box, entity: light.r, radio: {tech: zigbee}, at: [6, 2]}'))), { tech: 'zigbee', weak: -70 }).techs[0].mesh!;
    const s = withRouter.nodes.find(n => n.id === 's')!;
    expect(s.ok).toBe(true);
    expect(s.path).toEqual(['s', 'r', 'ap']);
    expect(s.hops).toBe(2);
  });
});

describe('model against measured', () => {
  const rep = () => { const h = load(readFileSync(FIXTURE, 'utf8')); return { h, rep: radioCoverage(h) }; };

  test('reads lists, {devices}, maps and HA-like attributes; LQI is turned into a rough dBm', () => {
    expect(measuredOf([{ device: 'a', rssi: -60 }]).length).toBe(1);
    expect(measuredOf({ devices: [{ entity: 'switch.x', lqi: 200 }] })[0]).toMatchObject({ device: 'switch.x', lqi: 200 });
    expect(measuredOf({ 'switch.x': { rssi: -70 }, 'binary_sensor.y': -80 }).length).toBe(2);
    expect(measuredOf([{ entity_id: 'sensor.z', attributes: { rssi: -71 } }])[0].rssi).toBe(-71);
    expect(measuredOf([{ device: 'nothing' }])).toEqual([]);
    expect(lqiToDbm(255)).toBe(-40);
    expect(lqiToDbm(0)).toBe(-95);
  });

  test('per device model vs measured, a median offset per technology, outliers flagged, unknown devices listed', () => {
    const { h, rep: r } = rep();
    const model = (id: string) => r.techs.find(t => t.tech === 'zigbee')!.mesh!.nodes.find(n => n.id === id)!.parentDbm!;
    const fake = [
      { device: 'switch.hall_plug', rssi: model('plug') - 6 },
      { device: 'Front door', rssi: model('door_sensor') - 6 },
      { device: 'freezer', rssi: model('freezer') - 22 },
      { device: 'laptop', rssi: -60 },
      { device: 'binary_sensor.not_here', rssi: -50 },
    ];
    const c = compareMeasured(h, r, fake);
    const z = c.suggestions.find(s => s.tech === 'zigbee')!;
    expect(z.offset).toBe(-6);
    expect(z.text).toMatch(/offset: \{zigbee: -6\}/);
    expect(c.rows.find(x => x.node === 'freezer')!.note).toMatch(/weaker than the rest by 16 dB/);
    expect(c.rows.find(x => x.node === 'laptop')!.tech).toBe('wifi5');
    expect(c.unmatched).toEqual(['binary_sensor.not_here']);
    // with the offset in the house file the model moves by it
    const h2 = load(readFileSync(FIXTURE, 'utf8').replace('radio:\n  materials:', 'radio:\n  offset: {zigbee: -6}\n  materials:'));
    const c2 = compareMeasured(h2, radioCoverage(h2), fake.slice(0, 2));
    expect(c2.suggestions[0].text).toMatch(/matches/);
  });
});

describe('device.set and the CLI', () => {
  test('device.set takes radio, checked; device.add takes the radio kinds', () => {
    const y = readFileSync(FIXTURE, 'utf8');
    const stage = (cmds: unknown[]) => stageCommands(y, cmds as any).document.toString();
    const r = stage([{ op: 'device.set', id: 'plug', radio: { tech: 'thread' } }]);
    expect(load(r).floors[0].devices.find(d => d.uid === 'plug')!.radio).toEqual({ tech: 'thread' });
    expect(() => stage([{ op: 'device.set', id: 'plug', radio: { tech: 'x' } }])).toThrow(/radio.tech/);
    const a = { text: stage([{ op: 'device.add', floor: 'upper', kind: 'access_point', at: [8, 2], name: 'AP 2' }]) };
    expect(radioNodes(load(a.text)).nodes.filter(n => n.role === 'ap').length).toBe(4);
  });

  test('coverage --tech prints text and JSON, compares a measurements file and draws a heat map', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'radio-'));
    const logs: string[] = [], orig = console.log;
    console.log = (...a: unknown[]) => { logs.push(a.join(' ')); };
    try {
      expect(await runCoverage([FIXTURE, '--tech', 'zigbee'])).toBe(0);
      const txt = logs.join('\n');
      expect(txt).toMatch(/Zigbee: 2 source\(s\)/);
      expect(txt).toMatch(/door_sensor\s+end_device\s+2 hop\(s\) plug > coord/);
      logs.length = 0;
      writeFileSync(join(dir, 'm.json'), JSON.stringify([{ device: 'switch.hall_plug', lqi: 120 }]));
      expect(await runCoverage([FIXTURE, '--tech', 'radio', '--json', '--measured', join(dir, 'm.json')])).toBe(0);
      const j = JSON.parse(logs.join('\n'));
      expect(j.kind).toBe('radio');
      expect(j.techs.map((t: any) => t.tech)).toEqual(['wifi24', 'wifi5', 'zigbee', 'thread']);
      expect(j.techs[0].floors[0].grid).toBeUndefined();
      expect(j.measured.rows[0].from).toBe('lqi');
      logs.length = 0;
      expect(await runCoverage([FIXTURE, '--tech', 'wifi5', '--svg', join(dir, 'h.svg')])).toBe(0);
      expect(existsSync(join(dir, 'h-ground.svg')) && existsSync(join(dir, 'h-upper.svg'))).toBe(true);
      const svg = readFileSync(join(dir, 'h-ground.svg'), 'utf8');
      expect(svg).toContain('data-radio');
      expect(svg).toContain('Wi-Fi 5 GHz');
    } finally { console.log = orig; }
    const errs: string[] = [], oe = console.error;
    console.error = (...a: unknown[]) => { errs.push(a.join(' ')); };
    try {
      expect(await runCoverage([FIXTURE, '--tech', 'lora'])).toBe(2);
      expect(await runCoverage([FIXTURE, '--tech', 'radio', '--svg', join(dir, 'x.svg')])).toBe(2);
      expect(errs.join(' ')).toMatch(/one technology/);
      expect(await runCoverage([FIXTURE, '--measured', 'x.json'])).toBe(2);
    } finally { console.error = oe; }
  });
});
