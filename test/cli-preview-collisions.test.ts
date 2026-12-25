// The collision picture and the ID maps outside the plan (#235). No Chrome.
import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { inspectHouse, houseIgnore } from '../src/core/inspect/index.ts';
import { loadHouse } from '../src/core/index.ts';
import { resolveMark, type MarkLegend } from '../src/cli/marks.ts';
import { collisionPairs } from '../src/cli/render-collisions.ts';
import { isoColours, isoTargets } from '../src/cli/render-iso-marks.ts';
import { findFont } from '../src/cli/render-plan.ts';
import { parse } from 'yaml';

const fixture = join(import.meta.dir, 'fixtures/views/blocked.yaml');
const source = readFileSync(fixture, 'utf8');
const cli = join(import.meta.dir, '../src/cli/main.ts');
const run = (...a: string[]) => Bun.spawnSync([process.execPath, cli, ...a]);
const tmp = () => mkdtempSync(join(tmpdir(), 'collide-'));
const font = findFont();
const sha = (s: string | Uint8Array) => createHash('sha256').update(s).digest('base64url');
const pairs = (text: string, floor = 'main') => collisionPairs(loadHouse(text, { lenient: true }).house, parse(text), floor);
const short = (text: string, floor?: string) => pairs(text, floor).map(p => `${p.kind} ${p.a} ${p.b} ${p.metres}`).sort();

/** The distinct RGB colours of an 8 bit RGBA PNG (what resvg writes). */
function colours(png: Buffer) {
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
      out[y * stride + i] = (data[y * (stride + 1) + 1 + i] + [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filter]) & 255;
    }
  }
  return new Set(Array.from({ length: width * height }, (_, i) => '#' + out.subarray(i * 4, i * 4 + 3).toString('hex')));
}

test('each pair is one thing in another\'s way, as the tour finds it, with how deep', () => {
  expect(short(source)).toEqual([
    'door-swing main.walls[0].openings[0] chest 0.4',
    'door-swing main.walls[0].openings[0] pot 0.6',
    'inside-wall wardrobe main.walls[1] 0.2',
    'overlap crate-a crate-b 0.3',
  ]);
  // nothing here that the tour does not report: the same detectors, the same things
  const found = inspectHouse(loadHouse(source, { lenient: true }).house, { detail: true }).findings.flatMap(f => f.ids);
  for (const p of pairs(source)) for (const id of [p.a, p.b]) expect(found).toContain(id!);
});

test('what inspect.ignore sets aside is left out, and repeats are not folded', () => {
  const ignoring = source + 'inspect: {ignore: [chest, crate-b]}\n';
  expect(houseIgnore(parse(ignoring))).toEqual(['chest', 'crate-b']);
  // the door's finding names both things in its way: one of them ignored drops it, as in the tour
  expect(short(ignoring)).toEqual(['door-swing main.walls[0].openings[0] pot 0.6', 'inside-wall wardrobe main.walls[1] 0.2']);
  const twice = source.replace('      - {id: rug', '      - {id: crate-c, type: box, at: [2, 3], size: [0.8, 0.8, 0.6]}\n      - {id: crate-d, type: box, at: [2.5, 3], size: [0.8, 0.8, 0.6]}\n      - {id: rug');
  expect(short(twice).filter(p => p.startsWith('overlap'))).toEqual(['overlap crate-a crate-b 0.3', 'overlap crate-c crate-d 0.3']);
});

test('a way too narrow to walk is a walkway pair without a size', () => {
  const text = source.replace('      - {id: rug', '      - {id: barrier, type: box, at: [3, 1.3], size: [5.8, 0.4, 1]}\n      - {id: rug');
  const walk = pairs(text).filter(p => p.kind === 'walkway');
  expect(walk.map(p => [p.b, p.metres])).toContainEqual(['barrier', null]);
});

test.skipIf(!font)('cli --collisions draws the plan without --view, with a legend of pairs and their marks', () => {
  const dir = tmp(), out = join(dir, 'c.png');
  const p = run('preview', fixture, '--floor', 'main', '--collisions', '--out', out);
  expect(p.stderr.toString()).toBe('');
  const j = JSON.parse(p.stdout.toString()), png = readFileSync(out);
  const legend = JSON.parse(readFileSync(join(dir, 'c.marks.json'), 'utf8')) as MarkLegend;
  expect([png.readUInt32BE(16), png.readUInt32BE(20), png.length]).toEqual([j.width, j.height, j.bytes]);
  expect(legend.view).toBe('plan');
  expect(legend.collisions).toEqual(j.collisions);
  expect(legend.marks.map(m => m.id).sort()).toEqual(['chest', 'crate-a', 'crate-b', 'front', 'main.walls[1]', 'pot', 'wardrobe']);
  // the planter outside the door is wholly in the picture (it is 1.15..1.75 by -0.8..-0.2)
  expect(legend.crop[1]).toBeLessThan(-.8);
  for (const c of legend.collisions!) expect(c.n.map(n => resolveMark(legend, n!, legend.revision, sha(png)).id)).toEqual([c.a, c.b!]);
  const again = join(dir, 'again.png');
  run('preview', fixture, '--floor', 'main', '--collisions', '--out', again);
  expect(readFileSync(again).equals(png)).toBe(true);
});

