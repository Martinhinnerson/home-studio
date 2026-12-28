// "Line up with the map" (#763): bun run test:align-map (installed Chrome or CHROME_PATH; SHOT_DIR=<dir> keeps
// screenshots, PART=1..4 one part). The mode in 3D and in the site plan: the map slides and turns under the hand without
// the house being built again, by drag, handle, keys, buttons and fields; it catches on a street, and Fit to the road
// is offered, never taken; Done is one edit of site.geo and one undo, Cancel and every other way out change nothing;
// Show is as it was. A surveyed plot, a house without a place, a phone, dark and Swedish.
// The tiles and OpenStreetMap's answers are made here: nothing leaves the machine. The place is a public square.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BrowserContext, Page } from 'playwright-core';
import { chromium, deadline, serveEditor, stepTimeout } from './guard.ts';
import { answerAsks } from './ask.ts';
import { openShow } from './show-open.ts';
import { latLonToTile, modelToLatLon, tileToLatLon, type SiteGeo } from '../../src/core/geo.ts';
import type { P2 } from '../../src/core/spec.ts';

deadline(420000);
stepTimeout(60000);
const shots = process.env.SHOT_DIR, part = process.env.PART;
if (shots) mkdirSync(shots, { recursive: true });
const temp = mkdtempSync(join(tmpdir(), 'align-map-'));
process.env.HOME_STUDIO_CONFIG = join(temp, 'config');

// ---- a made-up plot with a road, and a map on which it lies 3.4 m and 4 degrees off its street -------------------------
const TRUE: SiteGeo = { lat: 59.32507, lon: 18.07078, north: 16, anchor: [4, 3] };      // where the plot belongs on the map
const at = (p: P2, g = TRUE) => modelToLatLon(g, p);
const r7 = (v: number) => Math.round(v * 1e7) / 1e7;
const [lat, lon] = at([2, 6.4]).map(r7) as P2;
const wall = (a: string, b: string) => `{from: [${a}], to: [${b}], outer: true}`;
const HOUSE = (site: string) => `house: Square House # ours
site: # the plot
${site}
floors:
  - id: g
    name: Ground
    z: 0
    walls: [${wall('0, 0', '9, 0')}, ${wall('9, 0', '9, 6')}, ${wall('9, 6', '0, 6')}, ${wall('0, 6', '0, 0')}]
    rooms: [{key: living, name: Living, rects: [[0, 0, 9, 6]], floor: wood_floor}]
`;
const PLOT = `  plot: [-12, -12, 20, 24] # paced out
  ground: grass
  context: n.geojson
  features:
    - {type: road, name: Our road, points: [[-12, 21], [20, 21]], width: 5}
    - {type: path, points: [[4, 6], [4, 18]], width: 1.4}`;
