import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { parse } from 'yaml';
import { loadHouse } from '../src/core/index.ts';
import { idColour, placeBadges, resolveMark, MarkError, type MarkLegend, type Target } from '../src/cli/marks.ts';
import { elevationPreview } from '../src/cli/render-elevation.ts';
import { findFont, planPreview } from '../src/cli/render-plan.ts';
import { idMap, markPlan, numbered, planObjects } from '../src/cli/render-marks.ts';
import { isoTargets, markIso } from '../src/cli/render-iso-marks.ts';

const fixture = join(import.meta.dir, 'fixtures/editor/house.yaml');
const cli = join(import.meta.dir, '../src/cli/main.ts');
const run = (...a: string[]) => Bun.spawnSync([process.execPath, cli, ...a]);
const tmp = () => mkdtempSync(join(tmpdir(), 'marks-'));
const font = findFont();

// A rug under a table with a box on it, a window on a wall drawn westwards and one on an angled wall.
const HOUSE = `house: Marks
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0]}
      - {from: [6, 0], to: [6, 4]}
      - id: north
        from: [6, 4]
        to: [0, 4]
        openings:
          - {type: window, offset: 4, width: 1, sill: 1}
          - {id: east-window, type: window, offset: 0.5, width: 1.2}
      - {from: [0, 4], to: [0, 0]}
      - {from: [6, 0], to: [8, 2], openings: [{type: window, offset: 0.5, width: 1}]}
    rooms:
      - {key: studio, name: Studio, rects: [[0, 0, 6, 4]]}
    furniture:
      - {id: rug, type: rug, at: [3, 2], size: [2, 1.4]}
      - {id: table, type: table, at: [3, 2], size: [1.2, 0.8]}
      - {id: cup, type: box, at: [3, 2], size: [0.1, 0.1, 0.1], z: 0.74}
      - {id: shelf, type: box, name: Shelf, at: [1.5, 3.74], size: [1, 0.4, 0.3], z: 1.6}
      - {id: far, type: box, at: [5.5, 0.5], size: [0.4, 0.4]}
`;
const load = () => loadHouse(HOUSE, { lenient: true }).house;
const raw = parse(HOUSE);
const floor = () => load().floors[0];
const sha = (s: string | Uint8Array) => createHash('sha256').update(s).digest('base64url');

/** RGB at a pixel of an 8 bit RGBA PNG (what resvg writes). */
function pixels(png: Buffer) {
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20), idat: Buffer[] = [];
  for (let p = 8; p < png.length; p += 12 + png.readUInt32BE(p)) {
    if (png.toString('latin1', p + 4, p + 8) === 'IDAT') idat.push(png.subarray(p + 8, p + 8 + png.readUInt32BE(p)));
  }
  const data = inflateSync(Buffer.concat(idat)), stride = width * 4, out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = data[y * (stride + 1)];
    for (let i = 0; i < stride; i++) {
      const a = i >= 4 ? out[y * stride + i - 4] : 0, b = y ? out[(y - 1) * stride + i] : 0, c = y && i >= 4 ? out[(y - 1) * stride + i - 4] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const add = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filter];
      out[y * stride + i] = (data[y * (stride + 1) + 1 + i] + add) & 255;
    }
  }
  return { width, height, at: (x: number, y: number) => '#' + out.subarray(y * stride + x * 4, y * stride + x * 4 + 3).toString('hex'),
    colours: () => new Set(Array.from({ length: width * height }, (_, i) => '#' + out.subarray(i * 4, i * 4 + 3).toString('hex'))) };
}

test('numbers depend on the house and the crop, not on the image size', () => {
  const a = markPlan(planPreview(floor(), { pixels: 400_000 }), floor(), raw, { family: 'x' });
  const b = markPlan(planPreview(floor(), { pixels: 900_000 }), floor(), raw, { family: 'x' });
  expect(a.marks).toEqual(b.marks);
  expect(markPlan(planPreview(floor()), floor(), raw, { family: 'x' })).toEqual(a);
  expect(a.marks.map(m => m.n)).toEqual(a.marks.map((_, i) => i + 1));
});

