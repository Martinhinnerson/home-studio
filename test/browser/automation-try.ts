// #429: an automation draft tried out in the simulated house. A ready-made start, what it means, the try-out in
// time order with the lamps in the view, a name that fits several (a question), a condition that does not hold,
// copy and download, opening a draft file, and 390 px in Swedish. Nothing goes to Home Assistant.
// Run with bun test/browser/automation-try.ts. Screenshots: AUTO_SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, stepTimeout, track, type Page } from './guard.ts';

stepTimeout(90000);
deadline(240000);
const tmp = await mkdtemp(join(tmpdir(), 'automation-try-'));
track(() => rm(tmp, { recursive: true, force: true }));
const shots = process.env.AUTO_SHOTS ?? join(tmp, 'shots');
await mkdir(shots, { recursive: true });
const dir = join(import.meta.dir, '../fixtures/automation-try');
const server = serveEditor(() => new Map([['trying', dir]]));
const errors: string[] = [], outside: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });

async function open(size: { width: number; height: number }, language = 'en', touch = false) {
  const context = await browser.newContext({ viewport: size, hasTouch: touch, acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] });
  await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), language);
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', (r) => {
    const u = new URL(r.url());
    if ((u.pathname.startsWith('/api/ha') && u.pathname !== '/api/ha/status') || (!['blob:', 'data:'].includes(u.protocol) && u.origin !== new URL(server.url).origin)) outside.push(r.url());
  });
  await page.goto(server.url + '?example=trying&view=floor');
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  await page.evaluate(() => (window as any).studio.render.enter());
  await page.waitForFunction(() => { const r = (window as any).studio.render; return r.shown && document.querySelector<HTMLElement>('.render-msg')?.hidden; }, null, { timeout: 60_000 });
  await page.locator('.render-auto > summary').click();
  return page;
}
const lamp = (page: Page, entity: string) => page.evaluate((e) => (window as any).studio.render.sim.state(e).state as string, entity);
const auto = (page: Page, id: string) => page.locator(`.render-auto [data-auto="${id}"]`);
const pickByText = async (page: Page, id: string, text: string) => { await auto(page, id).fill(text); await auto(page, id).press('Tab'); };

