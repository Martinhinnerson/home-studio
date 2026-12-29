// #742, "Place on the map…": bun test/browser/map-place.ts (installed Chrome or CHROME_PATH; SHOT_DIR=<dir> keeps
// screenshots; PART=1,2,3,4,5 runs some of it). The consent, the neighbours the house has, clicking a building, Turn,
// dragging, turning, the keys, undo, Cancel and one undo step; a house with no position and an address search; a phone
// with two fingers; services that do not answer; Swedish. Map tiles, buildings and addresses are answered here:
// nothing leaves the machine. The place is a public square; the house and every building are made up.
import { strict as assert } from 'node:assert';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BrowserContext, Page } from 'playwright-core';
import { chromium, deadline, serveEditor, stepTimeout } from './guard.ts';
import { modelToLatLon, latLonToModel, type SiteGeo } from '../../src/core/geo.ts';
import type { P2 } from '../../src/core/spec.ts';

deadline(300000);
stepTimeout(45000);
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const parts = (process.env.PART ?? '1,2,3,4,5').split(',').map(Number);
const temp = mkdtempSync(join(tmpdir(), 'map-place-'));

/** Where the house really stands: an L of 10 by 8 m, its plan's up facing 25 degrees. */
const TRUE: SiteGeo = { lat: 59.33258, lon: 18.0649, north: 25, anchor: [0, 0] };
const L: P2[] = [[-0.15, -0.15], [10.15, -0.15], [10.15, 5.15], [6.15, 5.15], [6.15, 8.15], [-0.15, 8.15]];
const box = (x0: number, y0: number, x1: number, y1: number): P2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const NEIGHBOUR = box(24, -1, 37, 9), GARAGE = box(-9, 0, -5, 6), FAR = box(3, 24, 14, 32);
const buildings = [{ id: 1, ring: L }, { id: 2, ring: NEIGHBOUR }, { id: 3, ring: GARAGE }, { id: 4, ring: FAR }];
const lonLat = (p: P2) => { const [lat, lon] = modelToLatLon(TRUE, p); return [lon, lat]; };
const geojson = (list: typeof buildings) => ({ type: 'FeatureCollection', features: list.map((b) => ({ type: 'Feature', properties: { osm_id: b.id }, geometry: { type: 'Polygon', coordinates: [[...b.ring, b.ring[0]!].map(lonLat)] } })) });
const overpass = { elements: buildings.map((b) => ({ type: 'way', id: b.id, tags: { building: 'house' }, geometry: [...b.ring, b.ring[0]!].map(lonLat).map(([lon, lat]) => ({ lat, lon })) })) };
/** The position the file starts with: matched to the neighbour, north left at 0. */
const [wrongLat, wrongLon] = modelToLatLon(TRUE, [27, 0]);
const WRONG = { lat: Math.round(wrongLat * 1e7) / 1e7, lon: Math.round(wrongLon * 1e7) / 1e7 };

