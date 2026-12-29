// "Replace with…" (#724): from Properties, the canvas menu and the command search, on a desktop and a phone, in Swedish:
// another piece takes the place and keeps the name, turn, height and link; several at once in one undo step; a model
// file of one's own; Escape and Cancel; a confirmed size is refused; a piece that does not fit is said, not stopped.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, track, type Page } from './guard.ts';
import { pressStudy } from './studies-open.ts';
import { glb } from './glb-fixture.ts';

deadline(200000);
const HOUSE = `house: One room
site: {ground: false}
floors:
  - id: g
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 5], outer: true}
      - {from: [8, 5], to: [0, 5], outer: true}
      - {from: [0, 5], to: [0, 0], outer: true}
    rooms:
      - {key: living, name: Vardagsrum, rects: [[0, 0, 8, 5]], floor: wood_floor}
    furniture:
      - {id: sofa-1, type: sofa, name: Soffan, at: [4, 2.5], rot: 90, z: 0.1, size: [2.2, 0.9, 0.8], entity: media_player.sofa, material: "#aa3322"}
      - {id: c1, type: chair, name: Stol 1, at: [1.2, 1.5]}
      - {id: c2, type: chair, name: Stol 2, at: [2.2, 1.5]}
      - {id: c3, type: chair, name: Stol 3, at: [7.6, 4.6]}
      - {id: tv-1, type: tv, at: [6, 1], size: [1.2, 0.06, 0.7], confirmed: [size]}
`;
const dir = mkdtempSync(join(tmpdir(), 'hs-replace-'));
writeFileSync(join(dir, 'house.yaml'), HOUSE);
writeFileSync(join(dir, 'Oak chair.glb'), glb([50, 60, 90]));
track(() => rmSync(dir, { recursive: true, force: true }));
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map([['one', dir]]));
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });

const settle = (p: Page) => p.waitForFunction(() => (window as any).studio?.ed.ready);
const thing = (p: Page, id: string) => p.evaluate((id) => (window as any).studio.ed.doc.findItem(id)?.item, id);
const text = (p: Page) => p.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const pick = (p: Page, ...ids: string[]) => p.evaluate((ids) => { const { ed } = (window as any).studio, s = ids.map((uid) => ed.selectionFrom({ uid })); ed.select(s[0], s.slice(1)); }, ids);
const tab = (p: Page) => p.locator('#panel-tabs [data-tab].on').getAttribute('data-tab');
const banner = (p: Page) => p.locator('.replace-banner');
const toast = (p: Page) => p.locator('#toast');
const shot = async (p: Page, name: string) => { if (shots) await p.screenshot({ path: join(shots, `${name}.png`) }); };
async function open(width: number, height: number, dark = false): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width, height }, colorScheme: dark ? 'dark' : 'light', hasTouch: width < 500 })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript((d) => { localStorage.setItem('home-studio:language', 'sv'); if (d) localStorage.setItem('home-studio:dark-canvas', '1'); }, dark);
  await page.goto(`${server.url}?example=one&view=plan`);
  await settle(page);
  return page;
}

