// "Line up the robot's map" (#953): bun run test:align-robot (installed Chrome or CHROME_PATH; ROBOT_SHOTS=<dir> keeps
// the pictures elsewhere). A mower's map from the made-up Home Assistant is dragged, turned and put in place by points;
// each Done is one edit of the device's track and one undo, Cancel changes nothing, the house's place on the map stays;
// points that do not meet are asked about; a phone, dark and Swedish. Then a vacuum with a map of each floor (#957): lined
// up on both, carried upstairs, mapped again, and put right from Live's notice. No real Home Assistant, no network.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright-core';
import { answerAsks } from './ask.ts';
import { chromium, deadline, stepTimeout } from './guard.ts';
import { FAKE_TOKEN, startFakeHa } from '../ha-fake.ts';
import { A, again, B, cameraOf } from '../robot-maps.ts';
import { saveConfig } from '../../src/ha/config.ts';

deadline(240000);
stepTimeout(45000);
delete process.env.HA_URL;
delete process.env.HA_TOKEN;
process.env.HOME_STUDIO_CONFIG = mkdtempSync(join(tmpdir(), 'align-robot-config-'));
const shots = process.env.ROBOT_SHOTS ?? join(import.meta.dir, '../../out/robot-shots');
mkdirSync(shots, { recursive: true });

const { serveEditor, track } = await import('./guard.ts');
const answer = (name: string) => () => JSON.parse(readFileSync(join(import.meta.dir, `../fixtures/robots/mammotion-${name}.json`), 'utf8'));
const fake = track(startFakeHa(FAKE_TOKEN, { live: true, answers: { 'mammotion.get_geojson': answer('map'), 'mammotion.get_mow_path_geojson': answer('path'), 'mammotion.get_mow_progress_geojson': answer('progress') } }));
fake.push('lawn_mower.mapped', 'mowing', {});
fake.push('device_tracker.mapped', 'home', { source_type: 'gps', latitude: 59 - 1 / 111_412, longitude: 18 + 14.75 / 57_470, gps_accuracy: 0.05 });
fake.push('vacuum.dusty', 'cleaning', {});
fake.push('camera.dusty_map', 'idle', cameraOf(A, [2, 3]));
saveConfig({ url: fake.url, token: FAKE_TOKEN });
const server = serveEditor(() => new Map(['robot-map', 'robot-floors'].map((n) => [n, join(import.meta.dir, '../fixtures', n)])), 0, true, undefined, false);
const errors: string[] = [];
const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] })
  .catch((e) => { server.stop(true); fake.stop(); throw e; });

const state = (p: Page) => p.evaluate(() => (window as any).studio.alignRobot.state);
const mapOf = (p: Page) => p.evaluate(() => (window as any).studio.ed.raw.site.outdoor[0].track.map ?? null);
const text = (p: Page) => p.evaluate(() => (window as any).studio.ed.doc.toString() as string);
/** A place on the site as a point of the page. */
const px = (p: Page, x: number, y: number) => p.evaluate(([x, y]) => { const v = (window as any).studio.ed.vp, s = v.toScreen([x, y, 0]), b = v.el.getBoundingClientRect(); return [s[0] + b.left, s[1] + b.top]; }, [x, y]) as Promise<[number, number]>;
async function begin(p: Page): Promise<void> {
  await p.evaluate(() => void (window as any).studio.alignRobot.start());
  await p.waitForFunction(() => (window as any).studio.alignRobot.state?.heard && document.querySelectorAll('.align-robot-marks .ar-area').length === 4);
}
async function drag(p: Page, a: [number, number], b: [number, number]): Promise<void> {
  await p.mouse.move(...a); await p.mouse.down(); await p.mouse.move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2); await p.mouse.move(...b); await p.mouse.up();
}
const near = (a: number, b: number, by: number, what: string) => assert(Math.abs(a - b) <= by, `${what}: ${a}, not ${b}`);

