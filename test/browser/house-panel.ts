// #129: House settings (#868): house name, language (with the id-rename warning), defaults and site
// scalars, through house.set and site.set; each edit is one undo step.
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { answerAsks } from './ask.ts';
import { chromium, serveEditor } from './guard.ts';
import { closeSettings, openSection } from './sections.ts';

const shots = process.env.SHOT_DIR;
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });
try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  page.on('pageerror', e => errors.push(e.message));
  const ask = await answerAsks(page), dialogs = ask.asked;
  await page.goto(server.url + '?example=workshop&view=floor');
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  const raw = () => page.evaluate(() => (window as any).studio.ed.raw);
  const settle = () => page.waitForFunction(() => (window as any).studio.ed.ready);
  await page.click('#panel-tabs [data-tab=house]');
  const sec = page.locator('[data-house-site]'), group = page.locator('#house-settings');
  // #572: the name and the next steps show; the other groups are folded until opened
  assert.equal(await page.locator('#properties h3').first().innerText(), 'Workshop');
  assert.equal(await page.locator('#properties details[open]').count(), 0);
  await page.click('[data-next-step=place]');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'hs-site-latitude');
  await closeSettings(page);

  // a redraw right after the click keeps what was opened, and what was closed (#416)
  const clickAndRedraw = () => page.evaluate(() => {
    const more = () => document.querySelector<HTMLDetailsElement>('[data-house-more=this-floor]')!;
    const before = more();
    before.querySelector('summary')!.click();
    const ed = (window as any).studio.ed;
    ed.edit((d: any) => d.set(['house'], ed.raw.house + '!'));
    return { redrawn: more() !== before, open: more().open };
  });
  assert.deepEqual(await clickAndRedraw(), { redrawn: true, open: true });
  await settle();
  assert.deepEqual(await clickAndRedraw(), { redrawn: true, open: false });
  await settle();
  for (let i = 0; i < 2; i++) { await page.evaluate(() => (window as any).studio.ed.undo()); await settle(); }
  await openSection(page, 'rename-house');
  await sec.getByLabel('Name', { exact: true }).fill('Barn');
  await sec.getByLabel('Name', { exact: true }).blur();
  await settle();
  assert.equal((await raw()).house, 'Barn');
  await openSection(page, 'plot-ground');
  await group.getByLabel('Grade', { exact: true }).fill('-0.8');
  await group.getByLabel('Grade', { exact: true }).blur();
  await settle();
  assert.equal((await raw()).site.grade, -0.8);
  assert.equal((await raw()).site.ground, false, 'other site settings are kept');
  if (shots) await page.screenshot({ path: join(shots, 'house-1280.png') });

  await page.evaluate(() => (window as any).studio.ed.undo()); await settle();
  assert.equal((await raw()).site.grade, undefined, 'one undo removes the grade');
  assert.equal((await raw()).house, 'Barn');
  await page.evaluate(() => (window as any).studio.ed.undo()); await settle();
  assert.equal((await raw()).house, 'Workshop', 'one undo restores the name');

  // the language asks first, with the warning
  await openSection(page, 'house-language');
  await page.selectOption('[name=house-language]', 'sv');
  await ask.until(1);
  await settle();
  assert.equal(dialogs.length, 1);
  assert.match(dialogs[0], /renamed/);
  assert.equal((await raw()).language, 'sv');
  await page.evaluate(() => (window as any).studio.ed.undo()); await settle();
  assert.equal((await raw()).language, undefined);

  await closeSettings(page);

  // #882: the area totals, and a room that counts as secondary
  const areas = page.locator('.study-card[data-study=areas]'), sums = () => areas.locator('[data-area]').evaluateAll((l) => Object.fromEntries(l.map((r) => [(r as HTMLElement).dataset.area, parseFloat(r.querySelector('td')!.textContent!)])));
  await openSection(page, 'areas');                   // in Studies (#868)
  await areas.locator('[data-area=gross]').waitFor();
  const before = await sums();
  assert.ok(before.living! > 0 && before.gross! > before.living! && before.footprint! > 0, JSON.stringify(before));
  assert.match(await areas.locator('[data-areas-rule]').innerText(), /SS 21054.*not a certified/);
  if (shots) { await areas.scrollIntoViewIfNeeded(); await page.screenshot({ path: join(shots, 'areas-1280.png') }); }
  const src = await page.evaluate(() => { const { ed } = (window as any).studio, f = ed.house.floors.find((x: any) => x.rooms.length); ed.select(ed.selectionFrom({ src: f.rooms[0].src })); return f.rooms[0].src as string; });
  await page.locator('[data-counts-as]').waitFor();
  assert.equal(await page.locator('[data-counts-as] option:checked').innerText(), 'Automatic: living area');
  await page.selectOption('[data-counts-as]', 'secondary');
  await settle();
  if (shots) { await page.locator('[data-counts-as]').scrollIntoViewIfNeeded(); await page.screenshot({ path: join(shots, 'counts-as.png') }); }
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await page.waitForFunction((was) => document.querySelector('[data-area=secondary] td')!.textContent !== was, `${before.secondary!.toFixed(1)} m²`);
  const after = await sums();
  assert.ok(after.secondary! > before.secondary! && after.living! < before.living!, `${src} moved: ${JSON.stringify(after)}`);
  assert.ok(Math.abs(after.living! + after.secondary! - before.living! - before.secondary!) < 0.11, 'and the two together stay');
  await page.evaluate(() => (window as any).studio.ed.undo()); await settle();
  await page.waitForFunction((was) => document.querySelector('[data-area=secondary] td')!.textContent === was, `${before.secondary!.toFixed(1)} m²`);
  assert.deepEqual(await sums(), before, 'one undo takes it back');

  await page.setViewportSize({ width: 375, height: 800 });
  if (shots) await page.screenshot({ path: join(shots, 'house-375.png') });
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  server.stop(true);
}
