import { expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { planDrawing } from '../src/app/plan.ts';
import { findFont, planLayers, planPreview } from '../src/cli/render-plan.ts';

const fixture = join(import.meta.dir, 'fixtures/editor/house.yaml');
const floor = () => loadHouse(readFileSync(fixture, 'utf8'), { lenient: true }).house.floors[0];
const cli = join(import.meta.dir, '../src/cli/main.ts');
const preview = (...a: string[]) => Bun.spawnSync([process.execPath, cli, 'preview', fixture, ...a]);

test('plan layers draw the same markup as the browser plan', () => {
  const f = floor();
  expect(planLayers(f, ['rooms', 'walls', 'furniture', 'devices', 'labels'])).toBe(planDrawing(f, true));
  expect(planLayers(f, ['rooms', 'walls', 'furniture', 'devices'])).toBe(planDrawing(f, false));
});

test('layers switch off and the pixel budget bounds the size', () => {
  const f = floor();
  f.leaks.push({ at: [2, 3] });
  expect(planLayers(f, ['devices'])).toContain('translate(2 3)');
  expect(planLayers(f, ['furniture'])).not.toContain('translate(2 3)');
  const all = planPreview(f, { pixels: 50_000 });
  expect(all.width * all.height).toBeLessThanOrEqual(50_000);
  expect(all.width * all.height).toBeGreaterThan(40_000);
  expect(all.svg).toContain('<text');
  const bare = planPreview(f, { layers: ['walls'], pixels: 50_000 });
  expect(bare.svg).not.toContain('<text');
  expect(bare.svg).not.toContain('data-room-index');
  expect(bare.svg).toContain('plan-walls');
  expect(planPreview(f, { layers: ['ids'] }).svg).toContain('cabinet');
});

test('plan frames remote sensor symbols and allows a focused agent preview', () => {
  const f = floor();
  f.power.push({ at: [30, 20, 1] });
  expect(planPreview(f).extent[2]).toBeLessThan(30);        // far from the building: the site plan's (#681)
  const focus = `${f.id}.power[${f.power.length - 1}]`;
  expect(planPreview(f, { focus, layers: ['devices'] }).extent).toEqual([27.5, 17.5, 32.5, 22.5]);
});

test('focus crops to the item and an unknown focus fails', () => {
  const f = floor();
  const r = planPreview(f, { focus: 'cabinet' });
  expect(r.extent[2] - r.extent[0]).toBeLessThanOrEqual(5);
  expect(() => planPreview(f, { focus: 'nope' })).toThrow(/No item/);
});

test('cli writes a PNG from the SVG without Chrome and reports approximations', async () => {
  const out = join(mkdtempSync(join(tmpdir(), 'prev-')), 'plan.png');
  const p = preview('--view', 'plan', '--pixels', '60000', '--out', out);
  expect(p.stderr.toString()).toBe('');
  const j = JSON.parse(p.stdout.toString());
  const png = readFileSync(out);
  expect([...png.subarray(1, 4)]).toEqual([0x50, 0x4e, 0x47]);
  expect(png.readUInt32BE(16)).toBe(j.width);
  expect(png.readUInt32BE(20)).toBe(j.height);
  expect(j.bytes).toBe(png.length);
  expect(j.width * j.height).toBeLessThanOrEqual(60_000);
  expect(j).toHaveProperty('omitted');
  expect(j).toHaveProperty('approximate');
  expect(j.layers).toEqual(['rooms', 'walls', 'furniture', 'devices', 'labels']);
  if (!findFont()) expect(JSON.stringify(j.omitted)).toContain('no font');
});

test('cli rejects bad layers and refuses to overwrite', () => {
  const dir = mkdtempSync(join(tmpdir(), 'prev-'));
  expect(preview('--view', 'plan', '--layers', 'bogus', '--out', join(dir, 'a.png')).exitCode).not.toBe(0);
  const out = join(dir, 'b.svg');
  expect(preview('--view', 'plan', '--out', out).exitCode).toBe(0);
  expect(readFileSync(out, 'utf8')).toStartWith('<svg');
  expect(preview('--view', 'plan', '--out', out).exitCode).not.toBe(0);
});

const chrome = process.env.CHROME_PATH ? existsSync(process.env.CHROME_PATH) : existsSync('/Applications/Google Chrome.app');
test.skipIf(!chrome)('3D preview reports dimensions, bounds and missing models', () => {
  const out = join(mkdtempSync(join(tmpdir(), 'prev-')), 'iso.png');
  const p = preview('--fast', '--focus', 'cabinet', '--out', out);
  expect(p.stderr.toString()).toBe('');
  const j = JSON.parse(p.stdout.toString());
  expect(j).toMatchObject({ view: 'iso', shadows: false, missingModels: [], dimensionsMetres: { focusWidth: 1, focusDepth: 0.6 } });
  expect(j.floorBoundsMetres).toHaveLength(4);
  expect(j.bytes).toBe(readFileSync(out).length);
}, 60_000);

test('a room key with the default iso view says room keys need --view plan', () => {
  const dir = mkdtempSync(join(tmpdir(), 'prev-'));
  const p = preview('--focus', 'studio', '--out', join(dir, 'iso.png'));
  expect(p.exitCode).toBe(2);
  expect(p.stderr.toString()).toContain('room keys need --view plan');
  expect(existsSync(join(dir, 'iso.png'))).toBe(false);
});
