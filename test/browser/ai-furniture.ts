// Create furniture with AI (#418), from the button to the placed piece, with the server's scripted AI: no model is
// called and nothing leaves this computer. The library goes to a temporary folder.
import { answerAsks } from './ask.ts';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const config = mkdtempSync(join(tmpdir(), 'hs-ai-'));
process.env.HOME_STUDIO_CONFIG = config;
const { chromium, serveEditor } = await import('./guard.ts');
const shots = process.env.SHOT_DIR ?? process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const house = join(import.meta.dir, '../fixtures/editor');
const server = serveEditor(() => new Map([['house', house]]), 0, true, undefined, false, { agent: { fake: true, claude: { bin: join(config, 'none') } } });
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const errors: string[] = [];
try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 850 } })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await answerAsks(page);
  const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
  await page.goto(`${server.url}?example=house&view=plan`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  await page.click('#panel-tabs [data-tab=furniture]');
  const create = page.locator('.ai-create'), dialog = page.locator('.ai-dialog'), stage = dialog.locator('.ai-stage canvas');
  await create.waitFor();
  await shot('1-button');

  // nothing to go on: it says so and sends nothing
  let sent = 0;
  page.on('request', (r) => { if (r.url().endsWith('/api/agent/task')) sent++; });
  await create.click();
  await dialog.locator('button[type=submit]').click();
  assert.match(await dialog.locator('[role=alert]').innerText(), /Describe the piece/);
  assert.equal(sent, 0);
  await shot('2-empty');

  // words and a known size: the house is not sent
  await dialog.locator('#ai-text').fill('a low shelf');
  await dialog.locator('summary').click();
  await dialog.locator('#ai-width').fill('140');
  const asked = page.waitForRequest((r) => r.url().endsWith('/api/agent/task'));
  await dialog.locator('button[type=submit]').click();
  const body = (await asked).postDataJSON();
  assert.deepEqual(body.input, { text: 'a low shelf', size: { width: 1.4 } });
  assert.ok(!JSON.stringify(body).includes('floors'), 'the house stays here');
  await stage.waitFor();
  assert.match(await dialog.locator('.ai-facts').innerText(), /^140 × /);
  assert.match(await dialog.innerText(), /Not your house\. Test answers/, 'the scripted AI, and what is sent');
  await shot('3-piece');

  // a change starts from the piece shown; the earlier version can come back
  await dialog.locator('#ai-text').fill('bad: thinner boards');
  const change = page.waitForRequest((r) => r.url().endsWith('/api/agent/task'));
  await dialog.locator('button[type=submit]').click();
  assert.equal((await change).postDataJSON().input.change.size[0], 1.4);
  await dialog.locator('.ai-keep button', { hasText: 'Previous version' }).waitFor();
  await dialog.locator('.ai-keep button', { hasText: 'Previous version' }).click();
  // an answer that never fits is an error, and the piece is still there
  await dialog.locator('#ai-text').fill('never');
  await dialog.locator('button[type=submit]').click();
  await page.waitForFunction(() => document.querySelector('.ai-error')?.textContent);
  assert.equal(await stage.isVisible(), true);
  // Stop
  await dialog.locator('#ai-text').fill('slow');
  await dialog.locator('button[type=submit]').click();
  await dialog.locator('button', { hasText: 'Stop' }).click();
  await page.waitForFunction(() => !(document.querySelector('.ai-dialog button[type=submit]') as HTMLButtonElement).disabled);

  // kept and placed: in the library folder and, as one undo step, in the house file
  await dialog.locator('#ai-name').fill('Hall shelf');
  await dialog.locator('button', { hasText: 'Add and place' }).click();
  await page.locator('[data-mine=hall-shelf]').waitFor();
  assert.deepEqual(readdirSync(join(config, 'library')), ['hall-shelf.json']);
  const put = async (x: number, y: number) => {
    const p = await page.evaluate(([x, y]) => { const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [a, b] = vp.toScreen([x, y, vp.floorZ()]); return { x: a + r.left, y: b + r.top }; }, [x, y]);
    await page.mouse.move(p.x, p.y);
    await page.mouse.click(p.x, p.y);
    await page.waitForFunction(() => (window as any).studio.ed.ready);
  };
  const state = () => page.evaluate(() => {
    const { ed } = (window as any).studio;
    return { models: Object.keys(ed.raw.models ?? {}), items: ed.raw.floors.flatMap((f: any) => f.furniture ?? []).filter((i: any) => String(i.model).startsWith('house:')).map((i: any) => [i.model, i.name, i.size?.[0]]), yaml: ed.doc.toString() };
  });
  const before = (await state()).yaml;
  await put(2, 2);
  assert.deepEqual((({ models, items }) => ({ models, items }))(await state()), { models: ['hall-shelf'], items: [['house:hall-shelf', 'Hall shelf 1', 1.4]] });
  await shot('4-placed');
  await page.evaluate(() => (window as any).studio.ed.undo());
  await page.waitForFunction(() => (window as any).studio.ed.ready);
  assert.equal((await state()).yaml, before, 'one undo takes the piece and its description out');

  // a second one shares the description
  for (const at of [[2, 2], [3, 3]] as const) { await page.click('#panel-tabs [data-tab=furniture]'); await page.click('[data-mine=hall-shelf]'); await put(at[0], at[1]); }
  assert.deepEqual((await state()).models, ['hall-shelf']);
  assert.equal((await state()).items.length, 2);
  // #341: the own piece is in "Recently placed" once, with its name, and places again from there
  await page.click('#panel-tabs [data-tab=furniture]');
  const lately = page.locator('[data-recent="mine:hall-shelf"]');
  assert.equal(await lately.count(), 1);
  assert.equal(await lately.locator('b').textContent(), 'Hall shelf');
  await shot('4b-recent');
  await lately.click();
  await put(1.5, 1.5);
  assert.equal((await state()).items.length, 3);
  await page.click('#views [data-view=floor]');
  await page.waitForTimeout(500);
  await shot('5-in-3d');

  // still there after a reload; deleting it leaves the house alone
  await page.reload();
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  await page.click('#panel-tabs [data-tab=furniture]');
  await page.locator('.my-card .my-edit').click();
  await shot('6-change');
  await dialog.locator('button', { hasText: 'Delete' }).click();
  await page.locator('.my-card').waitFor({ state: 'detached' });
  await page.waitForFunction(() => !document.querySelector('.ai-dialog[open]'));       // it closes just after the card goes
  assert.deepEqual(readdirSync(join(config, 'library')), []);
  assert.equal(await page.locator('[data-recent="mine:hall-shelf"]').count(), 0, 'a deleted piece leaves the row');

  // a phone: nothing wider than the screen
  await page.setViewportSize({ width: 375, height: 760 });
  await page.evaluate(() => (document.querySelector('.ai-create') as HTMLButtonElement).click());
  const again = page.locator('.ai-dialog[open]');
  await again.waitFor();
  assert.equal(await again.evaluate((d) => d.scrollWidth > d.clientWidth), false);
  await shot('7-phone');
  assert.deepEqual(errors, []);
  console.log('Create furniture with AI passed');
} finally {
  await browser.close();
  server.stop(true);
  rmSync(config, { recursive: true, force: true });
}
