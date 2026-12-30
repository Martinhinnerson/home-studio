// Robots that drive in Live (#949, #950), in Chrome, with made-up robots only:
//   bun test/browser/robots.ts   (installed Chrome or CHROME_PATH; ROBOT_SHOTS=<dir> keeps the pictures)
// The mower on sloping ground and the vacuum in its rooms: line driven, route planned, sign and tag; each on its own
// floor; old data grey with its age; the layer's button; what an update costs; and a house without robots has no layer.

import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium, type Page } from './guard.ts';
import { FAKE_TOKEN, startFakeHa } from '../ha-fake.ts';
import { saveConfig } from '../../src/ha/config.ts';

delete process.env.HA_URL;
delete process.env.HA_TOKEN;
process.env.HOME_STUDIO_CONFIG = mkdtempSync(join(tmpdir(), 'robots-config-'));
const shots = process.env.ROBOT_SHOTS ?? join(import.meta.dir, '../../out/robot-shots');
mkdirSync(shots, { recursive: true });

const { serveEditor, track } = await import('./guard.ts');
const answer = (name: string) => () => JSON.parse(readFileSync(join(import.meta.dir, `../fixtures/robots/mammotion-${name}.json`), 'utf8'));
const fake = track(startFakeHa(FAKE_TOKEN, { live: true, answers: { 'mammotion.get_geojson': answer('map'), 'mammotion.get_mow_path_geojson': answer('path'), 'mammotion.get_mow_progress_geojson': answer('progress') } }));
/** A made-up tracker `x` m east and `y` m north of the fixture's made-up anchor. */
const drive = (x: number, y: number) => fake.push('device_tracker.mower', 'home', { source_type: 'gps', latitude: 59 + y / 111_412, longitude: 18 + x / 57_470, gps_accuracy: 0.05 });
fake.push('lawn_mower.mower', 'mowing', {});
drive(12, -3);
fake.push('lawn_mower.mapped', 'mowing', {});
fake.push('device_tracker.mapped', 'home', { source_type: 'gps', latitude: 59 - 1 / 111_412, longitude: 18 + 14.75 / 57_470, gps_accuracy: 0.05 });
const fixture = (name: string): [string, string] => [name, join(import.meta.dir, '../fixtures', name)];
const server = serveEditor(() => new Map([fixture('robots'), fixture('robot-map'), fixture('live-tap')]), 0, true, undefined, false);
const url = server.url.toString();

const frames = (page: Page, n: number) => page.evaluate((n) => new Promise<void>((res) => {
  let i = 0; const f = () => (++i >= n ? res() : requestAnimationFrame(f)); requestAnimationFrame(f);
}), n);
async function shot(page: Page, name: string): Promise<void> { await frames(page, 6); await Bun.write(join(shots, name + '.png'), await page.screenshot()); }
async function open(page: Page, example: string): Promise<void> {
  await page.goto(`${url}?example=${example}&view=floor`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60_000 });
  await page.evaluate(() => (window as any).studio.render.enter());
  await page.waitForFunction(() => {
    const r = (window as any).studio.render;
    return r.active && r.shown && r.shown === r.draftId() && !document.querySelector('.render-msg:not([hidden])');
  }, null, { timeout: 90_000 });
}
/** What the layer has: per robot whether it is seen, its tag, and whether that is old. */
const seen = (page: Page) => page.evaluate(() => {
  const layer = (window as any).studio.render.viewer.core._robots;
  return Object.fromEntries([...layer.drawn.values()].map((d: any) => [d.track.kind, {
    group: d.group.visible, tag: d.tag?.el.textContent ?? '', old: !!d.tag?.el.classList.contains('old'), at: d.at && { ...d.at }, node: !!d.node,
    parts: { ...Object.fromEntries(Object.entries(d.bands).map(([k, b]: any) => [k, b.mesh.visible])), mown: !!d.mown?.mesh.visible },
  }]));
}) as Promise<Record<string, { group: boolean; tag: string; old: boolean; at: { x: number; y: number; h: number }; node: boolean; parts: Record<string, boolean> }>>;
const look = (page: Page, target: [number, number, number], distance: number, polar: number, azimuth = 180) =>
  page.evaluate((c) => (window as any).studio.render.viewer.core._setCam(c, false), { target, distance, polar, azimuth });
const floor = async (page: Page, id: string) => { await page.click(`.render-floors [data-floor=${id}]`); await frames(page, 40); };

