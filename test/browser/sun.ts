// The sun and shadow study in Render (#265, #393): a date and a time of day move the sun, with sunrise and sunset
// marked (daylight saving from the browser's time zone), each window's hours of direct sun for the viewed floor,
// by keyboard and at 375 px. None of it is an edit.
//   bun run test:sun   (installed Chrome or CHROME_PATH; SUN_SHOTS=<dir> keeps screenshots)
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadHouse } from '../../src/core/index.ts';
import { studyDay } from '../../src/core/sun-study.ts';
import { chromium, serveEditor, type Page } from './guard.ts';

const ZONE = 'Europe/Stockholm';
const floor = (id: string, name: string, z: number) => `  - id: ${id}
    name: ${name}
    z: ${z}
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, openings: [{type: window, offset: 3.5, width: 1, sill: 0.9, head: 2.1}]}
      - {from: [8, 0], to: [8, 5], outer: true}
      - {from: [8, 5], to: [0, 5], outer: true, openings: [{type: window, offset: 3.5, width: 1, sill: 0.9, head: 2.1}]}
      - {from: [0, 5], to: [0, 0], outer: true}
    rooms:
      - {key: ${id}_room, name: ${name} room, rects: [[0, 0, 8, 5]], floor: wood_floor}
`;
const HOUSE = `house: Sun # kept
site: {ground: lawn, latitude: 59.3, longitude: 18.1, plot: [-8, -8, 16, 13], roof: {type: gable, pitch: 30, overhang: 0.5}}
floors:
${floor('ground', 'Ground', 0)}${floor('upper', 'Upper', 2.7)}`;

