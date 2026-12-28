// #812: the Home Assistant part of the desktop editor, against a fake Home Assistant: the mark, the three copies, Send,
// Fetch, Combine with a question, Publish with its plan, unsaved edits, not reachable, the draft changed between the list
// and the yes, the keyboard alone, and a phone. Screenshots: HA_PART_SHOTS. Made-up house, fake token, temporary config.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FAKE_TOKEN, startFakeHa } from '../ha-fake.ts';
import { answerAsks } from './ask.ts';
import { chromium, deadline, serveEditor, track, type Page } from './guard.ts';

deadline(300000);
const root = mkdtempSync(join(tmpdir(), 'hs-ha-part-')), dir = join(root, 'cottage'), file = join(dir, 'house.yaml'), listed = join(root, 'listed'), config = join(root, 'config');
track(() => rmSync(root, { recursive: true, force: true }));
const shots = process.env.HA_PART_SHOTS ?? join(root, 'shots');
for (const d of [dir, listed, config, shots]) mkdirSync(d, { recursive: true });
const HOUSE = `# made up: keep this line
house: Cottage
site: {ground: false}
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
      - {id: s, from: [0, 0], to: [8, 0], outer: true, confirmed: [length]}
      - {id: e, from: [8, 0], to: [8, 6], outer: true}
      - {id: n, from: [8, 6], to: [0, 6], outer: true}
      - {id: w, from: [0, 6], to: [0, 0], outer: true}
    rooms:
      - {key: living, name: Living room, rects: [[0, 0, 8, 6]]}
    lamps:
      - {id: ceiling, entity: light.living_room_ceiling, kind: ceiling, at: [2.5, 2.5]}
      - {id: gone, entity: light.not_there, kind: ceiling, at: [5.5, 2.5]}
    furniture:
      - {id: sofa, type: sofa, name: Sofa, at: [2, 2], size: [2, 0.9, 0.8]}
      - {id: table, type: box, name: Table, at: [5, 3], size: [0.8, 0.8, 0.5]}   # oak
`;
for (const d of [dir, listed]) writeFileSync(join(d, 'house.yaml'), HOUSE);
for (const k of ['HA_URL', 'HA_TOKEN']) delete process.env[k];
process.env.HOME_STUDIO_CONFIG = config;                  // before any server: never a saved connection of this computer
const ha = startFakeHa(FAKE_TOKEN, { studio: true });
track(() => ha.stop());
ha.studio.savedAt = new Date(Date.now() - 26 * 3600_000).toISOString();
const connect = (url = ha.url) => writeFileSync(join(config, 'ha.json'), JSON.stringify({ url, token: FAKE_TOKEN }));
const server = serveEditor(() => new Map([['cottage', dir], ['listed', listed]]), 0, true, undefined, false, { writable: [dir] });
const url = String(server.url), browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const errors: string[] = [], disk = () => readFileSync(file, 'utf8');
const swap = (s: string, a: string, b: string) => { assert.ok(s.includes(a), a); return s.replace(a, b); };
const there = (a: string, b: string) => { ha.studio.draft = { text: swap(ha.studio.draft.text!, a, b), revision: ha.studio.draft.revision + 1 }; };

