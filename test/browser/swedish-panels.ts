// The panels in Swedish (#410): the chat (the server's fake provider, no model is called), a proposal card, room
// photos, instructions for agents, the tasks drawer and the paint picker. Fails when known English text shows in one.
// SHOTS=<dir> saves screenshots, desktop and 390 px.
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { answerAsks } from './ask.ts';
import { chromium, deadline, track, type Page } from './guard.ts';
import { serveEditor } from '../../src/app/server.ts';

deadline(300000);
const shots = process.env.SHOTS;
const dir = mkdtempSync(join(tmpdir(), 'swedish-panels-'));
mkdirSync(join(dir, 'config/palettes'), { recursive: true });
copyFileSync(join(import.meta.dir, '../fixtures/palettes/example.json'), join(dir, 'config/palettes/example.json'));
process.env.HOME_STUDIO_CONFIG = join(dir, 'config');
const house = mkdtempSync(join(dir, 'house-'));
copyFileSync(join(import.meta.dir, '../fixtures/editor/house.yaml'), join(house, 'house.yaml'));
const server = track(serveEditor(() => new Map([['workshop', house]]), 0, true, join(dir, 'tasks'), false,
  { agent: { fake: true, claude: { bin: join(dir, 'no-claude') } } }));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });

// Words and phrases of the English panels that Swedish never spells this way. Names from the server (the provider,
// its destination, the agent's answers and reasons, the edit commands' messages) are left as they come.
const ENGLISH = /\b(Ask|Send|Stop|Connect|Provider|Messages go to|New conversation|Change|Conversation|Restore|View:|Floor:|Photos?|Width|Depth|Ceiling|Which room|Accept|Reject|Accepting|What changes|Health|Proposal|by the|groups?|edits?|added|changed|removed|Instructions?|Circle|Arrow|Note|Show|Frame|Done|Reopen|No target|Remove|Task|Details|Priority|No priority|attach|Add task|Tasks?|Log|List|Pin|Rectangle|Freehand|Undo|Paint colours|This house|Import file|CSV template|Search|colours?|The 3D|Close|Cancel|Save[ds]?|bug|idea|question|needs-owner|open|all)\b/;

/** What a person reads or hears inside `sel`: visible text, titles, labels and placeholders, without `skip`. */
const said = (page: Page, sel: string, skip = '') => page.evaluate(({ sel, skip }) => {
  const out: string[] = [];
  for (const root of document.querySelectorAll<HTMLElement>(sel)) {
    for (const e of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
      if (skip && e.closest(skip)) continue;
      if (!e.getClientRects().length && e.tagName !== 'OPTION') continue;
      for (const a of ['title', 'aria-label', 'placeholder', 'alt']) if (e.getAttribute(a)) out.push(e.getAttribute(a)!);
      for (const n of e.childNodes) if (n.nodeType === 3 && n.textContent!.trim()) out.push(n.textContent!.trim());
    }
  }
  return out;
}, { sel, skip });
async function swedishOnly(page: Page, sel: string, skip = '', least = 3): Promise<void> {
  const texts = await said(page, sel, skip);
  assert.ok(texts.length >= least, `${sel} shows text: ${texts.join(' | ')}`);
  assert.deepEqual(texts.filter((s) => ENGLISH.test(s)), [], `English left in ${sel}`);
}
/** Elements of a panel whose text does not fit, or that reach outside it. */
const overflowing = (page: Page, sel: string) => page.evaluate((sel) => {
  const out: string[] = [];
  for (const root of document.querySelectorAll<HTMLElement>(sel)) {
    const r = root.getBoundingClientRect();
    for (const e of root.querySelectorAll<HTMLElement>('button, label, select, h3, h4, small, p, strong, summary, dt, .chat-chip')) {
      const b = e.getBoundingClientRect();
      if (!b.width) continue;
      if (b.right > r.right + 1 || b.left < r.left - 1 || (e.tagName === 'BUTTON' && e.scrollWidth > e.clientWidth + 1)) out.push(`${e.tagName} ${e.textContent!.trim().slice(0, 60)}`);
    }
  }
  return out;
}, sel);