try {
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 } }), p = await c.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${server.url}?example=robot-map&view=floor`);
  await p.waitForFunction(() => (window as any).studio?.ed.ready);
  const start = await text(p), geo = await p.evaluate(() => JSON.stringify((window as any).studio.ed.raw.site.geo));

  // its Properties lead there too
  await p.evaluate(() => { const ed = (window as any).studio.ed; ed.select(ed.selectionFrom({ uid: 'site:box:mower' })); });
  await p.locator('.robot-follow [data-robot=align]').waitFor({ state: 'attached' });

  // drag: from the floor in 3D it goes to the whole plot's plan by itself; the map follows the hand
  await begin(p);
  assert.equal(await p.locator('.align-card [data-align=robot]').count(), 0, 'one robot: nothing to choose');
  await drag(p, await px(p, 14, -1), await px(p, 15, -0.5));
  let s = await state(p);
  near(s.d.offset[0], 1, 0.06, 'dragged east'); near(s.d.offset[1], 0.5, 0.06, 'dragged north');
  assert.equal(await text(p), start, 'nothing is written while it is dragged');
  await p.keyboard.press('e');
  near((await state(p)).d.rotate, -0.1, 1e-6, 'E turns it clockwise');
  await p.screenshot({ path: join(shots, '1440-align-robot-drag.png') });
  await p.click('.align-card [data-align=done]');
  near((await mapOf(p)).offset[0], 1, 0.1, 'written');
  assert.equal(await p.evaluate(() => JSON.stringify((window as any).studio.ed.raw.site.geo)), geo, 'the house stays on the map');
  await p.evaluate(() => (window as any).studio.ed.undo());
  assert.equal(await text(p), start, 'one undo takes it back');

  // the round handle, then Escape: nothing is kept
  await p.waitForFunction(() => (window as any).studio.ed.ready);
  await begin(p);
  const knob = (await p.locator('.align-robot-marks .al-knob').boundingBox())!;
  await drag(p, [knob.x + knob.width / 2, knob.y + knob.height / 2], [knob.x + knob.width / 2 + 60, knob.y + knob.height / 2 + 10]);
  assert(Math.abs((await state(p)).d.rotate) > 2, 'the handle turns it');
  await p.keyboard.press('Escape');
  assert.equal(await state(p), null);
  assert.equal(await text(p), start, 'Escape changes nothing');

  // points: two corners of the east lawn go one metre east; a third far off is asked about
  await begin(p);
  await p.click('.align-card [data-align=way-points]');
  const at = async (x: number, y: number) => { const [a, b] = await px(p, x, y); await p.keyboard.down('Alt'); await p.mouse.click(a, b); await p.keyboard.up('Alt'); };
  for (const [x, y] of [[11.5, -4], [17, 2.5]] as const) { await p.mouse.click(...await px(p, x, y)); await at(x + 1, y); }
  s = await state(p);
  assert.equal(s.pairs, 2);
  near(s.d.offset[0], 1, 0.08, 'moved by its points');
  assert.match(await p.locator('[data-align=said]').innerText(), /^The points are about \d+ cm off\.$/);
  await p.screenshot({ path: join(shots, '1440-align-robot-points.png') });
  await p.mouse.click(...await px(p, 18, -4)); await at(13, -9);
  assert((await state(p)).error > 1);
  const asks = await answerAsks(p, false);
  await p.click('.align-card [data-align=done]');
  await asks.until(1);
  assert.match(asks.last(), /^The points do not meet/);
  assert.equal(await text(p), start, 'No: nothing is written');
  await p.click('.align-card [data-align=back]');
  assert.equal((await state(p)).pairs, 2);
  await p.click('.align-card [data-align=done]');
  near((await mapOf(p)).offset[0], 1, 0.1, 'the two points are written');
  await c.close();

  // a phone, dark, Swedish: the card along the foot, the map in sight, a finger moves it
  const m = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', hasTouch: true, isMobile: true, locale: 'sv-SE' }), q = await m.newPage();
  q.on('pageerror', (e) => errors.push(e.message));
  await q.goto(`${server.url}?example=robot-map&view=plan`);
  await q.waitForFunction(() => (window as any).studio?.ed.ready);
  await begin(q);
  assert.match(await q.locator('.align-card h4').innerText(), /Passa in robotens karta/);
  assert(await q.evaluate(() => { const r = document.querySelector('.align-card')!.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top > innerHeight * 0.4; }), 'the card leaves the drawing in sight');
  assert(await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await q.screenshot({ path: join(shots, '390-align-robot-dark-sv.png') });
  await q.click('.align-card [data-align=way-points]');
  await q.screenshot({ path: join(shots, '390-align-robot-points-dark-sv.png') });
  await q.click('.align-card [data-align=cancel]');
  assert.equal(await state(q), null);
  await m.close();

  // --- a vacuum on two floors (#957) ---
  const vc = await browser.newContext({ viewport: { width: 1440, height: 900 } }), v = await vc.newPage();
  v.on('pageerror', (e) => errors.push(e.message));
  await v.goto(`${server.url}?example=robot-floors&view=plan`);
  await v.waitForFunction(() => (window as any).studio?.ed.ready);
  const dusty = (p: Page) => p.evaluate(() => (window as any).studio.ed.raw.floors[0].devices[0].track);
  const tool = async (p: Page, floor: string, doubt: string | null) => {
    await p.waitForFunction(([floor, doubt]) => { const s = (window as any).studio.alignRobot.state; return s?.heard && s.floor === floor && s.doubt === doubt; }, [floor, doubt] as const);
  };
  const live = async (p: Page) => {
    await p.evaluate(() => (window as any).studio.render.enter());
    await p.waitForFunction(() => { const r = (window as any).studio.render; return r.active && r.shown && r.shown === r.draftId() && !document.querySelector('.render-msg:not([hidden])'); }, null, { timeout: 90_000 });
    await p.evaluate(() => (window as any).studio.render.setSource('live'));
  };
  /** The vacuum in Live: on this floor, at this place, for this reason. */
  const shown = (p: Page, frame: string, x: number, y: number, doubt = '') => p.waitForFunction(([frame, x, y, doubt]) => {
    const d = [...(window as any).studio.render.viewer?.core._robots.drawn.values() ?? []][0] as any, k = d?.track;
    return k?.frame === frame && (k.doubt ?? '') === doubt && Math.hypot(k.position.x - x, k.position.y - y) < 0.05 && Math.hypot(d.at.x - x, d.at.y - y) < 0.05;
  }, [frame, x, y, doubt] as const, { timeout: 30_000 });
  const settle = (p: Page) => p.evaluate(() => new Promise<void>((res) => { let i = 0; const f = () => (++i > 40 ? res() : requestAnimationFrame(f)); requestAnimationFrame(f); }));

  // it lies right already: Done writes what the map is known by, and nothing moves
  await v.evaluate(() => void (window as any).studio.alignRobot.start());
  await tool(v, 'ground', null);
  assert.equal(await v.locator('[data-align=floor]').inputValue(), 'ground');
  const lies = (await dusty(v)).map;
  await v.click('.align-card [data-align=done]');
  let k = await dusty(v);
  assert.deepEqual([k.map.offset, k.map.rotate, k.map.dock, k.floors], [lies.offset, lies.rotate, [0, 0], { Downstairs: 'ground' }]);
  assert.match(k.map.signature, /^r3\./);

  // carried upstairs: a map nobody has lined up. In Live it stays in its dock and says so; from there it is put on its floor
  fake.push('camera.dusty_map', 'idle', cameraOf(B, [8, 6.5]));
  await live(v);
  await shown(v, 'ground', 5.6, 0.4, 'new');
  await v.click('.render-floors [data-floor=ground]');
  await settle(v);
  assert.match(await v.locator('.render-robot-doubt').innerText(), /Dusty uses a map that is not lined up with the drawing yet\. Until then it is shown in its dock\./);
  assert.match(await v.locator('.label.hv-robot').first().innerText(), /its map is not lined up yet/);
  await v.screenshot({ path: join(shots, '1440-vacuum-new-map-live.png') });
  await v.click('.render-robot-doubt button');
  await tool(v, 'ground', 'new');
  await v.selectOption('[data-align=floor]', 'upper');
  await tool(v, 'upper', 'new');
  await v.click('.align-card [data-align=guess]');
  await v.screenshot({ path: join(shots, '1440-vacuum-upstairs-lined-up.png') });
  await v.click('.align-card [data-align=done]');
  k = await dusty(v);
  assert.deepEqual([k.floors, Object.keys(k.maps)], [{ Downstairs: 'ground', Upstairs: 'upper' }, ['Upstairs']]);
  near(k.maps.Upstairs.offset[0], 2, 0.05, 'upstairs, east'); near(k.maps.Upstairs.offset[1], 1, 0.05, 'upstairs, north');
  assert.match(await text(v), /# ground floor/, 'the comments stay');

  // now it is followed there, with its line; carried down again it is downstairs
  await live(v);
  await shown(v, 'upper', 8, 6.5);
  assert.equal(await v.locator('.render-robot-doubt').isVisible(), false);
  for (const at of [[8, 5.6], [6.5, 5.6], [6.5, 7.2], [8.5, 7.2]] as const) { fake.push('camera.dusty_map', 'idle', cameraOf(B, at)); await v.waitForFunction(([x, y]) => { const t = ([...(window as any).studio.render.viewer.core._robots.drawn.values()][0] as any)?.track; return t && Math.hypot(t.position.x - x!, t.position.y - y!) < 0.05; }, at); }
  await v.click('.render-floors [data-floor=upper]');
  await settle(v);
  await v.waitForTimeout(1500);
  await v.screenshot({ path: join(shots, '1440-vacuum-upstairs-live.png') });
  fake.push('camera.dusty_map', 'idle', cameraOf(A, [2, 3]));
  await shown(v, 'ground', 2, 3);

  // it maps the home again: other numbers, turned. Nothing is drawn through walls; the guess puts it right
  fake.push('camera.dusty_map', 'idle', cameraOf(again, [7, 6]));
  await shown(v, 'ground', 5.6, 0.4, 'changed');
  const drawn = await v.evaluate(() => { const d = [...(window as any).studio.render.viewer.core._robots.drawn.values()][0] as any; return [...Object.values(d.bands).map((b: any) => b.mesh.visible), !!d.mown?.mesh.visible, d.names.size > 0].some(Boolean); });
  assert.equal(drawn, false, 'no line, room or name');
  await v.click('.render-floors [data-floor=ground]');
  await settle(v);
  await v.screenshot({ path: join(shots, '1440-vacuum-changed-map-live.png') });
  // Check the house knows it, until the map is lined up
  await v.evaluate(() => (window as any).studio.render.leave());
  await v.evaluate(() => { const ed = (window as any).studio.ed; ed.select(ed.selectionFrom({ uid: 'ground:cylinder:dusty' })); });
  await v.locator('.robot-follow [data-robot-problem=changed]').waitFor({ state: 'attached' });
  assert.equal(await v.locator('.robot-follow').count(), 1, 'told once');
  await v.evaluate(() => void (window as any).studio.alignRobot.start());
  await tool(v, 'ground', 'changed');
  assert.match(await v.locator('[data-align=doubt]').innerText(), /the robot's map has changed, line it up again/);
  await v.screenshot({ path: join(shots, '1440-vacuum-changed-map-tool.png') });
  await v.click('.align-card [data-align=guess]');
  await v.click('.align-card [data-align=done]');
  k = await dusty(v);
  near(k.map.offset[0], 3, 0.05, 'mapped again, east'); near(Math.abs(k.map.rotate), 180, 0.1, 'and turned');
  await live(v);
  await shown(v, 'ground', 7, 6);
  await vc.close();

  // a phone, dark, Swedish: the notice in Live, and the tool
  fake.push('camera.dusty_map', 'idle', cameraOf(A, [2, 3]));
  const pc = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', hasTouch: true, isMobile: true, locale: 'sv-SE' }), w = await pc.newPage();
  w.on('pageerror', (e) => errors.push(e.message));
  await w.goto(`${server.url}?example=robot-floors&view=plan`);
  await w.waitForFunction(() => (window as any).studio?.ed.ready);
  await w.evaluate(() => void (window as any).studio.alignRobot.start());
  await tool(w, 'ground', null);
  await w.click('.align-card [data-align=done]');
  fake.push('camera.dusty_map', 'idle', cameraOf(again, [7, 6]));
  await live(w);
  await shown(w, 'ground', 5.6, 0.4, 'changed');
  await w.evaluate(() => (window as any).studio.render.setFloor?.('ground'));
  await settle(w);
  assert.match(await w.locator('.render-robot-doubt').innerText(), /robotens karta har ändrats/);
  assert(await w.evaluate(() => { const r = document.querySelector('.render-robot-doubt')!.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth; }), 'the notice fits a phone');
  await w.screenshot({ path: join(shots, '390-vacuum-changed-map-live-dark-sv.png') });
  await w.click('.render-robot-doubt button');
  await tool(w, 'ground', 'changed');
  await w.screenshot({ path: join(shots, '390-vacuum-changed-map-tool-dark-sv.png') });
  await pc.close();

  assert.deepEqual(errors, []);
  console.log(`align-robot browser check passed; pictures in ${shots}`);
} finally {
  await browser.close();
  server.stop(true);
  fake.stop();
}
process.exit(0);