const GEO = `  geo: {lat: ${lat}, lon: ${lon}, north_deg: 12, anchor: [4, 3]} # by eye`;
const ring = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]].map((p) => { const [la, lo] = at(p as P2); return [r7(lo), r7(la)]; });
const blocks = [[-30, -4, -20, 6], [28, -2, 38, 5], [-6, 32, 6, 41], [16, 33, 26, 42]];
const context = JSON.stringify({ type: 'FeatureCollection', features: blocks.map((b, i) => ({ type: 'Feature', properties: { osm_id: 100 + i, height: 6 }, geometry: { type: 'Polygon', coordinates: [ring(...b as [number, number, number, number])] } })) });
const street = [-150, -80, -30, 10, 60, 150].map((x) => at([x, 21]));
const overpass = JSON.stringify({ elements: [
  { type: 'way', id: 1, tags: { highway: 'residential' }, geometry: street.slice(0, 4).map(([la, lo]) => ({ lat: la, lon: lo })) },
  { type: 'way', id: 2, tags: { highway: 'residential' }, geometry: street.slice(3).map(([la, lo]) => ({ lat: la, lon: lo })) },
  ...blocks.map((b, i) => ({ type: 'way', id: 100 + i, tags: { building: 'house' }, geometry: ring(...b as [number, number, number, number]).map(([lo, la]) => ({ lat: la, lon: lo })) })),
] });
/** A tile of the made-up map: the street and the buildings where they are, so that a picture shows what lines up. */
function tile(z: number, x: number, y: number): string {
  const px = (p: P2) => { const q = latLonToTile(...at(p), z); return `${((q.x - x) * 256).toFixed(1)} ${((q.y - y) * 256).toFixed(1)}`; };
  const [la] = tileToLatLon(x, y, z), wide = 6 / (40075016 * Math.cos(la * Math.PI / 180) / 2 ** z / 256);
  const line = `M${[-400, 400].map((v) => px([v, 21])).join('L')}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#ece8df"/><path d="${line}" stroke="#b9b4a6" stroke-width="${wide * 1.15}"/><path d="${line}" stroke="#fff" stroke-width="${wide}"/>${
    [...blocks, [0, 0, 9, 6]].map(([a, b, c, d]) => `<path d="M${([[a, b], [c, b], [c, d], [a, d]] as P2[]).map(px).join('L')}Z" fill="#d9d0c9" stroke="#b5a99f"/>`).join('')}</svg>`;
}
const folder = (name: string, site: string) => {
  const dir = join(temp, name);
  mkdirSync(dir);
  writeFileSync(join(dir, 'house.yaml'), HOUSE(site));
  writeFileSync(join(dir, 'n.geojson'), context);
  return dir;
};
const SURVEY = `  registration:
    units: m
    crs: EPSG:3006
    controls: [{local: [0, 0], survey: [674700, 6580266]}, {local: [10, 0], survey: [674710, 6580266]}, {local: [0, 10], survey: [674700, 6580276]}]`;
const houses = new Map([['plot', folder('plot', `${GEO}\n${PLOT}`)], ['nowhere', folder('nowhere', PLOT)], ['surveyed', folder('surveyed', `${GEO}\n${PLOT}\n${SURVEY}`)]]);
const server = serveEditor(() => houses);
const origin = new URL(server.url).origin;
const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });

/** The tiles as PNG, as the real ones are: drawn in a page of its own, each once. */
const painter = await browser.newPage(), tiles = new Map<string, Promise<Buffer>>();
const png = (z: number, x: number, y: number): Promise<Buffer> => {
  const key = `${z}/${x}/${y}`;
  if (!tiles.has(key)) tiles.set(key, painter.evaluate(async (svg) => {
    const img = new Image();
    img.src = 'data:image/svg+xml,' + encodeURIComponent(svg);
    await img.decode();
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    c.getContext('2d')!.drawImage(img, 0, 0);
    return c.toDataURL('image/png').split(',')[1]!;
  }, tile(z, x, y)).then((b) => Buffer.from(b, 'base64')));
  return tiles.get(key)!;
};

