// #429: an automation draft tried out in the simulated house. A ready-made start, what it means, the try-out in
// time order with the lamps in the view, a name that fits several (a question), a condition that does not hold,
// copy and download, opening a draft file, and 390 px in Swedish. #286: the sentence, a start from a selected lamp and
// from the search, pointing in the house, reasons, saved drafts (save, open, copy, rename, delete), a removed target,
// the comparison with the rule. A fake Home Assistant is configured the whole time and never gets a service call.
// Run with bun test/browser/automation-try.ts. Screenshots: AUTO_SHOTS.
import { strict as assert } from 'node:assert';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { answerAsks } from './ask.ts';
import { FAKE_TOKEN, startFakeHa } from '../ha-fake.ts';
import { chromium, deadline, serveEditor, stepTimeout, track, type Page } from './guard.ts';

stepTimeout(30000);
deadline(300000);
const tmp = await mkdtemp(join(tmpdir(), 'automation-try-'));
track(() => rm(tmp, { recursive: true, force: true }));
const shots = process.env.AUTO_SHOTS ?? join(tmp, 'shots');
await mkdir(shots, { recursive: true });
const dir = join(tmp, 'trying');                        // a copy: drafts are saved beside the house
await mkdir(dir);
await copyFile(join(import.meta.dir, '../fixtures/automation-try/house.yaml'), join(dir, 'house.yaml'));
const ha = track(startFakeHa());
process.env.HA_URL = ha.url; process.env.HA_TOKEN = FAKE_TOKEN;
const server = serveEditor(() => new Map([['trying', dir]]), 0, true);
const errors: string[] = [], outside: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });

let asks!: Awaited<ReturnType<typeof answerAsks>>;
async function open(size: { width: number; height: number }, language = 'en', touch = false, answer = true) {
  const context = await browser.newContext({ viewport: size, hasTouch: touch, acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] });
  await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), language);
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', (r) => {
    const u = new URL(r.url());
    if ((u.pathname.startsWith('/api/ha') && !(r.method() === 'GET' && ['/api/ha/status', '/api/ha/entities', '/api/ha/links'].includes(u.pathname))) || (!['blob:', 'data:'].includes(u.protocol) && u.origin !== new URL(server.url).origin)) outside.push(r.url());
  });
  if (answer) asks = await answerAsks(page);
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

  assert.equal(await auto(page, 'sentence').innerText(), 'When there is motion in …: turn on ….');

  // a ready-made start, in words
  await auto(page, 'start').selectOption({ label: 'Lights on motion: Hall' });
  assert.equal(await auto(page, 'trigger-0-place').inputValue(), 'Hall');
  const means = await auto(page, 'means').innerText();
  assert.match(means, /Watches:.*Motion sensor \(Hall\)/);
  assert.match(means, /Switches:.*Ceiling lamp/);
  assert.doesNotMatch(await page.locator('.render-auto').innerText(), /ground\/|:motion:|made_up/, 'no internal ids');

  assert.equal(await auto(page, 'sentence').innerText(), 'When there is motion in Hall: turn on the lamps in Hall, and off again after 5 minutes. If it happens again while waiting, the wait starts over.');

  // tried out in the house: at 20:00 the lamp turns on, at 20:05 off
  await page.locator('[data-sim=date]').fill('2026-01-10');
  await page.locator('[data-sim=time]').evaluate((el: HTMLInputElement) => { el.value = String(20 * 60); el.dispatchEvent(new Event('input', { bubbles: true })); });
  await auto(page, 'try').click();
  const lines = page.locator('.auto-lines button');
  await lines.filter({ hasText: /Turns on Ceiling lamp/ }).first().click();
  assert.equal(await lamp(page, 'light.made_up_hall'), 'on');
  assert.equal(await lamp(page, 'light.made_up_kitchen'), 'off');
  assert.equal(await page.locator('[data-sim="lamp:light.made_up_hall"]').isChecked(), true, 'the panel follows');
  assert.match(await page.locator('.auto-badge').innerText(), /^Simulation 20:00 +Turns on Ceiling lamp.*Nothing changes in the real house/s);
  assert.match(await auto(page, 'compare').innerText(), /did everything the rule says:\s*✓ Turn on Ceiling lamp \(Hall\) 20:00\s*✓ Wait 5 minutes 20:00\s*✓ Turn off Ceiling lamp \(Hall\) 20:05/);
  await auto(page, 'compare').scrollIntoViewIfNeeded();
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

  assert.equal(await page.locator('.auto-badge').isVisible(), false);

  // YAML: copied and downloaded, marked as a draft
  await page.locator('[data-auto=yaml] > summary').click();
  assert.match(await auto(page, 'yaml-text').innerText(), /light\.made_up_hall/);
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

  // --- #286 ---
  // what is not offered is refused in plain words
  await writeFile(join(tmp, 'no.yaml'), 'trigger:\n  - motion: Hall\nactions:\n  - notify: phone\n');
  await auto(page, 'file').setInputFiles(join(tmp, 'no.yaml'));
  await page.waitForFunction(() => /asks for “notify”, which Home Studio does not offer/.test(document.querySelector('[data-auto=note]')?.textContent ?? ''));

  // an unlinked lamp: why it cannot be chosen
  await pickByText(page, 'action-0-place', 'Spare lamp');
  assert.match(await auto(page, 'no').innerText(), /Spare lamp is not linked to Home Assistant/);
  await page.locator('[data-auto=action-0-place-without] > summary').click();
  assert.match(await auto(page, 'action-0-place-without').innerText(), /1 is not linked.*Spare lamp/s);
  await auto(page, 'no').scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, 'desktop-no.png') });

  // pointing: Escape stops it and stays in Render; a click on the lamp in the house chooses it
  await auto(page, 'action-0-place-point').click();
  await page.keyboard.press('Escape');
  assert.equal(await auto(page, 'pointing').count(), 0);
  assert.equal(await page.evaluate(() => (window as any).studio.render.active), true);
  await auto(page, 'action-0-place-point').click();
  const onScreen = (at: [number, number, number]) => page.evaluate((p) => {     // where a point of the house is drawn
    const core = (window as any).studio.render.viewer.core, cam = core._camera, c = document.querySelector('.render-canvas canvas')!.getBoundingClientRect();
    cam.updateMatrixWorld();
    const v = cam.position.clone().set(p[0], p[2], -p[1]).project(cam);
    return { x: c.x + (v.x + 1) / 2 * c.width, y: c.y + (1 - v.y) / 2 * c.height };
  }, at);
  const kitchen = await onScreen([2.5, 3, 2.4]);
  await page.mouse.click(kitchen.x, kitchen.y);
  await page.waitForFunction(() => document.querySelector<HTMLInputElement>('[data-auto=action-0-place]')?.value === 'Ceiling lamp (Kitchen)');
  // where a room is wanted, a lamp in it stands for it; a room that does not fit says why, and pointing goes on
  await auto(page, 'trigger-0-kind').selectOption('motion');
  await auto(page, 'trigger-0-place-point').click();
  await page.mouse.click(kitchen.x, kitchen.y);
  await page.waitForFunction(() => /Kitchen has no motion sensor linked.*Click something else/.test(document.querySelector('[data-auto=pointing]')?.textContent ?? ''));
  const hall = await onScreen([6.5, 3, 2.4]);
  await page.mouse.click(hall.x, hall.y);
  await page.waitForFunction(() => document.querySelector<HTMLInputElement>('[data-auto=trigger-0-place]')?.value === 'Hall');

  // the hall-motion rule: saved, and there after leaving Render
  await auto(page, 'start').selectOption({ label: 'Lights on motion: Hall' });
  await asks.until(1);
  assert.match(asks.last(), /Leave this draft\?/);
  await auto(page, 'save').click();
  await page.locator('[data-kept=lights-on-motion-hall]').waitFor();
  assert.deepEqual(await readdir(join(dir, 'house.automations')), ['lights-on-motion-hall.yaml']);
  assert.equal(await auto(page, 'save').isDisabled(), true, 'nothing left to save');
  await page.locator('[data-auto=install] > summary').click();
  assert.match(await auto(page, 'install').innerText(), /never installs anything.*resolve lights-on-motion-hall.*install lights-on-motion-hall --reviewed/s);
  await auto(page, 'action-0-brightness').fill('40');
  await auto(page, 'action-0-brightness').press('Tab');
  await auto(page, 'save').click();
  await page.waitForFunction(() => document.querySelector('[data-auto=note]')?.textContent === 'Saved.');
  assert.match(await readFile(join(dir, 'house.automations/lights-on-motion-hall.yaml'), 'utf8'), /brightness: 40/);

  // copy, rename, delete (asked first)
  await auto(page, 'copy-lights-on-motion-hall').click();
  await page.locator('[data-kept=lights-on-motion-hall-copy]').waitFor();
  asks.text = 'Evening hall';
  await auto(page, 'rename-lights-on-motion-hall-copy').click();
  await page.waitForFunction(() => document.querySelector('[data-kept=lights-on-motion-hall-copy] button')?.textContent === 'Evening hall');
  asks.text = null;
  await auto(page, 'open-lights-on-motion-hall').scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, 'desktop-saved.png') });
  asks.answer = false;
  await auto(page, 'delete-lights-on-motion-hall-copy').click();
  await asks.until(3);
  assert.match(asks.last(), /Delete “Evening hall”\?/);
  assert.equal(await page.locator('[data-kept]').count(), 2, 'Cancel keeps it');
  asks.answer = true;
  await auto(page, 'delete-lights-on-motion-hall-copy').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-kept]').length === 1);

  // a clock time that never fits the conditions
  await auto(page, 'trigger-0-kind').selectOption('time');
  await auto(page, 'trigger-0-time').fill('12:00');
  await auto(page, 'trigger-0-time').press('Tab');
  await auto(page, 'add-condition').selectOption('between');
  assert.match(await page.locator('[data-row=trigger-0] .auto-problem').innerText(), /never happens while the conditions hold/);
  // #652: sunset to a time the sun passes during the year is within one day, says so, and shows the day's sun
  await auto(page, 'condition-0-to-time').fill('17:00');
  await auto(page, 'condition-0-to-time').press('Tab');
  assert.match(await auto(page, 'sentence').innerText(), /only if it is after sunset and before 17:00 on the same day/);
  assert.match(await page.locator('[data-row=conditions-0] .auto-problem').allInnerTexts().then((x) => x.join(' ')), /Part of the year the sun sets after 17:00\. Then this period is empty, so nothing happens\./);
  assert.match(await auto(page, 'try-sun').innerText(), /^Sun at the house on 2026-\d\d-\d\d: sunrise \d\d:\d\d and sunset \d\d:\d\d\.$/);
  await page.locator('[data-row=conditions-0]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, 'desktop-sunset.png') });
  await auto(page, 'try-sun').scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, 'desktop-sunset-try.png') });
  assert.equal(await page.evaluate(() => (window as any).studio.ed.doc.toString()), houseBefore, 'none of this edited the house');

  // out of Render: from the lamp itself, by the menu's entry in the search
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !(window as any).studio.render.active);
  const select = (uid: string) => page.evaluate((u) => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: u })); }, uid);
  const command = async (text: string) => { await page.keyboard.press('ControlOrMeta+k'); await page.keyboard.type(text); await page.keyboard.press('Enter'); };
  await select('spare');
  await command('Automation with this');
  await page.waitForFunction(() => /Spare lamp is not linked to Home Assistant/.test(document.body.innerText));
  assert.equal(await page.evaluate(() => (window as any).studio.render.active), false, 'an unlinked lamp says why instead');
  await select('hall_lamp');
  await command('Automation with this');
  await page.waitForFunction(() => (document.querySelector('[data-auto=sentence]')?.textContent ?? '').startsWith('When there is motion in Hall: turn on Ceiling lamp (Hall)'), null, { timeout: 60_000 });

  // a target removed from the house is named in its row, in the open draft and in the list
  await auto(page, 'open-lights-on-motion-hall').click();
  await page.waitForFunction(() => document.querySelector<HTMLInputElement>('[data-auto=action-0-brightness]')?.value === '40');
  await pickByText(page, 'action-0-place', 'Ceiling lamp (Hall)');
  await auto(page, 'save').click();
  await page.waitForFunction(() => document.querySelector('[data-auto=note]')?.textContent === 'Saved.');
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.edit((d: any) => { const i = ed.raw.floors[0].lamps.findIndex((l: any) => l.id === 'hall_lamp'); d.remove(['floors', 0, 'lamps', i]); }); });
  const gone = page.locator('[data-row=actions-0] .auto-problem');
  await gone.waitFor();
  assert.match(await gone.innerText(), /^Ceiling lamp is no longer in the house\.$/);
  assert.match(await page.locator('[data-kept=lights-on-motion-hall] .auto-problem').innerText(), /is missing/);
  assert.equal(await auto(page, 'try').count(), 0);
  await gone.scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, 'desktop-removed.png') });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await page.screenshot({ path: join(shots, 'desktop-dark.png') });
  await page.evaluate(() => (window as any).studio.ed.undo());
  await gone.waitFor({ state: 'detached' });

  // Render never edited the house
  assert.equal(await page.evaluate(() => (window as any).studio.ed.doc.toString()), houseBefore);
  await page.context().close();

  // phone width, Swedish
  const phone = await open({ width: 390, height: 844 }, 'sv', true, false);
  await auto(phone, 'start').selectOption('0');
  assert.match(await auto(phone, 'sentence').innerText(), /^När det är rörelse i Hall: slå på lamporna i Hall, och av igen efter 5 minuter\./);
  await phone.locator('.auto-result [data-auto=try]').click();
  await phone.locator('.auto-lines button').first().waitFor();
  await auto(phone, 'add-condition').selectOption('between');
  await auto(phone, 'condition-0-to-time').fill('17:00');
  await auto(phone, 'condition-0-to-time').press('Tab');
  assert.match(await auto(phone, 'sentence').innerText(), /det är efter solnedgången och före 17:00 samma dag|det är efter .+ och före 17:00 samma dag/);
  await phone.locator('[data-row=conditions-0]').evaluate((el) => el.scrollIntoView());
  assert.ok(await phone.locator('.render-panel').evaluate((el) => el.scrollWidth <= el.clientWidth + 1), 'the warning does not widen the panel');
  await phone.screenshot({ path: join(shots, 'phone-sv-sunset.png') });
  await auto(phone, 'try-sun').evaluate((el) => el.scrollIntoView());
  await phone.screenshot({ path: join(shots, 'phone-sv-sunset-try.png') });
  await auto(phone, 'remove-conditions-0').click();
  await phone.locator('.auto-result [data-auto=try]').click();
  await phone.locator('.auto-lines button').first().waitFor();
  await phone.locator('.auto-result').scrollIntoViewIfNeeded();
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth) <= 390);
  assert.ok(await phone.locator('.render-panel').evaluate((el) => el.scrollWidth <= el.clientWidth + 1), 'the panel does not scroll sideways');
  await phone.screenshot({ path: join(shots, 'phone-sv-lines.png') });
  await phone.locator('.render-auto').evaluate((el) => el.scrollIntoView());
  await phone.screenshot({ path: join(shots, 'phone-sv-form.png') });
  // Escape in the question answers it: the draft stays, and so does Render
  await auto(phone, 'action-0-brightness').fill('30');
  await auto(phone, 'action-0-brightness').press('Tab');
  await auto(phone, 'start').selectOption('empty');
  await phone.locator('dialog[data-ask-dialog]').waitFor();
  await phone.keyboard.press('Escape');
  await phone.locator('dialog[data-ask-dialog]').waitFor({ state: 'detached' });
  assert.equal(await phone.evaluate(() => (window as any).studio.render.active), true);
  assert.equal(await auto(phone, 'action-0-brightness').inputValue(), '30');

  assert.deepEqual(ha.calls, [], 'no service call reached Home Assistant');
  assert.ok(!ha.received.some((m) => m.type === 'call_service'));
  assert.deepEqual(outside, [], 'nothing sent to Home Assistant (the editor reads the list of entities and the links of the house), nothing outside');
  assert.deepEqual(errors, []);
  console.log('automation-try: ok, screenshots in ' + shots);
} finally {
  await browser.close();
  server.stop(true);
  ha.stop();                                             // else the process stays open
}