const HOUSE = `# a made-up house
house: Map place
site:
  plot: [-12, -6, 16, 14]
GEO
floors:
  - id: g
    name: Ground
    z: 0
    walls:
      - {from: [0, 0], to: [10, 0], thickness: 0.3, outer: true, openings: [{type: door, id: front, name: Front door, offset: 2, width: 1}]}
      - {from: [10, 0], to: [10, 5], thickness: 0.3, outer: true}
      - {from: [10, 5], to: [6, 5], thickness: 0.3, outer: true}
      - {from: [6, 5], to: [6, 8], thickness: 0.3, outer: true}
      - {from: [6, 8], to: [0, 8], thickness: 0.3, outer: true}
      - {from: [0, 8], to: [0, 0], thickness: 0.3, outer: true}
`;
const placedDir = join(temp, 'placed'), newDir = join(temp, 'new');
const fresh = () => {
  for (const d of [placedDir, newDir]) { rmSync(d, { recursive: true, force: true }); mkdirSync(d, { recursive: true }); }
  writeFileSync(join(placedDir, 'house.yaml'), HOUSE.replace('GEO', `  geo: {lat: ${WRONG.lat}, lon: ${WRONG.lon}}\n  context: house.context.geojson`));
  // what was fetched round the neighbour: the neighbour, the house itself and the one behind, not the garage
  writeFileSync(join(placedDir, 'house.context.geojson'), JSON.stringify(geojson(buildings.filter((b) => b.id !== 3))));
  writeFileSync(join(newDir, 'house.yaml'), HOUSE.replace('  plot: [-12, -6, 16, 14]\nGEO', '  plot: [-12, -6, 16, 14]'));
};
fresh();
const server = serveEditor(() => new Map([['placed', placedDir], ['new', newDir]]), 0, true, join(temp, 'tasks'));
const origin = new URL(server.url).origin;
const tile = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#ece8df"/>
<rect y="200" width="256" height="24" fill="#fff"/><rect x="30" width="16" height="256" fill="#fff"/><rect x="150" y="20" width="90" height="100" fill="#cfe3c4"/></svg>`;

const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});

interface Away { url: string; body: string }
interface Open { page: Page; context: BrowserContext; away: Away[]; down: { overpass: boolean | 'offline' | 'empty' | 'one'; tiles: boolean; search: boolean } }
const NO_PHOTO = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#cccccc"/><text x="60" y="130" font-size="14" fill="#777">Map data not yet available</text></svg>`;
/** A page whose every request to another origin is answered here and remembered. */
async function open(house: 'placed' | 'new' | 'folder', o: { width?: number; height?: number; language?: 'sv'; touch?: boolean } = {}): Promise<Open> {
  const context = await browser.newContext({ viewport: { width: o.width ?? 1440, height: o.height ?? 900 }, hasTouch: !!o.touch, isMobile: !!o.touch });
  const away: Away[] = [], down: Open['down'] = { overpass: false, tiles: false, search: false };
  const cors = { 'access-control-allow-origin': '*' };
  await context.route((u) => !['blob:', 'data:'].includes(u.protocol) && u.origin !== origin, (route) => {
    const u = new URL(route.request().url());
    away.push({ url: u.href, body: decodeURIComponent(route.request().postData() ?? '') });
    if (u.host === 'overpass-api.de' && down.overpass === 'offline') return route.abort('internetdisconnected');
    if (u.host === 'overpass-api.de' && down.overpass === 'empty') return route.fulfill({ body: '{"elements":[]}', contentType: 'application/json', headers: cors });
    if (u.host === 'overpass-api.de' && down.overpass === 'one') return route.fulfill({ body: JSON.stringify({ elements: [overpass.elements[1]] }), contentType: 'application/json', headers: cors });
    if (u.host === 'overpass-api.de') return down.overpass ? route.fulfill({ status: 429, body: '', headers: cors }) : route.fulfill({ body: JSON.stringify(overpass), contentType: 'application/json', headers: cors });
    if (u.host === 'nominatim.openstreetmap.org') {
      if (down.search) return route.abort();
      const [lat, lon] = modelToLatLon(TRUE, [5, 4]);
      return route.fulfill({ body: JSON.stringify(u.searchParams.get('q')!.includes('nowhere') ? [] : [{ display_name: 'Sergels torg, Stockholm', lat: String(lat), lon: String(lon) }]), contentType: 'application/json', headers: cors });
    }
    // the aerial photo has nothing closer than zoom 17 here, and says so with a grey picture, not an error
    if (u.host === 'server.arcgisonline.com' && Number(u.pathname.split('/tile/')[1]!.split('/')[0]) > 17) return route.fulfill({ body: NO_PHOTO, contentType: 'image/svg+xml', headers: cors });
    return down.tiles ? route.fulfill({ status: 503, body: '', headers: cors }) : route.fulfill({ body: tile, contentType: 'image/svg+xml', headers: cors });
  });
  // a house in a folder of its own, which the page can write to: the browser's own private file system
  if (house === 'folder') await context.addInitScript(() => { (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('house', { create: true }); });
  if (o.language) await context.addInitScript(() => localStorage.setItem('home-studio:language', 'sv'));
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (/59\.33|18\.06/.test(m.text())) errors.push('a coordinate in the console: ' + m.text()); });
  if (house === 'folder') {
    await page.goto(server.url.toString());
    await page.evaluate(async (yaml) => {
      const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('house', { create: true });
      const w = await (await d.getFileHandle('house.yaml', { create: true })).createWritable();
      await w.write(yaml); await w.close();
    }, HOUSE.replace('GEO', `  geo: {lat: ${TRUE.lat}, lon: ${TRUE.lon}, north_deg: ${TRUE.north}}`));
    await page.waitForFunction(() => !!(window as any).studio);
    await page.evaluate(() => document.querySelector<HTMLButtonElement>('#open-folder')!.click());
    await page.waitForFunction(() => /house\/house\.yaml/.test((window as any).studio.ed.source?.label ?? '') && (window as any).studio.ed.ready);
  } else {
    await page.goto(`${server.url}?example=${house}&view=plan`);
    await page.waitForFunction(() => (window as any).studio?.ed.ready);
  }
  return { page, context, away, down };
}
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
const geo = (page: Page) => page.evaluate(() => (window as any).studio.ed.raw.site.geo);
const openDialog = async (page: Page) => {
  await page.click('#panel-tabs [data-tab=house]');
  const fold = page.locator('[data-house-more=place]');
  if (await fold.getAttribute('open') === null) await fold.locator(':scope > summary').click();
  await page.click('[data-place=map]');
  await page.waitForSelector('.pm-map[data-ready]');
};
const said = (page: Page) => page.locator('[data-pm=said]').innerText();
const north = async (page: Page) => Number(await page.inputValue('[data-pm=north]'));
const off = (a: number, b: number) => Math.abs(((a - b) % 360 + 540) % 360 - 180);
/** The middle of the i:th building outline on screen, the house's outline's box, and the handle. */
const at = async (page: Page, selector: string, nth = 0) => {
  const b = (await page.locator(selector).nth(nth).boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2, w: b.width, h: b.height };
};
const drag = async (page: Page, from: { x: number; y: number }, dx: number, dy: number) => {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx / 2, from.y + dy / 2);
  await page.mouse.move(from.x + dx, from.y + dy);
  await page.mouse.up();
};
const waitBuildings = (page: Page, n: number) => page.waitForFunction((n) => document.querySelectorAll('.pm-building').length === n, n);
/** The house's distance from its true place, metres. */
const from = (g: { lat: number; lon: number }) => Math.hypot(...latLonToModel({ ...TRUE, north: 0 }, g.lat, g.lon));