try {
  const page = await open({ width: 1400, height: 900 });
  const houseBefore = await page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  assert.match(await auto(page, 'draft-mark').innerText(), /draft.*Nothing is sent to Home Assistant/i);
  assert.match(await page.locator('.auto-result').innerText(), /Choose what starts it/);

  // a ready-made start, in words
  await auto(page, 'start').selectOption({ label: 'Lights on motion: Hall' });
  assert.equal(await auto(page, 'trigger-0-place').inputValue(), 'Hall');
  const means = await auto(page, 'means').innerText();
  assert.match(means, /Watches:.*Motion sensor \(Hall\)/);
  assert.match(means, /Switches:.*Ceiling lamp/);
  assert.doesNotMatch(await page.locator('.render-auto').innerText(), /ground\/|:motion:|made_up/, 'no internal ids');

  // tried out in the house: at 20:00 the lamp turns on, at 20:05 off
  await page.locator('[data-sim=date]').fill('2026-01-10');
  await page.locator('[data-sim=time]').evaluate((el: HTMLInputElement) => { el.value = String(20 * 60); el.dispatchEvent(new Event('input', { bubbles: true })); });
  await auto(page, 'try').click();
  const lines = page.locator('.auto-lines button');
  await lines.filter({ hasText: /Turns on Ceiling lamp/ }).first().click();
  assert.equal(await lamp(page, 'light.made_up_hall'), 'on');
  assert.equal(await lamp(page, 'light.made_up_kitchen'), 'off');
  assert.equal(await page.locator('[data-sim="lamp:light.made_up_hall"]').isChecked(), true, 'the panel follows');
  await page.screenshot({ path: join(shots, 'desktop-on.png') });
  await lines.filter({ hasText: /^20:05 +Turns off/ }).click();
  assert.equal(await lamp(page, 'light.made_up_hall'), 'off');
  const times = (await lines.allInnerTexts()).map((x) => x.slice(0, 5));
  assert.deepEqual(times, [...times].sort(), 'in time order');
  await auto(page, 'stop').click();
  assert.equal(await lines.count(), 0);
  assert.equal(await lamp(page, 'light.made_up_hall'), 'off');
  await page.waitForTimeout(2500);
  await page.screenshot({ path: join(shots, 'desktop-back.png') });
  assert.equal(await page.locator('[data-sim=time]').inputValue(), String(20 * 60), 'the house is put back');

  // YAML: copied and downloaded, marked as a draft
  await auto(page, 'copy').click();
  assert.match(await auto(page, 'note').innerText(), /Copied/);
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(copied, /^# A draft made in Home Studio/);
  assert.match(copied, /binary_sensor\.made_up_hall_motion/);
  const [dl] = await Promise.all([page.waitForEvent('download'), auto(page, 'download').click()]);
  assert.match(dl.suggestedFilename(), /^lights-on-motion-hall\.yaml$/);
  assert.equal(await readFile((await dl.path())!, 'utf8'), copied);

  // a name that fits two lamps is asked about
  await pickByText(page, 'action-0-place', 'Ceiling lamp');
  assert.match(await page.locator('.auto-ask').innerText(), /Which .Ceiling lamp. do you mean\?/);
  assert.equal(await auto(page, 'try').count(), 0, 'nothing to try until it is answered');
  await page.screenshot({ path: join(shots, 'desktop-ask.png') });
  await page.locator('.auto-ask button', { hasText: 'Ceiling lamp (Kitchen)' }).click();
  assert.equal(await auto(page, 'action-0-place').inputValue(), 'Ceiling lamp (Kitchen)');

  // a condition that does not hold: nothing happens, and why
  await auto(page, 'add-condition').selectOption('dark');
  await pickByText(page, 'condition-0-place', 'Hall');
  await auto(page, 'try-lux').fill('200');
  await auto(page, 'try-lux').press('Tab');
  await auto(page, 'try').click();
  await lines.filter({ hasText: /Nothing happens: not true that Hall is darker than 30 lx/ }).waitFor();
  assert.equal(await lamp(page, 'light.made_up_kitchen'), 'off');
  // a season ends the try-out
  await page.locator('[data-sim=season]').selectOption('winter');
  assert.equal(await lines.count(), 0);
  await auto(page, 'try').click();
  assert.equal(await page.locator('[data-sim=season]').inputValue(), 'off', 'trying shows the states again');

  // a draft file (as the command line or the chat agent writes them) opens in the form
  await writeFile(join(tmp, 'd.yaml'), 'format: home-studio-automation\nversion: 1\nname: door\ntitle: Door light\ntrigger:\n  - opened: Front door\nactions:\n  - turn_on: hall\n');
  await auto(page, 'file').setInputFiles(join(tmp, 'd.yaml'));
  await page.waitForFunction(() => document.querySelector<HTMLInputElement>('[data-auto=title]')?.value === 'Door light');
  assert.equal(await auto(page, 'trigger-0-place').inputValue(), 'Front door');
  await writeFile(join(tmp, 'bad.yaml'), 'hello: [');
  await auto(page, 'file').setInputFiles(join(tmp, 'bad.yaml'));
  assert.match(await auto(page, 'note').innerText(), /not an automation draft/);

  // Render never edited the house
  assert.equal(await page.evaluate(() => (window as any).studio.ed.doc.toString()), houseBefore);
  await page.context().close();

  // phone width, Swedish
  const phone = await open({ width: 390, height: 844 }, 'sv', true);
  await auto(phone, 'start').selectOption('0');
  await phone.locator('.auto-result [data-auto=try]').click();
  await phone.locator('.auto-lines button').first().waitFor();
  await phone.locator('.auto-result').scrollIntoViewIfNeeded();
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth) <= 390);
  assert.ok(await phone.locator('.render-panel').evaluate((el) => el.scrollWidth <= el.clientWidth + 1), 'the panel does not scroll sideways');
  await phone.screenshot({ path: join(shots, 'phone-sv-lines.png') });
  await phone.locator('.render-auto').evaluate((el) => el.scrollIntoView());
  await phone.screenshot({ path: join(shots, 'phone-sv-form.png') });

  assert.deepEqual(outside, [], 'no Home Assistant request, nothing outside');
  assert.deepEqual(errors, []);
  console.log('automation-try: ok, screenshots in ' + shots);
} finally {
  await browser.close();
  server.stop(true);
}
