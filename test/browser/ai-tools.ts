// The AI buttons in more tools (#419): a material, furnishing a room and rooms from a sketch, with the server's scripted
// AI: no model is called and nothing leaves this computer. Nothing is in the house before it is added; adding is one undo.
import { answerAsks } from './ask.ts';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const config = mkdtempSync(join(tmpdir(), 'hs-ai-tools-'));
process.env.HOME_STUDIO_CONFIG = config;
const { chromium, serveEditor, deadline } = await import('./guard.ts');
deadline(240_000);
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
  const bodies: any[] = [];
  page.on('request', (r) => { if (r.url().endsWith('/api/agent/task')) bodies.push(r.postDataJSON()); });
  const yaml = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  const raw = () => page.evaluate(() => (window as any).studio.ed.raw);
  const undo = () => page.evaluate(() => (window as any).studio.ed.undo());
  /** What the plan and 3D draw: the held draft, or the house. */
  const drawn = () => page.evaluate(() => {
    const h = (window as any).studio.ed.drawnHouse;
    return { walls: h.floors.map((f: any) => f.walls.length), items: h.floors.map((f: any) => f.furniture.length), materials: Object.keys(h.materials ?? {}) };
  });
  const draftHas = (want: string) => page.waitForFunction((w) => {
    const h = (window as any).studio.ed.drawnHouse;
    return JSON.stringify([h.floors.map((f: any) => f.walls.length), h.floors.map((f: any) => f.furniture.length)]) === w;
  }, want);
  const card = page.locator('.ai-card'), text = card.locator('#ai-card-text'), send = card.locator('.ai-go button[type=submit]');
  const result = card.locator('.ai-result'), alert = card.locator('[role=alert]');
  const settled = () => page.waitForFunction(() => !(document.querySelector('.ai-card .ai-go button[type=submit]') as HTMLButtonElement).disabled);
  const fails = async (words: string) => {
    await text.fill(words);
    await send.click();
    await page.waitForFunction(() => document.querySelector('.ai-card [role=alert]')?.textContent);
    await settled();
  };
  const stopped = async (words: string) => {
    await text.fill(words);
    await send.click();
    await card.locator('button', { hasText: 'Stop' }).click();
    await settled();
    assert.equal(await alert.textContent(), '');
  };
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const pictures = card.locator('.ai-pictures img');
  /** One more picture. It is drawn again before it is shown, so it comes a moment after the file: waited for by number,
   *  as a picture from before would answer for it (#792). */
  const picture = async () => {
    const n = await pictures.count() + 1;
    await card.locator('#ai-card-files').setInputFiles({ name: 'secret-address.png', mimeType: 'image/png', buffer: png });
    await page.waitForFunction((k) => document.querySelectorAll('.ai-card .ai-pictures img').length === k, n);
  };

  // ---- A. a material ----------------------------------------------------------------------------------------
  const before = await yaml();
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'main.rooms[0]' })); });
  await page.click('#panel-tabs [data-tab=materials]');
  await page.click('.ai-material');
  await card.waitFor();
  await send.click();
  assert.match(await alert.innerText(), /Describe the material/);
  assert.equal(bodies.length, 0);
  assert.match(await card.locator('.ai-sends').innerText(), /Not your house\. Test answers/);
  await stopped('slow');
  await fails('never');
  await fails('fail');
  assert.equal(await result.isVisible(), false);
  await text.fill('bad: pale oak planks');
  await send.click();
  await result.waitFor();
  assert.deepEqual(bodies.at(-1), { provider: 'fake', kind: 'material', input: { text: 'bad: pale oak planks' } });
  await page.waitForFunction(() => Object.keys((window as any).studio.ed.drawnHouse.materials ?? {}).includes('oak_planks'));
  assert.equal(await yaml(), before, 'seen on the floor, not in the house');
  await shot('a1-material');
  await card.locator('.ai-check input').uncheck();
  await page.waitForFunction(() => !Object.keys((window as any).studio.ed.drawnHouse.materials ?? {}).length);
  await card.locator('.ai-check input').check();
  // a change starts from the material shown; the earlier one can come back
  await text.fill('darker');
  await send.click();
  await card.locator('.ai-keep button', { hasText: 'Previous version' }).waitFor();
  assert.equal(bodies.at(-1).input.change.color, '#b98a55');
  assert.match(await card.locator('.ai-facts').innerText(), /#5a4030/);
  await card.locator('.ai-keep button', { hasText: 'Previous version' }).click();
  assert.match(await card.locator('.ai-facts').innerText(), /#b98a55/);
  await card.locator('#ai-card-name').fill('Pale oak');
  await card.locator('button', { hasText: 'Add to house materials' }).click();
  await card.waitFor({ state: 'detached' });
  const added = await raw();
  assert.equal(added.materials.pale_oak.pattern, 'wood_floor');
  assert.equal(added.floors[0].rooms[0].material, undefined, 'the preview did not stay on the floor');
  await undo();
  assert.equal(await yaml(), before, 'one undo');

  // ---- B. furnish the room ----------------------------------------------------------------------------------
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'main.rooms[0]' })); });
  await page.click('#panel-tabs [data-tab=furniture]');
  await page.click('.library .ai-furnish');
  await card.waitFor();
  await text.fill('a bedroom with a desk');
  assert.match(await card.locator('.ai-sends').innerText(), /outline of the room.*No names, addresses or Home Assistant data\./s);
  await stopped('slow');
  await fails('never');
  await text.fill('bad: a bedroom with a desk');
  await send.click();
  await result.waitFor();
  const sent = JSON.stringify(bodies.at(-1));
  for (const secret of ['Workshop', 'Studio', 'studio', '"Cabinet"', '"cabinet"', '"main"', 'wood_floor']) assert.ok(!sent.includes(secret), `'${secret}' stays here`);
  assert.deepEqual(bodies.at(-1).input.room.things.map((x: any) => x.type), ['box']);
  const ticks = card.locator('.ai-pieces input');
  const count = await ticks.count();
  assert.ok(count >= 2, `placed ${count}`);
  const on = await card.locator('.ai-pieces input:checked').count();
  await draftHas(JSON.stringify([[4, 0], [1 + on, 0]]));
  assert.equal(await yaml(), before, 'a draft only');
  await shot('b1-draft');
  // side by side (#220): opened while the draft is on show, the 3D pane has it too
  await page.click('#split-view');
  await page.waitForFunction((n) => {
    const { ed, split } = (window as any).studio, uids = new Set<string>();
    split.view?.model.traverse((o: any) => { if (o.userData.role === 'furniture' && o.userData.uid) uids.add(o.userData.uid); });
    return !ed.building && uids.size >= n;
  }, 1 + on);
  await shot('b3-draft-split');
  assert.equal(await yaml(), before, 'still a draft only');
  await page.click('#split-view');
  await page.waitForFunction(() => !(window as any).studio.split.active);
  await page.click('#views [data-view=floor]');
  await page.waitForFunction(() => { const e = (window as any).studio.ed; return e.liveModel && !e.building; });    // the draft's 3D model
  await shot('b2-draft-3d');
  await page.click('#views [data-view=plan]');
  await card.locator('.ai-pieces input:checked').first().uncheck();
  await draftHas(JSON.stringify([[4, 0], [on, 0]]));
  await card.locator('.ai-keep button.primary').click();
  await card.waitFor({ state: 'detached' });
  const furnished = await raw();
  assert.equal(furnished.floors[0].furniture.length, on);
  assert.deepEqual(furnished.floors[0].furniture[0], { id: 'cabinet', type: 'box', name: 'Cabinet', at: [3, 2], size: [1, 0.6, 0.8], z: 0.12 }, 'what stood there is not touched');
  await undo();
  assert.equal(await yaml(), before, 'one undo');
  // the inspector has the button too, and closing drops the draft
  await page.click('#panel-tabs [data-tab=properties]').catch(() => {});
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'main.rooms[0]' })); });
  await page.click('[data-act=ai-furnish] >> visible=true');
  await text.fill('a bedroom');
  await send.click();
  await result.waitFor();
  await card.locator('.ai-close').click();
  await card.waitFor({ state: 'detached' });
  await draftHas(JSON.stringify([[4, 0], [1, 0]]));
  assert.equal(await yaml(), before);

  // ---- C. rooms from a sketch -------------------------------------------------------------------------------
  const floor = async (key: 'PageUp' | 'PageDown', i: number) => {
    await page.evaluate(() => { (window as any).studio.ed.select(null); (document.activeElement as HTMLElement | null)?.blur(); });
    await page.keyboard.press(key);
    await page.waitForFunction((n) => (window as any).studio.vp.floor === n, i);
  };
  await floor('PageUp', 1);
  await page.click('#first-room-sketch');
  await card.waitFor();
  await send.click();
  assert.match(await alert.innerText(), /Add a picture of the sketch/);
  await picture();
  assert.match(await card.locator('.ai-sends').innerText(), /1 picture without camera or location data/);
  await stopped('slow');
  await fails('fail');
  await fails('nomeasure');
  assert.match(await alert.innerText(), /No measurement could be read/);
  assert.equal(await pictures.count(), 1, 'the picture is still there');
  await text.fill('bad: the living room is 4 by 4 m');
  await send.click();
  await result.waitFor();
  assert.deepEqual(Object.keys(bodies.at(-1).input), ['text', 'photos']);
  assert.ok(!JSON.stringify(bodies.at(-1)).includes('secret-address'), 'no file name');
  await draftHas(JSON.stringify([[4, 7], [1, 0]]));
  assert.equal(await yaml(), before, 'a draft only');
  await page.waitForTimeout(500);
  await shot('c1-draft');
  await card.locator('.ai-keep button', { hasText: 'Discard' }).click();
  await draftHas(JSON.stringify([[4, 0], [1, 0]]));
  assert.equal(await pictures.count(), 1, 'the sketch stays for another try: only the draft was discarded');
  await text.fill('the living room is 4 by 4 m');
  await send.click();
  await result.waitFor();
  assert.equal(bodies.at(-1).input.photos.length, 1, 'the one sketch is sent, once');
  await card.locator('button', { hasText: 'Add the rooms' }).click();
  await card.waitFor({ state: 'detached' });
  const upper = (await raw()).floors[1];
  assert.equal(upper.walls.length, 7);
  assert.deepEqual(upper.rooms.map((r: any) => [r.name, r.guessed]), [['Living room', undefined], ['Kitchen', 'all']]);
  assert.equal(upper.walls[1].guessed, 'all');
  assert.ok(!JSON.stringify(upper).includes('confirmed'));
  await undo();
  assert.equal(await yaml(), before, 'one undo');

  // a floor that has walls: beside them, from the Rooms tool
  await floor('PageDown', 0);
  await page.click('[data-tool=rooms]');
  await page.click('#room-sketch');
  await picture();
  await send.click();
  await result.waitFor();
  assert.match(await result.innerText(), /beside them/);
  await draftHas(JSON.stringify([[11, 0], [1, 0]]));
  await card.locator('button', { hasText: 'Add the rooms' }).click();
  await card.waitFor({ state: 'detached' });
  const beside = (await raw()).floors[0];
  assert.deepEqual(beside.walls.slice(0, 4), [{ from: [0, 0], to: [6, 0] }, { from: [6, 0], to: [6, 4] }, { from: [6, 4], to: [0, 4] }, { from: [0, 4], to: [0, 0] }]);
  assert.equal(beside.walls[4].from[0], 8, 'clear of what is there');
  await undo();
  assert.equal(await yaml(), before);

  // ---- a phone ----------------------------------------------------------------------------------------------
  await page.setViewportSize({ width: 390, height: 780 });
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'main.rooms[0]' })); });
  await page.evaluate(() => (document.querySelector('[data-act=ai-furnish]') as HTMLButtonElement).click());
  await card.waitFor();
  await text.fill('a bedroom');
  await send.click();
  await result.waitFor();
  assert.equal(await card.evaluate((d) => d.scrollWidth > d.clientWidth), false);
  await shot('phone-furnish');
  await card.locator('.ai-close').click();
  await page.evaluate(() => (document.querySelector('.ai-material') as HTMLButtonElement | null)?.click());
  await page.click('#panel-tabs [data-tab=materials]').catch(() => {});
  await page.evaluate(() => (document.querySelector('.ai-material') as HTMLButtonElement).click());
  await card.waitFor();
  await text.fill('oak');
  await send.click();
  await result.waitFor();
  assert.equal(await card.evaluate((d) => d.scrollWidth > d.clientWidth), false);
  await shot('phone-material');
  await card.locator('.ai-close').click();
  assert.deepEqual(errors, []);
  console.log('AI tools passed');
} finally {
  await browser.close();
  server.stop(true);
  rmSync(config, { recursive: true, force: true });
}
