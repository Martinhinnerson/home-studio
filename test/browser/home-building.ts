// #917, "Put the home in its building": bun test/browser/home-building.ts (SHOT_DIR=<dir> keeps screenshots; PART=1,2,3,4
// runs some of it). The building clicked on the map or drawn without one, the floor by click and by key, the home dragged,
// nudged and turned, one undo step, Cancel, its rows in House settings, Show ▸ Building round the home, the offer after a
// new apartment, a phone and Swedish. Tiles, buildings and addresses are answered here: nothing leaves the machine. The
// place is a public square; the flat and every building are made up.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BrowserContext, Page } from 'playwright-core';
import { chromium, deadline, serveEditor, stepTimeout } from './guard.ts';
import { modelToLatLon, type SiteGeo } from '../../src/core/geo.ts';
import type { P2 } from '../../src/core/spec.ts';
import { closeSettings, openSection } from './sections.ts';

deadline(300000);
stepTimeout(45000);
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const parts = (process.env.PART ?? '1,2,3,4').split(',').map(Number);
const temp = mkdtempSync(join(tmpdir(), 'home-building-'));

/** Where the flat really is; its plan's up faces 20 degrees. */
const TRUE: SiteGeo = { lat: 59.33258, lon: 18.0649, north: 20, anchor: [0, 0] };
const BLOCK: P2[] = [[-14, -0.15], [22, -0.15], [22, 20], [9, 20], [9, 12], [-14, 12]];
const box = (x0: number, y0: number, x1: number, y1: number): P2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const buildings = [{ id: 1, ring: BLOCK, tags: { building: 'apartments', 'building:levels': '6', 'roof:shape': 'gabled' } },
  { id: 2, ring: box(34, 0, 58, 12), tags: { building: 'yes' } }, { id: 3, ring: box(-40, 2, -34, 7), tags: { building: 'garage' } }];
const overpass = { elements: buildings.map((b) => ({ type: 'way', id: b.id, tags: b.tags, geometry: [...b.ring, b.ring[0]!].map((p) => { const [lat, lon] = modelToLatLon(TRUE, p); return { lat, lon }; }) })) };
const tile = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#ece8df"/><rect y="200" width="256" height="24" fill="#fff"/><rect x="30" width="16" height="256" fill="#fff"/></svg>`;

const FLAT = `# a made-up flat
house: Made-up flat
site:
  ground: false
GEO
floors:
  - id: flat
    name: Flat
    z: 0
    height: 2.6
    above: closed
    below: closed
    walls:
      - {from: [0, 0], to: [10, 0], thickness: 0.3, outer: true, openings: [{type: window, offset: 1.5, width: 1.4}, {type: window, offset: 6.5, width: 2}]}
      - {from: [10, 0], to: [10, 7], thickness: 0.3, outer: true}
      - {from: [10, 7], to: [0, 7], thickness: 0.3, outer: true, openings: [{type: door, id: front, name: Front door, offset: 3, width: 0.9}]}
      - {from: [0, 7], to: [0, 0], thickness: 0.3, outer: true}
      - {from: [5, 0], to: [5, 7], thickness: 0.12}
    rooms:
      - {key: living, name: Living room, rects: [[0.15, 0.15, 4.94, 6.85]]}
      - {key: bed, name: Bedroom, rects: [[5.06, 0.15, 9.85, 6.85]]}
    balconies:
      - {rect: [1, -1.75, 4, -0.15], against: n}
`;
const dirs = { placed: join(temp, 'placed'), new: join(temp, 'new') };
for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });
writeFileSync(join(dirs.placed, 'house.yaml'), FLAT.replace('GEO', `  geo: {lat: ${TRUE.lat}, lon: ${TRUE.lon}}`));       // north not set yet
writeFileSync(join(dirs.new, 'house.yaml'), FLAT.replace('GEO\n', ''));
const server = serveEditor(() => new Map(Object.entries(dirs)), 0, true, join(temp, 'tasks'));
const origin = new URL(server.url).origin;
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});