const shots = process.env.SUN_SHOTS;
if (shots) await mkdir(shots, { recursive: true });
const folder = await mkdtemp(join(tmpdir(), 'sun-'));
await Bun.write(join(folder, 'house.yaml'), HOUSE);
const server = serveEditor(() => new Map([['sun', folder]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(async (error) => { server.stop(true); await rm(folder, { recursive: true }); throw error; });

const frames = (page: Page, n = 6) => page.evaluate((n) => new Promise<void>((res) => {
  let i = 0; const f = () => (++i >= n ? res() : requestAnimationFrame(f)); requestAnimationFrame(f);
}), n);

try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, timezoneId: ZONE });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url + '?example=sun&view=floor');
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60_000 });
  const editor = () => page.evaluate(() => {
    const { ed } = (window as any).studio;
    return { yaml: ed.doc.toString() as string, dirty: ed.dirty as boolean, undo: ed.history.undoStack.length as number, revision: ed.revision as number };
  });
  const before = await editor();
  await page.evaluate(() => (window as any).studio.render.enter());
  await page.waitForFunction(() => { const r = (window as any).studio.render; return r.shown && !document.querySelector('.render-msg:not([hidden])'); }, null, { timeout: 60_000 });
  await frames(page);

  const date = page.locator('[data-sim=date]'), time = page.locator('[data-sim=time]');
  const marks = () => page.locator('[data-sun=marks]').innerText();
  const readout = () => page.locator('.sun-readout').innerText();
  const rows = () => page.locator('[data-window]').evaluateAll((l) => l.map((e) => [e.getAttribute('data-window'), e.querySelector('b')!.textContent] as const));
  const sim = () => page.evaluate(() => { const s = (window as any).studio.render.sim; return { minutes: s.settings.minutes as number, date: s.settings.date as string, iso: s.now().toISOString() as string, elevation: s.state('sun.sun').attributes.elevation as number }; });
  const house = loadHouse(HOUSE).house;
  const expected = (day: string) => studyDay(house, day, { latitude: 59.3, longitude: 18.1, north: 0, tz: ZONE });

  // the list is of the floor on show, which at first is the lowest (#982)
  assert.ok((await rows()).every((r) => !r[0]!.startsWith('upper')), 'only the floor on show');
  await page.locator('.render-floors [data-floor=all]').click();
  // --- a date: its sunrise and sunset, and every window's hours
  for (const day of ['2026-06-21', '2026-12-21']) {
    await date.fill(day);
    const want = expected(day);
    assert.equal(await marks(), `Sunrise ${want.sunrise} · Sunset ${want.sunset}`);
    assert.deepEqual(await rows(), want.windows.map((w) => [w.id, `${w.hours.toFixed(1)} h`]));
    assert.equal(await page.locator('.sun-track .mark').count(), 2);
    console.log(`  ${day}: ${await marks()}; ${(await rows()).map((r) => r[1]).join(', ')}`);
  }
  assert.match(await page.locator('[data-window]').first().innerText(), /Ground room, S/);

  // --- #737: sun in two stretches is said as two, and the list says what it leaves out
  await date.fill('2026-06-21');
  const two = expected('2026-06-21').windows.filter((w) => w.spells.length > 1);
  assert.ok(two.length, 'the fixture has a window lit twice at midsummer');
  for (const w of two) assert.equal(await page.locator(`[data-window="${w.id}"] small`).innerText(), `in ${w.spells.length} spells: ${w.spells.map((x) => x.join('–')).join(', ')}`);
  assert.match(await page.locator('.render-sec.sun').innerText(), /A window is judged at its middle\. Dormer windows and roof windows are not listed\./);
  if (shots) await page.locator('.render-sec.sun').screenshot({ path: join(shots, 'list.png') });
  await date.fill('2026-12-21');

  // --- daylight saving: 12:00 is 11:00 UTC in winter and 10:00 in summer
  await page.evaluate(() => (window as any).studio.render.sim.update({ minutes: 720 }));
  assert.equal((await sim()).iso, '2026-12-21T11:00:00.000Z');
  await date.fill('2026-06-21');
  assert.equal((await sim()).iso, '2026-06-21T10:00:00.000Z');

  // --- by keyboard through the day: the sun, the readout and the picture follow
  const picture = async (name: string) => {
    await frames(page);
    return page.locator('.render-canvas').screenshot(shots ? { path: join(shots, name + '.png') } : {});
  };
  await time.focus();
  await page.keyboard.press('Home');
  assert.equal((await sim()).minutes, 0);
  assert.ok((await sim()).elevation < 0);
  assert.match(await readout(), /^00:00 · sun down/);
  for (let i = 0; i < 3; i++) await page.keyboard.press('PageUp');
  const stepped = (await sim()).minutes;
  assert.ok(stepped > 0, 'PageUp moves the time');
  await page.keyboard.press('ArrowRight');
  assert.equal((await sim()).minutes, stepped + 5);
  await page.evaluate(() => (window as any).studio.render.sim.update({ minutes: 0 }));
  await time.fill('540');
  const morning = await picture('morning');
  await time.focus();
  for (let i = 0; i < 6; i++) await page.keyboard.press('PageUp');
  assert.ok((await sim()).minutes > 540);
  assert.equal(await time.getAttribute('aria-valuetext'), (await readout()).replace(' · ', ', '));
  const later = await picture('later');
  assert.ok(!morning.equals(later), 'the picture follows the time');

  // --- the windows of the viewed floor only
  await page.locator('.render-floors [data-floor=upper]').click();
  assert.deepEqual((await rows()).map((r) => r[0]!.split('.')[0]), ['upper', 'upper']);
  await page.locator('.render-floors [data-floor=all]').click();
  assert.equal((await rows()).length, 4);
  await time.fill('600');
  await frames(page, 10);
  if (shots) await page.screenshot({ path: join(shots, 'desktop.png') });

  // --- at 375 px: the controls are inside the screen and still work
  await page.setViewportSize({ width: 375, height: 740 });
  await frames(page, 10);
  for (const sel of ['[data-sim=date]', '[data-sim=time]', '[data-sun=marks]']) {
    await page.locator(sel).scrollIntoViewIfNeeded();
    const box = (await page.locator(sel).boundingBox())!;
    assert.ok(box.x >= 0 && box.x + box.width <= 375 && box.y >= 0 && box.y + box.height <= 740, `${sel} is on screen at 375 px: ${JSON.stringify(box)}`);
  }
  assert.ok(await page.locator('.render-panel').evaluate((e) => e.scrollWidth <= e.clientWidth), 'no sideways scroll in the panel');
  await time.focus();
  await page.keyboard.press('ArrowLeft');
  await page.locator('.render-panel').evaluate((e) => { e.scrollTop += e.querySelector('.sun')!.getBoundingClientRect().top - e.getBoundingClientRect().top - 4; });
  if (shots) await page.screenshot({ path: join(shots, 'phone.png') });

  // the floor buttons are clear of the view switcher
  await page.locator('.render-floors [data-floor=upper]').click();
  assert.equal((await rows()).length, 2);
  await page.locator('.render-floors [data-floor=all]').click();

  // --- nothing was an edit
  await page.evaluate(() => (window as any).studio.render.leave());
  assert.deepEqual(await editor(), before);
  assert.equal(before.yaml, HOUSE);
  assert.equal(await Bun.file(join(folder, 'house.yaml')).text(), HOUSE);
  assert.deepEqual(errors, []);
  console.log('sun: ok');
} finally {
  await browser.close();
  server.stop(true);
  await rm(folder, { recursive: true });
}
