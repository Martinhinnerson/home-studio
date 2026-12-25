// The inspection tour's thumbnails (H10, #269): one finding of the seeded fixture renders a framed, non-empty PNG
// in the one Chrome session `tour -o` starts (src/cli/chrome.ts). Run: bun test/browser/inspect-tour.ts
import { strict as assert } from 'node:assert';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { deadline } from './guard.ts';
import { loadHouse } from '../../src/core/index.ts';
import { inspectHouse } from '../../src/core/inspect/index.ts';
import { FLAT, renderThumbnails } from '../../src/cli/tour.ts';

deadline(120_000);
const file = resolve(import.meta.dir, '../fixtures/inspect/defects.yaml');
const text = await readFile(file, 'utf8');
const finding = inspectHouse(loadHouse(text, { lenient: true }).house).findings.find(f => f.detector === 'floating')!;
const dir = await mkdtemp(join(tmpdir(), 'inspect-tour-'));
try {
  const thumbs = await renderThumbnails(file, text, [finding], dir, 320);
  const t = thumbs.get(finding.key);
  assert.ok(t, 'the floating stool has a thumbnail');
  const png = await readFile(join(dir, t.file));
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [320, 240]);
  assert.ok(png.byteLength > 5000, `a picture, not a blank (${png.byteLength} bytes)`);
  assert.ok(t.spread >= FLAT, `not one flat colour (luminance spread ${t.spread})`);
  console.log(`inspect-tour: ok (spread ${t.spread}, ${png.byteLength} bytes)`);
  // a finding in the garden (#651) is shot from the plot
  const villa = resolve(import.meta.dir, '../../examples/small-villa/house.yaml'), own = (await readFile(villa, 'utf8')).replace(/(\n  outdoor:\n)/, '$1    - {type: box, id: stuck, name: Stuck crate, at: [10, 4], size: [1, 1, 1]}\n');
  const garden = inspectHouse(loadHouse(own, { lenient: true }).house).findings.find(f => f.floor === 'site' && f.ids.includes('stuck'))!;
  assert.ok(garden, 'a crate in the wall is found');
  const g = (await renderThumbnails(villa, own, [garden], dir, 320)).get(garden.key);
  assert.ok(g && g.spread >= FLAT, `the garden finding has a picture (${g?.spread})`);
} finally { await rm(dir, { recursive: true, force: true }); }