const errors: string[] = [];
const idle = (page: Page) => page.waitForSelector('.chat-send:not([hidden])');
const say = async (page: Page, message: string) => { await page.fill('.chat-input', message); await page.press('.chat-input', 'Enter'); await idle(page); };

try {
  for (const [size, width, height] of [['desktop', 1280, 800], ['phone', 390, 800]] as const) {
    const context = await browser.newContext({ viewport: { width, height } });
    await context.addInitScript(() => localStorage.setItem('home-studio:language', 'sv'));
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await answerAsks(page);
    const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}-${size}.png`) }); };
    const open = async (view: string) => {
      await page.goto(`${server.url}?example=workshop&view=${view}`);
      await page.waitForFunction(() => (window as any).studio?.ed.ready);
    };
    const click = (sel: string) => page.evaluate((s) => document.querySelector<HTMLElement>(s)!.click(), sel);

    // ---- chat, a proposal and room photos -----------------------------------------------------------------
    await open('plan');
    await page.waitForSelector('#chat-button:not([hidden])', { state: 'attached' });
    await click('#chat-button');
    await page.waitForSelector('.chat-go');
    // the provider's own name, destination and note come from the server
    await swedishOnly(page, '#chat', 'dd, fieldset label');
    await shot('01-chat-connect');
    await click('.chat-go');
    await page.evaluate(() => {
      const ed = (window as any).studio.ed;
      ed.select({ kind: 'wall', path: ['floors', 0, 'walls', 2], src: ed.floorId + '.walls[2]', label: 'Norrväggen' });
    });
    assert.match(await page.locator('.chat-sends').innerText(), /^Skickar ditt meddelande, det osparade utkastet \([\d\s]+ tecken\) och sammanhanget ovan\. Mottagare: /);
    await say(page, 'Please propose a change');
    await page.waitForSelector('.proposal-card .pr-health summary');
    await page.waitForFunction(() => !/pågår/.test(document.querySelector('.proposal-card .pr-health summary')!.textContent!));
    // the answer, the tool line, the proposal's own words and the server's labels are the agent's
    const agents = '.chat-text, .chat-msg.you, .chat-chip, .chat-who span, .chat-sends, h3, .pr-reason, .pr-groups label span, .pr-obj button, .pr-fields, .pr-health li';
    await swedishOnly(page, '#chat', agents);
    assert.match(await page.locator('.proposal-card').innerText(), /Godta allt[\s\S]*Avvisa/);
    await shot('02-chat-proposal');
    await click('.proposal-card .pr-accept');
    await swedishOnly(page, '.proposal-card .pr-status, .proposal-card .pr-actions', '', 2);
    await shot('03-chat-accepted');
    await click('.proposal-card .pr-undo');
    // the model and the limit per answer (#274)
    await click('.chat-choices summary');
    await page.fill('.chat-choices input', '0.25');
    assert.match(await page.locator('.chat-choices').innerText(), /Fake Large · högst \$0,25 per svar[\s\S]*\$4 in och \$20 ut per miljon token/);
    await swedishOnly(page, '#chat .chat-form', '.chat-chip, .chat-sends, option');
    await shot('03b-chat-choices');
    await page.fill('.chat-choices input', '');
    await click('.chat-choices summary');
    const jpeg = Buffer.from(await page.evaluate(async () => {
      const c = Object.assign(document.createElement('canvas'), { width: 800, height: 600 });
      const g = c.getContext('2d')!; g.fillStyle = '#d8c8b0'; g.fillRect(0, 0, 800, 600);
      const b = await new Promise<Blob>((done) => c.toBlob((x) => done(x!), 'image/jpeg', 0.9));
      return [...new Uint8Array(await b.arrayBuffer())];
    }));
    await page.setInputFiles('.chat-photos input[type=file]', [{ name: 'a.jpg', mimeType: 'image/jpeg', buffer: jpeg }]);
    await page.waitForSelector('.chat-thumb img');
    await page.fill('.chat-known input >> nth=0', '4.5');
    await page.locator('.chat-known input >> nth=0').dispatchEvent('change');
    assert.match(await page.locator('.chat-sends').innerText(), /1 foto \(JPEG, 800 px, [\d,]+ KB; sparat på nytt här, så utan kamera- och platsuppgifter\), måtten du vet \(bredd 4,5 m\)/);
    await swedishOnly(page, '#chat .chat-form', '.chat-chip, .chat-sends');
    await shot('04-chat-photos');
    assert.ok(await page.evaluate(() => {                         // Send is in reach with photos attached, a phone's half screen too
      const b = document.querySelector('.chat-send')!, r = b.getBoundingClientRect();
      return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b;
    }), `${size}: Send is covered`);
    assert.deepEqual(await overflowing(page, '#chat'), [], `the chat fits at ${width} px`);

    // ---- instructions for agents and the tasks drawer -----------------------------------------------------
    await open('plan');
    await click('#tasks-button');
    await page.waitForSelector('#tasks-drawer:not(.hidden) .annotations');
    await page.fill('#annotation-text', 'Flytta skåpet');
    await click('.annotations .task-mark-controls button:nth-child(3)');   // a note
    const cancel = page.locator('.task-mark-cancel:visible');
    assert.equal(await cancel.textContent(), 'Klicka där · Avbryt (Esc)');
    const marks = (await page.locator('.annotation-marks').boundingBox())!;
    const [x, y] = await page.evaluate(() => (window as any).studio.vp.toScreen([3, 2, 0]));
    await page.mouse.click(marks.x + x, marks.y + y);
    await page.waitForSelector('.annotation-row');
    await click('.annotation-row .task-mark-controls button:first-child');
    await swedishOnly(page, '#tasks-drawer .annotations', '.annotation-row strong');
    await page.evaluate(() => document.querySelector('.annotations')!.scrollIntoView());
    await shot('05-instructions');

    await page.fill('#task-title', `Väggen hoppar (${size})`);
    await click('#tasks-drawer .task-form .chip[value=bug]');
    await swedishOnly(page, '#tasks-drawer');
    await page.evaluate(() => document.querySelector('#tasks-drawer')!.scrollTo(0, 0));
    await shot('06-tasks-form');
    assert.deepEqual(await overflowing(page, '#tasks-drawer'), [], `the tasks drawer fits at ${width} px`);
    await click('#tasks-drawer .task-form button[type=submit]');
    await page.waitForSelector('.task-row');
    await swedishOnly(page, '.task-list, #tasks-drawer .task-message', '.task-title');
    assert.match(await page.locator('.task-row small').first().textContent() ?? '', /öppen · fel/);
    await page.evaluate(() => document.querySelector('.task-list')!.scrollIntoView());
    await shot('07-tasks-list');
    await click('.task-row');
    await page.waitForSelector('.task-detail:not(.hidden) h3');
    // the title, the captured context and the task's own log are data
    await swedishOnly(page, '.task-detail', 'h3, .task-context, .task-log, .task-meta');
    await shot('08-task-detail');
    assert.deepEqual(await overflowing(page, '#tasks-drawer'), [], `a task fits at ${width} px`);

    await click('#tasks-drawer .task-close');      // it stays open over the next page otherwise

    // ---- the paint picker ---------------------------------------------------------------------------------
    await open('floor');
    await click('#tools [data-tool=paint]');
    await page.locator('.paint-picker').waitFor({ state: 'attached' });
    await swedishOnly(page, '.paint-picker');
    await page.evaluate(() => { for (const d of document.querySelectorAll<HTMLDetailsElement>('.pk-fold')) d.open = true; });
    await page.waitForSelector('.palette-picker .pp-swatch', { state: 'attached' });
    await page.evaluate(() => document.querySelector('.palette-picker')!.scrollIntoView());
    // colour and palette names are the palette's own
    await swedishOnly(page, '.palette-picker', '.pp-swatch, .pp-chip:not([data-chip=all])');
    assert.match(await page.locator('.palette-picker .pp-note').textContent() ?? '', /\d+ färg/);
    await shot('09-paint-picker');
    await page.fill('.pp-search', 'nothing-like-this');
    assert.equal(await page.locator('.pp-note').textContent(), 'Ingen färg matchar ”nothing-like-this”.');
    await context.close();
  }
  assert.deepEqual(errors, []);
  console.log('swedish-panels: ok');
} finally {
  await browser.close();
  server.stop(true);
  rmSync(dir, { recursive: true, force: true });
}
