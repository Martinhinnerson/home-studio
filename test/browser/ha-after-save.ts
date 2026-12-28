// #816: "Send to the draft after each Save", against a fake Home Assistant and with a clock that is moved on: off at first, on, while
// the dialog is open, changed there meanwhile, another Home Assistant, not reachable, with "Save automatically", two tabs, a
// page loaded again, a confirmed measurement, and a phone. Screenshots: HA_AFTER_SHOTS. Made-up house, fake token, temporary config.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FAKE_TOKEN, startFakeHa } from '../ha-fake.ts';
import { answerAsks } from './ask.ts';
import { chromium, deadline, serveEditor, track, type Page } from './guard.ts';

deadline(300000);
const root = mkdtempSync(join(tmpdir(), 'hs-ha-after-')), dir = join(root, 'cabin'), file = join(dir, 'house.yaml'), config = join(root, 'config');
track(() => rmSync(root, { recursive: true, force: true }));
const shots = process.env.HA_AFTER_SHOTS ?? join(root, 'shots');
for (const d of [dir, config, shots]) mkdirSync(d, { recursive: true });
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
    furniture:
      - {id: sofa, type: sofa, name: Sofa, at: [2, 2], size: [2, 0.9, 0.8]}
      - {id: table, type: box, name: Table, at: [5, 3], size: [0.8, 0.8, 0.5]}   # oak
