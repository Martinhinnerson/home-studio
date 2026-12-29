// Render's surroundings while editing (#743): the Show list's "Around it" turns the neighbours off and on without
// Realistic, a street map asks its note once and then builds the ground from tiles answered here, the choice is
// Render's too, the plan's Site level draws the neighbours' outlines and the map under the plot, the Christmas
// lights hang along the eaves in season, and a house with no place on the map is sent to Place on map. Keyboard
// and a narrow window. Mechanics only. Run with bun run test:around (installed Chrome or CHROME_PATH); SHOTS=<folder> saves screenshots.
import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { metresPerDegree } from '../../src/core/geo.ts';
import { chromium, deadline, serveEditor, stepTimeout, type Page } from './guard.ts';
import { openShow } from './show-open.ts';

deadline(240000);
stepTimeout(60000);
const HOUSE = `house: Around # kept
site: {geo: {lat: 59.3, lon: 18.1}, context: n.geojson, ground: lawn, plot: [-6, -6, 14, 12], roof: {type: gable, pitch: 30, overhang: 0.4}}
floors:
  - id: main
    name: Main
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
    rooms:
      - {key: living, name: Living, rects: [[0, 0, 8, 6]], floor: wood_floor}
`;
const around = await mkdtemp(join(tmpdir(), 'around-'));
await Bun.write(join(around, 'house.yaml'), HOUSE);
const k = metresPerDegree(59.3);
const ring = [[20, 0], [28, 0], [28, 7], [20, 7], [20, 0]].map(([x, y]) => [18.1 + x! / k.lon, 59.3 + y! / k.lat]);
await Bun.write(join(around, 'n.geojson'), JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: { height: 6 }, geometry: { type: 'Polygon', coordinates: [ring] } }] }));
const nowhere = await mkdtemp(join(tmpdir(), 'around-nowhere-'));
await Bun.write(join(nowhere, 'house.yaml'), HOUSE.replace(/site: \{.*\}/, 'site: {plot: [-6, -6, 14, 12]}'));
const server = serveEditor(() => new Map([['around', around], ['nowhere', nowhere]]));
const origin = new URL(server.url).origin;
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const errors: string[] = [];
const shot = async (page: Page, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, name + '.png') }); };
/** A 256 × 256 PNG tile of one colour. */
function tilePng(r: number, g: number, b: number): Buffer {
  const W = 256, H = 256, raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) raw.set([r, g, b], y * (W * 3 + 1) + 1 + x * 3);
  const crc = (buf: Buffer) => { let c = ~0; for (const v of buf) { c ^= v; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (type: string, data: Buffer) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0); out.write(type, 4); data.copy(out, 8);
    out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(W, 0); head.writeUInt32BE(H, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const tile = tilePng(120, 170, 110);

/** A page whose every request to another origin is answered here with one tile and remembered. */
async function open(house: string, width = 1200, height = 800, touch = false) {
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', hasTouch: touch, isMobile: touch });
  const away: string[] = [];
  await context.route((u) => !['blob:', 'data:'].includes(u.protocol) && u.origin !== origin, (route) => {
    away.push(route.request().url());
    return route.fulfill({ status: 200, body: tile, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' } });
  });
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date('2026-12-20T12:00:00'));      // in the decorations' season
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (/map ground/.test(m.text())) errors.push(m.text()); });
  await page.goto(server.url + `?example=${house}&view=floor`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready && (window as any).studio.ed.lastBuild);
  return { page, context, away };
}
const held = (page: Page) => page.evaluate(() => (window as any).studio.around.held() as { map: boolean; neighbours: number; lights: number; live: boolean });
/** Whether the editor's scene shows the neighbours' blocks (the Outside's group, not Realistic's: it is off). */
const neighboursGone = (page: Page, gone = true) => page.waitForFunction((gone) => {
  let shown = false;
  (window as any).studio.vp.root.traverse((o: any) => { if (o.name === 'Neighbours' && o.isGroup) { let v = true; for (let p = o; p; p = p.parent) v &&= p.visible; shown ||= v; } });
  return shown !== gone;
}, gone);

try {
  const { page, context, away } = await open('around');
  assert.equal(await page.evaluate(() => (window as any).studio.realistic.on), false, 'Realistic is off');
  await page.waitForFunction(() => (window as any).studio.around.held().neighbours > 0);
  await neighboursGone(page, false);                                   // neighbours by default, as in Render
  assert.deepEqual(away, [], 'no tile while the ground is off');

  // keyboard: the list opens from its button, Escape closes it and gives the focus back
  await page.focus('#show-button');
  await page.keyboard.press('Enter');
  await page.locator('#around-menu [data-around=ground]').waitFor();
  assert.equal(await page.locator('#around-menu [data-around=ground] option').count(), 2, 'street map, aerial photo (no Lantmäteriet account)');
  await page.locator('#around-menu [data-around=neighbours]').focus();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#show-list').isHidden(), true, 'Escape closes the list');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'show-button', 'focus back on the button');
  await openShow(page);

  // neighbours off and on, shared by key with Render
  await page.click('#around-menu [data-around=neighbours]');
  await neighboursGone(page);
  assert.equal(await page.evaluate(() => localStorage.getItem('home-studio:map-neighbours')), 'off');
  await page.click('#around-menu [data-around=neighbours]');
  await neighboursGone(page, false);
  // how far round the house (#894): the land and the neighbours, kept in this browser, and Standard is as before
  const land = () => page.evaluate(() => { let x = 0; (window as any).studio.vp.nature.apron.traverse((o: any) => { if (o.isMesh) { o.geometry.computeBoundingBox(); x = Math.max(x, o.geometry.boundingBox.max.x); } }); return x; });
  assert.equal(await land(), 154, 'as far as usual');
  await page.selectOption('#around-menu [data-around=distance]', '300');
  assert.equal(await land(), 314);
  assert.equal(await page.evaluate(() => localStorage.getItem('home-studio:around-distance')), '300');
  await page.waitForFunction(() => (window as any).studio.around.held().neighbours > 0);
  await shot(page, 'distance-300');
  await page.selectOption('#around-menu [data-around=distance]', '');
  assert.equal(await land(), 154);
  assert.equal(await page.evaluate(() => localStorage.getItem('home-studio:around-distance')), null);
  // the command palette has the same switches
  const command = async (text: string) => { await page.keyboard.press('ControlOrMeta+k'); await page.keyboard.type(text); await page.keyboard.press('Enter'); };
  await command('neighbouring buildings');
  await neighboursGone(page);
  await command('neighbouring buildings');
  await neighboursGone(page, false);
  await openShow(page);

  // a street map: the note first, nothing fetched until yes, then the ground
  await page.click('#around-menu [data-around=map]');
  await page.locator('.map-note').waitFor();
  assert.match(await page.locator('.map-note').textContent() ?? '', /tile\.openstreetmap\.org/);
  assert.deepEqual(away, [], 'no tile before yes');
  await page.click('[data-surround=agree]');
  await page.waitForFunction(() => (window as any).studio.around.held().map);
  await page.waitForFunction(() => document.querySelector('.around-credit:not([hidden])')?.textContent?.includes('OpenStreetMap'));
  await page.waitForFunction(() => (window as any).studio.vp.el.querySelector('.around-credit'));
  await page.waitForTimeout(300);
  const asked: string[] = [...away];
  assert.ok(asked.length > 0 && asked.every((u) => u.startsWith('https://tile.openstreetmap.org/')), `tiles: ${asked.join(' ')}`);
  // off and on again: not asked twice
  await page.click('#around-menu [data-around=map]');
  await page.waitForFunction(() => !(window as any).studio.around.held().map);
  await page.click('#around-menu [data-around=map]');
  await page.waitForFunction(() => (window as any).studio.around.held().map);
  assert.equal(await page.locator('.map-note').count(), 0, 'the note is not asked twice');
  await page.waitForTimeout(500);
  await shot(page, '3d-map');

  // decorations: in season, lights along the eaves
  await page.click('#around-menu [data-around=christmas]');
  await page.waitForFunction(() => (window as any).studio.around.held().lights > 0);
  await shot(page, 'lights');
  await page.click('#around-menu [data-around=christmas]');
  await page.waitForFunction(() => (window as any).studio.around.held().lights === 0);

  // Realistic draws its own: this one lets go, and takes over again after
  await page.click('#realistic');
  await page.waitForFunction(() => !(window as any).studio.around.held().live && (window as any).studio.realistic.outside.held().map);
  await page.click('#realistic');
  await page.waitForFunction(() => (window as any).studio.around.held().live && (window as any).studio.around.held().map);

  // the same choice in Render
  await page.click('#render-button');
  await page.waitForFunction(() => (window as any).studio.render.active && document.querySelector('[data-surround=map]'));
  assert.equal(await page.locator('[data-surround=map]').isChecked(), true, 'Render shows the map the 3D view chose');
  assert.equal(await page.locator('[data-surround=neighbours]').isChecked(), true);
  await page.selectOption('[data-surround=distance]', '200');          // Live's land, map and neighbours follow (#894)
  await page.waitForFunction(() => { const c = (window as any).studio.render.viewer?.core; return c?._around?.() === 200 && c._map && c._neighbours && c._camera.far >= 400; });
  await shot(page, 'live-distance-200');
  await page.selectOption('[data-surround=distance]', '');
  await page.waitForFunction(() => { const c = (window as any).studio.render.viewer?.core; return c?._map && c._around() === null; });
  await page.click('[data-surround=neighbours]');                     // off in Render: off in the editor too
  await page.evaluate(() => (window as any).studio.render.leave());
  await page.waitForFunction(() => !(window as any).studio.render.active);
  await neighboursGone(page);                                          // Render's choice holds in the editor
  await openShow(page);
  assert.equal(await page.locator('#around-menu [data-around=neighbours]').isChecked(), false);
  await page.click('#around-menu [data-around=neighbours]');

  // the plan's Site level: the neighbours' outlines and the map under the plot
  await page.click('#views [data-view=plan]');
  await page.click('#floors [data-site]');
  await page.waitForFunction(() => (window as any).studio.vp.site);
  await page.waitForFunction(() => document.querySelector('#viewport .plan-neighbours') && document.querySelector('#viewport .plan-map-ground image'));
  assert.equal(await page.locator('#around-menu [data-around=map]').isEnabled(), true, 'the map on the whole plot');
  await shot(page, 'site-plan');
  await openShow(page);
  await page.click('#around-menu [data-around=neighbours]');
  await page.waitForFunction(() => !document.querySelector('#viewport .plan-neighbours'));
  await page.click('#around-menu [data-around=map]');
  await page.waitForFunction(() => !document.querySelector('#viewport .plan-map-ground'));
  assert.equal(await page.evaluate(() => (window as any).studio.ed.dirty ?? false), false, 'nothing written to the house');
  await page.click('#floors button:not([data-site])');
  assert.equal(await page.locator('#around-menu [data-around=map]').isDisabled(), true, 'not on a floor plan');
  await context.close();

  // no place on the map: the ground waits and the menu sends to Place on map
  const n = await open('nowhere', 800, 700);
  await openShow(n.page);
  assert.equal(await n.page.locator('#around-menu [data-around=map]').isDisabled(), true);
  const box = await n.page.locator('#show-list').boundingBox();
  assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= 800 && box.y + box.height <= 700, `menu inside a narrow window: ${JSON.stringify(box)}`);
  await n.page.click('#around-menu [data-around=place]');
  await n.page.locator('[data-place-map]').waitFor();
  await n.context.close();

  // a phone: the list fits the screen
  const ph = await open('around', 390, 760, true);
  await openShow(ph.page);
  await ph.page.locator('#around-menu [data-around=ground]').waitFor();
  const pbox = await ph.page.locator('#show-list').boundingBox();
  await shot(ph.page, 'phone');
  assert.ok(pbox && pbox.x >= 0 && pbox.y >= 0 && pbox.x + pbox.width <= 390 && pbox.y + pbox.height <= 760, `menu inside a phone: ${JSON.stringify(pbox)}`);
  await ph.context.close();

  assert.deepEqual(errors, []);
  console.log('around: ok');
} finally {
  await browser.close();
  server.stop();
  await rm(around, { recursive: true, force: true });
  await rm(nowhere, { recursive: true, force: true });
}