test('openings carry the ids inspect gives, also on a reversed wall', () => {
  const path = join(tmp(), 'house.yaml');
  writeFileSync(path, HOUSE);
  const rows = JSON.parse(run('inspect', path, '--kind', 'opening', '--fields', 'id,offset').stdout.toString()).result;
  const objects = planObjects(floor(), raw, ['walls']).filter(o => o.group === 'openings');
  expect(objects.map(o => o.id).sort()).toEqual(rows.map((r: any) => r.id).sort());
  // offset .5 from the east end of the north wall is at x 4.3..5.5
  const east = objects.find(o => o.id === 'east-window')!;
  expect([east.box[0], east.box[2]].map(n => Number(n.toFixed(2)))).toEqual([4.3, 5.5]);
});

test('overlapping items each get their own badge, clear of one another', () => {
  const plan = planPreview(floor(), { focus: 'table' });
  const r = markPlan(plan, floor(), raw, { kinds: ['items'], family: 'x' });
  for (const id of ['rug', 'table', 'cup']) expect(r.marks.map(m => m.id)).toContain(id);
  const badges = [...r.svg.split('data-marks')[1].matchAll(/<circle cx="([\d.-]+)" cy="([\d.-]+)" r="9.5"/g)].map(m => [+m[1], +m[2]]);
  expect(badges).toHaveLength(r.marks.length);
  for (const [i, a] of badges.entries()) for (const b of badges.slice(i + 1)) expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeGreaterThan(19);
  for (const [x, y] of badges) { expect(x).toBeGreaterThan(9); expect(x).toBeLessThan(plan.width - 9); expect(y).toBeGreaterThan(9); expect(y).toBeLessThan(plan.height - 9); }
});

test('a crop takes what it touches and nothing outside it', () => {
  const objects = planObjects(floor(), raw, ['furniture']);
  const ids = (crop: [number, number, number, number]) => numbered(objects, crop, ['items']).map(o => o.id);
  expect(ids([5.6, 0, 7, 1])).toEqual(['far']);                  // a part of it is inside
  expect(ids([5.69, 0, 7, 1])).toEqual([]);                      // a 1 cm sliver is not
  expect(ids([5.7, 0, 7, 1])).toEqual([]);                       // nor touching the edge
  const cropped = numbered(objects, [5.6, 0, 7, 1], ['items'])[0];
  expect(cropped.anchor[0]).toBeGreaterThanOrEqual(5.6);
});

test('what does not fit is counted, with a way to narrow', () => {
  const r = markPlan(planPreview(floor()), floor(), raw, { max: 2, family: 'x' });
  expect(r.marks).toHaveLength(2);
  expect(r.unlabelled!.count).toBeGreaterThan(0);
  expect(r.unlabelled!.hint).toContain('--bounds');
  // a badge is never stacked on another: with no room it is left out
  const same: Target[] = Array.from({ length: 30 }, (_, i) => ({ key: String(i), anchor: [30, 30], box: [20, 20, 40, 40] }));
  expect(placeBadges(same, 60, 60, 10).size).toBeLessThan(5);
});

const legend = (): MarkLegend => ({ version: 1, view: 'plan', revision: 'rev1', floor: 'main', crop: [0, 0, 1, 1],
  image: { file: 'a.png', width: 10, height: 10, bytes: 1, sha256: 'img' }, marks: [{ n: 7, id: 'washer', kind: 'item', name: 'Dishwasher' }] });

test('resolveMark resolves a number and refuses a stale, foreign or unknown one', () => {
  expect(resolveMark(legend(), 7, 'rev1', 'img')).toEqual({ n: 7, id: 'washer', kind: 'item', name: 'Dishwasher', floor: 'main' });
  const code = (f: () => unknown) => { try { f(); } catch (e) { return (e as MarkError).code; } };
  expect(code(() => resolveMark(legend(), 7, 'rev2'))).toBe('stale');
  expect(code(() => resolveMark(legend(), 7, 'rev1', 'other'))).toBe('image');
  expect(code(() => resolveMark(legend(), 8, 'rev1'))).toBe('unknown');
  expect(code(() => resolveMark({ marks: [] }, 7, 'rev1'))).toBe('invalid');
  expect(() => resolveMark(legend(), 8, 'rev1')).toThrow(/numbers 7\.\.7/);
});