if (parts.includes(1)) {
  // ---- consent, the neighbours of the house, a building clicked, Turn, Use and one undo -------------------------
  const { page, context, away } = await open('placed');
  await openDialog(page);
  await waitBuildings(page, 3);                                   // the house's own file: nothing fetched
  assert.equal(away.length, 0, 'nothing is asked of anybody before a yes');
  assert.match(await page.locator('[data-pm=consent]').innerText(), /tile\.openstreetmap\.org.*overpass-api\.de/s);
  await shot(page, '1440-en-consent');
  await page.click('[data-pm=agree]');
  await waitBuildings(page, 4);
  await page.waitForSelector('.pm-tiles img');
  assert.equal(away.filter((a) => a.url.includes('overpass-api.de')).length, 1);
  assert.ok(away.some((a) => a.url.startsWith('https://tile.openstreetmap.org/')));
  assert.ok(away.every((a) => /tile\.openstreetmap\.org|overpass-api\.de/.test(a.url)));
  await shot(page, '1440-en-wrong-house');

  const before = await geo(page);
  const own = await at(page, '.pm-building', 0);
  await page.mouse.click(own.x, own.y);
  await page.waitForSelector('.pm-verdict.good');
  assert.match(await said(page), /Fits within 0\.\d m\. Check that this is your house\./);
  assert.ok(off(await north(page), 25) < 0.5, `north ${await north(page)}`);
  assert.deepEqual(await geo(page), before, 'nothing is written while the dialog is open');
  await shot(page, '1440-en-fitted');
  const fitted = await north(page);
  await page.click('[data-pm=turn]');
  assert.ok(off(await north(page), fitted) > 30);
  assert.match(await said(page), /fits worse.*Direction 2 of/s);
  await shot(page, '1440-en-turned');
  for (let i = 0; i < 6 && !/Direction 1 of/.test(await said(page)); i++) await page.click('[data-pm=turn]');
  assert.ok(off(await north(page), 25) < 0.5);

  // the neighbour: larger, said so, and what it has that the house does not
  const other = await at(page, '.pm-building', 1);
  await page.mouse.click(other.x, other.y);
  await page.waitForSelector('.pm-verdict.similar');
  assert.match(await said(page), /larger than your house: it is 13\.0 m × 10\.0 m, yours is 10\.3 m × 8\.3 m.*further to the/s);
  await shot(page, '1440-en-larger');
  await page.click('[data-pm=undo]');
  assert.ok(off(await north(page), 25) < 0.5);

  assert.equal(await page.locator('.pm-again:not([hidden])').count(), 0, 'the file the house has reaches the new place');
  await page.click('[data-pm=use]');
  await page.waitForSelector('.place-dialog', { state: 'detached' });
  const written = await geo(page);
  assert.ok(from(written) < 0.3, `placed ${from(written)} m off`);
  assert.ok(off(written.north_deg, 25) < 0.5);
  assert.deepEqual(Object.keys(written).sort(), ['lat', 'lon', 'north_deg']);
  await page.evaluate(() => (window as any).studio.ed.undo());
  await page.waitForFunction((lat) => (window as any).studio.ed.raw.site.geo.lat === lat, WRONG.lat);
  assert.deepEqual(await geo(page), before, 'one undo takes the whole placement back');
  await context.close();
}

