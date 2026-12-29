// #430: the inspector's installation history (replace, confirm, cancel, earlier, correct, remove; the link warning; one
// undo step each) and where the measurements come from (never a value or a mark). A made-up house with made-up
// entities; no Home Assistant. Run with bun test/browser/install-history.ts. Screenshots: INSTALL_SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { answerAsks } from './ask.ts';
import { chromium, serveEditor, track } from './guard.ts';
import { closeSettings, openSection, unfold } from './sections.ts';

const dir = await mkdtemp(join(tmpdir(), 'install-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.INSTALL_SHOTS ?? join(dir, 'shots');
await mkdir(shots, { recursive: true });
await writeFile(join(dir, 'house.yaml'), `house: Histories   # keep me
site: {ground: false}
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, confirmed: [length]}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true, openings: [{type: door, offset: 2, width: 0.9}]}
    rooms:
      - {key: hall, name: Hall, rects: [[0, 0, 8, 6]]}
    lamps:
      - {id: hall_lamp, name: Hall lamp, kind: ceiling, at: [4, 3], entity: light.demo_hall}   # the point
`);
const server = serveEditor(() => new Map([['histories', dir]]));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
});

async function open(size: { width: number; height: number }, language = 'en', touch = false) {
  const context = await browser.newContext({ viewport: size, hasTouch: touch });
  await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), language);
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/ha/**', (r) => r.fulfill({ status: 404, body: '{}' }));   // never a real Home Assistant
  await page.goto(server.url + '?example=histories&view=plan');
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
  return page;
}
try {
  const page = await open({ width: 1280, height: 900 });
  const ask = await answerAsks(page), asked = ask.asked;
  const settle = () => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  const ready = async () => { await page.waitForFunction(() => (window as any).studio.ed.ready); await settle(); };
  const text = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  const lamp = () => page.evaluate(() => (window as any).studio.ed.raw.floors[0].lamps[0]);
  const wall = () => page.evaluate(() => (window as any).studio.ed.raw.floors[0].walls[0]);
  const select = async (ref: { uid?: string; src?: string }) => { await page.evaluate((r) => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom(r)); }, ref); await settle(); };
  const undo = async () => { await page.locator('#panel h3').first().click(); await page.keyboard.press('Control+z'); await ready(); };
  const sec = page.locator('[data-history=installs]');
  const form = page.locator('[data-install-form]');
  const act = async (name: string, scope = sec) => { await scope.locator(`[data-act=${name}]`).first().click(); await ready(); };
  const save = async () => { await form.locator('button[type=submit]').click(); await ready(); };

  await select({ uid: 'hall_lamp' });
  assert.equal(await sec.getAttribute('open'), null, 'collapsed until opened');
  await sec.locator('summary').click();
  assert.match(await sec.innerText(), /light\.demo_hall[\s\S]*since date not known/);

  // --- replace: the date stays empty, the link is warned about, saying no changes nothing -------------------------
  const start = await text();
  await act('replace');
  assert.equal(await form.locator('#install-from').inputValue(), '', 'no date is invented');
  await form.locator('#install-entity').fill('light.demo_new');
  await form.locator('#install-device').fill('New bulb');
  await form.locator('#install-from').fill('soon');
  await save();
  assert.match(await form.innerText(), /is not a date/);
  await form.locator('#install-from').fill('2026-03');
  ask.answer = false;
  await save();
  assert.match(asked.at(-1)!, /linked to light\.demo_hall\. It will not be linked to anything/);
  assert.equal(await text(), start);
  assert.equal(await form.locator('#install-device').inputValue(), 'New bulb', 'the form is kept');
  ask.answer = true;
  await page.screenshot({ path: join(shots, 'desktop-replace.png') });
  await save();
  let v = await lamp();
  assert.equal(v.entity, undefined);
  assert.deepEqual(v.installs, [{ entity: 'light.demo_hall', to: '2026-03' }, { entity: 'light.demo_new', device: 'New bulb', from: '2026-03', confirmed: false }]);
  assert.match(await sec.innerText(), /Waiting for confirmation[\s\S]*New bulb \(light\.demo_new\)/i);
  assert.equal(await page.locator('#properties input[data-ha=entity]').getAttribute('readonly'), '', 'the history decides the link');
  assert.match(await text(), /# keep me[\s\S]*# the point/);
  await page.screenshot({ path: join(shots, 'desktop-waiting.png') });

  // --- confirm, one undo step; cancelling gives the old one back ----------------------------------------------------
  await act('confirm');
  assert.match(asked.at(-1)!, /not linked to anything\. It will be linked to light\.demo_new/);
  assert.equal((await lamp()).entity, 'light.demo_new');
  await undo();
  assert.equal((await lamp()).entity, undefined);
  await act('cancel-replacement');
  assert.equal((await lamp()).entity, 'light.demo_hall');
  assert.equal((await lamp()).installs.length, 1);
  await undo(); await undo();
  assert.equal(await text(), start, 'each change was one undo step');

  // --- link now, an earlier one, correct and remove ------------------------------------------------------------------
  await act('replace');
  await form.locator('#install-entity').fill('light.demo_new');
  await form.locator('#install-link').check();
  await save();
  assert.match(asked.at(-1)!, /light\.demo_hall\. It will be linked to light\.demo_new instead/);
  assert.equal((await lamp()).entity, 'light.demo_new');
  let n = asked.length;
  await act('earlier');
  await form.locator('#install-entity').fill('light.demo_first');
  await form.locator('#install-from').fill('2019');
  await save();
  assert.equal(asked.length, n, 'no change of link, no question');
  assert.deepEqual((await lamp()).installs.find((i: any) => i.entity === 'light.demo_first'), { entity: 'light.demo_first', from: '2019', to: 'unknown' });
  const first = sec.locator('li', { hasText: 'light.demo_first' });
  await act('correct', first);
  await form.locator('#install-to').fill('2018');
  await save();
  assert.match(await form.innerText(), /cannot be removed before/);
  await form.locator('#install-to').fill('2022-06-30');
  await form.locator('#install-note').fill('came with the house');
  await save();
  assert.match(await first.innerText(), /2019 to 2022-06-30[\s\S]*came with the house/);
  await page.screenshot({ path: join(shots, 'desktop-history.png') });
  n = (await lamp()).installs.length;
  await act('remove', first);
  assert.equal((await lamp()).installs.length, n - 1);
  await undo();
  assert.equal((await lamp()).installs.length, n);

  // --- a door can hold one too --------------------------------------------------------------------------------------
  await select({ src: 'ground.walls[3].openings[0]' });
  if (!(await sec.getAttribute('open') !== null)) await sec.locator('summary').click();
  assert.match(await sec.innerText(), /No device here now/);
  await act('replace');
  await form.locator('#install-entity').fill('binary_sensor.demo_door');
  await form.locator('#install-link').check();
  await save();
  assert.equal(await page.evaluate(() => (window as any).studio.ed.raw.floors[0].walls[3].openings[0].door.entity), 'binary_sensor.demo_door');

  // --- sources: a confirmed length keeps its value and its mark -----------------------------------------------------
  await select({ src: 'ground.walls[0]' });
  assert.equal(await sec.count(), 0, 'a wall holds no device');
  const sources = page.locator('[data-history=sources]');
  await sources.locator('summary').click();
  const length = sources.locator('[data-quantity=length]');
  assert.match(await length.innerText(), /Confirmed: the value is locked/);
  assert.deepEqual(await length.locator('option').allInnerTexts(), ['Confirmed', 'Measured', 'Specified', 'From Home Assistant']);
  const before = await wall();
  await length.locator('select').selectOption('measured');
  await ready();
  await length.locator('input').fill('2026-03-02');
  await page.keyboard.press('Tab');
  await ready();
  await sources.locator('[data-quantity=height] select').selectOption('imported');
  await ready();
  const { provenance, ...rest } = await wall();
  assert.deepEqual(rest, before);
  assert.deepEqual(provenance, { length: { kind: 'measured', date: '2026-03-02' }, height: 'imported' });
  await sources.scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, 'desktop-sources.png') });
  await undo();
  assert.equal((await wall()).provenance.height, undefined);

  // --- the house's summary in House settings, and the floor's own in the House tab -------------------------------------------------------------------------------------
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await page.locator('#panel-tabs [data-tab=house]').click();
  const figures = await openSection(page, 'measured');
  assert.match(await figures.innerText(), /Wall lengths: 1 of 4 confirmed or measured/);
  await closeSettings(page);
  const house = page.locator('[data-history=floor-sources]');
  await unfold(page, '[data-history=floor-sources]');
  await house.locator('[data-quantity=height] select').selectOption('measured');
  await ready();
  assert.equal(await page.evaluate(() => (window as any).studio.ed.raw.floors[0].provenance.height), 'measured');
  await house.scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, 'desktop-house.png') });

  // --- phone width, in Swedish ---------------------------------------------------------------------------------------
  const phone = await open({ width: 390, height: 844 }, 'sv', true);
  await answerAsks(phone);
  const pick = (ref: object) => phone.evaluate((r) => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom(r)); }, ref);
  await pick({ uid: 'hall_lamp' });
  await phone.locator('#sheet-line').tap();           // the low sheet names the selection; open it (#577)
  const ps = phone.locator('[data-history=installs]');
  await ps.locator('summary').tap();
  await ps.locator('[data-act=replace]').tap();
  await ps.locator('#install-entity').fill('light.demo_new');
  await ps.locator('button[type=submit]').scrollIntoViewIfNeeded();
  await phone.screenshot({ path: join(shots, 'phone-replace-sv.png') });
  await ps.locator('button[type=submit]').tap();
  await ps.locator('[data-act=confirm]').waitFor();
  await ps.locator('[data-act=confirm]').scrollIntoViewIfNeeded();
  await phone.screenshot({ path: join(shots, 'phone-history-sv.png') });
  await pick({ src: 'ground.walls[0]' });
  const pso = phone.locator('[data-history=sources]');
  await pso.locator('summary').tap();
  await pso.locator('[data-quantity=angle]').scrollIntoViewIfNeeded();
  await phone.screenshot({ path: join(shots, 'phone-sources-sv.png') });
  const wide = await phone.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(wide <= 390, `page is ${wide}px wide`);
  const spill = await phone.evaluate(() => [...document.querySelectorAll('.history-sec *')].filter((e) => e.getBoundingClientRect().right > 390.5).map((e) => e.tagName));
  assert.deepEqual(spill, []);

  assert.deepEqual(errors, []);
  console.log('install-history: ok, screenshots in ' + shots);
} finally {
  await browser.close();
  server.stop(true);
}