interface Open { page: Page; context: BrowserContext; away: string[] }
async function open(house: 'placed' | 'new', o: { width?: number; height?: number; language?: 'sv'; dark?: boolean; touch?: boolean; mute?: boolean } = {}): Promise<Open> {
  const context = await browser.newContext({ viewport: { width: o.width ?? 1440, height: o.height ?? 900 }, hasTouch: !!o.touch, isMobile: !!o.touch, colorScheme: o.dark ? 'dark' : 'light' });
  const away: string[] = [], headers = { 'access-control-allow-origin': '*' };
  await context.route((u) => !['blob:', 'data:'].includes(u.protocol) && u.origin !== origin, (route) => {
    const u = new URL(route.request().url());
    away.push(u.host);
    if (u.host === 'overpass-api.de') return o.mute ? route.fulfill({ status: 429, body: '', headers }) : route.fulfill({ body: JSON.stringify(overpass), contentType: 'application/json', headers });
    if (u.host === 'nominatim.openstreetmap.org') { const [lat, lon] = modelToLatLon(TRUE, [5, 4]); return route.fulfill({ body: JSON.stringify([{ display_name: 'Sergels torg, Stockholm', lat: String(lat), lon: String(lon) }]), contentType: 'application/json', headers }); }
    return route.fulfill({ body: tile, contentType: 'image/svg+xml', headers });
  });
  if (o.dark) await context.addInitScript(() => localStorage.setItem('home-studio:theme', 'dark'));
  if (o.language) await context.addInitScript(() => localStorage.setItem('home-studio:language', 'sv'));
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (/59\.33|18\.06/.test(m.text())) errors.push('a coordinate in the console: ' + m.text()); });
  await page.goto(`${server.url}?example=${house}&view=plan`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  return { page, context, away };
}
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
const text = (page: Page): Promise<string> => page.evaluate(() => (window as any).studio.ed.doc.toString());
const site = (page: Page) => page.evaluate(() => (window as any).studio.ed.raw.site);
const floors = (page: Page) => page.evaluate(() => JSON.stringify((window as any).studio.ed.raw.floors));
const begin = async (page: Page) => { await openSection(page, 'home-building'); await page.click('[data-building=choose]'); await page.waitForSelector('.home-building'); };
/** A point inside the i:th building on the map. */
const inside = (page: Page, i: number) => page.evaluate((i) => {
  const p = document.querySelectorAll<SVGPathElement>('.pm-building')[i]!, r = p.getBoundingClientRect(), m = p.getScreenCTM()!.inverse();
  for (const fx of [0.5, 0.35, 0.25, 0.65, 0.75]) for (const fy of [0.5, 0.65, 0.75, 0.35, 0.25]) {
    const x = r.x + r.width * fx, y = r.y + r.height * fy;
    if (p.isPointInFill(new DOMPoint(x, y).matrixTransform(m)) && !(document.elementFromPoint(x, y)?.closest('button'))) return { x, y };
  }
  throw new Error('no point inside');
}, i);
const middle = async (page: Page, s: string) => { const b = (await page.locator(s).first().boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
const drag = async (page: Page, dx: number, dy: number) => {
  const from = await middle(page, '.hb-plan .hb-home .pm-house');
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx / 2, from.y + dy / 2);
  await page.mouse.move(from.x + dx, from.y + dy);
};
const verdict = (page: Page) => page.locator('[data-hb=verdict]').innerText();
const wide = (page: Page) => page.evaluate(() => [...document.querySelectorAll('.home-building, .home-building .pm-side, .settings-page')].map((e) => e.scrollWidth - e.clientWidth));

try {
  if (parts.includes(1)) {
    const { page, context, away } = await open('placed');
    const first = await text(page), home = await floors(page);
    await begin(page);
    await page.waitForSelector('.pm-map[data-ready]');
    assert.equal(away.length, 0, 'nothing is asked of anybody before a yes');
    assert.equal(await page.locator('[data-hb=next]').isDisabled(), true);
    await shot(page, '1440-en-1-consent');
    await page.click('[data-pm=agree]');
    await page.waitForFunction(() => document.querySelectorAll('.pm-building').length === 3);
    let at = await inside(page, 0);
    await page.mouse.click(at.x, at.y);
    await page.waitForSelector('.pm-building.chosen');
    assert.match(await page.locator('[data-hb=said]').innerText(), /This building is 36\.\d m × \d+\.\d m\. Floors, says the map: 6\./);
    await shot(page, '1440-en-1-chosen');
    await page.click('[data-hb=next]');
    // the floor: a click, then the arrow keys
    assert.equal(await page.locator('.hb-storey').count(), 6);
    assert.equal(await page.locator('[data-hb=floors-from]').innerText(), 'From OpenStreetMap.');
    await page.click('[data-storey="4"]');
    assert.equal(await page.locator('[data-hb=floor-words]').innerText(), 'Floor 5 of 6 (4 floors up)');
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.locator('[data-hb=floor-words]').innerText(), 'Floor 4 of 6 (3 floors up)');
    assert.deepEqual(await page.locator('.hb-storey.home').evaluateAll((l) => l.map((e) => (e as HTMLElement).dataset.storey)), ['3']);
    assert.match((await page.locator('.hb-look [data-place-link=street-view]').getAttribute('href'))!, /^https:\/\/www\.google\.com\/maps\/@\?api=1&map_action=pano/);
    await page.click('[data-hb=more]');
    assert.equal(await page.locator('.hb-storey').count(), 7);
    await page.click('[data-hb=fewer]');
    await shot(page, '1440-en-2-floor');
    await page.click('[data-hb=next]');
    // the place: against the walls by itself; dragged out, back with Escape, nudged, turned
    await page.waitForSelector('.hb-plan[data-ready]');
    assert.match(await verdict(page), /inside the building, against its outer walls/);
    assert.equal(await page.locator('[data-hb=inward]').count(), 0, 'the first place has its windows looking out');
    await shot(page, '1440-en-3-place');
    await drag(page, 0, 260);
    assert.match(await verdict(page), /sticks out|outside/);
    await shot(page, '1440-en-3-out');
    await page.keyboard.press('Escape');
    await page.mouse.up();
    assert.equal(await page.locator('.home-building').count(), 1, 'Escape gives up the drag, not the dialog');
    assert.match(await verdict(page), /inside the building, against/);
    await page.keyboard.press('ArrowUp');
    assert.match(await verdict(page), /against|away/);
    const nudged = await middle(page, '.hb-home .pm-house');
    await page.keyboard.press('Shift+ArrowUp');
    assert.ok((await middle(page, '.hb-home .pm-house')).y < nudged.y - 3, 'a metre up');
    assert.equal(await page.locator('[data-hb=inward]').count(), 1, 'its windows look into the building now');
    await page.click('[data-hb=left]');
    await page.click('[data-hb=undo]');
    await page.click('[data-hb=undo]');
    assert.ok(Math.abs((await middle(page, '.hb-home .pm-house')).y - nudged.y) < 1.5);
    await page.click('[data-hb=snap]');
    assert.match(await verdict(page), /against its outer walls/);
    assert.equal(await text(page), first, 'nothing is written before Use this');
    // Cancel, then the same again and Use this: one undo step
    await page.click('[data-hb=cancel]');
    await page.locator('.home-building').waitFor({ state: 'detached' });
    assert.equal(await text(page), first);
    await page.click('[data-building=choose]');
    await page.waitForFunction(() => document.querySelectorAll('.pm-building').length === 3);
    // by keyboard alone: the arrows go through the buildings, Enter goes on
    await page.locator('.home-building .pm-map').focus();
    await page.keyboard.press('ArrowRight');
    await page.waitForSelector('.pm-building.chosen');
    at = await inside(page, 0);
    await page.mouse.click(at.x, at.y);
    await page.keyboard.press('Enter');
    await page.waitForSelector('.home-building[data-step=floor]');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    await page.click('[data-hb=next]');
    await page.click('[data-hb=use]');
    await page.locator('.home-building').waitFor({ state: 'detached' });
    const s = await site(page);
    assert.equal(s.within.floors, 6);
    assert.equal(s.within.on_floor, 3);
    assert.deepEqual(s.within.roof, { type: 'gable', height: 3 });
    assert.ok(!s.within.guessed?.includes('floors'));
    assert.equal(s.within.outline.length, 6);
    assert.ok(typeof s.geo.north_deg === 'number', 'the building says which way north is');
    const [lat, lon] = modelToLatLon({ lat: s.geo.lat, lon: s.geo.lon, north: s.geo.north_deg, anchor: s.geo.anchor ?? [0, 0] }, s.within.outline[0]), [lat0, lon0] = modelToLatLon(TRUE, BLOCK[0]!);
    assert.ok(Math.abs(lat - lat0) < 3e-6 && Math.abs(lon - lon0) < 6e-6, 'the building stands where the map has it');
    assert.equal(await floors(page), home, 'the home is as it was');
    assert.match(await page.locator('[data-hb=summary]').innerText(), /^Floor 4 of 6 \(3 floors up\) · 36/);
    await shot(page, '1440-en-4-settings');
    const written = await text(page);
    await page.keyboard.press('ControlOrMeta+z');
    assert.equal(await text(page), first, 'one undo step');
    await page.keyboard.press('ControlOrMeta+Shift+z');
    assert.equal(await text(page), written);

    // ---- moved again: the outline and the point of the map, not the home ------------------------------------------
    await page.click('[data-building=place]');
    await page.waitForSelector('.home-building[data-step=place] .hb-plan[data-ready]');
    await drag(page, -60, 0);
    await page.mouse.up();
    await page.click('[data-hb=use]');
    await page.locator('.home-building').waitFor({ state: 'detached' });
    const moved = await site(page);
    assert.notDeepEqual(moved.within.outline, s.within.outline);
    assert.deepEqual([moved.geo.lat, moved.geo.lon, moved.within.floors, moved.within.on_floor], [s.geo.lat, s.geo.lon, 6, 3]);
    assert.equal(await floors(page), home);
    await page.keyboard.press('ControlOrMeta+z');
    assert.equal(await text(page), written);

    // ---- its rows: a guess marked until it is set or said to be right; each change one step --------------------------
    assert.equal(await page.locator('[data-guess=floor_height]').count(), 1);
    await page.fill('#wb-floor-height', '3.1');
    await page.keyboard.press('Tab');
    await page.waitForFunction(() => (window as any).studio.ed.raw.site.within.floor_height === 3.1);
    assert.equal(await page.locator('[data-guess=floor_height]').count(), 0);
    await page.keyboard.press('ControlOrMeta+z');
    assert.equal(await text(page), written);
    await page.click('[data-building=right-floor_height]');
    assert.equal(await page.locator('[data-guess=floor_height]').count(), 0);
    assert.equal((await site(page)).within.floor_height, s.within.floor_height);
    await page.keyboard.press('ControlOrMeta+z');
    await page.fill('#wb-floors', '3');
    await page.keyboard.press('Enter');
    assert.match(await page.locator('.home-building-rows .ctl-error').filter({ hasText: /./ }).innerText(), /Your home is on floor 4\. Change that first\./);
    await page.fill('#wb-floors', '6');
    await page.keyboard.press('Enter');
    await page.selectOption('#wb-on-floor', '0');
    await page.waitForFunction(() => (window as any).studio.ed.raw.site.within.on_floor === 0);
    await page.keyboard.press('ControlOrMeta+z');
    await page.selectOption('#wb-roof', 'flat');
    await page.locator('#wb-roof-height').waitFor({ state: 'detached' });
    await page.keyboard.press('ControlOrMeta+z');
    await page.locator('[data-building-sides] > summary').click();
    await page.locator('#wb-side-0').uncheck();
    await page.waitForFunction(() => (window as any).studio.ed.raw.site.within.windows?.sides?.[0] === false);
    assert.equal(await page.locator('[data-building-sides]').evaluate((d) => (d as HTMLDetailsElement).open), true);
    await page.keyboard.press('ControlOrMeta+z');
    await page.locator('#wb-windows').uncheck();
    await page.locator('#wb-window-width').waitFor({ state: 'detached' });
    await page.keyboard.press('ControlOrMeta+z');
    assert.equal(await text(page), written, 'each change was one step');
    await openSection(page, 'plot-ground');
    assert.equal(await page.locator('#hs-site-grade').isDisabled(), true, 'the ground follows from the floors');
    assert.equal(await page.locator('[data-grade-why]').count(), 1);
    await openSection(page, 'foundation');
    assert.equal(await page.locator('[data-foundation-none]').count(), 1, 'nor has it a foundation of its own');
    assert.equal(await page.locator('#fnd-type').count(), 0);
    await closeSettings(page);

    // ---- Show ▸ Building round the home ---------------------------------------------------------------------------
    await page.click('#show-button');
    const pick = page.locator('[data-around=building]');
    assert.equal(await pick.isVisible(), true);
    assert.deepEqual(await pick.locator('option').allTextContents(), ['Whole', 'See-through', 'Cut above the home', 'Off']);
    await pick.selectOption('cut');
    assert.equal(await page.evaluate(() => localStorage.getItem('home-studio:building-round')), 'cut');
    await shot(page, '1440-en-5-show');
    await pick.selectOption('whole');
    await page.keyboard.press('Escape');
    // Search leads there
    await page.keyboard.press('ControlOrMeta+k');
    await page.fill('#find-input', 'apartment building');
    await page.waitForFunction(() => /The building your home is in/.test(document.querySelector('#find .cmd-row')?.textContent ?? ''));
    await page.keyboard.press('Enter');
    await page.locator('#house-settings [data-settings=home-building]').waitFor();
    // away with it: the row goes too
    await page.click('[data-building=remove]');
    assert.equal((await site(page)).within, undefined);
    await closeSettings(page);
    assert.equal(await pick.isVisible(), false);
    await context.close();
  }

  if (parts.includes(2)) {
    // ---- without a map: nothing is asked of anybody -------------------------------------------------------------------
    const { page, context, away } = await open('new');
    const first = await text(page);
    await page.click('#panel-tabs [data-tab=house]');
    await page.click('[data-next-step=building]');
    await page.waitForSelector('.home-building');
    assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.pm), 'address');
    await page.click('[data-hb=no-map]');
    await page.fill('#hb-width', '40');
    await page.fill('#hb-depth', '5');
    assert.match(await page.locator('[data-hb=said]').innerText(), /Your home is larger than this\./);
    await page.fill('#hb-depth', '13');
    assert.equal(await page.locator('[data-hb=said]').innerText(), '');
    await shot(page, '1440-en-6-no-map');
    await page.click('[data-hb=next]');
    assert.match(await page.locator('[data-hb=floors-from]').innerText(), /^A guess/);
    await page.fill('#hb-dialog-floors', '8');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('.hb-storey').count(), 8);
    assert.equal(await page.locator('[data-hb=floors-from]').innerText(), '');
    await page.click('[data-storey="7"]');
    await page.click('[data-hb=next]');
    assert.match(await verdict(page), /against its outer walls/);
    await page.click('[data-hb=use]');
    await page.locator('.home-building').waitFor({ state: 'detached' });
    const s = await site(page), xs = s.within.outline.map((p: P2) => p[0]);
    assert.deepEqual([s.within.floors, s.within.on_floor, s.geo, Math.max(...xs) - Math.min(...xs)], [8, 7, undefined, 40]);
    assert.ok(!s.within.guessed.includes('floors'));
    assert.deepEqual(away, [], 'nothing left the machine');
    await page.keyboard.press('ControlOrMeta+z');
    assert.equal(await text(page), first);
    // the address search, and a service that does not answer
    await context.close();
    const mute = await open('new', { mute: true });
    await begin(mute.page);
    await mute.page.fill('[data-pm=address]', 'Sergels torg');
    await mute.page.keyboard.press('Enter');
    await mute.page.click('.pm-results button');
    await mute.page.click('[data-pm=agree]');
    await mute.page.waitForFunction(() => /You can draw a rectangle instead/.test(document.querySelector('[data-pm=status]')!.textContent!));
    assert.equal(await mute.page.locator('[data-hb=next]').isDisabled(), true);
    await mute.context.close();
  }

  if (parts.includes(3)) for (const sv of [true, false]) {
    // ---- a phone, in Swedish and dark, in English and light: every step fits and works by touch -------------------------------------------------
    const { page, context } = await open('placed', { width: 390, height: 844, touch: true, ...(sv ? { language: 'sv' as const, dark: true } : {}) }), look = sv ? 'sv' : 'en';
    await page.waitForFunction((l) => document.documentElement.lang === l, look);
    await openSection(page, 'home-building');
    await shot(page, `390-${look}-0-settings`);
    await page.tap('[data-building=choose]');
    await page.waitForSelector('.pm-map[data-ready]');
    await page.tap('[data-pm=agree]');
    await page.waitForFunction(() => document.querySelectorAll('.pm-building').length === 3);
    const at = await inside(page, 0);
    await page.touchscreen.tap(at.x, at.y);
    await page.waitForSelector('.pm-building.chosen');
    assert.match(await page.locator('[data-hb=said]').innerText(), sv ? /Våningar enligt kartan: 6\./ : /Floors, says the map: 6\./);
    assert.ok((await wide(page)).every((n) => n <= 0), 'nothing is too wide');
    await shot(page, `390-${look}-1-chosen`);
    await page.tap('[data-hb=next]');
    await page.tap('[data-storey="2"]');
    assert.equal(await page.locator('[data-hb=floor-words]').innerText(), sv ? 'Våning 3 av 6 (2 trappor upp)' : 'Floor 3 of 6 (2 floors up)');
    assert.ok((await wide(page)).every((n) => n <= 0));
    await shot(page, `390-${look}-2-floor`);
    await page.tap('[data-hb=next]');
    await page.waitForSelector('.hb-plan[data-ready]');
    assert.match(await verdict(page), sv ? /Hemmet ligger inne i huset/ : /The home is inside the building/);
    assert.ok((await wide(page)).every((n) => n <= 0));
    for (const b of await page.locator('.home-building button:visible').all()) assert.ok((await b.boundingBox())!.height >= 38, await b.innerText());
    await shot(page, `390-${look}-3-place`);
    await page.tap('[data-hb=right]');
    await page.tap('[data-hb=use]');
    await page.locator('.home-building').waitFor({ state: 'detached' });
    await page.waitForSelector('[data-hb=summary]');
    assert.ok((await wide(page)).every((n) => n <= 0));
    await shot(page, `390-${look}-4-settings`);
    await closeSettings(page);
    await page.tap('#show-button');
    await page.locator('[data-around=building]').scrollIntoViewIfNeeded();
    await shot(page, `390-${look}-5-show`);
    await context.close();
  }

  if (parts.includes(4)) {
    // ---- a new apartment: the offer in a line, and an alternative on show makes the rows grey ---------------------------
    const { page, context } = await open('new', { language: 'sv', dark: true });
    await page.evaluate(() => document.querySelector<HTMLButtonElement>('#new-house')!.click());
    await page.waitForSelector('.new-house-dialog');
    await page.check('.new-house-dialog [value=apartment]');
    await page.click('.new-house-dialog [type=submit]');
    await page.waitForFunction(() => /Ditt hem kan stå i flerfamiljshuset/.test(document.querySelector('#toast')?.textContent ?? ''));
    await shot(page, '1440-sv-dark-offer');
    await page.waitForFunction(() => (window as any).studio.ed.ready);
    await page.click('#toast button');
    await page.waitForSelector('.home-building');
    await page.click('[data-hb=no-map]');
    await page.click('[data-hb=next]');
    await shot(page, '1440-sv-dark-floor');
    await page.click('[data-hb=next]');
    await page.waitForSelector('.hb-plan[data-ready]');
    await shot(page, '1440-sv-dark-place');
    await page.click('[data-hb=use]');
    await page.locator('.home-building').waitFor({ state: 'detached' });
    assert.ok((await site(page)).within);
    await page.click('#toast button');
    await page.waitForFunction(() => (window as any).studio.vp.site);
    await page.evaluate(() => document.querySelector<HTMLButtonElement>('#views [data-view=floor]')!.click());
    await page.waitForFunction(() => (window as any).studio.ed.ready);
    await page.waitForTimeout(1500);
    await shot(page, '1440-sv-dark-result');
    // Show changes the picture itself; Live has the same choice in Surroundings
    await page.click('#show-button');
    const seen = new Set<string>([(await page.locator('#viewport canvas').first().screenshot()).toString('base64')]);
    for (const mode of ['through', 'cut', 'off']) {
      await page.selectOption('[data-around=building]', mode);
      await page.waitForTimeout(700);
      seen.add((await page.locator('#viewport canvas').first().screenshot()).toString('base64'));
      await shot(page, `1440-sv-dark-${mode}`);
    }
    assert.equal(seen.size, 4, 'whole, see-through, cut and off each look their own');
    await page.selectOption('[data-around=building]', 'whole');
    await page.keyboard.press('Escape');
    // looked at, not edited: the rows are grey, with why above them
    await openSection(page, 'home-building');
    await page.evaluate(() => { const { ed } = (window as any).studio; return ed.showAlternative('Annat', ed.doc.toString()); });
    await page.waitForSelector('.settings-why');
    assert.equal(await page.locator('[data-home-building] :is(button, input, select):enabled').count(), 0);
    await context.close();
  }
  assert.deepEqual(errors, []);
  console.log('ok home-building');
} finally {
  await browser.close();
  server.stop(true);
  rmSync(temp, { recursive: true, force: true });
}
