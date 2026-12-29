// The building the home is in (#917) outside the editor's views: twin.json and the model, what one edit makes again, the
// command line, and what is shared. All houses, places and map answers are made up.
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse, parseDocument, stringify } from 'yaml';
import { build, writeHouseGlb } from '../src/build.ts';
import { stageCommands } from '../src/app/commands.ts';
import { hashWire, toWire, wireRoots } from '../src/app/wire.ts';
import { loadHouse } from '../src/core/index.ts';
import { frameAt, fromFrame } from '../src/core/map-buildings.ts';
import { normalize } from '../src/core/normalize.ts';
import type { P2 } from '../src/core/spec.ts';
import { BuildKeep } from '../src/geom/keep.ts';
import { runSite } from '../src/cli/site.ts';
import { runWithin } from '../src/cli/site-within.ts';
import { stripAltLocation, stripLocation } from '../src/io/project-format.ts';
import { FOR_ME, FOR_OTHERS, leaveOut } from '../src/io/archive-share.ts';
import { siteFrom } from '../src/viewer/site.ts';

const text = readFileSync(join(import.meta.dir, 'fixtures/within/house.yaml'), 'utf8');
const readFile = async (p: string) => new Uint8Array(readFileSync(p.startsWith('library:') ? join(import.meta.dir, '../library', p.slice(8)) : p));
const made = (t: string, keep?: BuildKeep) => build(loadHouse(t).house, { readFile, lenient: true, now: new Date(0), ...(keep && { keep }) });

describe('the published files', () => {
  test('twin.json holds the building, the model does not', async () => {
    const r = await made(text), twin = JSON.parse(JSON.stringify(r.twin)), w = twin.site.within;
    expect(w.storeys).toHaveLength(6);
    expect(w.storeys[3].home).toEqual(['flat']);
    expect(w.roof.type).toBe('gable');
    expect(JSON.stringify(w)).not.toContain('Lakeside');          // the building's name is not drawn, so it is not sent
    expect(JSON.stringify(w).length).toBeLessThan(4000);
    expect(siteFrom(twin).within).toEqual(w);
    const glb = writeHouseGlb(r), json = new TextDecoder().decode(glb.subarray(20, 20 + new DataView(glb.buffer, glb.byteOffset).getUint32(12, true)));
    expect(json).not.toContain('Building');
    const lows = (JSON.parse(json).accessors as any[]).filter((a) => a.min?.length === 3).map((a) => a.min[1]);
    expect(Math.min(...lows)).toBeGreaterThan(-12);
  });
  test('a view without one, or with one it does not understand, shows none', () => {
    expect(siteFrom({}).within).toBeNull();
    for (const within of [null, 1, {}, { outline: [[0, 0], [1, 0]], storeys: [], roof: {} }, { outline: [[0, 0], [1, 0], [1, 1]], storeys: [] }]) expect(siteFrom({ site: { within } } as never).within).toBeNull();
  });
  test('the neighbour on the same place is left out', async () => {
    const place = frameAt(58.1, 19.6), ring = (pts: P2[]) => [...pts, pts[0]!].map((p) => { const [lat, lon] = fromFrame(place, p); return [lon, lat]; });
    const own = (parse(text).site.within.outline as P2[]).map(([x, y]): P2 => [x + 0.4, y - 0.3]);
    const feature = (pts: P2[]) => ({ type: 'Feature', properties: { height: '9' }, geometry: { type: 'Polygon', coordinates: [ring(pts)] } });
    const fc = { type: 'FeatureCollection', features: [feature(own), feature([[40, 0], [52, 0], [52, 10], [40, 10]])] };
    const raw = parse(text);
    raw.site.geo = { lat: 58.1, lon: 19.6 };
    raw.site.context = 'near.geojson';
    raw.site.plot = [0, -6, 10, 2];            // (a building with its middle on the plot is left out in any case)
    const with1 = async (r: unknown) => ((await build(normalize(r), { readFile: async (p) => (p === 'near.geojson' ? new TextEncoder().encode(JSON.stringify(fc)) : readFile(p)), lenient: true })).twin.site as any).context;
    expect(await with1(raw)).toHaveLength(1);
    delete raw.site.within;
    expect(await with1(raw)).toHaveLength(2);
  });
});