`;
writeFileSync(file, HOUSE);
for (const k of ['HA_URL', 'HA_TOKEN']) delete process.env[k];
process.env.HOME_STUDIO_CONFIG = config;                  // before any server: never a saved connection of this computer
const ha = startFakeHa(FAKE_TOKEN, { studio: true }), id = ha.studio.instance!;
track(() => ha.stop());
const connect = (url = ha.url) => writeFileSync(join(config, 'ha.json'), JSON.stringify({ url, token: FAKE_TOKEN }));
const server = serveEditor(() => new Map([['cabin', dir]]), 0, true, undefined, false, { writable: [dir] });
const url = String(server.url), browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const errors: string[] = [], disk = () => readFileSync(file, 'utf8');
const swap = (s: string, a: string, b: string) => { assert.ok(s.includes(a), a); return s.replace(a, b); };

async function visit(o: { lang?: string; size?: { width: number; height: number }; dark?: boolean } = {}) {
  const context = await browser.newContext({ viewport: o.size ?? { width: 1280, height: 860 }, colorScheme: o.dark ? 'dark' : 'light' });
  await context.addInitScript((lang) => localStorage.setItem('home-studio:language', lang), o.lang ?? 'en');
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/ 40[39] | 50[02] /.test(m.text())) errors.push(m.text()); });
  await answerAsks(page);
  return page;
}
const open = async (page: Page, house = 'cabin') => { await page.goto(`${url}?example=${house}&view=plan`); await page.waitForFunction(() => (window as any).studio?.ed.ready); };
const edit = (page: Page, i: number, at: [number, number]) => page.evaluate(([i, at]) => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'furniture', i, 'at'], at)), [i, at] as const);
const save = async (page: Page) => { await page.keyboard.press('Control+s'); await page.waitForFunction(() => { const { ed } = (window as any).studio; return !ed.dirty && !ed.saving; }); };
const marked = (page: Page, words: string) => page.waitForFunction((w) => { const m = document.getElementById('ha-mark')!; return !m.hidden && m.getAttribute('aria-label') === w; }, words);
const part = (page: Page) => page.locator('#ha-part');
const settled = (page: Page) => page.waitForFunction(() => document.querySelector('#ha-part')?.getAttribute('aria-busy') === 'false');
const press = async (page: Page, act: string) => { await part(page).locator(`[data-ha="${act}"]`).click(); await settled(page); };
const shut = async (page: Page) => { if (!await part(page).locator('[data-ha=close]').count()) await press(page, 'back'); await part(page).locator('[data-ha=close]').click(); await part(page).waitFor({ state: 'detached' }); };
const look = async (page: Page) => { await page.click('#ha-mark'); await settled(page); };
/** The buttons and fields that the mark lies over. */
const covered = (page: Page) => page.evaluate(() => {
  const m = document.getElementById('ha-mark')!.getBoundingClientRect();
  return [...document.querySelectorAll('button, input')].filter((b) => b.id !== 'ha-mark' && (b as HTMLElement).checkVisibility({ visibilityProperty: true })).filter((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.left < m.right - 1 && r.right > m.left + 1 && r.top < m.bottom - 1 && r.bottom > m.top + 1; }).map((b) => b.id || b.className).join();
});
const shot = (page: Page, name: string) => page.screenshot({ path: join(shots, `${name}.png`) });
const text = (page: Page) => part(page).innerText();

try {
  connect();
  let page = await visit();
  await page.clock.install();
  const quiet = async (p = page, ms = 26_000) => { await p.clock.fastForward(ms); };
  const sentNow = async (what: string) => { for (let i = 0; i < 80 && ha.studio.draft.text !== disk(); i++) await Bun.sleep(100); assert.equal(ha.studio.draft.text, disk(), what); };
  let x = 1;
  const change = async (p = page) => { x = (x + 0.25) % 5; await edit(p, 1, [2 + x, 4]); await save(p); };
  /** After the wait nothing has gone there. */
  const nothing = async (what: string, p = page) => { const { revision } = ha.studio.draft; await quiet(p); await p.waitForTimeout(700); assert.equal(ha.studio.draft.revision, revision, what); assert.equal(await p.locator('dialog[open]').count(), 0, `${what}: no question`); };
  await open(page, 'cabin');
  await marked(page, 'Home Assistant: not sent yet');
  await look(page);
  const box = page.locator('#ha-after-save');
  assert.equal(await box.isChecked(), false, 'off at first');
  await press(page, 'send');
  await press(page, 'do-send');
  await shut(page);
  await change();
  await marked(page, 'Home Assistant: older');
  await nothing('off');
  await look(page);
  await shot(page, 'after-off-1280');
  await box.focus();
  await page.keyboard.press('Space');
  assert.match(await text(page), /half a minute after the last Save/);
  await shot(page, 'after-on-1280');
  await shut(page);
  await nothing('switching it on sends nothing by itself');
  await change();
  await marked(page, 'Home Assistant: older');
  await page.clock.fastForward(20_000);
  await page.waitForTimeout(300);
  assert.notEqual(ha.studio.draft.text, disk(), 'not before it is quiet');
  await quiet(page, 6000);
  await sentNow('sent');
  await marked(page, 'Home Assistant: not published yet');
  assert.equal(ha.studio.posts.length, 0, 'never published');
  // while the dialog is open it waits
  await change();
  await look(page);
  await quiet();
  await page.waitForTimeout(400);
  assert.notEqual(ha.studio.draft.text, disk(), 'the dialog is open');
  await shut(page);
  await quiet(page, 3000);
  await sentNow('after the dialog');
  // changed there meanwhile: nothing goes, the mark says so; combined and sent by hand, it goes on
  ha.studio.draft = { text: swap(ha.studio.draft.text!, 'name: Living room', 'name: Lounge'), revision: ha.studio.draft.revision + 1 };
  await change();
  await nothing('changed there');
  await marked(page, 'Home Assistant: both changed');
  assert.match(ha.studio.draft.text!, /Lounge/);
  await look(page);
  assert.match(await text(page), /Nothing is sent by itself before you have settled this/);
  await shot(page, 'after-both-1280');
  await press(page, 'combine');
  await part(page).locator('[data-ha=do-combine]').click();
  await page.waitForFunction(() => /Combined in the house here/.test(document.getElementById('ha-part')?.innerText ?? ''));
  await press(page, 'send');
  await press(page, 'do-send');
  await shut(page);
  await change();
  await quiet();
  await sentNow('settled');
  // another Home Assistant answers
  ha.studio.instance = { id: 'd'.repeat(32), name: 'Another' };
  await change();
  await nothing('another one');
  await marked(page, 'Home Assistant: another than before');
  ha.studio.instance = id;
  // not reachable: the mark says it, no message, no new try before the next Save
  connect('http://127.0.0.1:9');
  await change();
  await marked(page, 'Home Assistant: not reachable');
  await nothing('not reachable');
  connect(ha.url);
  await nothing('no new try by itself');
  await change();
  await quiet();
  await sentNow('after the next Save');
  // with "Save automatically": many saves, one send, no Save pressed
  await page.evaluate(() => document.getElementById('save-automatically')!.click());
  const { revision } = ha.studio.draft;
  for (const at of [[3, 3], [3.5, 3], [4, 3]] as [number, number][]) {
    await edit(page, 1, at);
    await page.clock.fastForward(3100);
    await page.waitForFunction(() => { const { ed } = (window as any).studio; return !ed.dirty && !ed.saving; });
  }
  assert.match(disk(), /name: Table, at: \[4, 3\]/);
  await quiet();
  await sentNow('saved automatically');
  assert.equal(ha.studio.draft.revision, revision + 1, 'one send for three saves');
  await page.evaluate(() => document.getElementById('save-automatically')!.click());
  // a second tab follows the choice; the two send once. A tab that is loaded again has lost nothing
  const tab = await page.context().newPage();
  await tab.clock.install();
  await answerAsks(tab);
  await open(tab, 'cabin');
  await marked(tab, 'Home Assistant: not published yet');
  await change();
  await tab.waitForFunction((want) => { dispatchEvent(new Event('focus')); return (window as any).studio.ed.doc.toString() === want; }, disk(), { polling: 500 });
  await change(tab);
  await quiet(page); await quiet(tab);
  await sentNow('two tabs');
  await tab.waitForTimeout(700);
  assert.equal(ha.studio.draft.revision, revision + 2, 'one send for the two');
  await tab.close();
  await page.waitForFunction((want) => { dispatchEvent(new Event('focus')); return (window as any).studio.ed.doc.toString() === want; }, disk(), { polling: 500 });
  await change();
  await open(page, 'cabin');
  await marked(page, 'Home Assistant: older');
  assert.notEqual(ha.studio.draft.text, disk());
  // a confirmed measurement is another there: a look first, said by the mark and in the dialog
  writeFileSync(file, swap(disk(), 'to: [8, 0], outer: true, confirmed', 'to: [7.5, 0], outer: true, confirmed'));
  await open(page, 'cabin');
  await marked(page, 'Home Assistant: needs a look');
  await change();
  await nothing('confirmed');
  await marked(page, 'Home Assistant: needs a look');
  assert.match((await page.getAttribute('#ha-mark', 'title'))!, /confirmed measurement/);
  await look(page);
  assert.match(await text(page), /confirmed measurement is another in Home Assistant/);
  await shot(page, 'after-look-1280');
  await shut(page);
  await page.context().close();
  for (const [name, o] of [['390', { size: { width: 390, height: 844 } }], ['390-sv-dark', { size: { width: 390, height: 844 }, lang: 'sv', dark: true }], ['1280-sv-dark', { lang: 'sv', dark: true }]] as const) {
    page = await visit(o);
    await open(page, 'cabin');
    await marked(page, `Home Assistant: ${'lang' in o ? 'äldre' : 'older'}`);      // the choice is of the other browser
    await look(page);
    await page.locator('#ha-after-save').check();
    await part(page).locator('.ha-after-now').scrollIntoViewIfNeeded();
    await shot(page, `after-${name}`);
    assert.equal(await page.evaluate(() => { const b = document.querySelector('.ha-body')!; return b.scrollWidth <= b.clientWidth && document.documentElement.scrollWidth <= innerWidth; }), true, `${name}: nothing sideways`);
    await shut(page);
    await marked(page, `Home Assistant: ${'lang' in o ? 'behöver ses över' : 'needs a look'}`);
    assert.equal(await covered(page), '', `${name}: the mark covers nothing`);
    await shot(page, `after-mark-${name}`);
    await page.context().close();
  }

  assert.equal(ha.studio.posts.length, 0, 'nothing was ever published');
  assert.deepEqual(ha.received.map((m) => JSON.stringify(m)).filter((m) => m.includes(root)), [], 'no path of this computer is sent');
  assert.deepEqual(errors, []);
  console.log('ha after save: ok');
} finally {
  await browser.close();
  await server.stop(true);
  ha.stop();
}