async function visit(o: { lang?: string; size?: { width: number; height: number }; dark?: boolean } = {}) {
  const context = await browser.newContext({ viewport: o.size ?? { width: 1280, height: 860 }, colorScheme: o.dark ? 'dark' : 'light' });
  await context.addInitScript((lang) => localStorage.setItem('home-studio:language', lang), o.lang ?? 'en');
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/ 40[39] | 50[02] /.test(m.text())) errors.push(m.text()); });
  await answerAsks(page);
  return page;
}
const open = async (page: Page, house = 'cottage') => { await page.goto(`${url}?example=${house}&view=plan`); await page.waitForFunction(() => (window as any).studio?.ed.ready); };
const edit = (page: Page, i: number, at: [number, number]) => page.evaluate(([i, at]) => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'furniture', i, 'at'], at)), [i, at] as const);
const save = async (page: Page) => { await page.keyboard.press('Control+s'); await page.waitForFunction(() => { const { ed } = (window as any).studio; return !ed.dirty && !ed.saving; }); };
const marked = (page: Page, words: string) => page.waitForFunction((w) => { const m = document.getElementById('ha-mark')!; return !m.hidden && m.getAttribute('aria-label') === w; }, words);
const part = (page: Page) => page.locator('#ha-part');
const settled = (page: Page) => page.waitForFunction(() => document.querySelector('#ha-part')?.getAttribute('aria-busy') === 'false');
const press = async (page: Page, act: string) => { await part(page).locator(`[data-ha="${act}"]`).click(); await settled(page); };
const shut = async (page: Page) => { if (!await part(page).locator('[data-ha=close]').count()) await press(page, 'back'); await part(page).locator('[data-ha=close]').click(); await part(page).waitFor({ state: 'detached' }); };
const look = async (page: Page) => { await page.click('#ha-mark'); await settled(page); };
const shot = (page: Page, name: string) => page.screenshot({ path: join(shots, `${name}.png`) });
const text = (page: Page) => part(page).innerText();
const main = (page: Page) => part(page).locator('.actions .primary').getAttribute('data-ha');
const doc = (page: Page) => page.evaluate(() => (window as any).studio.ed.doc.toString());