test('an edit in the editor gives the model a full build gives, and furniture leaves the building as it is', async () => {
  const keep = new BuildKeep(), sent = new Map<string, string>(), parts = new Map<string, string[]>(), memo = new WeakMap();
  let now = text, last = '';
  const step = async (op: Record<string, unknown>): Promise<{ same: boolean; changed: number }> => {
    now = String(stageCommands(now, [op] as never).document);
    const r = await made(now, keep), fresh = await made(now);
    expect(r.nodes.map((n) => hashWire(toWire(n)))).toEqual(fresh.nodes.map((n) => hashWire(toWire(n))));
    const w = JSON.stringify((r.twin.site as any).within), same = w === last;
    last = w;
    return { same, changed: wireRoots(r.nodes, sent, parts, memo).filter((x) => x.node || x.patch).length };
  };
  await step({ op: 'site.set', within: { on_floor: 2 } });
  expect((await step({ op: 'item.set', id: 'sofa', at: [2.4, 0.6] })).same).toBe(true);
  expect((await step({ op: 'site.set', within: { on_floor: 0 } })).same).toBe(false);
  expect((await step({ op: 'site.set', within: { plinth: 0.8 } })).same).toBe(false);
  // the colour is the building's alone: no part of the model changes
  expect(await step({ op: 'site.set', within: { color: '#e0d8c8' } })).toEqual({ same: false, changed: 0 });
  await step({ op: 'site.set', within: null });
  expect(last ?? 'none').not.toContain('storeys');
});

describe('site within', () => {
  const dir = mkdtempSync(join(tmpdir(), 'within-'));
  let n = 0;
  const file = (t = text) => { const f = join(dir, `h${n++}.yaml`); writeFileSync(f, t); return f; };
  const run = async (args: string[], deps?: { fetch: typeof fetch }) => {
    const out: string[] = [], err: string[] = [], log = console.log, error = console.error;
    console.log = (s: string) => { out.push(String(s)); }; console.error = (s: string) => { err.push(String(s)); };
    try { const code = deps ? await runWithin(args, deps) : await runSite(args); return { code, out: out.join('\n'), err: err.join('\n'), json: () => JSON.parse(out.join('\n')) }; } finally { console.log = log; console.error = error; }
  };
  const alone = () => { const d = parseDocument(text); d.deleteIn(['site', 'within']); return String(d); };
  // a made-up building on a made-up map, turned 20 degrees, with OpenStreetMap's tags
  const at = frameAt(58.1, 19.6), a = 20 * Math.PI / 180;
  const ringOf = (w: number, d: number) => ([[0, 0], [w, 0], [w, d], [0, d], [0, 0]] as P2[]).map(([x, y]) => { const [lat, lon] = fromFrame(at, [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]); return { lat, lon }; });
  const answer = { elements: [{ type: 'way', id: 4711, geometry: ringOf(38, 12), tags: { building: 'apartments', 'building:levels': '5', 'roof:shape': 'gabled' } }] };

  test('shows what is there, changes one thing with the comments kept, and writes only when told', async () => {
    const f = file();
    expect((await run([f, 'within'])).json()).toMatchObject({ dryRun: true, grade: -9.6, storeys: 6, closed: { below: true, above: true } });
    const dry = await run(['within', f, '--floors', '8', '--on-floor', '7']);
    expect(dry.json()).toMatchObject({ dryRun: true, within: { floors: 8, on_floor: 7 }, closed: { below: true, above: false } });
    expect(readFileSync(f, 'utf8')).toBe(text);
    expect((await run([f, 'within', '--floor-height', '3', '--write'])).json().dryRun).toBe(false);
    const after = readFileSync(f, 'utf8');
    expect(after).toContain('floor_height: 3\n');
    expect(after).toContain('# its name');
    expect(after).toContain('# counted from the ground floor, 0');
    expect(parse(after).site.within.guessed).toEqual(['roof']);
    expect((await run([f, 'within', '--remove', '--write'])).code).toBe(0);
    expect(parse(readFileSync(f, 'utf8')).site.within).toBeUndefined();
  });
  test('the windows: how far apart, how large and how high up, each on its own (#924)', async () => {
    const f = file(), had = parse(text).site.within.windows;
    const r = await run([f, 'within', '--window-spacing', '2.5', '--window-sill', '0,9', '--write']);
    expect(r.err).toBe('');
    expect(parse(readFileSync(f, 'utf8')).site.within.windows).toEqual({ ...had, spacing: 2.5, sill: 0.9 });
    expect((await run([f, 'within', '--window-width', '1.2', '--window-height', '1.6'])).json().within.windows).toMatchObject({ spacing: 2.5, width: 1.2, height: 1.6, sill: 0.9, sides: { 5: false } });
    // the usual ones first, then what is said
    expect((await run([f, 'within', '--windows', 'yes', '--window-width', '1'])).json().within.windows).toEqual({ spacing: 3, width: 1, height: 1.4, sill: 0.8, sides: {} });
    expect((await run([f, 'within', '--windows', 'no', '--write'])).json().within.windows).toBe(false);
    expect((await run([f, 'within', '--window-width', '1'])).json().within.windows).toMatchObject({ spacing: 3, width: 1 });
    // with another outline, what was said of a side that is gone goes
    expect((await run([file(), 'within', '--size', '40x20', '--window-width', '1'])).json().within.windows).toMatchObject({ width: 1, sides: {} });
    expect((await run([f, 'within', '--windows', 'no', '--window-width', '1'])).err).toContain('--windows no');
    expect((await run([f, 'within', '--window-width', 'wide'])).err).toContain('--window-width must be a number');
    expect((await run([f, 'within', '--window-width', '90'])).code).toBe(2);
  });
  test('a rectangle, with the rest guessed and marked', async () => {
    const r = (await run([file(alone()), 'within', '--size', '36x14', '--on-floor', '2'])).json();
    expect(r.within).toMatchObject({ on_floor: 2, floors: 3, guessed: ['floor_height', 'floors', 'roof'] });
    expect(r.within.outline).toHaveLength(4);
    expect((await run([file(alone()), 'within', '--floors', '4'])).err).toContain('--building, --size or --outline');
    expect((await run([file(), 'within', '--on-floor', '9'])).code).toBe(2);
  });
  test('from the map: one question, the home against a wall, floors and roof as the map has them', async () => {
    const asked: string[] = [], f = file(alone());
    const fetch = (async (_: string, o: { body: string }) => { asked.push(decodeURIComponent(o.body)); return Response.json(answer); }) as never;
    const r = await run([f, '--building', '4711', '--on-floor', '4', '--write'], { fetch });
    expect(r.err).toBe('');
    const j = r.json();
    expect(asked).toEqual(['data=[out:json][timeout:25];way(4711);out tags geom;']);
    expect(j).toMatchObject({ from: 'overpass', building: 4711, direction: 1, within: { floors: 5, on_floor: 4, roof: { type: 'gable' }, guessed: ['floor_height'] } });
    expect(j.directions[0].flush).toBeGreaterThan(0.5);
    expect(j.geo.lat).toBeCloseTo(58.1, 2);
    // the outline in the home's metres is as large as the one on the map
    const o = j.within.outline as P2[], side = o.map((p, i) => Math.hypot(p[0] - o[(i + 1) % 4]![0], p[1] - o[(i + 1) % 4]![1])).sort((x, y) => x - y);
    expect(side[0]).toBeCloseTo(12, 1);
    expect(side[3]).toBeCloseTo(38, 1);
    expect((await run([f, '--building', '4711', '--direction', '99'], { fetch })).err).toContain('--direction: 1 to');
    expect((await run([f, '--building', '12'], { fetch })).err).toContain('no building with way number 12');
  });
  test('from the file of neighbours, without asking anybody', async () => {
    const d = parseDocument(alone());
    d.setIn(['site', 'context'], 'near.geojson');
    const g = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { osm_id: 4711, height: '15,5', 'building:levels': '5' }, geometry: { type: 'Polygon', coordinates: [ringOf(38, 12).map((p) => [p.lon, p.lat])] } }] };
    writeFileSync(join(dir, 'near.geojson'), JSON.stringify(g));
    const r = await run([file(String(d)), '--building', '4711'], { fetch: (() => { throw new Error('asked'); }) as never });
    expect(r.err).toBe('');
    expect(r.json()).toMatchObject({ from: 'site.context', within: { floors: 5, floor_height: 3.1, guessed: ['roof'] } });
  });
});