const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch((e) => { server.stop(true); fake.stop(); throw e; });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await open(page, 'robots');

  // both drive at once, each on its own floor
  await floor(page, 'ground');
  let s = await seen(page);
  assert(s.vacuum?.group && s.vacuum.node && s.vacuum.parts.driven && s.vacuum.parts.planned, `the vacuum drives: ${JSON.stringify(s)}`);
  assert.match(s.vacuum.tag, /^Cleaning \d+ % seen/);
  await look(page, [5, 4, 0], 15, 35);
  await shot(page, '1440-vacuum');
  await floor(page, 'upper');
  s = await seen(page);
  assert(!s.vacuum!.group, 'the vacuum is not seen on the floor over it');
  // carried upstairs it drives there; with a new map it stands in its dock and Live says why (#957)
  const vacuum = '"ground:cylinder:vacuum"', tick = (what: string) => page.locator(`[data-sim=${vacuum.replace('"', `"${what}:`)}]`);
  await tick('robot-carried').check();
  s = await seen(page);
  assert(s.vacuum?.group && s.vacuum.parts.driven && s.vacuum.parts.planned, `carried upstairs: ${JSON.stringify(s)}`);
  await look(page, [5, 4, 2.8], 15, 35);
  await shot(page, '1440-vacuum-carried');
  await tick('robot-carried').uncheck();
  await floor(page, 'ground');
  await tick('robot-remapped').check();
  s = await seen(page);
  assert(/its map has changed/.test(s.vacuum!.tag) && s.vacuum!.old && Math.hypot(s.vacuum!.at.x - 0.5, s.vacuum!.at.y - 0.5) < 0.01 && !Object.values(s.vacuum!.parts).some(Boolean), `in its dock, no lines: ${JSON.stringify(s.vacuum)}`);
  assert.match(await page.locator('.render-robot-doubt').innerText(), /has changed, line it up again/);
  await look(page, [5, 4, 0], 15, 35);
  await shot(page, '1440-vacuum-new-map');
  await tick('robot-remapped').uncheck();
  assert.equal(await page.locator('.render-robot-doubt').isVisible(), false);
  await floor(page, 'outdoor');
  s = await seen(page);
  assert(s.mower?.group && s.mower.node && s.mower.parts.driven && s.mower.parts.planned && s.mower.parts.mown, 'the mower drives');
  await look(page, [12, 2, 0], 24, 40);
  await shot(page, '1440-mower');

  // it moves on
  const was = s.mower.at;
  await page.waitForFunction((was) => { const d = [...(window as any).studio.render.viewer.core._robots.drawn.values()].find((d: any) => d.track.kind === 'mower') as any; return Math.hypot(d.at.x - was.x, d.at.y - was.y) > 0.3; }, was, { timeout: 20_000 });

  // no news: grey, and how old
  await page.locator('[data-sim^="robot-lost:site"]').check();
  s = await seen(page);
  assert(s.mower!.old && /seen 12 min ago/.test(s.mower!.tag), `old data says so: ${s.mower!.tag}`);
  await shot(page, '1440-mower-old');
  await page.locator('[data-sim^="robot-lost:site"]').uncheck();
  assert(!(await seen(page)).mower!.old);

  // the layer's button
  await page.click('.render-layers [data-layer=robots]');
  assert.deepEqual(await seen(page), {}, 'off: nothing is drawn');
  await page.click('.render-layers [data-layer=robots]');
  assert((await seen(page)).mower, 'on again');

  // what an update costs: 4000 points, the newest one new each time
  const cost = await page.evaluate(() => {
    const r = (window as any).studio.render, v = r.viewer, layer = v.core._robots;
    r.robots.stop();
    const zig = (n: number) => Array.from({ length: n }, (_, i) => [11 + (i % 80 < 40 ? i % 40 : 40 - i % 40) * 0.2, -8 + Math.floor(i / 40) * 0.15]);
    const areas = [{ id: 'n', kind: 'no-go', outline: [[13, 6], [17, 6], [17, 8], [13, 8]] }];
    const track = (n: number) => ({ id: 'site:box:mower', kind: 'mower', name: 'Mower', frame: 'site', position: { x: 12, y: 0 }, trail: [zig(n)], route: [zig(2000)], done: [], areas, dock: [11.2, 2], activity: 'working', progress: 0.4, updated: r.sim.now().toISOString(), freshness: 'ok', source: 'test' });
    v.setRobotTracks([track(4000)]);
    const mesh = [...layer.drawn.values()][0].bands.planned.mesh.geometry, ms: number[] = [];
    for (let i = 1; i <= 15; i++) { const t = track(4000 + i), a = performance.now(); v.setRobotTracks([t]); ms.push(performance.now() - a); }
    return { ms: Math.min(...ms), median: ms.sort((a, b) => a - b)[7], same: mesh === [...layer.drawn.values()][0].bands.planned.mesh.geometry, ...layer.stats() };
  });
  console.log(`  an update with 4000 driven and 2000 planned points: quickest ${cost.ms.toFixed(1)} ms, middle ${cost.median!.toFixed(1)} ms, ${cost.vertices} corners in ${cost.meshes} meshes`);
  assert(cost.ms < 40 && cost.same, 'an update is quick, and a route that did not change is left alone');
  await shot(page, '1440-mower-areas');
  await page.evaluate(() => { const v = (window as any).studio.render.viewer; v.setRobotTracks([]); });
  assert.deepEqual(await seen(page), {});
  await context.close();

  // the plan: the vacuum on its floor, the mower on the plot, off until asked for
  for (const [theme, scheme] of [['light', 'light'], ['dark', 'dark']] as const) {
    const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: scheme }), p = await c.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(`${url}?example=robots&view=plan`);
    await p.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60_000 });
    assert.equal(await p.locator('#plan-robots g.rb').count(), 0, 'off by default');
    await p.click('#show-button');
    await p.check('#plan-robots-setting');
    await p.click('#show-button');
    await p.waitForSelector('#plan-robots g.rb .rb-driven', { state: 'attached' });
    assert.equal(await p.locator('#plan-robots g.rb').count(), 1, 'only this floor\'s robot');
    await shot(p, `1440-plan-vacuum-${theme}`);
    await p.locator('#floors [data-site]').click();
    await p.waitForSelector('#plan-robots g[data-robot^=site] .rb-planned', { state: 'attached' });
    await shot(p, `1440-plan-mower-${theme}`);
    await p.setViewportSize({ width: 390, height: 844 });
    await p.waitForFunction(() => document.querySelector('#plan-robots')!.getBoundingClientRect().width <= 390);
    assert.equal(await p.evaluate(() => { const n = document.querySelector('#plan-robots-note')!.getBoundingClientRect(); return n.left >= 0 && n.right <= innerWidth; }), true, 'the note fits a phone');
    await shot(p, `390-plan-mower-${theme}`);
    await c.close();
  }

  // a phone, dark
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', hasTouch: true, isMobile: true });
  const small = await phone.newPage();
  small.on('pageerror', (e) => errors.push(e.message));
  await open(small, 'robots');
  await small.evaluate(() => (window as any).studio.render.setFloor?.('outdoor'));
  await frames(small, 40);
  await shot(small, '390-robots');

  // a house without robots
  await open(small, 'live-tap');
  assert.equal(await small.evaluate(() => (window as any).studio.render.viewer.getLayers().includes('robots')), false);
  assert(await small.evaluate(() => (document.querySelector('.render-layers [data-layer=robots]') as HTMLElement | null)?.hidden !== false), 'no button for it');

  // Home Assistant (the made-up one): the mower is where its tracker says, and its line grows
  saveConfig({ url: fake.url, token: FAKE_TOKEN });
  const lc = await browser.newContext({ viewport: { width: 1440, height: 900 } }), lp = await lc.newPage();
  lp.on('pageerror', (e) => errors.push(e.message));
  await open(lp, 'robots');
  await lp.evaluate(() => (window as any).studio.render.setSource('live'));
  await lp.waitForFunction(() => (window as any).studio.render.live?.statusWord === 'live', null, { timeout: 30_000 });
  const mowerAt = (x: number, y: number) => lp.waitForFunction(([x, y]) => {
    const d = [...(window as any).studio.render.viewer.core._robots.drawn.values()].find((d: any) => d.track.kind === 'mower') as any;
    return d?.track.source === 'gps' && Math.hypot(d.track.position.x - x!, d.track.position.y - y!) < 0.1;
  }, [x, y], { timeout: 20_000 });
  await mowerAt(12, -3);
  for (const [x, y] of [[12, 1], [13, 1], [13, -3]] as const) { drive(x, y); await mowerAt(x, y); }
  s = await seen(lp);
  assert(s.mower!.parts.driven && !s.mower!.parts.planned && /^Mowing/.test(s.mower!.tag), `followed: ${JSON.stringify(s)}`);
  assert(!s.vacuum, 'a robot that has said nothing is not drawn');
  await floor(lp, 'outdoor');
  await look(lp, [12, 0, 0], 16, 45);
  await shot(lp, '1440-live-gps');
  fake.push('device_tracker.mower', 'unavailable', {});
  await lp.waitForFunction(() => !!document.querySelector('.label.hv-robot.old'), null, { timeout: 20_000 });
  assert(Math.abs((await seen(lp)).mower!.at.x - 13) < 0.1, 'the last place stays');

  // a mower with its own map (#952): areas with names, dock, base station, the way planned and mown; docked, the map alone
  await open(lp, 'robot-map');
  await lp.evaluate(() => (window as any).studio.render.setSource('live'));
  const map = (want: { mown: boolean }) => lp.waitForFunction((want) => {
    const d = [...(window as any).studio.render.viewer.core._robots.drawn.values()][0] as any;
    return d?.track.source === 'mammotion' && d.track.areas.length === 4 && (d.track.done.length > 0) === want.mown && (d.track.route.length > 0) === want.mown && d.dock.visible && d.base.visible && d.names.size === 2;
  }, want, { timeout: 30_000 });
  await map({ mown: true });
  await floor(lp, 'outdoor');
  await look(lp, [14, 1, 0], 20, 40);
  assert.deepEqual(await lp.evaluate(() => [...document.querySelectorAll('.label.hv-robot-area')].map((e) => e.textContent).sort()), ['Area 2', 'East lawn']);
  await shot(lp, '1440-mammotion-working');
  fake.push('lawn_mower.mapped', 'docked', {});
  await map({ mown: false });
  await shot(lp, '1440-mammotion-docked');
  await lc.close();

  assert.deepEqual(errors, []);
  console.log(`robots browser check passed; pictures in ${shots}`);
} finally {
  await browser.close();
  server.stop(true);
  fake.stop();
}
process.exit(0);