if (parts.includes(2)) {
  // ---- by hand: drag, the handle, the north field, the keys, undo, Cancel; the neighbours fetched again ---------
  fresh();
  const { page, context, away } = await open('placed');
  await openDialog(page);
  await page.click('[data-pm=agree]');
  await waitBuildings(page, 4);
  const before = await geo(page);
  const start = await at(page, '.pm-house');
  await drag(page, start, -60, 30);
  const moved = await at(page, '.pm-house');
  assert.ok(Math.abs(moved.x - start.x + 60) < 2 && Math.abs(moved.y - start.y - 30) < 2, 'the house follows the pointer');
  await page.click('[data-pm=undo]');
  assert.ok(Math.abs((await at(page, '.pm-house')).x - start.x) < 2);
  await page.click('[data-pm=redo]');
  assert.ok(Math.abs((await at(page, '.pm-house')).x - moved.x) < 2);
  // drag the map: the house and the buildings go together
  const b0 = await at(page, '.pm-building', 0), m = await at(page, '.pm-map');
  await drag(page, { x: m.x - m.w / 2 + 60, y: m.y + m.h / 2 - 80 }, 40, -20);
  assert.ok(Math.abs((await at(page, '.pm-building', 0)).x - b0.x - 40) < 2 && Math.abs((await at(page, '.pm-house')).x - moved.x - 40) < 2);
  // wheel zoom
  const w0 = (await at(page, '.pm-house')).w;
  await page.mouse.move(m.x, m.y);
  await page.mouse.wheel(0, -200);
  await page.waitForFunction((w) => document.querySelector('.pm-house')!.getBoundingClientRect().width > w * 1.1, w0);
  await page.click('[data-pm=centre]');
  // the handle: to the right of the house is east
  const h = await at(page, '.pm-handle circle'), mid = await at(page, '.pm-house');
  await drag(page, h, mid.x + 150 - h.x, mid.y - h.y);
  assert.ok(off(await north(page), 90) < 8, `north after the handle ${await north(page)}`);
  await page.fill('[data-pm=north]', '25');
  await page.press('[data-pm=north]', 'Enter');
  assert.equal(await north(page), 25);
  await page.locator('.pm-handle circle').focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await north(page), 26);
  await page.keyboard.press('Shift+ArrowLeft');
  assert.equal(await north(page), 16);
  await page.locator('.pm-map').focus();
  const k0 = await at(page, '.pm-house');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowRight');
  const k1 = await at(page, '.pm-house');
  assert.ok(k1.x - k0.x > 8 && Math.abs(k1.y - k0.y) < 1, `3 m east: ${k1.x - k0.x} px`);
  const mod = await page.evaluate(() => /Mac/.test(navigator.platform)) ? 'Meta' : 'Control';
  await page.keyboard.press(`${mod}+z`);
  assert.ok((await at(page, '.pm-house')).x < k1.x - 1, 'Ctrl or Cmd Z undoes inside the dialog');
  assert.deepEqual(await geo(page), before);
  await page.click('[data-pm=cancel]');
  await page.waitForSelector('.place-dialog', { state: 'detached' });
  assert.deepEqual(await geo(page), before, 'Cancel writes nothing');

  // moved far from what the kept neighbours cover: offered again, fetched and written beside the house
  await openDialog(page);
  await page.click('[data-pm=find] summary');
  const [farLat, farLon] = modelToLatLon(TRUE, [400, 300]);
  await page.fill('[data-pm=pair]', `${farLat.toFixed(6)}, ${farLon.toFixed(6)}`);
  await page.click('[data-pm=go]');
  await page.waitForSelector('.pm-again:not([hidden])');
  assert.ok(await page.isChecked('[data-pm=again]'));
  await shot(page, '1440-en-fetch-again');
  const asked = away.filter((a) => a.url.includes('overpass')).length;
  await page.click('[data-pm=use]');
  await page.waitForSelector('.place-dialog', { state: 'detached' });
  assert.ok(away.filter((a) => a.url.includes('overpass')).length > asked);
  // an example's folder is not written by the page: the new file is held in the page, as a project archive takes it
  const file = await page.evaluate(async () => JSON.parse(new TextDecoder().decode(await (window as any).studio.ed.source.readFile('house.context.geojson'))));
  assert.equal(file.features.length, 4, 'the neighbours were fetched again');
  assert.match(file.attribution, /OpenStreetMap/);
  assert.ok((await geo(page)).lat > before.lat);
  assert.ok(away.every((a) => !a.url.includes('nominatim')));

  // the aerial photo: its own yes, and where it has nothing close up, the one further out
  await openDialog(page);
  await page.selectOption('[data-pm=ground]', 'esri');
  assert.match(await page.locator('[data-pm=consent]').innerText(), /server\.arcgisonline\.com/);
  assert.ok(away.every((a) => !a.url.includes('arcgisonline')), 'no photo before a yes');
  await page.click('[data-pm=agree]');
  await page.waitForFunction(() => {
    const tiles = [...document.querySelectorAll<HTMLImageElement>('.pm-tiles img')];
    return tiles.length > 0 && tiles.every((i) => i.complete && i.src.includes('/tile/17/') && i.style.visibility !== 'hidden');
  });
  assert.ok(away.some((a) => a.url.includes('/tile/18/') || a.url.includes('/tile/19/')));
  await shot(page, '1440-en-aerial');
  await context.close();
}