describe('what is shared', () => {
  const placed = () => { const d = parseDocument(text); d.setIn(['site', 'geo'], d.createNode({ lat: 58.123456, lon: 19.654321 })); return String(d); };
  const enc = new TextEncoder(), dec = new TextDecoder();
  const shared = (t: string, keep = FOR_OTHERS) => { const files = new Map([['house.yaml', enc.encode(t)]]); const left = leaveOut(files, { house: 'house.yaml' }, keep); return { site: parse(dec.decode(files.get('house.yaml')!)).site, said: left.said }; };
  test('the building goes with the place, and stays with a house that says of no place', () => {
    expect(stripLocation(placed()).removed).toEqual(['site.geo', 'site.within']);
    expect(stripLocation(text).removed).toEqual([]);
    expect(shared(placed()).site.within).toBeUndefined();
    expect(shared(placed()).said).toContain('position');
    expect(shared(text).site.within.floors).toBe(6);
    expect(shared(placed(), FOR_ME).site.within.floors).toBe(6);
    expect(() => normalize(parse(stripLocation(placed()).text))).not.toThrow();
  });
  test('an alternative\'s houses and edits too', () => {
    const alt = (base: string) => stringify({ name: 'Other', base: { revision: 'x', text: base }, ops: [{ op: 'site.set', within: { floors: 7, outline: [[0, 0], [9, 0], [9, 9]] } }] });
    const out = parse(stripAltLocation(alt(placed())).text);
    expect(JSON.stringify(out.ops)).not.toContain('outline');
    expect(out.base.text).not.toContain('within');
    expect(stripAltLocation(alt(text)).removed).toEqual([]);
    const files = new Map([['house.yaml', enc.encode(placed())], ['alts/other.yaml', enc.encode(alt(text))]]);     // the house says where; the alternative does not
    leaveOut(files, { house: 'house.yaml' }, FOR_OTHERS);
    expect(dec.decode(files.get('alts/other.yaml')!)).not.toContain('outline');
  });
});
