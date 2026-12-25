// The marked 3D preview (#235): run with bun test/browser/preview-marks.ts (installed Chrome or CHROME_PATH).
import { strict as assert } from 'node:assert';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { deadline } from './guard.ts';   // the preview starts and closes its own Chrome through src/cli/chrome.ts
deadline(400_000);   // eight previews, each its own Chrome: a minute when idle, several on a loaded computer
import { runPreview } from '../../src/cli/preview.ts';

/** The distinct RGB colours of an 8 bit PNG, RGB or RGBA. */
function pngColours(png: Buffer) {
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20), bpp = png[25] === 6 ? 4 : 3, idat: Buffer[] = [];
  for (let p = 8; p < png.length; p += 12 + png.readUInt32BE(p)) {
    if (png.toString('latin1', p + 4, p + 8) === 'IDAT') idat.push(png.subarray(p + 8, p + 8 + png.readUInt32BE(p)));
  }
  const data = inflateSync(Buffer.concat(idat)), stride = width * bpp, out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = data[y * (stride + 1)];
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? out[y * stride + i - bpp] : 0, b = y ? out[(y - 1) * stride + i] : 0, c = y && i >= bpp ? out[(y - 1) * stride + i - bpp] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      out[y * stride + i] = (data[y * (stride + 1) + 1 + i] + [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filter]) & 255;
    }
  }
  return new Set(Array.from({ length: width * height }, (_, i) => '#' + out.subarray(i * bpp, i * bpp + 3).toString('hex')));
}

const dir = await mkdtemp(join(tmpdir(), 'preview-marks-'));
const house = join(dir, 'house.yaml');
// the editor fixture with a door and a window in the walls facing the camera's side and across the room
const source = await readFile(join(import.meta.dir, '../fixtures/editor/house.yaml'), 'utf8');
await writeFile(house, source.replace('{from: [0, 0], to: [6, 0]}', '{from: [0, 0], to: [6, 0], openings: [{type: window, offset: 1, width: 1.5, sill: 0.4}]}')
  .replace('{from: [6, 4], to: [0, 4]}', '{from: [6, 4], to: [0, 4], openings: [{type: door, offset: 2, width: 0.9}]}')
  // a rug lies just under its room's undrawn floor plate, which must not hide it
  .replace('furniture:\n', 'furniture:\n      - {id: mat, type: rug, at: [1.2, 1.2], size: [1.2, 0.8]}\n'));
try {
  const render = async (name: string, ...args: string[]) => {
    let summary: any;
    const from = Date.now();
    await runPreview([house, '--floor', 'main', '--fast', '--out', join(dir, name), ...args], (s) => { summary = s; });
    // the preview's Chrome is not the guard's: name the renders here, so a slow or hung one shows
    console.log(`  ${name} ${((Date.now() - from) / 1000).toFixed(1)}s`);
    return { summary, png: await readFile(join(dir, name)) };
  };
  const a = await render('a.png', '--marks'), b = await render('b.png', '--marks'), plain = await render('p.png');
  const size = (png: Buffer) => [png.readUInt32BE(16), png.readUInt32BE(20)];
  assert.deepEqual(size(a.png), [720, 540]);
  assert.deepEqual(size(plain.png), [720, 540]);
  assert(a.png.equals(b.png), 'the same house and view give the same marked image');
  assert(!a.png.equals(plain.png), 'the badges are drawn');
  const legend = JSON.parse(await readFile(join(dir, 'a.marks.json'), 'utf8'));
  assert.equal(legend.view, 'iso');
  assert.deepEqual(legend.marks, a.summary.marks);
  assert(legend.marks.some((m: any) => m.kind !== 'door' && m.kind !== 'window'), 'the furniture is seen: ' + JSON.stringify(legend.marks));
  assert(legend.marks.some((m: any) => m.kind === 'door' || m.kind === 'window'), 'an opening is seen: ' + JSON.stringify(legend));
  assert(legend.marks.some((m: any) => m.id === 'mat'), 'the rug is seen: ' + JSON.stringify(legend));

  // the 3D ID map: the same frame, exact legend colours only, and the picture itself untouched
  const c = await render('c.png', '--marks', '--idmap', join(dir, 'ids.png'));
  assert(c.png.equals(a.png), 'an ID map leaves the picture as it was');
  const map = await readFile(join(dir, 'ids.png')), ids = JSON.parse(await readFile(join(dir, 'c.marks.json'), 'utf8')).idmap;
  assert.deepEqual(size(map), size(a.png));
  assert.deepEqual([...pngColours(map)].sort(), [ids.background, ...Object.keys(ids.colours)].sort());
  assert(Object.values<any>(ids.colours).some((v) => v.kind === 'window'), 'the window has its own colour: ' + JSON.stringify(ids.colours));
  assert(Object.values<any>(ids.colours).some((v) => v.id === 'cabinet' && v.n !== undefined));
  await render('d.png', '--idmap', join(dir, 'ids2.png'));
  assert((await readFile(join(dir, 'ids2.png'))).equals(map), 'the same house and view give the same ID map');

  // see-through walls: a cabinet put behind a wall is seen with --xray and hidden without
  await writeFile(house, (await readFile(house, 'utf8')).replace('furniture:', 'furniture:\n      - {id: behind, type: box, at: [3, 4.4], size: [0.6, 0.4, 0.5]}'));
  const solid = await render('s.png', '--marks'), x = await render('x.png', '--marks', '--xray');
  assert(!x.png.equals(solid.png), 'the walls are see-through');
  assert(solid.summary.hidden?.ids.includes('behind'), 'hidden behind the wall: ' + JSON.stringify(solid.summary));
  assert(x.summary.marks.some((m: any) => m.id === 'behind'), 'seen through it: ' + JSON.stringify(x.summary.marks));
  const xmap = await render('y.png', '--xray', '--idmap', join(dir, 'xids.png'));
  assert(Object.values<any>(JSON.parse(await readFile(join(dir, 'y.marks.json'), 'utf8')).idmap.colours).some((v) => v.id === 'behind'), JSON.stringify(xmap.summary));
  console.log(`preview-marks: ok (${legend.marks.length} marks)`);
} finally { await rm(dir, { recursive: true, force: true }); }