test('the ID map has the same framing and one flat colour per object', () => {
  expect(new Set(Array.from({ length: 5000 }, (_, i) => idColour(i))).size).toBe(5000);
  const plan = planPreview(floor());
  const map = idMap(plan, floor(), raw);
  expect(map.svg).toContain(`viewBox="${plan.extent[0]} ${-plan.extent[3]} `);
  expect(map.svg).toContain(`width="${plan.width}" height="${plan.height}"`);
  expect(Object.values(map.colours).map(c => c.id)).toEqual(expect.arrayContaining(['rug', 'table', 'cup', 'north', 'east-window', 'studio']));
});

test.skipIf(!font)('cli writes the image, the ID map and the legend, with sizes and revision', () => {
  const dir = tmp(), out = join(dir, 'plan.png'), ids = join(dir, 'ids.png');
  const p = run('preview', fixture, '--view', 'plan', '--marks', '--bounds', '1,0.5,5,3.5', '--idmap', ids, '--out', out);
  expect(p.stderr.toString()).toBe('');
  const j = JSON.parse(p.stdout.toString());
  const l = JSON.parse(readFileSync(join(dir, 'plan.marks.json'), 'utf8')) as MarkLegend;
  const image = readFileSync(out), map = readFileSync(ids);
  expect(j.extentMetres).toEqual([1, .5, 5, 3.5]);
  expect([image.readUInt32BE(16), image.readUInt32BE(20), image.length]).toEqual([j.width, j.height, j.bytes]);
  expect([map.readUInt32BE(16), map.readUInt32BE(20), map.length]).toEqual([j.width, j.height, j.idmap.bytes]);
  expect(l.image).toEqual({ file: out, width: j.width, height: j.height, bytes: j.bytes, sha256: sha(image) });
  const inspected = JSON.parse(run('inspect', fixture).stdout.toString()).revision;
  expect(l.revision).toBe(inspected);
  expect(resolveMark(l, j.marks[0].n, inspected, sha(image)).id).toBe('cabinet');
  // every pixel is the background or one looked-up colour: nothing is blended
  const seen = pixels(map);
  for (const c of seen.colours()) expect([l.idmap!.background, ...Object.keys(l.idmap!.colours)]).toContain(c);
  const cabinet = Object.entries(l.idmap!.colours).find(([, v]) => v.id === 'cabinet')![0];
  expect(seen.at(Math.round(seen.width / 2), Math.round(seen.height / 2))).toBe(cabinet);
  // the same view again is the same bytes
  const again = join(dir, 'again.png');
  run('preview', fixture, '--view', 'plan', '--marks', '--bounds', '1,0.5,5,3.5', '--out', again);
  expect(readFileSync(again).equals(image)).toBe(true);
});

test.skipIf(!font)('cli refuses taken names before writing and flags in the wrong view', () => {
  const dir = tmp(), out = join(dir, 'a.png');
  writeFileSync(join(dir, 'a.marks.json'), 'keep');
  expect(run('preview', fixture, '--view', 'plan', '--marks', '--out', out).exitCode).not.toBe(0);
  expect(existsSync(out)).toBe(false);
  expect(readFileSync(join(dir, 'a.marks.json'), 'utf8')).toBe('keep');
  for (const args of [['--marks', '--mark-kinds', 'rooms'], ['--view', 'iso', '--idmap', 'x.svg'], ['--view', 'iso', '--floor', 'all', '--idmap', 'x.png'], ['--view', 'plan', '--xray'], ['--view', 'plan', '--wall', 'w'], ['--view', 'plan', '--max-marks', '3'],
    ['--view', 'plan', '--bounds', '1,1,0,0'], ['--view', 'plan', '--marks', '--mark-kinds', 'nope'], ['--view', 'elevation']]) {
    expect(run('preview', fixture, ...args, '--out', join(dir, 'b.png')).exitCode).not.toBe(0);
  }
  expect(existsSync(join(dir, 'b.png'))).toBe(false);
});