if (parts.includes(3)) {
  // ---- no position yet, an address searched, services that do not answer; Swedish ------------------------------
  fresh();
  const { page, context, away, down } = await open('new');
  await openDialog(page);
  assert.ok(await page.isDisabled('[data-pm=use]'));
  assert.equal(await page.locator('[data-pm=find]').getAttribute('open'), '');
  await shot(page, '1440-en-no-position');
  await page.type('[data-pm=address]', 'Sergels torg');
  await page.waitForTimeout(400);
  assert.equal(away.length, 0, 'nothing while typing');
  down.search = true;
  await page.click('[data-pm=search]');
  await page.waitForFunction(() => /did not answer/.test(document.querySelector('[data-pm=found]')!.textContent!));
  down.search = false;
  await page.click('[data-pm=search]');
  await page.waitForSelector('.pm-results button');
  assert.equal(away.length, 2);
  assert.equal(new URL(away[1]!.url).searchParams.get('q'), 'Sergels torg');
  await shot(page, '1440-en-search');
  await page.click('.pm-results button');
  await page.waitForSelector('.pm-house');
  assert.equal(away.length, 2, 'the map and the outlines wait for their own yes');
  down.tiles = down.overpass = true;
  await page.click('[data-pm=agree]');
  await page.waitForFunction(() => /service did not answer/.test(document.querySelector('.pm-side')!.textContent!) || /could not be fetched/.test(document.querySelector('[data-pm=status]')!.textContent!));
  await page.waitForSelector('[data-pm=here]:not([hidden])');
  await shot(page, '1440-en-refused');
  down.tiles = down.overpass = false;
  await page.click('[data-pm=here]');
  await waitBuildings(page, 4);
  await page.selectOption('[data-pm=ground]', 'none');
  await page.waitForFunction(() => !document.querySelector('.pm-tiles img'));
  await shot(page, '1440-en-outlines-only');
  const own = await at(page, '.pm-building', 0);
  await page.mouse.click(own.x, own.y);
  await page.waitForSelector('.pm-verdict.good');
  await page.click('[data-pm=use]');
  await page.waitForSelector('.place-dialog', { state: 'detached' });
  assert.ok(from(await geo(page)) < 0.3);
  assert.ok(!page.url().includes('59.3'), 'no coordinate in the page address');
  await context.close();

  fresh();
  const sv = await open('placed', { language: 'sv' });
  await openDialog(sv.page);
  await sv.page.click('[data-pm=agree]');
  await waitBuildings(sv.page, 4);
  const b = await at(sv.page, '.pm-building', 0);
  await sv.page.mouse.click(b.x, b.y);
  await sv.page.waitForSelector('.pm-verdict.good');
  assert.match(await said(sv.page), /Stämmer inom/);
  await shot(sv.page, '1440-sv-fitted');
  await sv.context.close();
}

