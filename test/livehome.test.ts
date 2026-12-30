// #504: a Live Home 3D project (.lhzd) becomes a house, and a file made to do harm is refused. Made-up projects only
// (test/fixtures/livehome.ts).
import { afterAll, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { structureErrors } from '../src/build.ts';
import { LIVEHOME_WORDS } from '../src/app/livehome-open.ts';
import { words as SV } from '../src/app/lang/sv.ts';
import { openingOverlaps } from '../src/core/house-checks.ts';
import { normalize } from '../src/core/normalize.ts';
import { validate } from '../src/core/validate.ts';
import { analyzeWalls } from '../src/geom/wall-graph.ts';
import { zipEntries } from '../src/io/archive.ts';
import { importLiveHome, LIVEHOME_REFUSALS, LIVEHOME_TEXT, LiveHomeError, lineText, liveHomeXml, readContour, type LiveHome } from '../src/io/livehome.ts';
import { readXml, XmlError } from '../src/io/xml-read.ts';
import { cabin, contour, el, lhzd, place, project, roof, room, storey, thing, wall, type Hole } from './fixtures/livehome.ts';

const enc = (s: string) => new TextEncoder().encode(s);
const read = (xml: string) => liveHomeXml(enc(xml), { name: 'Cabin' });
const line = (r: LiveHome, key: string) => r.report.find((l) => l.key === key);
/** The house, after the checks `home-studio check` makes. */
function sound(r: LiveHome): any {
  const raw = parse(r.text), house = normalize(raw);
  expect(validate(raw)).toEqual([]);
  expect(structureErrors(house)).toEqual([]);
  expect(openingOverlaps(house)).toEqual([]);
  for (const f of house.floors) expect(analyzeWalls(f.walls).diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return raw;
}
const refused = (f: () => unknown): string => { try { f(); } catch (e) { if (e instanceof LiveHomeError) return e.key; throw e; } return 'accepted'; };
const square = (win: Hole[] = [], w = 6, d = 4) => [wall([0, 0], [w, 0], 0.2, win), wall([w, 0], [w, d], 0.2), wall([w, d], [0, d], 0.2), wall([0, d], [0, 0], 0.2)];
const tmp = mkdtempSync(join(tmpdir(), 'hs-lh-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

test('a two-storey cabin drawn at an angle: walls, openings, rooms, roof, path and ground', async () => {
  const r = await importLiveHome(await lhzd(cabin()), { name: 'Cabin' }), h = sound(r);
  expect(h.house).toBe('Cabin');
  expect(h.floors.map((f: any) => [f.id, f.z, f.height, f.walls?.length])).toEqual([['basement', -2.4, 2.1, 0], ['ground', 0, 2.5, 6], ['upper', 2.8, 2.4, 4], ['roof', undefined, undefined, undefined]]);
  const g = h.floors[1];
  expect(g.walls[0]).toEqual({ id: 'ground-wall-1', from: [0, 0], to: [8, 0], thickness: 0.3, outer: true,
    openings: [{ type: 'window', offset: 1, width: 1.4, sill: 0.8, head: 2.1 }, { type: 'window', offset: 5.5, width: 1.2, sill: 0, head: 2.1 }] });
  expect(g.walls.map((w: any) => !!w.outer)).toEqual([true, true, true, true, false, false]);
  // inner walls drawn to the outer walls' faces reach their centre lines, and a door keeps its place
  expect([g.walls[4].from, g.walls[4].to]).toEqual([[5, 0], [5, 5.99]]);
  expect(g.walls[4].openings[0].offset).toBeCloseTo(1.14, 5);
  expect(g.walls[5].openings).toEqual([{ type: 'open', offset: 1, width: 1, head: 2.1 }]);
  expect(g.rooms.map((x: any) => x.key)).toEqual(['big-b-bright-b-room', 'kitchen', 'room-4', 'sun-deck']);
  expect(g.rooms[1].rects).toEqual([[5, 0, 8, 2.99]]);
  expect(h.floors[3].roofs).toEqual([{ name: 'Roof', floor: 'upper', type: 'gable', ridge: 'x', pitch: 35, rect: [0, 0, 8, 5.99], overhang: 0.4 }]);
  expect(h.site.grade).toBe(-0.4);
  expect(h.site.features[0]).toMatchObject({ type: 'path', width: 1.2 });
  expect(h.site.terrain.lines[0].h).toBe(0.5);
  expect(h.site.terrain.points.map((p: any) => p.h)).toEqual([1.2, 0.8, 0.3, 0]);
  // nothing counts as confirmed
  expect(JSON.stringify(h)).not.toContain('confirmed');
});

test('the report says what came in, what changed and what was left out', async () => {
  const r = await importLiveHome(await lhzd(cabin()));
  const said = (part: string) => r.report.filter((l) => l.part === part).map(lineText);
  expect(said('in')).toEqual(['3 floors', '10 walls', '2 doors', '3 windows', '1 open passage', '6 rooms', '1 roof', '1 path', '1 contour line', '4 spot heights']);
  expect(said('changed')).toContain('The drawing was turned 17° so that its walls run straight on the plan.');
  expect(said('changed')).toContain('1 room lies outside the walls and may be a deck or a balcony: Sun deck.');
  expect(said('out')).toContain('1 stair, because its steps cannot be read: Straight stairs');
  expect(said('out').some((s) => s.startsWith('4 pieces of furniture') && s.includes('Blue sofa') && s.includes('Birch'))).toBe(true);
  for (const l of r.report) expect(lineText(l)).not.toMatch(/\{\w+\}/);
});

test('every line of the report and every refusal has Swedish', () => {
  const all = [...Object.values(LIVEHOME_TEXT).flat(), ...Object.values(LIVEHOME_REFUSALS)];
  expect(all.filter((s) => !SV[s] || !LIVEHOME_WORDS.includes(s))).toEqual([]);
});

test('walls: a corner a little off closes, a slanting wall keeps its angle, a curved one is straight and said', () => {
  const r = read(project([storey(0, 2.6, wall([0, 0.004], [6, -0.004], 0.2), wall([6.01, 0], [6.01, 2.5], 0.2), wall([6, 2.5], [4, 4.5], 0.2), wall([4, 4.5], [0, 4.51], 0.2), wall([0, 4.5], [0, 0.01], 0.2, [], { control1: '2,0.4' }))]));
  const w = sound(r).floors[0].walls;
  w.forEach((x: any, i: number) => expect(x.to).toEqual(w[(i + 1) % w.length].from));
  expect(w.every((x: any) => x.outer)).toBe(true);
  expect(w[2].from[0]).not.toBe(w[2].to[0]);
  expect(line(r, 'curved')?.n).toBe(1);
});

test('walls on top of each other become one and keep their openings', () => {
  const win: Hole = { kind: 'Window', at: 1, width: 1, low: 0.9, high: 2 };
  const r = read(project([storey(0, 2.6, ...square(), wall([0, 0], [6, 0], 0.2, [win]), wall([2, 4.004], [4, 4.004], 0.1), wall([5, 0], [9, 0], 0.2, [{ ...win, at: 2 }]))]));
  const h = sound(r);
  expect(h.floors[0].walls).toHaveLength(5);
  expect(h.floors[0].walls.flatMap((w: any) => w.openings ?? [])).toHaveLength(2);
  expect(line(r, 'joined')?.n).toBe(3);
});

test('openings: one on another, one outside its wall, one too high, a round one, a raised door, a high hole', () => {
  const at = (o: Partial<Hole>): Hole => ({ kind: 'Window', at: 1, width: 1, low: 0.9, high: 2, ...o });
  const r = read(project([storey(0, 2.4, ...square([at({}), at({ at: 1.5 }), at({ at: 9 }), at({ at: 3, high: 3 }), at({ at: 4.2, width: 0.6, shape: '0 M -0.3,0.3 A 0.3,0.3,0,0,1,0.3,0.3 A 0.3,0.3,0,0,1,-0.3,0.3 Z' }),
    at({ kind: 'none', at: 5, width: 0.5, low: 1 }), at({ at: 2.2, width: 0.5, owner: false })]), wall([3, 0], [3, 4], 0.1, [at({ kind: 'Door', low: 0.2 })]))]));
  const w = sound(r).floors[0].walls;
  expect(w[0].openings.map((o: any) => [o.offset, o.head, o.frame])).toEqual([[1, 2, undefined], [3, 2.4, undefined], [4.2, 1.5, undefined], [5, 2, false]]);
  expect(w[4].openings[0]).toEqual({ type: 'door', offset: 1, width: 1, head: 2 });
  for (const [k, n] of [['covered', 1], ['lostOpenings', 2], ['fitted', 1], ['shapes', 1], ['raisedDoors', 1]] as const) expect([k, line(r, k)?.n]).toEqual([k, n]);
});

test('floors: too high for the gap is lowered, no height gets one, an empty one is left out, two buildings are one', () => {
  const r = read(project([storey(0, 3, ...square()), storey(3, 'tall', ...square()), storey(6, 2)]).replace('</products><auxiliaryProducts', `${el('Building', { class: 'Building' }, place(20, 0), el('products', {}, storey(0, 2.5, wall([0, 0], [3, 0], 0.2))))}</products><auxiliaryProducts`));
  expect(sound(r).floors.map((f: any) => f.height)).toEqual([2.8, 2.5]);
  for (const k of ['lowered', 'noHeight', 'emptyFloors', 'buildings']) expect([k, line(r, k)?.n]).toEqual([k, 1]);
  // a cellar at the building's own level is still a cellar
  const c = sound(read(project([storey(0, 2.2, ...square()).replace('class="BuildingStorey"', 'class="BuildingStorey" customName="Cellar"'), storey(2.6, 2.5, ...square())])));
  expect(c.floors.map((f: any) => [f.id, f.name, f.z])).toEqual([['basement', 'Cellar', -2.6], ['ground', 'Ground floor', 0]]);
});

test('rooms: a corner cut off stays, a crossing outline is left out, the same name twice gets two keys', () => {
  const r = read(project([storey(0, 2.6, ...square(), room([[0.1, 0.1], [3, 0.1], [3, 2], [2, 3.9], [0.1, 3.9]], 'Hall'), room([[3, 0.1], [5.9, 0.1], [5.9, 3.9], [3, 3.9]], 'Hall'), room([[0, 0], [2, 2], [2, 0], [0, 2]]), room([[1, 1], [1, 1]]))]));
  const rooms = sound(r).floors[0].rooms;
  expect(rooms.map((x: any) => x.key)).toEqual(['hall', 'hall-2']);
  expect(rooms[0].points).toEqual([[0, 0], [3, 0], [3, 2], [2, 4], [0, 4]]);
  expect(line(r, 'badRooms')?.n).toBe(2);
});

test('roofs: hip, shed with its low side, uneven slopes, an unknown kind', () => {
  const over = (...roofs: string[]) => { const r = read(project([storey(0, 2.6, ...square(), ...roofs)])); return { r, roofs: sound(r).floors.at(-1).roofs }; };
  const rect = [-0.6, -0.6, 6.6, 4.6];
  expect(over(roof(rect, [[0, 25], [0, 25], [0, 25], [0, 25]])).roofs).toEqual([{ name: 'Roof', floor: 'ground', type: 'hip', pitch: 25, rect: [0, 0, 6, 4], overhang: 0.5 }]);
  const shed = over(roof(rect, [[1, 0], [0, 12], [1, 0], [1, 0]], 'Lean-to'));
  expect(shed.roofs[0]).toMatchObject({ name: 'Lean-to', type: 'shed', low: 'e', pitch: 12 });
  expect(line(shed.r, 'roofSide')?.n).toBe(1);
  const uneven = over(roof([0, 0, 3, 4], [[0, 30], [1, 0], [0, 50], [1, 0]]));
  expect(uneven.roofs[0]).toMatchObject({ type: 'gable', ridge: 'x', pitch: 40, rect: [0, 0, 3, 4] });
  expect([line(uneven.r, 'roofShape')?.n, line(uneven.r, 'overhang')?.n]).toEqual([1, 1]);
  expect(line(read(project([storey(0, 2.6, ...square(), roof(rect, [[7, 20]]))])), 'badRoofs')?.n).toBe(1);
});

test('contours: curves become short straight pieces, only the first line counts, nonsense is refused', () => {
  const c = readContour('0 M 1,0 A 1,1,0,0,1,-1,0 L -1,-1 Z M 5,5 L 6,6')!;
  expect(c.points).toHaveLength(12);
  for (const p of c.points.slice(0, 11)) expect(Math.hypot(...p)).toBeCloseTo(1, 6);
  expect(c.at.at(-1)).toBe(2);
  for (const bad of [undefined, '', 'L 1,2', '0 M 1', '0 M 1,2 L nan,3', '0 M 1,2 Q 1,2,3,4', '0 M 1,2 L 1e99,3', 'M'.repeat(50)]) expect(readContour(bad)).toBeNull();
});

// --- files that are odd, damaged or made to do harm ------------------------------------------------
test('refusals: not a zip, no project, no walls, impossible sizes', async () => {
  const key = async (b: Uint8Array | Promise<Uint8Array>) => { try { await importLiveHome(await b); } catch (e) { if (e instanceof LiveHomeError) return e.key; throw e; } return 'accepted'; };
  expect(await key(enc('house: x'))).toBe('zip');
  expect(await key(new Uint8Array())).toBe('zip');
  expect(await key((await lhzd(cabin())).slice(0, 900))).toBe('zip');
  expect(await key(zipEntries([['house.yaml', enc('a: 1')]]))).toBe('none');
  expect(await key(lhzd('<Project'))).toBe('xml');
  expect(await key(zipEntries([['project.xml', new Uint8Array([0xc3, 0x28, 0x3c])]]))).toBe('xml');
  expect(await key(lhzd(project([])))).toBe('empty');
  expect(await key(lhzd(project([storey(0, 2.5, room([[0, 0], [2, 0], [2, 2]]))])))).toBe('empty');
  expect(await key(lhzd(project([storey(0, 2.5, ...square([], 5000, 4))])))).toBe('size');
  expect(await key(lhzd(project([storey(0, 2.5, ...square()), storey(4000, 2.5, ...square())])))).toBe('size');
});

test('zip: paths outside the folder, a lying size and too many files are refused; other names are never read', async () => {
  const good = enc(cabin());
  const key = async (b: Uint8Array) => { try { await importLiveHome(b); } catch (e) { return (e as Error).message; } return 'accepted'; };
  for (const p of ['../project.xml', '/etc/project.xml', 'a/../../x']) expect(await key(await zipEntries([[p, good], ['project.xml', good]]))).toContain('unsafe path');
  expect(await key(await zipEntries([['notes/token.txt', enc('x')], ['Cabin/project.xml', good]]))).toBe('accepted');
  // the directory says less than what comes out
  const lie = await zipEntries([['project.xml', enc('<a>' + ' '.repeat(5000) + '</a>')]]), dv = new DataView(lie.buffer), cd = dv.getUint32(lie.length - 6, true);
  dv.setUint32(cd + 24, 100, true);
  expect(await key(lie)).toContain('expands past');
  // a bomb by its own account: refused before anything is unpacked
  dv.setUint32(cd + 24, 0x7fffffff, true);
  expect(await key(lie)).toMatch(/over the|ratio/);
  const many = await zipEntries([['project.xml', good]]), m = new DataView(many.buffer);
  m.setUint16(many.length - 12, 30000, true);
  expect(await key(many)).toContain('too many entries');
});

test('xml: no entities, no outside files, no endless nesting; plain escapes are read', () => {
  const bad = (s: string) => { try { readXml(s); } catch (e) { if (e instanceof XmlError) return e.message; throw e; } return 'accepted'; };
  expect(bad('<!DOCTYPE a [<!ENTITY b "x"><!ENTITY c "&b;&b;">]><a t="&c;"/>')).toContain('entities');
  expect(bad('<!DOCTYPE a [<!ENTITY b SYSTEM "file:///etc/passwd">]><a t="&b;"/>')).toContain('entities');
  expect(bad('<a><!ENTITY b "x"></a>')).toContain('entities');
  expect(bad('<a t="&nbsp;"/>')).toContain('entity');
  expect(bad('<a t="&#xd800;"/>')).toContain('entity');
  expect(bad('<a>'.repeat(5000))).toContain('nested');
  for (const s of ['', 'text', '<a', '<a b', '<a b=1/>', '<a b="1', '<a><b></a></b>', '<a/><b/>', '</a>', '<a><!-- ', '<a><![CDATA[ </a>', '<>']) expect([s, bad(s)]).not.toEqual([s, 'accepted']);
  const n = readXml('<!DOCTYPE plan SYSTEM "http://example.invalid/x.dtd"><a __proto__="p" t="&lt;&#65;&amp;&#x42;"><!-- <b/> --><![CDATA[<c/>]]><d/></a>');
  expect([n.attrs.t, n.attrs.__proto__, n.kids.map((k) => k.tag)]).toEqual(['<A&B', 'p', ['d']]);
  expect(() => readXml('<a>' + '<b/>'.repeat(20) + '</a>', { maxNodes: 10 })).toThrow('too many elements');
});

test('names are cleaned and stay plain text', () => {
  const name = '\u001b[31mRed\u202e "x": {y}\n- z # <img src=x onerror=alert(1)>' + 'a'.repeat(200);
  const r = liveHomeXml(enc(project([storey(0, 2.6, ...square(), room([[0, 0], [6, 0], [6, 4], [0, 4]], name), thing(name))])), { name: name });
  const h = sound(r), got = h.floors[0].rooms[0].name;
  expect(got.length).toBeLessThanOrEqual(60);
  expect(got).toStartWith('[31mRed "x": {y} - z # <img');
  expect(h.house).toBe(got);
  expect(r.report.map(lineText).join('')).not.toMatch(/[\u0000-\u001f\u202e]/);
});

test('any value missing or odd: a sound house or a clear refusal, never a crash', () => {
  const xml = cabin(), spots = [...xml.matchAll(/ [\w]+="([^"]*)"/g)];
  const odd = ['', 'NaN', '-1', '1e308,2,3,4', '0', 'M', ',,,', '99999', '0 M 0,0 L 0,0 Z'];
  let kept = 0;
  spots.forEach((m, i) => {
    const v = odd[i % odd.length]!, cut = i % 4 === 3;
    const broken = xml.slice(0, m.index) + (cut ? '' : m[0].replace(/"[^"]*"/, `"${v}"`)) + xml.slice(m.index! + m[0].length);
    let r: LiveHome;
    try { r = read(broken); } catch (e) { if (!(e instanceof LiveHomeError)) throw new Error(`${m[0]} -> ${cut ? 'gone' : v}: ${(e as Error).stack}`); expect(e.key).not.toBe('house'); return; }
    kept++;
    try { sound(r); } catch (e) { throw new Error(`${m[0]} -> ${cut ? 'gone' : v}: ${(e as Error).message}`); }
  });
  expect(kept).toBeGreaterThan(spots.length / 2);
}, 60_000);

// --- the command ------------------------------------------------------------------------------------
test('home-studio import writes a new house that passes check, and never over one', async () => {
  const main = join(import.meta.dir, '../src/cli/main.ts'), from = join(tmp, 'Cabin.lhzd'), to = join(tmp, 'new', 'house.yaml');
  writeFileSync(from, await lhzd(cabin()));
  const run = (...a: string[]) => { const p = Bun.spawnSync([process.execPath, main, ...a], { cwd: tmp }); return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() }; };
  const dry = run('import', from, '--dry-run', '--json');
  expect(JSON.parse(dry.out)).toMatchObject({ path: null, name: 'Cabin' });
  expect(existsSync(to)).toBe(false);
  const made = run('import', from, to);
  expect([made.code, made.err]).toEqual([0, '']);
  for (const s of ['Brought in:\n  3 floors', 'Changed on the way:', 'Left out:']) expect(made.out).toContain(s);
  const check = run('check', to);
  expect([check.code, check.err]).toEqual([0, '']);
  const before = readFileSync(to, 'utf8');
  expect(run('import', from, to, '--name', 'Other').code).toBe(2);
  expect(readFileSync(to, 'utf8')).toBe(before);
  expect(run('import', from, to, '--name', 'Other', '--force').code).toBe(0);
  expect(readFileSync(to, 'utf8')).toContain('house: Other');
  expect(run('import', from, join(tmp, 'Cabin.hstudio')).code).toBe(0);
  expect(run('import', from, join(tmp, 'Cabin.hstudio')).code).not.toBe(0);
  expect(run('import', join(tmp, 'new', 'house.yaml'), 'x.yaml').code).toBe(1);
  writeFileSync(join(tmp, 'bad.lhzd'), 'nothing');
  const bad = run('import', join(tmp, 'bad.lhzd'), join(tmp, 'bad.yaml'));
  expect([bad.code, existsSync(join(tmp, 'bad.yaml'))]).toEqual([1, false]);
  expect(bad.err).toContain('not a Live Home 3D project');
}, 120_000);   // a limit for a loaded machine, not for the work (#760, #943)
