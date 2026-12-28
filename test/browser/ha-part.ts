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
/** The buttons and fields that the mark lies over. */
const covered = (page: Page) => page.evaluate(() => {
  const m = document.getElementById('ha-mark')!.getBoundingClientRect();
  return [...document.querySelectorAll('button, input')].filter((b) => b.id !== 'ha-mark' && (b as HTMLElement).checkVisibility({ visibilityProperty: true })).filter((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.left < m.right - 1 && r.right > m.left + 1 && r.top < m.bottom - 1 && r.bottom > m.top + 1; }).map((b) => b.id || b.className).join();
});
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

  // --- pictures and models go along (#813): named with their size before anything happens --------------------------------------
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), picture = (kB: number) => Buffer.concat([PNG, Buffer.alloc(kB * 1000 - PNG.length)]);
  const sha = (b: Uint8Array) => new Bun.CryptoHasher('sha256').update(b).digest('hex'), PLAN = 'references/plan.png', model = readFileSync('library/kenney/floorFull.glb'), at = (p: string) => join(dir, p);
  const theirs = (p: string, b: Buffer) => { ha.studio.files.set(sha(b), b); ha.studio.draftFiles = { ...ha.studio.draftFiles, [p]: { sha256: sha(b), size: b.length } }; ha.studio.draft.revision++; };
  mkdirSync(join(dir, 'references'), { recursive: true });
  writeFileSync(at(PLAN), picture(1240));
  writeFileSync(file, swap(disk(), '    height: 2.5\n', `    height: 2.5\n    underlay: {image: ${PLAN}, at: [0, 0], width: 8}\n`));
  writeFileSync(file, swap(disk(), 'name: Sofa,', 'name: Sofa, model: models/sofa.glb,'));
  ha.studio.editor = { version: '0.1.0', commit: 'a1b2c3d4'.repeat(5), at: '2026-12-01T00:00:00Z' };
  ha.studio.older = true;                                  // first with an integration that is older than the files
  await page.goto(`${url}?example=cottage&view=plan`);      // without its model it is open and not built
  await page.waitForFunction(() => (window as any).studio?.ed.doc?.toString().includes('sofa.glb'));
  await marked(page, 'Home Assistant: older');
  await look(page);
  assert.match(await text(page), /cannot keep them before the Home Studio integration there is updated/);
  await press(page, 'send');
  assert.match(await text(page), /cannot keep these yet[\s\S]*references\/plan\.png/);
  await shot(page, 'files-old-1280');
  ha.studio.older = false;
  await press(page, 'back');
  await press(page, 'send');
  assert.match(await text(page), /Files that go along[\s\S]*references\/plan\.png \(1\.2 MB\)[\s\S]*models\/sofa\.glb: found neither here nor/);
  assert.equal(ha.studio.fileCalls.length, 0, 'nothing is sent before the yes');
  await shot(page, 'files-send-1280');
  await press(page, 'do-send');
  assert.equal(ha.studio.draftFiles![PLAN]!.sha256, sha(picture(1240)));
  assert.match(await text(page), /1 file that the house names was not found/);
  // the text is the same and a picture is not; one that is missing here comes, one that differs only when it is ticked
  theirs(PLAN, picture(860)); theirs('models/sofa.glb', model);
  await shut(page);
  await look(page);
  await marked(page, 'Home Assistant: newer');
  await press(page, 'fetch');
  assert.match(await text(page), /The house itself is the same\.[\s\S]*Files that are fetched[\s\S]*models\/sofa\.glb \(2 kB\)[\s\S]*different here[\s\S]*plan\.png: changed in Home Assistant \(1\.2 MB here, 860 kB there\)/);
  assert.equal(await part(page).locator('[data-ha-file]').isChecked(), false);
  await shot(page, 'files-fetch-1280');
  await part(page).locator('[data-ha-file]').check();
  await part(page).locator('[data-ha=do-fetch]').click();
  await page.waitForFunction(() => /Fetched\./.test(document.getElementById('ha-part')?.innerText ?? ''));
  assert.deepEqual([sha(readFileSync(at(PLAN))), sha(readFileSync(at('models/sofa.glb')))], [sha(picture(860)), sha(model)]);
  assert.equal(await part(page).locator('.actions .primary').count(), 0, 'the draft and this computer are the same again');
  await page.waitForFunction(() => (window as any).studio.ed.ready);      // the page builds with the model that came
  assert.equal(await page.evaluate(async (p) => (await (window as any).studio.ed.source.readFile(p)).length, PLAN), 860_000, 'and reads the new picture');
  await page.waitForFunction(() => !document.getElementById('missing-files') && !document.querySelector('#panel .err[data-build], .err[data-build]'));      // nothing is said to be missing any more
  // until now the model was missing here, which the page says; from here on nothing may go wrong
  assert.deepEqual(errors.filter((e) => !/404 \(Not Found\)|models\/sofa\.glb/.test(e)), []);
  errors.length = 0;
  // both changed the picture: asked, nothing chosen beforehand
  writeFileSync(at(PLAN), picture(700)); theirs(PLAN, picture(650));
  await shut(page);
  await look(page);
  assert.equal(await main(page), 'combine');
  await press(page, 'combine');
  assert.match(await text(page), /references\/plan\.png[\s\S]*This computer its file, 700 kB[\s\S]*Home Assistant its file, 650 kB/);
  assert.equal(await part(page).locator('input:checked').count(), 0);
  await shot(page, 'files-question-1280');
  await part(page).locator('input[value=mine]').check();
  await press(page, 'choose');
  assert.match(await text(page), /To send to Home Assistant afterwards[\s\S]*plan\.png \(700 kB\)/);
  await part(page).locator('[data-ha=do-combine]').click();
  await page.waitForFunction(() => /Combined in the house here/.test(document.getElementById('ha-part')?.innerText ?? ''));
  assert.equal(sha(readFileSync(at(PLAN))), sha(picture(700)));
  await press(page, 'send');
  await press(page, 'do-send');
  await press(page, 'publish');
  assert.match(await text(page), /Files kept with the version, for administrators only[\s\S]*references\/plan\.png \(700 kB\)/);
  await shot(page, 'files-publish-1280');
  await press(page, 'do-publish');
  assert.match(await text(page), /Built by Home Studio [\d.]+[^\n]*Home Assistant runs 0\.1\.0 \(a1b2c3d\)/);
  await shot(page, 'built-by-1280');
  await page.keyboard.press('Escape');
  writeFileSync(at(PLAN), picture(720));                    // for the pictures below: this computer is newer
  await edit(page, 0, [3, 5]);
  await save(page);

  // --- another Home Assistant than last time (#817): a question naming both before anything; the same one elsewhere is known ----
  const SYNC = ['house.ha-draft.json', 'house.ha-draft.base.txt'].map((f) => [join(dir, f), readFileSync(join(dir, f))] as const);
  const other = startFakeHa(FAKE_TOKEN, { studio: true });
  track(() => other.stop());
  other.studio.instance!.name = 'Cabin';
  other.studio.draft = { text: disk(), revision: 3 };        // the very same house is there: not in step all the same
  other.studio.draftFiles = {};
  for (const f of [PLAN, 'models/sofa.glb']) { const b = readFileSync(at(f)); other.studio.files.set(sha(b), b); other.studio.draftFiles[f] = { sha256: sha(b), size: b.length }; }
  connect(other.url);
  await look(page);
  await marked(page, 'Home Assistant: another than before');
  assert.match(await text(page), /another Home Assistant than the one this house was last in step with[\s\S]*Example home \(127[\s\S]*Cabin \(127/);
  assert.equal(await part(page).locator('.actions .primary').count(), 0, 'no main button');
  await shot(page, 'other-1280');
  for (const act of ['send', 'fetch', 'publish']) {
    await press(page, act);
    assert.match(await text(page), /Is this the one you mean\?[\s\S]*Example home \(127[\s\S]*Cabin \(127/);
    assert.equal(await part(page).locator(`[data-ha=do-${act}]`).count(), 0, 'no list and no button before the yes');
    assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.ha), 'back');
    if (act === 'send') await shot(page, 'other-question-1280');
    await press(page, 'back');
  }
  assert.deepEqual([other.studio.draft.revision, other.studio.posts.length, readFileSync(SYNC[0]![0], 'utf8')], [3, 0, String(SYNC[0]![1])]);
  other.studio.draft = { text: null, revision: 0 };
  await press(page, 'send');
  await press(page, 'this-one');
  assert.match(await text(page), /whole house is sent/);
  await press(page, 'do-send');
  assert.equal(other.studio.draft.text, disk());
  assert.match(await text(page), /Sent to the draft/);
  for (const [f, was] of SYNC) writeFileSync(f, was);
  other.studio.instance = null;                             // an integration from before the id: not known, and said so
  await shut(page);
  await look(page);
  await marked(page, 'Home Assistant: new address');
  assert.match(await text(page), /cannot be told if it is the same one/);
  await shot(page, 'unknown-1280');
  await shut(page);
  for (const [name, o] of [['390', { size: { width: 390, height: 844 } }], ['390-sv-dark', { size: { width: 390, height: 844 }, lang: 'sv', dark: true }]] as const) {
    other.studio.instance = { id: 'b'.repeat(32), name: 'The cabin by the lake with a long name' };
    const phone = await visit(o);
    await open(phone);
    await marked(phone, `Home Assistant: ${'lang' in o ? 'en annan än förut' : 'another than before'}`);
    assert.equal(await covered(phone), '', `${name}: the mark covers nothing`);
    await shot(phone, `other-mark-${name}`);
    await look(phone);
    await shot(phone, `other-${name}`);
    await press(phone, 'send');
    assert.equal(await phone.evaluate(() => { const b = document.querySelector('.ha-body')!; return b.scrollWidth <= b.clientWidth && document.documentElement.scrollWidth <= innerWidth; }), true, `${name}: nothing sideways`);
    await shot(phone, `other-question-${name}`);
    await phone.context().close();
  }
  connect(ha.url.replace('127.0.0.1', 'localhost'));        // the same one by another name
  await look(page);
  assert.match(await text(page), /This computer is newer[\s\S]*The same Home Assistant as when this house was last in step, then at 127/);
  await shot(page, 'moved-1280');
  await press(page, 'send');
  assert.equal(await part(page).locator('[data-ha=do-send]').count(), 1, 'not asked');
  await shut(page);
  connect();
  other.stop();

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
    assert.equal(await covered(page), '', `${name}: the mark covers nothing`);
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
