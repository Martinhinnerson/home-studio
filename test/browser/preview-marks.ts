// The marked 3D preview (#235): run with bun test/browser/preview-marks.ts (installed Chrome or CHROME_PATH).
import { strict as assert } from 'node:assert';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import './guard.ts';   // the deadline: the preview starts and closes its own Chrome through src/cli/chrome.ts
import { runPreview } from '../../src/cli/preview.ts';

const dir = await mkdtemp(join(tmpdir(), 'preview-marks-'));
const house = join(dir, 'house.yaml');
// the editor fixture with a door and a window in the walls facing the camera's side and across the room
const source = await readFile(join(import.meta.dir, '../fixtures/editor/house.yaml'), 'utf8');
await writeFile(house, source.replace('{from: [0, 0], to: [6, 0]}', '{from: [0, 0], to: [6, 0], openings: [{type: window, offset: 1, width: 1.5, sill: 0.4}]}')
  .replace('{from: [6, 4], to: [0, 4]}', '{from: [6, 4], to: [0, 4], openings: [{type: door, offset: 2, width: 0.9}]}'));
try {
  const render = async (name: string, ...args: string[]) => {
    let summary: any;
    await runPreview([house, '--floor', 'main', '--fast', '--out', join(dir, name), ...args], (s) => { summary = s; });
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
  console.log(`preview-marks: ok (${legend.marks.length} marks)`);
} finally { await rm(dir, { recursive: true, force: true }); }
