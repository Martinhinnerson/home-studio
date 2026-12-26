// The House tab's "Move up", "Move down" and "Delete this floor…" (#754): a floor is added, moved, deleted and undone,
// what the command refuses is greyed with the reason, a question lists what goes, and Search has the same three.
// Also the small things of #753: the heading in Settings, the Devices tool's icon and Swedish "Måttenheter".
// Run with bun test/browser/floor-manage.ts. Screenshots: FLOOR_MANAGE_SHOTS (default a temporary folder).
import { strict as assert } from 'node:assert';
import { cpSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor, type Page } from './guard.ts';

const dir = mkdtempSync(join(tmpdir(), 'floor-manage-')), shots = process.env.FLOOR_MANAGE_SHOTS ?? dir;
mkdirSync(shots, { recursive: true });
cpSync(join(import.meta.dir, '../../examples/small-villa'), dir, { recursive: true });
const server = serveEditor(() => new Map([['villa', dir]])), errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch((e) => { server.stop(true); throw e; });

const ids = (p: Page) => p.evaluate(() => ((window as any).studio.ed.raw.floors as any[]).map((f) => String(f.id)));
const text = (p: Page) => p.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const shown = (p: Page) => p.evaluate(() => { const s = (window as any).studio; return s.vp.floors[s.vp.floor]?.id as string; });
const built = async (p: Page) => {
  await p.waitForFunction(() => (window as any).studio?.ed.ready);
  assert.equal(await p.evaluate(() => (window as any).studio.ed.error), null);
};
const open = async (p: Page, floor: string) => {
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${server.url}?example=villa&view=plan&floor=${floor}`);
  await built(p);
};
const settings = async (p: Page) => {
  await p.locator('[data-tab=house]').click();
  const own = p.locator('[data-house-more=floor]');
  if (!await own.evaluate((d) => (d as HTMLDetailsElement).open)) await own.locator('> summary').click();
  await p.locator('[data-floor-act=delete]').waitFor();
  await p.locator('[data-floor-buttons]').scrollIntoViewIfNeeded();
};
const button = (p: Page, act: string) => p.locator(`[data-floor-act=${act}]`);
const notes = (p: Page) => p.locator('[data-floor-buttons] .sub').allInnerTexts();
const goTo = async (p: Page, floor: string) => {
  await p.locator(`#floors button[data-key="floor ${floor}"]`).click();
  await p.waitForFunction((id) => { const s = (window as any).studio; return s.vp.floors[s.vp.floor]?.id === id; }, floor);
};
const undo = async (p: Page, was: string) => { await p.click('#undo'); assert.equal(await text(p), was); await built(p); };
const dialog = (p: Page) => p.locator('dialog[data-ask-dialog]');
const ask = async (p: Page) => {
  await button(p, 'delete').click();
  await dialog(p).waitFor();
  return dialog(p).innerText();
};