try {
  const page = await open(1280, 800);
  const before = await text(page);
  // from Properties
  await pick(page, 'sofa-1');
  await page.locator('#properties [data-act=replace-item]').click();
  assert.equal(await tab(page), 'furniture');
  assert.match(await banner(page).innerText(), /Välj vad som ska ersätta Soffan/);
  await shot(page, 'replace-choose-sv');
  await page.locator('.library [data-place=armchair]').first().click();
  await settle(page);
  assert.deepEqual(await thing(page, 'sofa-1'), { id: 'sofa-1', type: 'armchair', name: 'Soffan', at: [4, 2.5], rot: 90, z: 0.1, entity: 'media_player.sofa' });
  assert.match(await toast(page).innerText(), /^Soffan byttes ut mot Fåtölj\.\s+Ångra$/);
  assert.equal(await tab(page), 'properties');
  assert.equal(await page.evaluate(() => (window as any).studio.ed.selection?.uid), 'sofa-1');
  await shot(page, 'replace-done-sv');
  await toast(page).locator('button').click();
  await settle(page);
  assert.equal(await text(page), before, 'Undo takes it all back');

  // Escape and Cancel leave the house and the selection alone; so does choosing something else
  await pick(page, 'sofa-1');
  for (const leave of ['Escape', 'cancel', 'other']) {
    await page.locator('#properties [data-act=replace-item]').click();
    if (leave === 'Escape') await page.keyboard.press('Escape');
    else if (leave === 'cancel') await banner(page).locator('button').click();
    else await pick(page, 'c1');
    assert.equal(await banner(page).count(), 0, leave);
    assert.equal(await page.evaluate(() => (window as any).studio.ed.selection?.uid), leave === 'other' ? 'c1' : 'sofa-1', leave);
  }
  await page.locator('#panel-tabs [data-tab=furniture]').click();
  await page.locator('.library [data-place=armchair]').first().click();
  assert.equal(await page.evaluate(() => (window as any).studio.ed.doc.toString()), before, 'a card places again, as always');
  await page.keyboard.press('Escape');

  // several of one kind, from the command search, with a library model: one step
  await pick(page, 'c1', 'c2');
  assert.equal(await page.locator('#properties [data-act=replace-item]').count(), 1);
  await page.keyboard.press('Control+k');
  await page.keyboard.type('byt ut');
  await page.locator('#find .cmd-row[data-command="replace"]').first().click();
  assert.match(await banner(page).innerText(), /ersätta 2 möbler/);
  await page.locator('.library [data-model^="lib:"]').first().click();
  await settle(page);
  const two = [await thing(page, 'c1'), await thing(page, 'c2')];
  for (const [i, x] of two.entries()) { assert.match(x.model, /^lib:/); assert.equal(x.size.length, 3); }
  // "Stol 1" and "Stol 2" only said what they were: the model's Swedish name, numbered apart (#728)
  const word = two[0].name.replace(/ 1$/, '');
  assert(!/^Stol$/.test(word));
  assert.deepEqual(two.map((x) => x.name), [`${word} 1`, `${word} 2`]);
  assert.deepEqual(two.map((x) => x.at), [[1.2, 1.5], [2.2, 1.5]]);
  await page.evaluate(() => (window as any).studio.ed.undo());
  await settle(page);
  assert.equal(await text(page), before, 'one step');
  await pick(page, 'c1', 'sofa-1');
  assert.equal(await page.locator('#properties [data-act=replace-item]').count(), 0, 'not of one kind');

  // the canvas menu; the new piece does not fit in the corner: said, not stopped
  await pick(page, 'c3');
  await page.waitForTimeout(300);
  const at = await page.evaluate(() => { const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [x, y] = vp.toScreen([7.6, 4.6, vp.floorZ()]); return { x: x + r.left, y: y + r.top }; });
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await shot(page, 'replace-menu-sv');
  await page.locator('[role=menuitem]', { hasText: 'Byt ut mot…' }).click({ timeout: 3000 });
  await page.locator('.library [data-place=bed]').first().click();
  await settle(page);
  // the old name only said what it was: the bed's word, and the message names the piece as it was called (#728)
  assert.deepEqual([(await thing(page, 'c3')).type, (await thing(page, 'c3')).name], ['bed', 'Säng']);
  assert.match(await toast(page).innerText(), /^Stol 3 byttes ut mot Säng\.\s+Ångra$/);     // no hints while one works (#827)
  await page.evaluate(() => (window as any).studio.ed.undo());
  await settle(page);

  // chosen under Design rules, it is said
  await pressStudy(page, 'checks');
  await page.locator('.house-check [data-act=design-rules]').click();
  await page.locator('dialog.design-rules input[name=work-hints]').check();
  await page.locator('dialog.design-rules [data-act=rules-save]').click();
  assert.equal(await text(page), before, 'a choice of this browser, not of the house');
  await pick(page, 'c3');
  await page.locator('#properties [data-act=replace-item]').click();
  await page.locator('.library [data-place=bed]').first().click();
  await settle(page);
  assert.match(await toast(page).innerText(), /^Stol 3 byttes ut mot Säng\..*Värt att titta på: Säng .*vägg/s);
  await shot(page, 'replace-warning-sv');
  await page.evaluate(() => (window as any).studio.ed.undo());
  await settle(page);

  // a confirmed size is not overwritten, and another piece can still be chosen
  await pick(page, 'tv-1');
  await page.locator('#properties [data-act=replace-item]').click();
  await page.locator('.library [data-place=armchair]').first().click();
  assert.equal(await text(page), before);
  assert.match(await toast(page).innerText(), /^Det här skulle ändra ett mått som är markerat som bekräftat/);
  assert.equal(await banner(page).count(), 1);
  await shot(page, 'replace-confirmed-sv');
  await page.keyboard.press('Escape');

  // a model file of one's own
  await pick(page, 'sofa-1');
  await page.locator('#properties [data-act=replace-item]').click();
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.library .own-model').click();
  await (await chooser).setFiles(join(dir, 'Oak chair.glb'));
  await page.waitForFunction(() => /\.glb$/.test((window as any).studio.ed.doc.findItem('sofa-1')?.item.model ?? ''));
  const own = await thing(page, 'sofa-1');
  assert.deepEqual([own.type, own.size, own.keep_materials, own.name, own.rot, own.entity], ['box', [0.5, 0.6, 0.9], true, 'Soffan', 90, 'media_player.sofa']);
  await page.context().close();

  // a phone: the sheet opens for the choice and drops afterwards
  for (const dark of [false, true]) {
    const p = await open(390, 844, dark);
    await pick(p, 'sofa-1');
    await p.keyboard.press('Control+k');
    await p.keyboard.type('replace');
    await p.locator('#find .cmd-row[data-command="replace"]').first().click();
    assert(await banner(p).isVisible());
    const card = p.locator('.library [data-place=armchair]').first();
    await card.scrollIntoViewIfNeeded();
    await shot(p, `replace-choose-390${dark ? '-dark' : ''}`);
    await card.click();
    await settle(p);
    assert.equal((await thing(p, 'sofa-1')).type, 'armchair');
    assert.match(await toast(p).innerText(), /^Soffan byttes ut/);
    await shot(p, `replace-done-390${dark ? '-dark' : ''}`);
    await p.context().close();
  }
  assert.deepEqual(errors, []);
  console.log('Replace passed');
} finally { await browser.close(); server.stop(true); }
