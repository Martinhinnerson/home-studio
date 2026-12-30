// #406, the editor side of map placement: bun test/browser/map-panel.ts (installed Chrome or CHROME_PATH;
// SHOT_DIR=<dir> keeps screenshots). House settings ▸ Place on map (a pasted pair, north and its compass, picking the point
// on the plan, Home Assistant's location from the fake) and Render ▸ Surroundings: no tile is requested while the
// map is off, the note comes first, a bad address is refused; the aerial photo and Lantmäteriet's orthophoto through
// the dev server's proxy (#692), whose fake upstream is here too, and whose password never reaches the page. Tiles are answered here: nothing leaves the machine.
// The place is a public square; the house is made up.
import { strict as assert } from 'node:assert';
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BrowserContext, Page } from 'playwright-core';
import { chromium, deadline, serveEditor, stepTimeout, track } from './guard.ts';
import { FAKE_TOKEN, startFakeHa } from '../ha-fake.ts';
import { closeSettings, openSection } from './sections.ts';

deadline(240000);
stepTimeout(60000);
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const temp = mkdtempSync(join(tmpdir(), 'map-panel-'));
const ha = track(startFakeHa(FAKE_TOKEN, { full: true }));
process.env.HOME_STUDIO_CONFIG = join(temp, 'config');
process.env.HA_URL = ha.url;
process.env.HA_TOKEN = FAKE_TOKEN;

// the workshop fixture with a plot and two made-up neighbours
const dir = join(temp, 'house');
cpSync(join(import.meta.dir, '../fixtures/editor'), dir, { recursive: true });
const house = (await Bun.file(join(dir, 'house.yaml')).text())
  .replace('site: {ground: false}', 'site:\n  # the plot\n  plot: [-6, -5, 14, 11]\n  context: house.context.geojson')
  .replace('{from: [0, 0], to: [6, 0]}', '{from: [0, 0], to: [6, 0], openings: [{type: window, offset: 1, width: 1.6, sill: 0.9, head: 2.1}]}');
writeFileSync(join(dir, 'house.yaml'), house);
const ring = (lat: number, lon: number) => [[lon, lat], [lon + 0.00018, lat], [lon + 0.00018, lat + 0.00009], [lon, lat + 0.00009], [lon, lat]];
writeFileSync(join(dir, 'house.context.geojson'), JSON.stringify({ type: 'FeatureCollection', features: [[59.32535, 18.0708], [59.3248, 18.0712]]
  .map(([a, b]) => ({ type: 'Feature', properties: { height: 7 }, geometry: { type: 'Polygon', coordinates: [ring(a!, b!)] } })) }));