if (parts.includes(4)) {
  // ---- a phone: the whole screen, a tap, two fingers -------------------------------------------------------------
  for (const language of [undefined, 'sv'] as const) {
    fresh();
    const { page, context } = await open(language ? 'new' : 'placed', { width: 390, height: 780, touch: true, language });
    await page.evaluate(() => { const tab = document.querySelector<HTMLButtonElement>('#panel-tabs [data-tab=house]')!; tab.click(); });
    await page.evaluate(() => {
      const fold = document.querySelector<HTMLDetailsElement>('[data-house-more=place]')!;
      if (!fold.open) fold.querySelector('summary')!.click();
      document.querySelector<HTMLButtonElement>('[data-place=map]')!.click();
    });
    await page.waitForSelector('.pm-map[data-ready]');
    const dialog = (await page.locator('.place-dialog').boundingBox())!;
    assert.deepEqual([dialog.x, dialog.width], [0, 390]);
    assert.ok(await page.evaluate(() => document.querySelector('.place-dialog')!.scrollWidth <= 390));
    const use = (await page.locator('[data-pm=use]').boundingBox())!;
    assert.ok(use.y + use.height <= 780, 'Use this position stays on screen');
    if (language) {
      await shot(page, '390-sv-no-position');
      await page.locator('[data-pm=address]').fill('Sergels torg');
      await page.locator('[data-pm=search]').tap();
      await page.locator('.pm-results button').first().tap();
    }
    await shot(page, `390-${language ?? 'en'}-consent`);
    await page.locator('[data-pm=agree]').tap();
    await waitBuildings(page, 4);
    const cdp = await context.newCDPSession(page);
    const map = await at(page, '.pm-map');
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: { x: number; y: number; id: number }[]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    const w0 = (await at(page, '.pm-house')).w, g0 = await page.inputValue('[data-pm=north]');
    // two fingers apart zoom in, and nothing of the house moves on the ground
    const two = (d: number) => [{ x: map.x - d, y: map.y, id: 1 }, { x: map.x + d, y: map.y, id: 2 }];
    await touch('touchStart', two(40).slice(0, 1));
    await touch('touchStart', two(40));
    await touch('touchMove', two(60));
    await touch('touchMove', two(80));
    await touch('touchEnd', []);
    await page.waitForFunction((w) => document.querySelector('.pm-house')!.getBoundingClientRect().width > w * 1.5, w0);
    assert.equal(await page.inputValue('[data-pm=north]'), g0);
    assert.ok(await page.isDisabled('[data-pm=undo]') || language, 'a pinch is not a move of the house');
    await page.locator('[data-pm=centre]').tap();
    const own = await at(page, '.pm-building', 0);
    await page.touchscreen.tap(own.x, own.y);
    await page.waitForSelector('.pm-verdict.good');
    await shot(page, `390-${language ?? 'en'}-fitted`);
    const s = await at(page, '.pm-house');
    await touch('touchStart', [{ x: s.x, y: s.y, id: 1 }]);
    await touch('touchMove', [{ x: s.x + 30, y: s.y + 20, id: 1 }]);
    await touch('touchEnd', []);
    await page.waitForFunction((x) => { const r = document.querySelector('.pm-house')!.getBoundingClientRect(); return r.x + r.width / 2 > x + 20; }, s.x);
    await page.locator('[data-pm=cancel]').tap();
    await page.waitForSelector('.place-dialog', { state: 'detached' });
    await context.close();
  }
}

