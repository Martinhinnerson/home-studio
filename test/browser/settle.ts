// Buildings and the ground (#158): on sloped ground, the House tab's "Sit on ground" lifts a detached garage onto
// the highest ground under it (one undo step) and "Pad round this building" adds a flat pad line.
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { chromium, serveEditor } from './guard.ts';
import { stageCommands } from '../../src/app/commands.ts';
import { closeSettings, openSection } from './sections.ts';

const shots = process.env.SETTLE_SHOTS ?? join(import.meta.dir, '../../out/settle-shots');
mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
});
const garage = `
  - id: garage
    name: Garage
    building: Garage
    z: 0
    height: 2.4
    walls:
      - {from: [-6.9, -4.9], to: [-2.1, -4.9], outer: true, thickness: 0.2}
      - {from: [-2.1, -4.9], to: [-2.1, -0.1], outer: true, thickness: 0.2}
      - {from: [-2.1, -0.1], to: [-6.9, -0.1], outer: true, thickness: 0.2}
      - {from: [-6.9, -0.1], to: [-6.9, -4.9], outer: true, thickness: 0.2}
`;
const site = `site:
  ground: grass
  plot: [-20, -15, 20, 15]
  terrain: {corners: [0, 1, 1, 0]}
`;
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url + '?example=workshop&view=plan');
  const ready = () => page.waitForFunction(() => (window as any).studio.ed.ready);
  await ready();
  await page.evaluate(([garage, site]) => {
    const { ed } = (window as any).studio;
    ed.load(ed.doc.toString().replace('site: {ground: false}\n', site).replace(/\n*$/, '\n') + garage.replace(/^\n/, ''), ed.source);
  }, [garage, site]);
  await ready();
  const z = () => page.evaluate(() => (window as any).studio.ed.raw.floors.find((f: any) => f.id === 'garage').z);
  await page.locator('#floors button', { hasText: 'Garage' }).click();
  await page.waitForFunction(() => (window as any).studio.vp.floors[(window as any).studio.vp.floor]?.id === 'garage');
  await openSection(page, 'sit-on-ground');
  const sit = page.locator('[data-settle]');
  await sit.waitFor({ timeout: 5000 });
  assert.equal(await z(), 0);
  await sit.click();
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors.find((f: any) => f.id === 'garage').z > 0.4);
  await ready();
  const lifted = await z();
  assert(lifted > 0.45 && lifted < 0.6, `lifted to ${lifted}`);
  await page.screenshot({ path: join(shots, 'settled.png') });
  // one undo step puts it back
  await page.evaluate(() => (window as any).studio.ed.undo());
  await ready();
  assert.equal(await z(), 0);
  // the pad
  await page.locator('[data-pad]').click();
  await page.waitForFunction(() => (window as any).studio.ed.raw.site.terrain.lines?.length === 1);
  const pad = await page.evaluate(() => (window as any).studio.ed.raw.site.terrain.lines[0]);
  assert.equal(pad.flat, true);
  assert.equal(pad.closed, true);
  await page.screenshot({ path: join(shots, 'padded.png') });
  // a building placed from another house file (#641): "From <file>", a badge when it changed, and the update
  const shed = `house: Shed\nfloors:\n  - id: g\n    z: 0\n    walls:\n      - {id: s1, from: [0, 0], to: [4, 0], outer: true}\n      - {id: s2, from: [4, 0], to: [4, 3], outer: true}\n      - {id: s3, from: [4, 3], to: [0, 3], outer: true}\n      - {id: s4, from: [0, 3], to: [0, 0], outer: true}\n    rooms:\n      - {key: shed, name: Shed, rects: [[0, 0, 4, 3]]}\n`;
  const edited = shed.replace('rects: [[0, 0, 4, 3]]}', 'rects: [[0, 0, 2.5, 3]]}\n      - {key: tools, name: Tools, rects: [[2.5, 0, 4, 3]]}');
  const placed = stageCommands(await page.evaluate(() => (window as any).studio.ed.doc.toString()), [{ op: 'building.import', text: shed, file: 'parts/shed.yaml', name: 'Shed', at: [12, 0] }] as any).document.toString();
  await page.evaluate(([text, edited]) => {
    const { ed } = (window as any).studio;
    ed.load(text, { ...ed.source, readFile: async (p: string) => { if (p !== 'parts/shed.yaml') throw new Error('no ' + p); return new TextEncoder().encode(edited); } });
  }, [placed, edited]);
  await ready();
  await closeSettings(page);
  await page.locator('#floors button', { hasText: 'Shed' }).click();
  await openSection(page, 'sit-on-ground');
  const from = page.locator('[data-building-source="Shed"]');
  await from.waitFor({ timeout: 5000 });
  assert.match(await from.innerText(), /From parts\/shed\.yaml/);
  await page.locator('[data-source-changed]').waitFor({ timeout: 5000 });
  await page.locator('[data-source-update]').click();
  const dialog = page.locator('[data-ask-dialog]');
  await dialog.waitFor({ timeout: 5000 });
  assert.match(await dialog.innerText(), /tools/);
  await page.screenshot({ path: join(shots, 'source-update.png') });
  await dialog.locator('[data-ask=ok]').click();
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors.some((f: any) => f.building === 'Shed' && f.rooms.some((r: any) => r.key === 'tools')));
  await ready();
  assert.equal(await page.locator('[data-source-changed]').count(), 0);
  // the ground over a window is a warning in plain words, never a wall's id (#863)
  const high = stageCommands(`house: T\nsite: {grade: 0, plot: [-20, -15, 20, 15], terrain: {corners: [2, 2, 2, 2]}}\nfloors:\n  - id: ground\n    name: Ground\n    z: 0\n    walls:\n      - {from: [0, 0], to: [6, 0], outer: true}\n      - {from: [6, 0], to: [6, 5], outer: true}\n      - {from: [6, 5], to: [0, 5], outer: true}\n      - {from: [0, 5], to: [0, 0], outer: true}\n`,
    [{ op: 'opening.add', wall: 'ground.walls[0]', kind: 'window', width: 1, centre: 3 }] as any).document.toString();
  await page.evaluate((text) => { const { ed } = (window as any).studio; ed.load(text, ed.source); }, high);
  await ready();
  await openSection(page, 'sit-on-ground');
  const soil = page.locator('[data-soil].elec-warn');
  await soil.waitFor({ timeout: 5000 });
  assert.match(await soil.innerText(), /^Ground, south wall: the ground outside is [\d.]+ m above the sill of a window\.$/);
  assert.deepEqual(errors, []);
  console.log('settle: ok');
} finally {
  await browser.close();
  server.stop(true);
}