// Lantmäteriet's stand-in: counts the tiles and the credentials the dev server adds
const LM_SECRET = 'lm-secret-pw-692';
const lmAsked: { url: string; auth: string | null }[] = [];
const lm = track(Bun.serve({ port: 0, hostname: '127.0.0.1', fetch(req) {
  lmAsked.push({ url: req.url, auth: req.headers.get('authorization') });
  return new Response('<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#5a7a4a"/></svg>', { headers: { 'content-type': 'image/png' } });
} }));
const server = serveEditor(() => new Map([['workshop', dir]]), 0, true, join(temp, 'tasks'));
const origin = new URL(server.url).origin;
const tile = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#ece8df"/>
<rect y="118" width="256" height="20" fill="#fff"/><rect x="118" width="20" height="256" fill="#fff"/><rect x="20" y="20" width="80" height="80" fill="#d9d0c9"/>
<rect x="160" y="160" width="70" height="70" fill="#c8dfc0"/></svg>`;

const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});

/** A page whose every request to another origin is answered here and remembered. */
async function open(o: { width?: number; height?: number; dark?: boolean; language?: 'sv' } = {}): Promise<{ page: Page; context: BrowserContext; away: string[] }> {
  const context = await browser.newContext({ viewport: { width: o.width ?? 1280, height: o.height ?? 900 }, colorScheme: o.dark ? 'dark' : 'light', hasTouch: (o.width ?? 1280) < 500 });
  const away: string[] = [];
  await context.route((u) => !['blob:', 'data:'].includes(u.protocol) && u.origin !== origin, (route) => {
    away.push(route.request().url());
    return route.fulfill({ body: tile, contentType: 'image/svg+xml', headers: { 'access-control-allow-origin': '*' } });
  });
  if (o.language) await context.addInitScript(() => localStorage.setItem('home-studio:language', 'sv'));
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url + '?example=workshop&view=plan');
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  return { page, context, away };
}
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
const site = (page: Page) => page.evaluate(() => (window as any).studio.ed.raw.site);
const settle = (page: Page) => page.waitForFunction(() => (window as any).studio.ed.ready);
const houseTab = async (page: Page) => {
  await openSection(page, 'place-on-map');
  await page.locator('[data-place-map]').scrollIntoViewIfNeeded();
};
const rendered = async (page: Page) => {
  await page.waitForFunction(() => {
    const r = (window as any).studio.render;
    return r.active && r.shown === r.draftId() && !document.querySelector('.render-msg:not([hidden])');
  }, null, { timeout: 90000, polling: 250 });
  await page.waitForTimeout(800);
};
const hasMap = (page: Page) => page.evaluate(() => {
  const found: string[] = [];
  (window as any).studio.render.viewer.core._scene.traverse((o: any) => { if (o.isMesh && (o.name === 'Map' || o.name === 'Neighbours')) found.push(o.name); });
  return found;
});

try {
  const { page, away, context } = await open();
  await houseTab(page);
  const group = page.locator('[data-place-map]');
  const field = (name: string) => group.locator(`input[name=${name}]`);
  assert.equal(await field('geo-north').isDisabled(), true, 'north waits for a position');

  // Home Assistant: shown first, written only on "Use"
  await group.locator('[data-place=ha]').click();
  assert.equal(await group.locator('.place-value').textContent(), '1, 2');
  assert.equal((await site(page)).geo, undefined, 'nothing is written before the person says so');
  await group.getByRole('button', { name: 'Cancel' }).click();

  // one field takes the pair
  await field('site-latitude').fill('59.32507, 18.07078');
  await field('site-latitude').press('Enter');
  await settle(page);
  assert.deepEqual((await site(page)).geo, { lat: 59.32507, lon: 18.07078 });
  await page.evaluate(() => (window as any).studio.ed.undo()); await settle(page);
  assert.equal((await site(page)).geo, undefined, 'one undo step');
  await page.evaluate(() => (window as any).studio.ed.redo()); await settle(page);

  // north, with the compass
  await field('geo-north').fill('20');
  assert.equal(await group.locator('.place-compass .needle').getAttribute('transform'), 'rotate(-20)', 'live as it is typed');
  await field('geo-north').press('Enter');
  await settle(page);
  assert.equal((await site(page)).geo.north_deg, 20);
  assert.equal(await group.locator('.place-faces').textContent(), 'Up on the plan faces north.');
  await group.evaluate((e) => e.scrollIntoView({ block: 'start' }));
  await shot(page, 'panel-light');

  // the growing conditions (#1015): each choice is one step, and the zone is only what the person says
  const climate = async () => (await site(page)).climate;
  assert.equal(await group.locator('#hs-climate-zone').inputValue(), '', 'a place on the map gives no zone');
  await group.locator('#hs-climate-zone').selectOption('3'); await settle(page);
  await group.locator('#hs-climate-source').fill('zonkartan.se 2026-12');
  await group.locator('#hs-climate-source').press('Enter'); await settle(page);
  await group.locator('#hs-climate-soil').selectOption('clay'); await settle(page);
  assert.deepEqual(await climate(), { zone: 3, zone_source: 'zonkartan.se 2026-12', soil: 'clay' });
  assert.equal(await group.locator('#hs-climate-zone').inputValue(), '3');
  await group.locator('[data-climate]').evaluate((e) => e.scrollIntoView({ block: 'start' }));
  await shot(page, 'climate');
  await page.evaluate(() => (window as any).studio.ed.undo()); await settle(page);
  assert.deepEqual(await climate(), { zone: 3, zone_source: 'zonkartan.se 2026-12' }, 'one undo step');

  // pick the point on the plan: Escape cancels, then a click near a corner takes the corner
  await group.locator('[data-place=pick]').click();
  await page.locator('.geo-pick').waitFor();
  await shot(page, 'pick');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.geo-pick').count(), 0);
  assert.equal((await site(page)).geo.anchor, undefined);
  await group.locator('[data-place=pick]').click();
  const corner = await page.evaluate(() => {
    const { vp } = (window as any).studio;
    const r = vp.renderer.domElement.getBoundingClientRect();
    const w = (window as any).studio.ed.house.floors[0].walls;
    const x = Math.max(...w.map((k: any) => k.rect[2])), y = Math.max(...w.map((k: any) => k.rect[3]));
    const [sx, sy] = vp.toScreen([x, y, vp.floorZ()]);
    return { x, y, sx: r.left + sx + 4, sy: r.top + sy - 4 };
  });
  await page.mouse.click(corner.sx, corner.sy);
  await settle(page);
  assert.deepEqual((await site(page)).geo.anchor, [Math.round(corner.x * 100) / 100, Math.round(corner.y * 100) / 100]);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.selection), null, 'the click selected nothing');
  await group.locator('[data-place=reset]').click();
  await settle(page);
  assert.equal((await site(page)).geo.anchor, undefined);

  // Render: off means not one request to another origin
  await closeSettings(page);
  await page.click('#render-button');
  await rendered(page);
  const map = page.locator('[data-surround=map]');
  assert.equal(await map.isChecked(), false);
  assert.deepEqual(await hasMap(page), ['Neighbours']);
  assert.deepEqual(away, [], 'no tile while the map is off');
  await map.click();
  await page.locator('.map-note').waitFor();
  assert.match(await page.locator('.map-note').textContent() ?? '', /tile\.openstreetmap\.org.*IP address/);
  await shot(page, 'note');
  await page.keyboard.press('Escape');
  await page.locator('.map-note').waitFor({ state: 'detached' });
  assert.equal(await map.isChecked(), false);
  assert.equal(await page.evaluate(() => (window as any).studio.render.active), true, 'Escape closes the note, not Render');
  assert.deepEqual(away, [], 'no tile after Cancel');
  await map.click();
  await page.locator('[data-surround=agree]').click();
  await rendered(page);
  await page.waitForFunction(() => (window as any).studio.render.viewer.core._map?.tiles.every((i: HTMLImageElement) => i.complete), null, { timeout: 90000, polling: 250 });
  const asked = [...away as string[]];
  assert.ok(asked.length > 0 && asked.every((u: string) => u.startsWith('https://tile.openstreetmap.org/')), `tiles: ${asked.length}`);
  assert.ok((await hasMap(page)).includes('Map'));
  assert.match(await page.locator('.render-map-credit').textContent() ?? '', /OpenStreetMap contributors/);
  await page.evaluate(() => (window as any).studio.render.viewer.setCamera({ distance: 90, polar: 50 }));
  await page.waitForTimeout(1200);
  await shot(page, 'render-map');

  // the aerial photo: its own note with the terms, its credit, remembered in this browser (#692)
  const source = page.locator('[data-surround=source]');
  assert.deepEqual(await source.locator('option').evaluateAll((o) => o.map((e) => (e as HTMLOptionElement).value)), ['osm', 'esri'], 'no Lantmäteriet before it is configured');
  away.length = 0;
  await source.selectOption('esri');
  await page.locator('.map-note').waitFor();
  assert.match(await page.locator('.map-note').textContent() ?? '', /server\.arcgisonline\.com.*roughly where the house is/);
  assert.equal(await page.locator('.map-note a').getAttribute('href'), 'https://www.esri.com/en-us/legal/terms/full-master-agreement');
  await page.locator('[data-surround=agree]').click();
  await rendered(page);
  await page.waitForFunction(() => (window as any).studio.render.viewer.core._map?.tiles.every((i: HTMLImageElement) => i.complete), null, { timeout: 90000, polling: 250 });
  assert.ok(away.length > 0 && (away as string[]).every((u) => u.startsWith('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/')), `esri tiles: ${away.length}`);
  assert.match(await page.locator('.render-map-credit').textContent() ?? '', /Powered by Esri/);
  assert.equal(await page.evaluate(() => localStorage.getItem('home-studio:map-source')), 'esri');

  // Lantmäteriet: the account is saved through the dev server, the tiles come through it with the password added
  await page.locator('.surroundings summary').click();
  await page.locator('[data-lm=username]').fill('owner');
  await page.locator('[data-lm=password]').fill(LM_SECRET);
  await page.locator('[data-lm=url]').fill(`http://127.0.0.1:${lm.port}/wms?bbox={bbox3857}`);
  await page.locator('[data-lm=save]').click();
  await page.locator('[data-surround=source] option[value=lm]').waitFor({ state: 'attached' });
  assert.equal(await page.locator('[data-lm=password]').inputValue(), '', 'the field is emptied');
  away.length = 0;
  await source.selectOption('lm');
  await page.locator('.map-note').waitFor();
  assert.match(await page.locator('.map-note').textContent() ?? '', /Lantmäteriet will see roughly where the house is/);
  await page.locator('[data-surround=agree]').click();
  await rendered(page);
  await page.waitForFunction(() => (window as any).studio.render.viewer.core._map?.tiles.every((i: HTMLImageElement) => i.complete), null, { timeout: 90000, polling: 250 });
  assert.deepEqual(away, [], 'the browser asks only this server');
  assert.ok(lmAsked.length > 0 && lmAsked.every((r) => r.auth === 'Basic ' + Buffer.from(`owner:${LM_SECRET}`).toString('base64')), `lm tiles: ${lmAsked.length}`);
  assert.match(await page.locator('.render-map-credit').textContent() ?? '', /Lantmäteriet/);
  const kept = await page.evaluate(() => JSON.stringify({ ...localStorage }) + document.documentElement.outerHTML);
  assert.ok(!kept.includes(LM_SECRET), 'the password is neither in the page nor in storage');
  for (const path of ['/', '/api/map/lm/status', '/api/features']) assert.ok(!(await (await fetch(origin + path)).text()).includes(LM_SECRET), path);
  await shot(page, 'render-orthophoto');
  await page.goto(page.url());      // a new visit: a reload keeps the edits (#821)
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['site', 'geo'], { lat: 59.32507, lon: 18.07078 })));
  await settle(page);
  await page.click('#render-button');
  await rendered(page);
  assert.equal(await source.inputValue(), 'lm', 'the choice is kept in this browser');
  assert.equal(await page.evaluate(() => JSON.stringify((window as any).studio.ed.raw.site)).then((t) => /arcgis|api\/map|map-source/.test(t)), false, 'never in the house');
  await source.selectOption('osm');
  await rendered(page);

  // a bad address is refused; neighbours can be hidden
  await page.locator('.surroundings summary').click();
  await page.locator('[data-surround=tiles]').fill('https://example.org/tiles.png');
  await page.locator('[data-surround=tiles]').press('Enter');
  assert.match(await page.locator('.surroundings .ctl-error').textContent() ?? '', /\{z\}/);
  // the neighbours switch in the view on show, without mounting it again (#691)
  const mounts = await page.evaluate(() => (window as any).studio.render.mounts);
  assert.equal(await page.evaluate(() => (window as any).studio.render.viewer.getNeighbours().on), true);
  await page.locator('[data-surround=neighbours]').click();
  await page.waitForFunction(() => (window as any).studio.render.viewer?.getNeighbours().on === false, null, { timeout: 30000, polling: 100 });
  assert.equal(await page.evaluate(() => (window as any).studio.render.viewer.core._neighbours?.visible ?? false), false, 'hidden');
  assert.equal(await page.evaluate(() => (window as any).studio.render.mounts), mounts, 'no new mount');

  // Christmas decorations (#648): off until switched on, seen after dark in Advent; lit windows light the ground
  const night = () => page.evaluate(() => {
    const r = (window as any).studio.render, c = r.viewer.core;
    r.sim.update({ date: '2026-12-12', minutes: 18 * 60 });
    r.viewer.setFloor('outdoor');
    c._lightSky(); c._yardGlow();
    return { stars: !!c._stars?.group.visible, eaves: !!c._eave?.on, windows: c._windowSpill().length };
  });
  const xmas = page.locator('[data-surround=christmas]');
  assert.equal(await xmas.isChecked(), false);
  const plain = await night();
  assert.deepEqual([plain.stars, plain.eaves], [false, false], 'off by default');
  assert.ok(plain.windows > 0, 'the windows can light the ground');
  await xmas.click();
  await rendered(page);
  await page.waitForFunction(() => (window as any).studio.render.viewer?.core._config.advent_stars === true, null, { timeout: 90000, polling: 250 });
  assert.deepEqual([(await night()).stars, (await night()).eaves], [true, true]);
  await page.waitForTimeout(1500);
  await shot(page, 'render-christmas');
  await xmas.click();
  await rendered(page);

  // remembered in this browser; off again asks for nothing more
  await page.goto(page.url());      // a new visit: a reload keeps the edits (#821)
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.raw.site.geo), undefined, 'the reloaded example has no position');
  away.length = 0;
  await page.click('#render-button');
  await rendered(page);
  assert.equal(await map.isDisabled(), true, 'no position: the switch is off and disabled');
  assert.deepEqual(away, [], 'remembered on, but nothing is asked for a house with no position');
  await page.locator('[data-surround=place]').click();
  assert.equal(await page.evaluate(() => (window as any).studio.render.active), false);
  await page.locator('[data-place-map]').waitFor();
  await field('site-latitude').fill('59.32507, 18.07078');
  await field('site-latitude').press('Enter');
  await settle(page);
  await closeSettings(page);
  await page.click('#render-button');
  await rendered(page);
  assert.equal(await map.isChecked(), true, 'the choice is remembered');
  away.length = 0;
  await map.click();
  await rendered(page);
  await page.waitForTimeout(500);
  assert.deepEqual(away, [], 'no tile after the map is turned off');
  await context.close();

  // the pictures: dark, Swedish, a phone
  for (const [name, o] of [['dark', { dark: true }], ['sv', { language: 'sv' as const }], ['phone', { width: 375, height: 800 }]] as const) {
    const s = await open(o);
    await s.page.evaluate(() => {
      const { ed } = (window as any).studio;
      ed.edit((d: any) => d.set(['site', 'geo'], { lat: 59.32507, lon: 18.07078, north_deg: 110 }));
    });
    if (name === 'phone' && !await s.page.locator('#panel-tabs [data-tab=house]').isVisible()) await s.page.click('#panel-toggle');
    await houseTab(s.page);
    await s.page.locator('[data-place-map]').evaluate((e) => e.scrollIntoView({ block: 'start' }));
    const wide = await s.page.locator('[data-place-map]').evaluate((e) => e.scrollWidth - e.clientWidth);
    assert.ok(wide <= 1, `${name}: the group is ${wide} px too wide`);
    await shot(s.page, 'panel-' + name);
    await closeSettings(s.page);
    await s.page.click('#render-button');
    await rendered(s.page);
    await s.page.locator('[data-surround=map]').click();
    await s.page.locator('.map-note').waitFor();
    await shot(s.page, 'note-' + name);
    assert.deepEqual(s.away, []);
    await s.context.close();
  }
  assert.deepEqual(errors, [], 'no page errors');
  console.log('map-panel: ok');
} finally {
  await browser.close();
  server.stop(true);
}
process.exit(0);