try {
  // --- none set up: no mark; the File menu says where to set it up ------------------------------------------------------
  let page = await visit();
  await open(page);
  await page.waitForTimeout(600);
  assert.equal(await page.locator('#ha-mark').isVisible(), false);
  await page.click('#file-button');
  await page.click('#menu-ha-house');
  await settled(page);
  assert.match(await text(page), /No Home Assistant is set up/);
  assert.equal(await main(page), 'settings');
  await shut(page);
  assert.equal(await part(page).count(), 0);

  // --- never sent, then sent: the draft only ------------------------------------------------------------------------------
  connect();
  await open(page);
  await marked(page, 'Home Assistant: not sent yet');
  await look(page);
  assert.equal(await main(page), 'send');
  await press(page, 'send');
  assert.match(await text(page), /whole house is sent[\s\S]*draft only/);
  assert.equal(ha.studio.draft.text, null, 'nothing before the yes');
  await press(page, 'do-send');
  assert.match(await text(page), /Sent to the draft\. Nothing was published/);
  assert.equal(ha.studio.draft.text, HOUSE);
  assert.equal(ha.studio.posts.length, 0);

  // --- publish: its plan first, Back is the main choice ---------------------------------------------------------------------
  assert.equal(await part(page).locator('.actions .primary').count(), 0, 'publishing is never the main button');
  await press(page, 'publish');
  assert.match(await text(page), /whole house is new[\s\S]*light\.not_there[\s\S]*No older version is removed/);
  assert.equal(await main(page), 'back');
  assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.ha), 'back');
  assert.equal(ha.studio.active, null);
  await shot(page, 'publish-first-1280');
  await press(page, 'do-publish');
  assert.match(await text(page), /Published\.[\s\S]*In step/);
  assert.ok(ha.studio.active);
  await shot(page, 'in-step-1280');
  await page.keyboard.press('Escape');
  await marked(page, 'Home Assistant: in step');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'ha-mark', 'the focus goes back');

  // --- unsaved edits: Save first; then this computer is newer, and Send ---------------------------------------------------
  await edit(page, 0, [3, 2]);
  await look(page);
  assert.match(await text(page), /not saved yet\. Save first/);
  assert.equal(await main(page), 'save');
  await shot(page, 'unsaved-1280');
  await part(page).locator('[data-ha=save]').click();
  await page.waitForFunction(() => !(window as any).studio.ed.dirty);
  await settled(page);
  assert.match(await text(page), /This computer is newer\. Home Assistant lacks 1 change/);
  assert.equal(await main(page), 'send');
  await shot(page, 'newer-1280');
  await page.keyboard.press('Escape');
  await edit(page, 1, [5, 4]);
  await save(page);
  await marked(page, 'Home Assistant: older');
  await look(page);
  await press(page, 'differs');
  assert.match(await text(page), /On this computer, and not in the draft yet[\s\S]*Sofa/);
  await press(page, 'back');
  await press(page, 'send');
  assert.match(await text(page), /Changed[\s\S]*Sofa[\s\S]*Table[\s\S]*Send 2 changes/);
  await shot(page, 'send-1280');

  // --- Home Assistant changed between the list and the yes: nothing is done, and the new list is one press away -----------
  there('name: Living room', 'name: Lounge');
  const draft = ha.studio.draft.text;
  await press(page, 'do-send');
  assert.match(await text(page), /Something changed since this was shown, so nothing was done/);
  assert.equal(ha.studio.draft.text, draft);
  await press(page, 'again');
  assert.match(await text(page), /Both changed/);

  // --- both changed: the same thing asks, nothing is chosen beforehand; one undo step; then Send --------------------------
  there('name: Sofa, at: [2, 2]', 'name: Sofa, at: [2, 5]');
  there('to: [8, 0], outer: true, confirmed', 'to: [7.5, 0], outer: true, confirmed');
  await shut(page);
  await look(page);
  assert.equal(await main(page), 'combine');
  await shot(page, 'both-1280');
  await press(page, 'combine');
  assert.equal(await part(page).locator('fieldset').count(), 1);
  assert.equal(await part(page).locator('input:checked').count(), 0);
  assert.equal(await part(page).locator('[data-ha=choose]').isDisabled(), true);
  await shot(page, 'question-1280');
  await part(page).locator('input[value=theirs]').check();
  await press(page, 'choose');
  assert.match(await text(page), /confirmed here, so they stay as they are/);
  assert.equal(await part(page).locator('[data-ha-unlock]').isChecked(), false);
  await shot(page, 'combine-1280');
  const mine = disk();
  assert.equal(await doc(page), mine);
  await part(page).locator('[data-ha=do-combine]').click();
  await page.waitForFunction(() => /Combined in the house here/.test(document.getElementById('ha-part')?.innerText ?? ''));
  for (const w of [/Lounge/, /name: Sofa, at: \[2, 5\]/, /at: \[5, 4\]/, /to: \[8, 0\]/, /# made up/, /# oak/]) assert.match(disk(), w);
  assert.equal(await doc(page), disk(), 'the page shows the combined house');
  assert.equal(await main(page), 'send');
  await page.keyboard.press('Escape');
  await page.evaluate(() => (window as any).studio.ed.undo());
  assert.equal(await doc(page), mine, 'one undo step');
  await page.evaluate(() => (window as any).studio.ed.redo());
  await page.waitForFunction(() => !(window as any).studio.ed.dirty);
  await look(page);
  await press(page, 'send');
  await press(page, 'do-send');
  assert.equal(ha.studio.draft.text, disk());

  // --- Home Assistant is newer: Fetch, with a confirmed measurement that needs its own yes --------------------------------
  there('name: Table', 'name: Desk');
  there('to: [8, 0], outer: true, confirmed', 'to: [7.5, 0], outer: true, confirmed');
  await shut(page);
  await look(page);
  assert.equal(await main(page), 'fetch');
  await press(page, 'fetch');
  assert.match(await text(page), /confirmed here, and fetching changes them:[\s\S]*Length[\s\S]*→/);
  assert.equal(await part(page).locator('[data-ha=do-fetch]').isDisabled(), true);
  await shot(page, 'fetch-1280');
  await part(page).locator('[data-ha-unlock=all]').check();
  await part(page).locator('[data-ha=do-fetch]').click();
  await page.waitForFunction(() => /Fetched\./.test(document.getElementById('ha-part')?.innerText ?? ''));
  assert.equal(disk(), ha.studio.draft.text);
  assert.equal(await doc(page), disk());

  // --- the keyboard alone: publish what differs -----------------------------------------------------------------------------
  const posts = ha.studio.posts.length;
  await part(page).locator('[data-ha=publish]').focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-ha') === 'back');
  assert.match(await text(page), /Changes for the household[\s\S]*Desk/);
  await shot(page, 'publish-1280');
  await page.keyboard.press('Enter');                      // the default goes back
  await settled(page);
  assert.equal(ha.studio.posts.length, posts);
  await part(page).locator('[data-ha=publish]').focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-ha') === 'back');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => /Published\./.test(document.getElementById('ha-part')?.innerText ?? ''));
  assert.ok(ha.studio.posts.length > posts);
  await page.keyboard.press('Escape');
  await marked(page, 'Home Assistant: in step');

  // --- not reachable: quiet, and the editor works on ---------------------------------------------------------------------------
  connect('http://127.0.0.1:9');
  await edit(page, 0, [3, 4]);
  await save(page);
  await marked(page, 'Home Assistant: not reachable');
  assert.match(disk(), /name: Sofa, at: \[3, 4\]/);
  await look(page);
  assert.match(await text(page), /does not answer/);
  assert.equal(await main(page), 'again');
  await shot(page, 'off-1280');
  connect();
  await press(page, 'again');
  assert.match(await text(page), /This computer is newer/);
  await page.keyboard.press('Escape');

  // --- a house the server only lists: no mark, and one line that says where ------------------------------------------------------
  await open(page, 'listed');
  await page.waitForTimeout(400);
  assert.equal(await page.locator('#ha-mark').isVisible(), false);
  await page.evaluate(() => document.getElementById('menu-ha-house')!.click());
  await settled(page);
  assert.match(await text(page), /on your own computer, for a house in a folder/);
  await page.context().close();

  // --- a phone; dark; Swedish ------------------------------------------------------------------------------------------------------
  for (const [name, o] of [['390', { size: { width: 390, height: 844 } }], ['390-sv-dark', { size: { width: 390, height: 844 }, lang: 'sv', dark: true }], ['1280-sv-dark', { lang: 'sv', dark: true }], ['1024', { size: { width: 1024, height: 768 } }]] as const) {
    page = await visit(o);
    await open(page);
    await marked(page, `Home Assistant: ${'lang' in o ? 'äldre' : 'older'}`);
    await shot(page, `mark-${name}`);
    assert.equal(await page.evaluate(() => {          // it covers no other button
      const m = document.getElementById('ha-mark')!.getBoundingClientRect();
      return [...document.querySelectorAll('button, input')].filter((b) => b.id !== 'ha-mark' && (b as HTMLElement).checkVisibility({ visibilityProperty: true })).filter((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.left < m.right - 1 && r.right > m.left + 1 && r.top < m.bottom - 1 && r.bottom > m.top + 1; }).map((b) => b.id || b.className).join();
    }), '', `${name}: the mark covers nothing`);
    assert.equal(await page.evaluate(() => { const n = document.querySelector('#house-name > span')!; return n.scrollWidth <= n.clientWidth + 1; }), true, `${name}: the house's name is whole`);
    assert.equal(await page.evaluate(() => { const s = document.querySelector('#house-name .source')!, w = s.getBoundingClientRect(); return !w.width || (w.width >= 110 && w.right <= document.getElementById('house-name')!.getBoundingClientRect().right + 1); }), true, `${name}: where the house lives is not cut off beside the mark`);
    await look(page);
    const box = (await part(page).boundingBox())!, width = page.viewportSize()!.width;
    assert.ok(box.x >= 0 && box.x + box.width <= width, `${name}: inside the window`);
    assert.equal(await page.evaluate(() => { const b = document.querySelector('.ha-body')!; return b.scrollWidth <= b.clientWidth && document.documentElement.scrollWidth <= innerWidth; }), true, `${name}: nothing sideways`);
    await shot(page, `newer-${name}`);
    await press(page, 'send');
    await shot(page, `send-${name}`);
    await press(page, 'back');
    await press(page, 'publish');                        // the draft is another house: send first
    assert.equal(await main(page), 'send');
    await page.context().close();
  }

  const seen = [...ha.received.map((m) => JSON.stringify(m))].filter((m) => m.includes(root));
  assert.deepEqual(seen, [], 'no path of this computer is sent');
  assert.deepEqual(errors, []);
  console.log('ha part: ok');
} finally {
  await browser.close();
  await server.stop(true);
  ha.stop();
}