try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  await open(page, 'upper');
  await settings(page);
  // the stair from the ground floor leads up here, and it is the top floor
  assert.equal(await button(page, 'delete').isDisabled(), true);
  assert.equal(await button(page, 'up').isDisabled(), true);
  assert.equal(await button(page, 'down').isDisabled(), false);
  assert.match((await notes(page)).join(' '), /Stairs on Ground floor lead up to this floor/);
  await page.screenshot({ path: join(shots, 'greyed-1280-en.png') });

  // add, move, undo
  const start = await text(page);
  await page.locator('[data-floor-above=empty]').click();
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors.length === 5);
  await built(page);
  await goTo(page, 'floor3');
  await settings(page);
  const added = await text(page);
  await button(page, 'down').click();
  await built(page);
  assert.deepEqual(await ids(page), ['ground', 'floor3', 'upper', 'garage', 'roof']);
  assert.equal(await shown(page), 'floor3', 'the moved floor stays on show');
  assert.match(await page.locator('#toast').innerText(), /Floor 3 is now below Upper floor/);
  await undo(page, added);
  await goTo(page, 'floor3');
  await settings(page);

  // delete the added floor: asks, Cancel changes nothing
  assert.match(await ask(page), /The floor is empty/);
  await dialog(page).locator('[data-ask=cancel]').click();
  assert.equal(await text(page), added);
  await ask(page);
  await dialog(page).locator('[data-ask=ok]').click();
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors.length === 4);
  await built(page);
  assert.equal(await shown(page), 'upper', 'the floor below is shown');
  await undo(page, added);
  await page.click('#undo');
  assert.equal(await text(page), start);
  await built(page);

  // a floor full of things: the question says how much goes
  await goTo(page, 'ground');
  await settings(page);
  const question = await ask(page);
  assert.match(question, /Delete “Ground floor”\?/);
  assert.match(question, /10 walls, 5 rooms, 1 stair, \d+ things/);
  assert.match(question, /\d+ Home Assistant links are removed/);
  assert.match(question, /The floors above stay at their height/);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-ask')), 'cancel');
  await page.screenshot({ path: join(shots, 'question-1280-en.png') });
  await dialog(page).locator('[data-ask=ok]').click();
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors.length === 3);
  await built(page);
  assert.equal(await shown(page), 'upper');
  await page.screenshot({ path: join(shots, 'deleted-1280-en.png') });
  await undo(page, start);

  // a detached building's only floor takes the building with it
  await goTo(page, 'garage');
  await settings(page);
  assert.equal(await button(page, 'up').isDisabled(), true);
  assert.equal(await button(page, 'down').isDisabled(), true);
  assert.match((await notes(page)).join(' '), /no other floor to change places with/);
  assert.match(await ask(page), /the only floor of Garage, so the building goes too/);
  await dialog(page).locator('[data-ask=ok]').click();
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors.length === 3);
  await built(page);
  assert.equal(await shown(page), 'ground');
  await undo(page, start);

  // Search has the three, greyed with the same reason
  await goTo(page, 'upper');
  await page.keyboard.press('Control+k');
  await page.locator('#find-input').fill('delete floor');
  const row = page.locator('#find .cmd-row[data-command=floor-delete]');
  await row.waitFor();
  assert.equal(await row.getAttribute('aria-disabled'), 'true');
  assert.match(await row.innerText(), /Stairs on Ground floor/);
  await page.locator('#find-input').fill('move floor down');
  await page.locator('#find .cmd-row[data-command=floor-down]').click();
  await built(page);
  assert.deepEqual(await ids(page), ['upper', 'ground', 'garage', 'roof']);
  await undo(page, start);

  // a confirmed level above keeps the floor under it: the command's own guard, said before pressing
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.edit((d: any) => d.set(['floors', 1, 'confirmed'], ['z'])); });
  await built(page);
  await goTo(page, 'ground');
  await settings(page);
  assert.equal(await button(page, 'up').isDisabled(), true);
  assert.match((await notes(page)).join(' '), /confirmed/);
  await page.click('#undo');
  await built(page);

  // a design alternative is only looked at: no buttons, and Search says why
  await page.evaluate(() => { const { ed } = (window as any).studio; void ed.showAlternative('Other', ed.doc.toString()); });
  await built(page);
  assert.equal(await page.locator('[data-floor-act]').count(), 0);
  await page.keyboard.press('Control+k');
  await page.locator('#find-input').fill('delete floor');
  await row.waitFor();
  assert.match(await row.innerText(), /Go back to the house/);
  await page.keyboard.press('Escape');
  await page.evaluate(() => (window as any).studio.ed.leaveAlternative());
  await built(page);

  // #753: the Devices tool has its own icon, and what is in the walls is a row of Show, not of Settings (#755)
  assert.equal(await page.locator('#tools [data-tool=devices] use').getAttribute('href'), '#i-devices');
  assert.equal(await page.locator('svg symbol#i-devices').count(), 1);
  await page.click('#settings-button');
  assert.doesNotMatch(await page.locator('#settings-menu').innerText(), /in the walls/);
  assert.match(await page.locator('#show-list [data-show=walls-hidden]').evaluate((e) => e.textContent!), /What is in the walls/);
  await page.screenshot({ path: join(shots, 'settings-1280-en.png') });

  // Swedish, dark, on a phone
  const phone = await (await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })).newPage();
  await phone.addInitScript(() => { try { localStorage.setItem('home-studio:language', 'sv'); localStorage.setItem('home-studio:theme', 'dark'); } catch { /* none */ } });
  await open(phone, 'ground');
  await settings(phone);
  assert.equal(await button(phone, 'delete').innerText(), 'Ta bort våningen…');
  await phone.screenshot({ path: join(shots, 'buttons-390-sv.png') });
  const sv = await ask(phone);
  assert.match(sv, /Följer med: 10 väggar, 5 rum, 1 trappa/);
  await phone.screenshot({ path: join(shots, 'question-390-sv.png') });
  await dialog(phone).locator('[data-ask=cancel]').tap();
  await phone.click('#settings-button');
  await phone.locator('#units-choice').scrollIntoViewIfNeeded();
  assert.match(await phone.locator('#settings-menu').innerText(), /Måttenheter/);
  await phone.screenshot({ path: join(shots, 'settings-390-sv.png') });
  await phone.keyboard.press('Escape');
  await phone.keyboard.press('Control+k');
  const first = async (q: string) => {
    await phone.locator('#find-input').fill(q);
    return phone.locator('#find .cmd-row').first().getAttribute('data-command');
  };
  await phone.locator('#find-input').waitFor();
  assert.equal(await first('enheter'), 'tool:devices');
  assert.match((await first('måttenheter'))!, /^units:/);
  await phone.screenshot({ path: join(shots, 'search-390-sv.png') });

  assert.deepEqual(errors, []);
  console.log('floor-manage ok');
} finally {
  await browser.close();
  server.stop(true);
}