test.skipIf(!font)('no collisions: the picture is still written and says so', () => {
  const dir = tmp(), house = join(dir, 'h.yaml'), out = join(dir, 'c.svg');
  writeFileSync(house, source + 'inspect: {ignore: [doors, clipping, placement, walkway]}\n');
  const j = JSON.parse(run('preview', house, '--collisions', '--out', out).stdout.toString());
  expect([j.collisions, j.marks]).toEqual([[], []]);
  expect(j.note).toContain('No collisions found');
  expect(readFileSync(out, 'utf8')).toContain('>No collisions found</text>');
  const site = join(dir, 'site.svg');
  expect(run('preview', fixture, '--floor', 'site', '--collisions', '--out', site).exitCode).toBe(0);
});

test('flags that make no sense together are refused before anything is written', () => {
  const dir = tmp(), out = join(dir, 'x.png');
  for (const [args, message] of [
    [['--collisions', '--view', 'iso'], 'draws on the plan'], [['--collisions', '--marks'], 'takes no --marks'],
    [['--collisions', '--idmap', 'i.png'], 'takes no --idmap'], [['--collisions', '--floor', 'all'], 'Choose a floor'],
    [['--collisions', '--xray'], '--xray needs --view iso'], [['--view', 'elevation', '--wall', 'w', '--side', 'n', '--xray'], '--xray needs'],
  ] as const) {
    const p = run('preview', fixture, ...args, '--out', out);
    expect([p.exitCode === 0, p.stderr.toString().includes(message)]).toEqual([false, true]);
  }
  expect(existsSync(out)).toBe(false);
});

test.skipIf(!font)('an elevation ID map has the picture\'s frame and exact legend colours', () => {
  const dir = tmp(), out = join(dir, 'e.png'), ids = join(dir, 'ids.png');
  const p = run('preview', fixture, '--view', 'elevation', '--wall', 'main.walls[2]', '--side', 's', '--idmap', ids, '--out', out);
  expect(p.stderr.toString()).toBe('');
  const j = JSON.parse(p.stdout.toString()), map = readFileSync(ids);
  const legend = JSON.parse(readFileSync(join(dir, 'e.marks.json'), 'utf8')) as MarkLegend;
  expect([map.readUInt32BE(16), map.readUInt32BE(20), map.length]).toEqual([j.width, j.height, j.idmap.bytes]);
  expect(legend.marks).toEqual([]);
  expect(Object.values(legend.idmap!.colours).map(c => c.kind)).toEqual(['wall', 'window']);
  expect([...colours(map)].sort()).toEqual([legend.idmap!.background, ...Object.keys(legend.idmap!.colours)].sort());
});

test('a 3D ID map lists the colours that got a pixel and refuses a blended one', () => {
  const house = loadHouse(source, { lenient: true }).house;
  const targets = isoTargets(house.floors[0], parse(source)), own = targets.map((_, i) => '#' + String(i + 1).padStart(6, '0'));
  const chest = targets.findIndex(t => t.id === 'chest');
  expect(isoColours(targets, own, [['#000000', 9], [own[chest], 3]], [{ n: 4, id: 'chest', kind: 'item', name: 'box' }]))
    .toEqual({ [own[chest]]: { id: 'chest', kind: 'item', n: 4 } });
  expect(() => isoColours(targets, own, [['#123456', 1]], [])).toThrow(/blended colour #123456/);
});

test('in the garden: things in each other and in the house', () => {
  const garden = source.replace('outdoor:\n', 'outdoor:\n    - {id: pot-a, type: planter, at: [9, 1], size: [1, 1, 0.6]}\n    - {id: pot-b, type: planter, at: [9.6, 1], size: [1, 1, 0.6]}\n    - {id: bin, type: planter, at: [6.3, 2], size: [1, 1, 1]}\n');
  expect(short(garden, 'site')).toEqual(['inside-wall bin main.walls[1] 0.3', 'overlap pot-a pot-b 0.4']);
});