if (parts.includes(5)) {
  // ---- the neighbouring houses fetched from House ▸ Place on map (#794) ------------------------------------------
  const rows = async (page: Page) => {
    await page.click('#panel-tabs [data-tab=house]');
    const fold = page.locator('[data-house-more=place]');
    await fold.waitFor();
    if (await fold.getAttribute('open') === null) await fold.locator(':scope > summary').click();
    await page.locator('[data-neighbours=fetch]').scrollIntoViewIfNeeded();
  };
  const context_ = (page: Page) => page.evaluate(() => (window as any).studio.ed.raw.site.context ?? null);
  const kept = (page: Page) => page.evaluate(async () => {
    const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('house');
    try { return await (await (await d.getFileHandle('house.context.geojson')).getFile()).text(); } catch { return null; }
  });
  const write = (page: Page, text: string) => page.evaluate(async (text) => {
    const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('house');
    const w = await (await d.getFileHandle('house.context.geojson', { create: true })).createWritable();
    await w.write(text); await w.close();
  }, text);
  const status = (page: Page) => page.locator('[data-neighbours-status]').innerText();
  const counted = (page: Page, re: RegExp) => page.waitForFunction((s) => new RegExp(s).test(document.querySelector('[data-neighbours-count]')?.textContent ?? ''), re.source);
  const dialog = 'dialog[data-ask-dialog]';
  const overpassAsked = (away: Away[]) => away.filter((a) => a.url.includes('overpass-api.de'));
  const ask = async (page: Page) => { await page.click('[data-neighbours=fetch]'); await page.waitForSelector(dialog); return page.locator(dialog).innerText(); };
  const answer = async (page: Page, yes: boolean) => { await page.click(`${dialog} [data-ask=${yes ? 'ok' : 'cancel'}]`); await page.waitForSelector(dialog, { state: 'detached' }); };
  const failsWith = async (page: Page, re: RegExp) => {
    await ask(page);
    await answer(page, true);
    await page.waitForFunction((s) => new RegExp(s).test(document.querySelector('[data-neighbours-status]')!.textContent!), re.source);
  };

  // no place on the map: grey, with the reason
  fresh();
  const bare = await open('new');
  await rows(bare.page);
  assert.ok(await bare.page.isDisabled('[data-neighbours=fetch]'));
  assert.match(await bare.page.locator('[data-neighbour-rows]').innerText(), /Place the house on the map first/);
  await bare.context.close();

  // an example has no folder: said so, nothing asked or sent; what it has can be counted and removed
  const example = await open('placed');
  await rows(example.page);
  await counted(example.page, /^2 neighbouring buildings, from OpenStreetMap\./);
  await example.page.click('[data-neighbours=fetch]');
  assert.match(await status(example.page), /no folder to save/);
  assert.equal(await example.page.locator(dialog).count(), 0);
  assert.equal(example.away.length, 0);
  await example.page.click('[data-neighbours=remove]');
  await example.page.waitForFunction(() => !(window as any).studio.ed.raw.site.context);
  await example.page.evaluate(() => (window as any).studio.ed.undo());
  await example.page.waitForFunction(() => (window as any).studio.ed.raw.site.context === 'house.context.geojson');
  await example.context.close();

  // a house in a folder: asked first, then saved, shown, and one undo step
  const { page, context, away, down } = await open('folder');
  await rows(page);
  assert.equal(await context_(page), null);
  const words = await ask(page);
  assert.match(words, /overpass-api\.de \(OpenStreetMap\).*latitude and longitude.*radius of 150 m.*IP address.*house\.context\.geojson/s);
  assert.doesNotMatch(words, /59\.3|18\.0/);
  await shot(page, '1440-en-neighbours-ask');
  await answer(page, false);
  assert.equal(away.length, 0, 'nothing is sent before a yes, or after a no');
  assert.equal(await kept(page), null);

  for (const [how, re] of [[true, /refused the request \(429\).*Nothing was changed/], ['offline', /Check that you are online.*Nothing was changed/], ['empty', /no neighbouring buildings within 150 m.*Nothing was changed/]] as const) {
    down.overpass = how;
    await failsWith(page, re);
    assert.equal(await context_(page), null, `${how}`);
    assert.equal(await kept(page), null, `${how}`);
  }
  down.overpass = false;
  await shot(page, '1440-en-neighbours-none');
  const before = overpassAsked(away).length;
  await ask(page);
  await answer(page, true);
  await page.waitForFunction(() => (window as any).studio.ed.raw.site.context === 'house.context.geojson');
  assert.equal(overpassAsked(away).length, before + 1);
  assert.match(overpassAsked(away).at(-1)!.body, /around:150,/);
  await counted(page, /^2 neighbouring buildings, from OpenStreetMap\./);
  assert.match(await page.locator('#toast').innerText(), /2 neighbouring buildings found and saved with the house/);
  const file = JSON.parse((await kept(page))!);
  assert.equal(file.features.length, 4);
  assert.match(file.attribution, /OpenStreetMap/);
  assert.ok(await page.isChecked('#around-menu [data-around=neighbours]'));
  await shot(page, '1440-en-neighbours-saved');
  // drawn on the plan of the whole plot: the two that are not on the plot, so the house is not there twice
  const drawn = (page: Page, n: number) => page.waitForFunction((n) => (document.querySelector('.plan-neighbours')?.getAttribute('d')?.match(/M/g)?.length ?? 0) === n, n);
  await page.click('#floors button[data-site]');
  await page.click('#views [data-view=plan]');
  await drawn(page, 2);
  await shot(page, '1440-en-neighbours-plan');
  await page.click('#floors button:not([data-site])');
  await rows(page);
  await page.evaluate(() => (window as any).studio.ed.undo());
  await page.waitForFunction(() => !(window as any).studio.ed.raw.site.context);
  await page.evaluate(() => (window as any).studio.ed.redo());
  await page.waitForFunction(() => !!(window as any).studio.ed.raw.site.context);

  // fetched again: it says what stays, and more for a file that does not tell what was changed in it (#894)
  const { fetched: _marks, radius: _radius, ...unmarked } = file;
  const mine = JSON.stringify(unmarked, null, 2);
  await write(page, mine);
  assert.match(await ask(page), /put into house\.context\.geojson.*changed in it by hand: all of it is kept/s);
  await answer(page, false);
  assert.equal(await kept(page), mine);
  await write(page, JSON.stringify({ ...unmarked, source: 'Lantmäteriet, Byggnad Direkt' }) + '\n');
  assert.match(await ask(page), /from Lantmäteriet/);
  await answer(page, false);
  await write(page, JSON.stringify(file) + '\n');
  const plain = await ask(page);
  assert.match(plain, /put into house\.context\.geojson.*taken out in that file stay as they are/s);
  assert.doesNotMatch(plain, /by hand|Lantmäteriet/);
  down.overpass = 'empty';                                      // and really asked again, not from what the page kept
  await answer(page, true);
  await page.waitForFunction(() => /no neighbouring buildings/.test(document.querySelector('[data-neighbours-status]')!.textContent!));
  assert.equal(await kept(page), JSON.stringify(file) + '\n');
  // another answer under the same name is what is shown
  down.overpass = 'one';
  await ask(page);
  await answer(page, true);
  await counted(page, /^1 neighbouring building, from/);
  await page.click('#floors button[data-site]');
  await drawn(page, 1);
  await page.click('#floors button:not([data-site])');
  await rows(page);
  down.overpass = false;

  // a larger distance round the house (#894): said that nothing is saved out there, asked for only after a yes, and a
  // building taken out of the file does not come back
  await write(page, JSON.stringify({ ...file, features: file.features.filter((f: any) => f.properties.osm_id !== 2) }) + '\n');
  const sent = overpassAsked(away).length;
  await page.click('#floors button[data-site]');      // on a floor's plan the choice is grey: nothing round the house is drawn
  await page.click('#show-button');
  await page.selectOption('#around-menu [data-around=distance]', '300');
  await page.waitForFunction(() => /saved only 150 m/.test(document.querySelector('[data-around=distance-note]:not([hidden])')?.textContent ?? ''));
  await page.click('[data-around=fetch-further]');
  await page.waitForSelector(dialog);
  assert.match(await page.locator(dialog).innerText(), /radius of 300 m/);
  assert.equal(overpassAsked(away).length, sent, 'nothing is sent before a yes');
  await answer(page, true);
  await page.waitForFunction(() => document.querySelector<HTMLElement>('[data-around=distance-note]')!.hidden);
  assert.match(overpassAsked(away).at(-1)!.body, /around:300,/);
  const wider = JSON.parse((await kept(page))!);
  assert.deepEqual([wider.radius, wider.features.map((f: any) => f.properties.osm_id).sort()], [300, [1, 3, 4]]);
  await page.selectOption('#around-menu [data-around=distance]', '');
  await page.click('#show-button');
  await page.click('#floors button:not([data-site])');
  await page.click('#panel-tabs [data-tab=house]');
  await rows(page);

  // Remove keeps the file; Show ▸ Neighbouring buildings then leads back to the button
  await page.click('[data-neighbours=remove]');
  await page.waitForFunction(() => !(window as any).studio.ed.raw.site.context);
  assert.ok(await kept(page));
  await page.click('#show-button');
  await page.click('[data-show=neighbours] [data-around=fetch]');
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-neighbours') === 'fetch');
  await context.close();

  // Place on the map…: the outlines it fetched can be kept, in the same one undo step
  const dlg = await open('folder');
  await openDialog(dlg.page);
  await dlg.page.click('[data-pm=agree]');
  await waitBuildings(dlg.page, 4);
  await dlg.page.waitForSelector('[data-pm=keep-row]:not([hidden])');
  assert.ok(await dlg.page.isChecked('[data-pm=keep]'));
  await shot(dlg.page, '1440-en-neighbours-keep');
  const placed = await geo(dlg.page), asked = overpassAsked(dlg.away).length;
  await dlg.page.click('[data-pm=use]');
  await dlg.page.waitForSelector('.place-dialog', { state: 'detached' });
  await dlg.page.waitForFunction(() => (window as any).studio.ed.raw.site.context === 'house.context.geojson');
  assert.equal(overpassAsked(dlg.away).length, asked, 'kept from what was fetched');
  assert.deepEqual(await geo(dlg.page), placed, 'the place was not moved, so it is not written');
  assert.equal(JSON.parse((await kept(dlg.page))!).features.length, 4);
  await dlg.page.evaluate(() => (window as any).studio.ed.undo());
  await dlg.page.waitForFunction(() => !(window as any).studio.ed.raw.site.context);
  await dlg.context.close();

  // a phone, in Swedish
  const phone = await open('folder', { width: 390, height: 780, touch: true, language: 'sv' });
  await phone.page.evaluate(() => {
    document.querySelector<HTMLButtonElement>('#panel-tabs [data-tab=house]')!.click();
    const fold = document.querySelector<HTMLDetailsElement>('[data-house-more=place]')!;
    if (!fold.open) fold.querySelector('summary')!.click();
    document.querySelector<HTMLButtonElement>('[data-neighbours=fetch]')!.click();
  });
  await phone.page.waitForSelector(dialog);
  assert.match(await phone.page.locator(dialog).innerText(), /Hämta grannhusen\?.*IP-adress/s);
  await shot(phone.page, '390-sv-neighbours-ask');
  await answer(phone.page, true);
  await phone.page.waitForFunction(() => !!(window as any).studio.ed.raw.site.context);
  await counted(phone.page, /grannbyggnader, från OpenStreetMap/);
  await phone.page.locator('[data-neighbours=remove]').scrollIntoViewIfNeeded();
  await shot(phone.page, '390-sv-neighbours-saved');
  await phone.context.close();
}

assert.deepEqual(errors, []);
await browser.close();
server.stop(true);
rmSync(temp, { recursive: true, force: true });
console.log(`map-place: passed (parts ${parts.join(', ')})`);
process.exit(0);