const errors: string[] = [];
const OSM = 'tile.openstreetmap.org', OVERPASS = 'overpass-api.de';
async function open(o: { house?: string; view?: string; width?: number; height?: number; dark?: boolean; sv?: boolean; agreed?: string[]; touch?: boolean } = {}): Promise<{ page: Page; context: BrowserContext; away: string[] }> {
  const c = await browser.newContext({ viewport: { width: o.width ?? 1280, height: o.height ?? 860 }, colorScheme: o.dark ? 'dark' : 'light', hasTouch: !!o.touch, isMobile: !!o.touch, reducedMotion: 'reduce' });
  const away: string[] = [];
  await c.route((u) => !['blob:', 'data:'].includes(u.protocol) && u.origin !== origin, async (route) => {
    const u = new URL(route.request().url());
    away.push(u.host);
    const headers = { 'access-control-allow-origin': '*' };
    if (u.host === OVERPASS) return route.fulfill({ body: overpass, contentType: 'application/json', headers });
    const [, z, x, y] = /\/(\d+)\/(\d+)\/(\d+)\.png/.exec(u.pathname)!.map(Number) as [number, number, number, number];
    return route.fulfill({ body: await png(z, x, y), contentType: 'image/png', headers }).catch(() => {});      // the page may be closed by now
  });
  const agreed = o.agreed ?? [OSM, OVERPASS];
  await c.addInitScript(([agreed, sv]) => { if (agreed) localStorage.setItem('home-studio:map-agreed', agreed as string); if (sv) localStorage.setItem('home-studio:language', 'sv'); }, [agreed.join('\n'), !!o.sv] as const);
  const page = await c.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !m.location().url.includes('/api/')) errors.push(m.text() + ' ' + m.location().url); });
  await page.goto(`${server.url}?example=${o.house ?? 'plot'}&view=${o.view ?? 'floor'}`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready && (window as any).studio.ed.lastBuild);
  return { page, context: c, away };
}
const shot = async (page: Page, name: string) => { if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: join(shots, name + '.png') }); } };
interface State { pose: { north: number; at: P2 }; offer: { off: number; turn: number } | null; snap: string | null; streets: number; held: { map: boolean; blocks: number; outlines: boolean } }
const state = (page: Page) => page.evaluate(() => (window as any).studio.lineUp.state as State | null);
const text = (page: Page) => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const undos = (page: Page) => page.evaluate(() => (window as any).studio.ed.history.changes.length as number);
const act = (page: Page, id: string) => page.locator(`.align-card [data-align=${id}]`);
const on = (page: Page) => page.evaluate(() => (window as any).studio.lineUp.on as boolean);
/** Started, with the streets come and the map drawn. */
async function start(page: Page, streets = true): Promise<void> {
  await page.evaluate(() => { void (window as any).studio.lineUp.start(); });
  await page.locator('.align-card').waitFor();
  await page.waitForFunction((streets) => { const s = (window as any).studio.lineUp.state; return s?.held.map && (!streets || s.streets > 0); }, streets);
}
const value = async (page: Page, id: string) => Number(await page.locator(`#align-${id}`).inputValue());
const box = async (page: Page, sel: string) => (await page.locator(sel).boundingBox())!;
/** The middle of a place of the plot on the screen, for the mouse. */
const spot = (page: Page, p: P2) => page.evaluate((p) => { const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [x, y] = vp.toScreen([p[0], p[1], 0]); return [r.left + x, r.top + y] as P2; }, p);
async function drag(page: Page, from: P2, by: P2, key?: string): Promise<void> {
  if (key) await page.keyboard.down(key);
  await page.mouse.move(...from);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(from[0] + by[0] * i / 8, from[1] + by[1] * i / 8);
  await page.mouse.up();
  if (key) await page.keyboard.up(key);
}
const close = (a: number, b: number, by: number, what: string) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a}, not ${b}`);
/** How far the drawn road is from the map's street (metres to the side, at its two ends) at a position. */
const offStreet = (g: any) => {
  const geo: SiteGeo = { lat: g.lat, lon: g.lon, north: g.north_deg, anchor: g.anchor };
  return ([[-14, 21], [22, 21]] as P2[]).map((p) => { const [la, lo] = modelToLatLon(geo, p), k = 111400, c = Math.cos(TRUE.lat * Math.PI / 180) * 111400, [a0, b0] = at([0, 21]), e = (lo - b0) * c, n = (la - a0) * k, r = TRUE.north * Math.PI / 180; return e * Math.sin(r) + n * Math.cos(r); });
};

try {
  if (!part || part === '1') {      // 3D: what it says, moving, turning, fields, the offer, Done and undo
    const { page, context } = await open();
    const before = await text(page), choices = () => page.evaluate(() => JSON.stringify(Object.entries(localStorage).filter(([k]) => !/camera|picture/.test(k)).sort())), show = await choices();
    assert.equal(await page.locator('.align-chip').isVisible(), false, 'no small button while the map is off');
    // from Show, beside the map
    await openShow(page);
    await page.click('#around-menu [data-around=line-up]');
    await page.waitForFunction(() => { const s = (window as any).studio.lineUp.state; return s?.held.map && s.streets > 0 && s.held.blocks > 0; });
    assert.equal(await page.locator('#show-list').isVisible(), false, 'the list gives way');
    assert.match(await page.locator('.al-what').innerText(), /where the house stands on the map\. Nothing on the plot moves/);
    for (const p of [[-12, -12], [20, 24], [2, 30]] as P2[]) { const [x, y] = await spot(page, p), v = await box(page, '#viewport'); assert.ok(x > v.x && x < v.x + v.width && y > v.y && y < v.y + v.height, `the plot and its street are in sight: ${p}`); }
    await page.waitForFunction(() => document.querySelector('.align-credit')?.textContent?.includes('OpenStreetMap'));
    await openShow(page);
    assert.equal(await page.locator('#around-menu [data-around=map]').isChecked(), true);
    assert.equal(await page.locator('#around-menu [data-around=map]').isDisabled(), true, 'Show says the map is on, and leaves it to the lining up');
    await page.click('#show-button');
    // offered, not taken
    let s = (await state(page))!;
    close(s.offer!.off, 3.4, 0.9, 'the road is so far off'); close(s.offer!.turn, 4, 0.2, 'and so askew');
    assert.deepEqual(s.pose.at, [0, 0]);
    assert.equal(await act(page, 'offer').isVisible(), true);
    await page.waitForFunction(() => !(window as any).studio.lineUp.state.held.loading);
    await shot(page, '3d-start');
    // the map under the hand: no build, no new model, and the ground's picture does move
    const builds = await page.evaluate(() => (window as any).studio.ed.lastBuild.revision), model = await page.evaluate(() => (window as any).studio.vp.modelVersion);
    const picture = () => page.evaluate(() => { let m: number[] = []; (window as any).studio.vp.root.traverse((o: any) => { if (o.name === 'Map') m = [...o.material.map.matrix.elements]; }); return m; });
    const was = await picture(), far = await spot(page, [-22, -8]);
    await drag(page, far, [40, 0], 'Alt');
    s = (await state(page))!;
    assert.ok(Math.hypot(...s.pose.at) > 0.8 && s.snap === null, 'moved, and Alt keeps it from catching');
    const right = await page.evaluate(() => (window as any).studio.vp.groundAxes().right as P2), w = 12 * Math.PI / 180;
    const wentRight = s.pose.at[0] * (right[0] * Math.cos(w) + right[1] * Math.sin(w)) + s.pose.at[1] * (-right[0] * Math.sin(w) + right[1] * Math.cos(w));
    assert.ok(wentRight < -0.8, 'the map went right, so the plot went left over it');
    assert.notDeepEqual(await picture(), was, 'the picture on the ground slid');
    // the plot under the hand: it goes along, and the map stays where it is on the screen
    const eye = () => page.evaluate(() => (window as any).studio.vp.camera.position.toArray() as number[]), eyeWas = await eye(), then = s.pose.at;
    await drag(page, await spot(page, [14, -6]), [30, 0], 'Alt');
    s = (await state(page))!;
    assert.ok(Math.hypot(s.pose.at[0] - then[0], s.pose.at[1] - then[1]) > 0.5);
    assert.notDeepEqual(await eye(), eyeWas, 'the view goes along with the plot');
    // the handle turns the map
    const north = s.pose.north, k = await box(page, '.al-knob circle:not(.al-reach)');
    await drag(page, [k.x + k.width / 2, k.y + k.height / 2], [46, 18], 'Alt');
    s = (await state(page))!;
    assert.ok(Math.abs(s.pose.north - north) > 1, `turned: ${north} → ${s.pose.north}`);
    assert.deepEqual(await page.evaluate(() => [(window as any).studio.ed.lastBuild.revision, (window as any).studio.vp.modelVersion]), [builds, model], 'the house was not built again');
    assert.equal(await text(page), before, 'nothing is written on the way');
    // the fields say how far, and take numbers
    close(await value(page, 'east'), s.pose.at[0], 0.011, 'moved east');
    for (const [id, v] of [['east', '-1.5'], ['north', '2.25'], ['turn', '-3']] as const) { await page.fill(`#align-${id}`, v); await page.keyboard.press('Enter'); }
    s = (await state(page))!;
    assert.deepEqual([s.pose.at, Math.round(s.pose.north * 100) / 100], [[-1.5, 2.25], 9]);
    assert.equal(await on(page), true, 'Enter in a field is not Done');
    // the offer, taken, and Done with Enter
    await act(page, 'fit').click();
    s = (await state(page))!;
    assert.equal(await act(page, 'offer').isVisible(), false);
    await shot(page, '3d-fitted');
    const steps = await undos(page);
    await page.keyboard.press('Enter');
    await page.locator('.align-card').waitFor({ state: 'detached' });
    const site = await page.evaluate(() => (window as any).studio.ed.raw.site);
    for (const d of offStreet(site.geo)) close(d, 0, 0.06, 'the road lies on the street');
    assert.deepEqual(site.geo.anchor, [4, 3]);
    const after = await text(page), a = before.split('\n'), b = after.split('\n');
    assert.deepEqual(a.filter((l, i) => l !== b[i]).map((l) => l.trim().split(':')[0]), ['geo'], 'one line of the file changed');
    assert.match(b.find((l) => l.includes('geo:'))!, /# by eye/);
    assert.equal(await undos(page), steps + 1, 'one step of undo');
    await page.waitForFunction(() => (window as any).studio.ed.ready && !(window as any).studio.around.state().liningUp);
    assert.equal(await choices(), show, 'Show\'s choices were not touched');
    assert.equal(await page.evaluate(() => (window as any).studio.around.held().map), false, 'the map is off again, as before');
    await page.keyboard.press('ControlOrMeta+z');
    assert.equal(await text(page), before, 'undo puts back every letter');
    await context.close();
    console.log('  3D: moving, turning, fields, the offer, Done and undo');
  }

  if (!part || part === '2') {      // keys, buttons, Cancel and every other end
    const { page, context } = await open();
    const before = await text(page), steps = await undos(page);
    await start(page);
    await page.keyboard.press('ArrowRight');
    let s = (await state(page))!;
    close(Math.hypot(...s.pose.at), 0.1, 1e-6, 'an arrow is 10 cm');
    await page.keyboard.press('Shift+ArrowUp');
    s = (await state(page))!;
    close(Math.hypot(...s.pose.at), Math.hypot(1, 0.1), 1e-6, 'with Shift a metre');
    await page.keyboard.press('e');
    await page.keyboard.press('Shift+E');
    close((await state(page))!.pose.north, 13.1, 1e-6, 'E turns clockwise');
    await page.keyboard.press('q');
    close((await state(page))!.pose.north, 13, 1e-6, 'Q turns back');
    await act(page, 'cw').click();
    await act(page, 'left').click();
    close((await state(page))!.pose.north, 13.1, 1e-6, 'the button too');
    await page.locator('.al-knob').focus();
    await page.keyboard.press('ArrowRight');
    close((await state(page))!.pose.north, 13, 1e-6, 'the handle by keyboard');
    // keys that would draw or delete do nothing here
    await page.keyboard.press('l');
    await page.keyboard.press('Delete');
    assert.equal(await on(page), true);
    assert.equal(await page.evaluate(() => document.querySelector('#tools [data-tool=select]')!.classList.contains('on')), true, 'no other tool');
    // Escape: nothing changed, and the view is where it was
    const eye = () => page.evaluate(() => [...(window as any).studio.vp.camera.position.toArray()].map((v: number) => Math.round(v * 1e4)) as number[]);
    await page.keyboard.press('Escape');
    assert.equal(await on(page), false);
    const at0 = await eye();
    await start(page);
    await drag(page, await spot(page, [14, -6]), [60, 20]);
    assert.notDeepEqual(await eye(), at0);
    await page.keyboard.press('Escape');
    assert.deepEqual(await eye(), at0);
    // undo while something was moved takes only that back
    await start(page);
    await page.keyboard.press('Shift+ArrowUp');
    await page.keyboard.press('ControlOrMeta+z');
    assert.equal(await on(page), false);
    assert.match(await page.locator('#toast').innerText(), /Nothing was changed/);
    // a floor, a view, a tool, Render, a change of the house: each ends it
    const ends: [string, () => Promise<unknown>][] = [
      ['view', () => page.click('#views [data-view=plan]')], ['3D again', () => page.evaluate(() => (window as any).studio.setView('floor'))],
      ['tool', () => page.click('#tools [data-tool=walls]')], ['Render', () => page.click('#render-button')],
      ['an edit', () => page.evaluate(() => { (window as any).studio.ed.edit((d: any) => d.set(['house'], 'Another name')); })]];
    for (const [what, run] of ends) {
      if (what === 'tool') await page.click('#floors button:not([data-site])');       // the plan was the plot's
      if (what === 'an edit') await page.evaluate(() => (window as any).studio.render.leave());
      await start(page);
      await page.keyboard.press('Shift+ArrowUp');
      await run();
      await page.waitForFunction(() => !(window as any).studio.lineUp.on, null, { timeout: 25000 }).catch(() => assert.fail(`${what} should end it`));
      assert.equal(await page.locator('.align-card, .aligning').count(), 0, what);
      assert.equal(await page.evaluate(() => (window as any).studio.around.state().liningUp), false, what);
      if (what === 'tool') await page.keyboard.press('v');
    }
    await page.evaluate(() => (window as any).studio.ed.undo());
    assert.equal(await text(page), before);
    // another house
    await start(page);
    await page.keyboard.press('Shift+ArrowUp');
    await page.evaluate((t) => (window as any).studio.ed.load(t, (window as any).studio.ed.source), before.replace('Square House', 'Other House'));
    await page.waitForFunction(() => !(window as any).studio.lineUp.on);
    assert.match(await text(page), /Other House/);
    assert.doesNotMatch(await text(page), /north_deg: 13/);
    assert.equal(await undos(page), steps);
    await context.close();
    console.log('  keys, buttons, Cancel and the other ways out');
  }

  if (!part || part === '3') {      // the site plan: catching on the street; the notes of the services; a survey; no place
    const { page, context, away } = await open({ view: 'plan', agreed: [] });
    const before = await text(page);
    await page.keyboard.press('ControlOrMeta+k');
    await page.keyboard.type('passa in tomten');
    await page.keyboard.press('Enter');
    await page.locator('.map-note').waitFor();
    assert.deepEqual(away, [], 'nothing is fetched before a yes');
    await page.click('.map-note button[value=no]');
    await page.waitForFunction(() => !(window as any).studio.lineUp.starting);
    assert.equal(await on(page), false, 'no is no');
    await page.evaluate(() => { void (window as any).studio.lineUp.start(); });
    await page.click('[data-surround=agree]');
    await page.waitForFunction(() => (window as any).studio.lineUp.state?.held.map && document.querySelector('#plan-paper .align-ground image'));
    assert.equal(await page.evaluate(() => (window as any).studio.vp.site), true, 'the plan of the whole plot');
    assert.ok(away.length && away.every((h) => h === OSM), 'tiles only');
    assert.match(await act(page, 'streets').innerText(), /overpass-api\.de/);
    assert.equal((await state(page))!.streets, 0);
    await act(page, 'agree').click();
    await page.waitForFunction(() => (window as any).studio.lineUp.state.streets === 2);
    assert.equal(away.filter((h) => h === OVERPASS).length, 1);
    await shot(page, 'plan-start');
    // Space and drag, and the wheel, are the view's own; nothing moves on the map
    assert.equal(await page.locator('#viewport [data-holds-pointer]').count(), 1);
    const target = () => page.evaluate(() => (window as any).studio.vp.controls.target.toArray().map((v: number) => Math.round(v * 100)) as number[]);
    const seen = await target(), mpp = await page.evaluate(() => (window as any).studio.vp.metresPerPixel() as number);
    await drag(page, await spot(page, [14, -6]), [50, 30], 'Space');
    await page.waitForTimeout(200);
    assert.notDeepEqual(await target(), seen, 'Space and drag moves the view');
    await page.mouse.wheel(0, 200);
    await page.waitForFunction((was) => (window as any).studio.vp.metresPerPixel() !== was, mpp);
    assert.deepEqual((await state(page))!.pose.at, [0, 0]);
    assert.equal(await on(page), true);
    // turned parallel by number, then dragged near: it catches, says so and shows the line; Alt lets go
    await page.fill('#align-turn', '3.2');
    await page.keyboard.press('Enter');
    const plans = await page.evaluate(() => (window as any).studio.around.stats.plans);
    await page.evaluate(() => { (window as any).__g = document.querySelector('#plan-paper .align-ground image'); });
    const off = (await state(page))!.offer!.off, up = await page.evaluate(() => (window as any).studio.vp.metresPerPixel());
    const from = await spot(page, [-16, -6]);
    const tryWay = async (sign: number) => {
      await page.mouse.move(...from); await page.mouse.down();
      for (let i = 1; i <= 10; i++) await page.mouse.move(from[0], from[1] + sign * (off - 0.15) / up * i / 10);
    };
    await tryWay(-1);
    if (!(await state(page))!.snap) { await page.mouse.move(...from); await page.mouse.up(); await tryWay(1); }
    assert.equal((await state(page))!.snap, 'road-street');
    assert.match(await act(page, 'said').innerText(), /on the street/);
    assert.equal(await act(page, 'offer').isVisible(), false, 'nothing left to offer');
    assert.equal(await page.locator('.al-snap').count(), 1, 'the line it caught on is shown');
    await shot(page, 'plan-snap');
    close((await state(page))!.pose.north, 16, 0.05, 'turned with it');
    await page.keyboard.down('Alt');
    await page.mouse.move(from[0] + 1, from[1] + 3);
    assert.equal((await state(page))!.snap, null, 'Alt lets go');
    await page.keyboard.up('Alt');
    await page.mouse.up();
    assert.equal(await page.evaluate(() => (window as any).studio.around.stats.plans), plans, 'the plan was not drawn again on the way');
    assert.equal(await page.evaluate(() => (window as any).__g.isConnected), true);
    await act(page, 'fit').click();
    await act(page, 'done').click();
    for (const d of offStreet(await page.evaluate(() => (window as any).studio.ed.raw.site.geo))) close(d, 0, 0.06, 'on the street');
    await page.waitForFunction(() => (window as any).studio.ed.ready && !document.querySelector('.align-ground'));
    await page.click('#undo');
    assert.equal(await text(page), before);
    // Done with nothing moved is no edit
    await start(page);
    await act(page, 'done').click();
    assert.equal(await undos(page), 0);
    // the small button where the map shows
    await openShow(page);
    await page.click('#around-menu [data-around=map]');
    await page.click('#show-button');
    await page.locator('.align-chip').waitFor();
    await shot(page, 'plan-chip');
    await page.click('.align-chip');
    await page.locator('.align-card').waitFor();
    assert.equal(await page.locator('.align-chip').isVisible(), false);
    await act(page, 'cancel').click();
    await page.waitForFunction(() => document.querySelector('#plan-paper .plan-map-ground'));
    // from House > Place on map
    await page.click('#floors button:not([data-site])');
    await page.click('#panel-tabs [data-tab=house]');
    const fold = page.locator('[data-house-more=place]');
    if (await fold.getAttribute('open') === null) await fold.locator(':scope > summary').click();
    await page.click('[data-place=line-up]');
    await page.locator('.align-card').waitFor();
    await context.close();

    const s = await open({ house: 'surveyed' }), asks = await answerAsks(s.page, false);
    await s.page.evaluate(() => { void (window as any).studio.lineUp.start(); });
    await asks.until(1);
    assert.match(asks.last(), /surveyed[\s\S]*less exact/);
    assert.equal(await on(s.page), false, 'Cancel leaves a surveyed place alone');
    asks.answer = true;
    await start(s.page);
    assert.equal(await act(s.page, 'survey').isVisible(), true);
    await act(s.page, 'use-survey').click();
    assert.ok(Math.hypot(...(await state(s.page))!.pose.at) > 1 && Math.abs((await state(s.page))!.pose.north - 2.64) < 0.05);
    await s.page.waitForFunction(() => !(window as any).studio.lineUp.state.held.loading);
    await shot(s.page, 'surveyed');
    await act(s.page, 'cancel').click();
    await s.context.close();

    const n = await open({ house: 'nowhere' });
    await n.page.evaluate(() => { void (window as any).studio.lineUp.start(); });
    await n.page.locator('dialog.place-dialog').waitFor();
    assert.equal(await on(n.page), false, 'without a place it leads to Place on the map');
    await n.context.close();
    console.log('  the plan, catching, the notes, a survey, no place');
  }

  if (!part || part === '4') {      // a phone with touch, in Swedish; dark
    for (const view of ['floor', 'plan']) {
      const { page, context } = await open({ width: 390, height: 780, touch: true, sv: true, view, dark: view === 'plan' });
      await start(page);
      const bar = await page.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(bar <= 390, `no sideways scroll: ${bar}`);
      const card = await box(page, '.align-card'), vp = await box(page, '#viewport');
      assert.ok(card.x >= 0 && card.x + card.width <= 390 && card.y + card.height <= vp.y + vp.height + 1, 'the card is on the screen');
      assert.ok(card.height <= vp.height * 0.5, `and leaves the drawing in sight: ${card.height} of ${vp.height}`);
      for (const id of ['done', 'cancel', 'left', 'cw']) { const b = await act(page, id).boundingBox(); assert.ok(b && b.height >= 40, `${id} is large enough`); }
      assert.match(await page.locator('.align-card').innerText(), /Passa in mot kartan[\s\S]*Avbryt[\s\S]*Klar[\s\S]*Inget på tomten flyttas/);
      await shot(page, `phone-${view}`);
      const cdp = await context.newCDPSession(page), touch = (type: string, ps: P2[]) => cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: ps.map(([x, y], id) => ({ x, y, id })) });
      const x = 195, y = vp.y + (card.y - vp.y) * 0.55;
      await touch('touchStart', [[x, y]]);
      for (let i = 1; i <= 6; i++) await touch('touchMove', [[x + i * 8, y]]);
      await touch('touchEnd', []);
      let s = (await state(page))!;
      assert.ok(Math.hypot(...s.pose.at) > 0.3, `one finger moves (${view})`);
      const north = s.pose.north, two = (a: number): P2[] => [[x - 50 * Math.cos(a), y - 50 * Math.sin(a)], [x + 50 * Math.cos(a), y + 50 * Math.sin(a)]];
      await touch('touchStart', two(0));
      for (let i = 1; i <= 10; i++) await touch('touchMove', two(i * 0.05));
      await touch('touchEnd', []);
      s = (await state(page))!;
      assert.ok(s.pose.north < north - 8, `two fingers turn the map clockwise, so its north too (${view}): ${north} → ${s.pose.north}`);
      const eye = () => page.evaluate(() => (window as any).studio.vp.controls.target.toArray() as number[]), seen = await eye(), held = s.pose;
      await touch('touchStart', two(0));
      for (let i = 1; i <= 8; i++) await touch('touchMove', two(0).map(([a, b]) => [a + i * 6, b] as P2));
      await touch('touchEnd', []);
      s = (await state(page))!;
      assert.deepEqual(s.pose, held, 'two fingers together leave the map');
      assert.notDeepEqual(await eye(), seen, 'and move the view');
      await act(page, 'cw').click();
      close((await state(page))!.pose.north, s.pose.north + 0.1, 1e-6, 'a fine step');
      await act(page, 'cancel').click();
      assert.equal(await on(page), false);
      await context.close();
    }
    const d = await open({ dark: true });
    await start(d.page);
    await shot(d.page, '3d-dark');
    await d.context.close();
    console.log('  phone, Swedish, dark');
  }
  assert.deepEqual(errors, []);
  console.log('align-map: ok');
} finally {
  await browser.close();
  server.stop();
}