test('unmarked plan output is what the renderer alone draws', () => {
  const out = join(tmp(), 'plain.svg');
  const p = run('preview', fixture, '--view', 'plan', '--out', out);
  const f = loadHouse(readFileSync(fixture, 'utf8'), { lenient: true }).house.floors[0];
  expect(readFileSync(out, 'utf8')).toBe(planPreview(f, { font: true }).svg);
  expect(Object.keys(JSON.parse(p.stdout.toString()))).toEqual(['file', 'bytes', 'width', 'height', 'pxPerMetre', 'floor', 'view', 'extentMetres', 'layers', 'omitted', 'approximate', 'ms', 'warnings']);
});

const elevation = (wall: string, side: 'n' | 's' | 'e' | 'w') =>
  elevationPreview(load(), raw, { wall, side, family: 'x', readFile: async p => new Uint8Array(readFileSync(join(import.meta.dir, '..', p.replace('library:', 'library/')))) });

test('an elevation gives openings and items against the face, as seen from that side', async () => {
  const r = await elevation('north', 's');       // standing south of the north wall: west is on the left
  expect(r.face).toEqual({ length: 6.12, height: 2.5 });
  expect(r.objects.map(o => o.id)).toEqual(['north.openings[0]', 'shelf', 'east-window']);
  const [west, shelf, east] = r.objects;
  expect(west).toMatchObject({ left: 1.06, width: 1, z0: 1, z1: 2.1, offset: 4 });
  expect(east).toMatchObject({ left: 4.36, width: 1.2, z0: .9, z1: 2.1, offset: .5 });
  expect(shelf).toMatchObject({ left: 1.06, width: 1, z0: 1.6, z1: 1.9 });
  expect(shelf.gap).toBeCloseTo(0, 2);
  expect(r.svg).toContain(`width="${r.width}" height="${r.height}"`);
  expect(r.marks.map(m => m.n)).toEqual([1, 2, 3]);
  // from the other side the order mirrors, and the things indoors are not against that face
  const outside = await elevation('north', 'n');
  expect(outside.objects.map(o => o.id)).toEqual(['east-window', 'north.openings[0]']);
  expect(outside.objects[0].left).toBeCloseTo(6.12 - 4.36 - 1.2, 3);
});

test('an elevation of an angled wall, and a clear error for a side it does not have', async () => {
  const r = await elevation('main.walls[4]', 'w');
  expect(r.face.length).toBeCloseTo(Math.hypot(2, 2), 3);
  const window = r.objects.find(o => o.kind === 'window')!;
  expect(window.width).toBe(1);
  // the window's middle is 1 m from `from`: that end is on the right from the north-west, on the left from the south-east
  expect(window.left + window.width / 2).toBeCloseTo(r.face.length - 1, 3);
  const other = (await elevation('main.walls[4]', 'e')).objects.find(o => o.kind === 'window')!;
  expect(other.left + other.width / 2).toBeCloseTo(1, 3);
  await expect(elevation('north', 'e')).rejects.toThrow(/--side n or s|--side s or n/);
  await expect(elevation('nope', 'n')).rejects.toThrow(/No wall/);
});

test.skipIf(!font)('cli elevation writes an SVG or PNG with its legend, without Chrome', () => {
  const dir = tmp(), path = join(dir, 'house.yaml'), out = join(dir, 'north.png');
  writeFileSync(path, HOUSE);
  const p = run('preview', path, '--view', 'elevation', '--wall', 'north', '--side', 's', '--marks', '--out', out);
  expect(p.stderr.toString()).toBe('');
  const j = JSON.parse(p.stdout.toString()), png = readFileSync(out);
  expect([png.readUInt32BE(16), png.readUInt32BE(20), png.length]).toEqual([j.width, j.height, j.bytes]);
  const l = JSON.parse(readFileSync(join(dir, 'north.marks.json'), 'utf8'));
  expect(resolveMark(l, 2, sha(HOUSE), sha(png)).id).toBe('shelf');
});

const garden = join(import.meta.dir, 'fixtures/site/garden.yaml');

test('the site plan marks features and outdoor things with the ids inspect gives, and maps them', () => {
  const dir = tmp(), out = join(dir, 'site.png'), ids = join(dir, 'ids.png');
  const r = run('preview', garden, '--view', 'plan', '--floor', 'site', '--marks', '--idmap', ids, '--out', out);
  expect(r.exitCode).toBe(0);
  const summary = JSON.parse(r.stdout.toString());
  const legend = JSON.parse(readFileSync(join(dir, 'site.marks.json'), 'utf8')) as MarkLegend;
  expect(legend.floor).toBe('site');
  expect(legend.marks.map(m => m.id)).toContain('lawn');
  // outdoor things as inspect names them, features as feature.set takes them (their uid)
  const inspected = JSON.parse(run('inspect', garden, '--floor', 'site', '--limit', '100').stdout.toString()).result.map((x: { id: string }) => x.id);
  const site = loadHouse(readFileSync(garden, 'utf8'), { lenient: true }).house.site;
  for (const m of legend.marks) expect([...inspected, ...site.features!.map(f => f.uid)]).toContain(m.id);
  const image = pixels(readFileSync(out)), map = pixels(readFileSync(ids));
  expect([image.width, image.height, map.width, map.height]).toEqual([summary.width, summary.height, summary.width, summary.height]);
  expect(resolveMark(legend, legend.marks[0].n, legend.revision, sha(readFileSync(out))).floor).toBe('site');
  // the house covers the lawn under it: its middle is black in the ID map, not the lawn's colour
  const [x0, y0, x1, y1] = loadHouse(readFileSync(garden, 'utf8'), { lenient: true }).house.site.footprint, [a, b, c, d] = legend.crop;
  const k = summary.width / (c - a);
  expect(map.at(Math.round(((x0 + x1) / 2 - a) * k), Math.round((d - (y0 + y1) / 2) * (summary.height / (d - b))))).toBe('#000000');
});

test('the site plan takes --bounds', () => {
  const dir = tmp();
  const r = run('preview', garden, '--view', 'plan', '--floor', 'site', '--bounds=0,0,10,5', '--out', join(dir, 'crop.svg'));
  expect(JSON.parse(r.stdout.toString()).extentMetres).toEqual([0, 0, 10, 5]);
});

test('3D targets carry the plan ids; windows are found by their place, doors by the position they are built with', () => {
  const house = loadHouse(HOUSE, { lenient: true }).house;
  const targets = isoTargets(house.floors[0], raw);
  expect(targets.find(t => t.id === 'table')).toMatchObject({ key: 'table' });
  const east = targets.find(t => t.id === 'east-window')!;
  expect([east.window!.a, east.window!.b]).toEqual([[4.3, 4], [5.5, 4]]);
  expect(targets.filter(t => t.group === 'openings')).toHaveLength(3);
  expect(isoTargets(house.floors[0], raw, ['items']).every(t => t.group === 'items')).toBe(true);
});

test('3D marks number what was seen in reading order at any width, and count what was not', () => {
  const targets = isoTargets(floor(), raw);
  const seen = (w: number) => targets.slice(0, 3).map((t, i) => ({ id: t.id, kind: t.kind, anchor: [w * (.8 - i * .3), w * .3] as [number, number], box: [0, 0, 0, 0] as [number, number, number, number] }));
  const png = readFileSync(join(import.meta.dir, 'fixtures/editor/house.yaml'));   // any bytes: only embedded
  const a = markIso(png, 400, 300, targets, seen(400), { family: 'x' }), b = markIso(png, 800, 600, targets, seen(800), { family: 'x' });
  expect(a.marks).toEqual(b.marks);
  expect(a.marks.map(m => m.id)).toEqual(targets.slice(0, 3).map(t => t.id).reverse());
  expect(a.hidden!.count).toBe(targets.length - 3);
});
