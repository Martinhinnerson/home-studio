// The editor's chat dock (#273), against a scripted agent in the page (window.fetch is replaced, so no agent and no
// server side is needed): the button, the connect step, context chips and what is sent, streaming, tool line,
// proposals, Stop, New conversation, provider switch, errors, editing meanwhile, and the three layouts.
// CHAT_SHOTS=<folder> keeps screenshots.
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor, track, type Page } from './guard.ts';
import { serveEditor as serveAgent } from '../../src/app/server.ts';

const shots = process.env.CHAT_SHOTS;
// development server with a throwaway task list, so the top bar has the Tasks button too (as when the owner runs it)
const tasks = mkdtempSync(join(tmpdir(), 'chat-browser-'));
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]), 0, true, tasks);
const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] });

/** The scripted agent: `__agent.push(event)` and `.end()` drive the answer to the latest POST. */
const fake = (offered: boolean) => {
  const real = window.fetch.bind(window);
  const state: any = { requests: [], deletes: [], aborted: 0, fail: 0, body: null };
  (window as any).__agent = state;
  state.push = (event: unknown) => state.body.enqueue(new TextEncoder().encode(JSON.stringify(event) + '\n'));
  state.end = () => state.body.close();
  window.fetch = (async (input: any, init?: RequestInit) => {
    const url = String(input);
    if (url === 'api/features') return Response.json({ tasks: true, ha: false, agent: offered });
    if (!url.startsWith('api/agent')) return real(input, init);
    if (url === 'api/agent') return offered ? Response.json({ providers: [
      { id: 'claude', label: 'Claude Code', available: false, destination: 'Anthropic', note: 'not installed' },
      { id: 'fake', label: 'Test agent', available: true, destination: 'this computer only', version: '1.0', limits: true, models: [
        { id: 'large', label: 'Large', use: 'most', price: { input: 4, output: 20 }, default: true }, { id: 'small', label: 'Small', use: 'simple', price: { input: 0.1, output: 0.5, from: true } }, { id: 'odd', label: 'Odd' }] },
    ] }) : new Response('not found', { status: 404 });
    if (init?.method === 'DELETE') { state.deletes.push(new URL(url, location.href).searchParams.get('conversation')); return new Response(null, { status: 204 }); }
    state.requests.push(JSON.parse(String(init!.body)));
    if (state.fail) return Response.json({ code: 'busy', message: 'Two turns are already running.' }, { status: state.fail });
    const stream = new ReadableStream({ start(c) { state.body = c; } });
    init!.signal?.addEventListener('abort', () => { state.aborted++; try { state.body.error(new DOMException('aborted', 'AbortError')); } catch { /* closed */ } });
    return new Response(stream, { headers: { 'content-type': 'application/x-ndjson' } });
  }) as typeof fetch;
};

const errors: string[] = [];
async function load(width: number, offered = true, theme = 'light'): Promise<Page> {
  const page = await browser.newPage({ viewport: { width, height: 780 } });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript((t) => { try { localStorage.setItem('home-studio:theme', t); } catch { /* none */ } }, theme);
  await page.addInitScript(fake, offered);
  await page.goto(server.url + '?example=workshop&view=plan');
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  return page;
}
const start = { type: 'start', revision: 'r1', sent: { message: 10, draft: 1000, context: 50 } };
const push = (page: Page, ...events: object[]) => page.evaluate((list) => { for (const e of list) (window as any).__agent.push(e); }, events);
const agent = <T>(page: Page, key: string) => page.evaluate((k) => (window as any).__agent[k], key) as Promise<T>;
const selectWall = (page: Page) => page.evaluate(() => {
  const ed = (window as any).studio.ed;
  ed.select({ kind: 'wall', path: ['floors', 0, 'walls', 2], src: ed.floorId + '.walls[2]', label: 'North wall' });
});
const ask = async (page: Page, message: string) => {
  const before = (await agent<unknown[]>(page, 'requests')).length;
  await page.fill('.chat-input', message);
  await page.press('.chat-input', 'Enter');
  await page.waitForFunction((n) => (window as any).__agent.requests.length > n, before);
};
const idle = (page: Page) => page.waitForSelector('.chat-send:not([hidden])');
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
const box = async (page: Page, sel: string) => (await page.locator(sel).boundingBox())!;

/** The model, the limit per answer and a service that does not answer (#274): chosen with the keyboard, sent, kept. */
async function choices(width: number, theme: string): Promise<void> {
  const page = await load(width, true, theme);
  await page.click('#chat-button');
  assert.match(await page.locator('.chat-connect').innerText(), /Models\s+Large, Small, Odd/);
  await page.click('.chat-go');
  const line = page.locator('.chat-choices summary'), about = page.locator('#chat-model-note'), limit = page.locator('.chat-choices input');
  assert.equal(await line.innerText(), 'Large · no limit per answer');
  await line.focus();
  await page.keyboard.press('Enter');
  assert.match(await about.innerText(), /larger changes\. \$4 in and \$20 out per million tokens\./);
  await page.selectOption('.chat-choices select', 'small');
  assert.match(await about.innerText(), /From \$0\.10 in and \$0\.50 out/);
  await limit.fill('0.001');
  await limit.press('Enter');
  assert.equal(await limit.inputValue(), '0.01', 'the least it can be');
  await limit.fill('0.25');
  await limit.press('Enter');
  assert.equal((await agent<unknown[]>(page, 'requests')).length, 0, 'Enter in the field sends nothing');
  assert.equal(await line.innerText(), 'Small · at most $0.25 per answer');
  const dock = await box(page, '#chat'), field = await box(page, '.chat-choices select');
  assert(field.x >= dock.x && field.x + field.width <= dock.x + dock.width, 'the choices fit the dock');
  if (width < 500) assert(await page.evaluate(() => document.documentElement.scrollWidth) <= width, 'no sideways scrolling');
  await limit.scrollIntoViewIfNeeded();
  await shot(page, `choices-${width}-${theme}`);
  await line.click();

  await ask(page, 'Is it warm?');
  const [first] = await agent<any[]>(page, 'requests');
  assert.deepEqual([first.model, first.limit], ['small', { usd: 0.25 }]);
  await push(page, start, { type: 'waiting', why: 'busy', seconds: 60, attempt: 2, tries: 5 });
  await page.waitForFunction(() => document.querySelector('.chat-activity')!.textContent === 'The service is busy. Trying again in 60 s (try 2 of 5).');
  assert(await page.locator('.chat-stop').isVisible(), 'Stop works while waiting');
  await shot(page, `waiting-${width}-${theme}`);
  await push(page, { type: 'error', code: 'provider_failed', message: 'answered 529: Overloaded', gaveUp: { why: 'busy', tries: 5 } });
  await idle(page);
  assert.match(await page.locator('.chat-error').innerText(), /^The service is busy\. It was asked 5 times without an answer\. Try again in a while\.\s*answered 529: Overloaded$/);
  assert.equal(await page.inputValue('.chat-input'), 'Is it warm?', 'the message is kept');
  await page.press('.chat-input', 'Enter');
  await page.waitForFunction(() => (window as any).__agent.requests.length === 2);
  await push(page, start, { type: 'text', delta: 'The living room is' }, { type: 'done', limited: { usd: 0.25 }, usage: { inputTokens: 1000, outputTokens: 40, costUsd: 0.24 } });
  await idle(page);
  assert.match(await page.locator('.chat-limited').innerText(), /^Stopped at your limit of \$0\.25 per answer, before it was finished\./);
  await page.locator('.chat-log').evaluate((e) => { e.scrollTop = e.scrollHeight; });
  await shot(page, `limited-${width}-${theme}`);

  // a model without a price is limited in tokens; each unit keeps its own number, and the choices outlive the page
  await line.click();
  await page.selectOption('.chat-choices select', 'odd');
  assert.match(await about.innerText(), /price is not known/);
  assert.equal(await limit.inputValue(), '');
  await limit.fill('5000');
  await limit.press('Tab');
  assert.equal(await line.innerText(), 'Odd · at most 5,000 tokens per answer');
  await page.reload();
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  await page.click('#chat-button');
  await page.click('.chat-go');
  assert.equal(await line.innerText(), 'Odd · at most 5,000 tokens per answer');
  await line.click();
  await page.selectOption('.chat-choices select', 'small');
  assert.equal(await limit.inputValue(), '0.25');
  await page.close();
}

/** The dock against the real server (#274) with its fake provider: no model is called and claude is not started. */
async function endToEnd(): Promise<void> {
  const real = track(serveAgent(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]), 0, true, tasks, false,
    { agent: { fake: true, claude: { bin: join(tasks, 'no-claude') } } }));
  const folders = () => readdirSync(tmpdir()).filter((n) => n.startsWith(`home-studio-chat-${process.pid}-`)).length;
  const open = async (width = 1280) => {
    const p = await browser.newPage({ viewport: { width, height: 780 } });
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(real.url + '?example=workshop&view=plan');
    await p.waitForFunction(() => (window as any).studio?.ed.ready);
    await p.click('#chat-button');
    await p.click('.chat-go');
    return p;
  };
  const say = async (p: Page, message: string) => { await p.fill('.chat-input', message); await p.press('.chat-input', 'Enter'); };
  const last = (p: Page) => p.locator('.chat-msg.agent').last();

  const page = await open();
  assert.match(await page.locator('.chat-sends').innerText(), /scripted answers/);
  await selectWall(page);
  await say(page, 'What is this?');
  await idle(page);
  assert.match(await last(page).innerText(), /Fake answer 1\.\s+The draft has 2 floors\.[\s\S]*1 tool call · 100 tokens in/);
  assert.equal(await page.locator('.chat-error').count(), 0);
  assert.equal(folders(), 1);

  const draft = await page.evaluate(() => (window as any).studio.ed.doc.toString());
  await say(page, 'Please propose a change');
  await idle(page);
  assert.match(await last(page).innerText(), /Fake answer 2/, 'the conversation continues');
  assert.equal(await page.locator('.proposal-card').count(), 1);
  assert.match(await page.locator('.proposal-card').innerText(), /Rename Studio/);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.doc.toString()), draft, 'a proposal edits nothing by itself');
  await shot(page, 'server-proposal');

  // the agent is told what was done with its card, once
  const sent = async (message: string) => {
    const request = page.waitForRequest((r) => r.url().endsWith('/api/agent/chat') && r.method() === 'POST');
    await say(page, message);
    const body = JSON.parse((await request).postData()!);
    await idle(page);
    return body;
  };
  await page.locator('.proposal-card button', { hasText: /^Reject/ }).first().click();
  assert.match(await page.locator('.chat-sends').innerText(), /what you did with its proposals/);
  const told = await sent('I said no');
  assert.equal(told.house, 'workshop', 'the served house is named, for its model files');
  assert.deepEqual(told.decisions.map((d: any) => d.decision), ['rejected']);
  assert.equal((await sent('anything else?')).decisions, undefined);

  // Stop mid-answer, then ask again at once
  await say(page, 'slow');
  await page.waitForFunction(() => [...document.querySelectorAll('.chat-text')].at(-1)!.textContent!.includes('..'));
  await page.click('.chat-stop');
  await idle(page);
  assert.match(await last(page).innerText(), /Stopped\./);
  await page.waitForTimeout(300);
  await say(page, 'and now?');
  await idle(page);
  assert.match(await last(page).innerText(), /Fake answer \d/);
  assert.doesNotMatch(await last(page).innerText(), /busy/);

  await say(page, 'fail');
  await idle(page);
  assert.match(await last(page).innerText(), /The agent failed\. the fake provider was asked to fail/);

  // the model, the limit and a busy service, through the server
  await page.click('.chat-choices summary');
  await page.selectOption('.chat-choices select', 'fake-large');
  await page.fill('.chat-choices input', '0.5');
  await page.press('.chat-choices input', 'Enter');
  await page.click('.chat-choices summary');
  await say(page, 'a long one');
  await idle(page);
  assert.match(await last(page).innerText(), /Answered by fake-large\.[\s\S]*Stopped at your limit of \$0\.50/);
  await say(page, 'overloaded');
  await page.waitForFunction(() => document.querySelector('.chat-activity')!.textContent!.startsWith('The service is busy. Trying again in 1 s'));
  await idle(page);
  assert.match(await last(page).innerText(), /The service is busy\. It was asked 2 times/);
  await page.fill('.chat-input', '');

  // a refusal (one error line with a status): two other pages hold both running turns
  const others = [await open(), await open()];
  for (const p of others) { await say(p, 'slow'); await p.waitForSelector('.chat-text'); }
  await say(page, 'one too many');
  await idle(page);
  assert.match(await last(page).innerText(), /The agent is busy\. other conversations are answering/);
  assert.equal(await page.inputValue('.chat-input'), 'one too many');
  for (const p of others) await p.close();

  const before = folders();
  await page.click('.chat-new');
  await page.waitForTimeout(300);
  assert(folders() < before, 'New conversation removes its folder on the server');
  await say(page, 'Fresh start');
  await idle(page);
  assert.match(await last(page).innerText(), /Fake answer 1\./);

  // room photos (#403): a JPEG with camera and location data goes out re-encoded without it; the proposal marks guesses
  const jpeg = Buffer.from(await page.evaluate(async () => {
    const c = Object.assign(document.createElement('canvas'), { width: 2400, height: 1600 });
    const g = c.getContext('2d')!; g.fillStyle = '#d8c8b0'; g.fillRect(0, 0, 2400, 1600); g.fillStyle = '#556'; g.fillRect(300, 900, 1200, 400);
    const b = await new Promise<Blob>((done) => c.toBlob((x) => done(x!), 'image/jpeg', 0.9));
    return [...new Uint8Array(await b.arrayBuffer())];
  }));
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, 0, 16]), Buffer.from('Exif\0\0GPS-59.3N')]);
  const withExif = Buffer.concat([jpeg.subarray(0, 2), app1, jpeg.subarray(2)]);
  await page.setInputFiles('.chat-photos input[type=file]', [{ name: 'IMG_0042.jpg', mimeType: 'image/jpeg', buffer: withExif }, { name: 'b.jpg', mimeType: 'image/jpeg', buffer: jpeg }]);
  await page.waitForSelector('.chat-thumb:nth-child(2) img');
  await page.selectOption('.chat-known select', 'studio');
  await page.fill('.chat-known input >> nth=0', '6');
  await page.locator('.chat-known input >> nth=0').dispatchEvent('change');
  assert.match(await page.locator('.chat-sends').innerText(), /2 photos \(JPEG, 1600 px, [\d.]+ [KM]B; saved again here, so no camera or location data\), the room Studio, the sizes you know \(width 6 m\)/);
  await shot(page, 'photos-attached');
  const photoReq = page.waitForRequest((r) => r.url().endsWith('/api/agent/chat') && r.method() === 'POST');
  await say(page, 'Please propose furniture from these');
  const sentPhotos = JSON.parse((await photoReq).postData()!).photos;
  await idle(page);
  assert.equal(sentPhotos.images.length, 2);
  assert.deepEqual([sentPhotos.room, sentPhotos.known], ['studio', { width: 6 }]);
  for (const p of sentPhotos.images) {
    const b = Buffer.from(p.data, 'base64');
    assert(!b.includes(Buffer.from('Exif')) && !b.includes(Buffer.from('GPS-59')), 'no camera or location data leaves the page');
  }
  assert.equal(JSON.stringify(sentPhotos).includes('IMG_0042'), false, 'nor the file name');
  assert.match(await last(page).innerText(), /I got 2 photos\.[\s\S]*Furniture from your photos/);
  assert.equal(await page.locator('.chat-msg.you').last().locator('img').count(), 2);
  assert(await page.locator('.chat-photos').isHidden(), 'sent photos leave the tray');
  await shot(page, 'photos-proposal');
  await page.locator('.proposal-card button', { hasText: /^Accept/ }).last().click();
  await page.waitForFunction(() => /type: sofa.*guessed: all/.test((window as any).studio.ed.doc.toString()));
  await page.close();
  await real.stop(true);
}

try {
  // no agent on the server: no button, and the editor is as before
  const none = await load(1280, false);
  await none.waitForTimeout(200);
  assert(await none.locator('#chat-button').isHidden(), 'no button without an agent');
  await none.close();

  const page = await load(1280);
  const canvas = await box(page, '#viewport');
  await page.click('#chat-button');
  assert.match(await page.locator('.chat-connect').innerText(), /this computer only/);
  assert.match(await page.locator('.chat-connect').innerText(), /unavailable: not installed/);
  assert(await page.locator('.chat-input').isHidden(), 'nothing can be sent before connecting');
  assert((await box(page, '#viewport')).width < canvas.width, 'the dock stands beside the canvas');
  await shot(page, 'connect-1280');
  await page.click('.chat-go');
  assert.equal((await agent<unknown[]>(page, 'requests')).length, 0, 'connecting sends nothing');

  await selectWall(page);
  await page.waitForSelector('.chat-chip[data-key^="sel:"]');
  assert.match(await page.locator('.chat-sends').innerText(), /unsaved draft \([\d,]+ characters\)[\s\S]*this computer only/);
  await page.click('.chat-chip[data-key=view] button');
  assert.equal(await page.locator('.chat-chip[data-key=view]').count(), 0);
  await ask(page, 'Can three cabinets fit here?');
  const first = (await agent<any[]>(page, 'requests'))[0];
  assert.equal(first.provider, 'fake');
  assert.match(first.conversation, /^[a-z0-9-]{8,64}$/);
  assert.equal(first.draft.text, await page.evaluate(() => (window as any).studio.ed.doc.toString()));
  assert.equal(first.context.view, undefined, 'a removed chip is not sent');
  assert.equal(first.context.selection[0].label, 'North wall');
  assert(first.context.floor);

  // streaming: model text stays text, the tool line, a proposal, usage
  assert(await page.locator('.chat-stop').isVisible());
  await push(page, start, { type: 'tool', name: 'inspect', summary: 'Looking at the north wall…' });
  await page.waitForFunction(() => document.querySelector('.chat-activity')!.textContent === 'Looking at the north wall…');
  await push(page, { type: 'text', delta: 'Yes, <img src=x onerror="window.pwned=1"> ' });
  await page.waitForSelector('.chat-text');
  await push(page, { type: 'text', delta: 'they fit.' }, { type: 'proposal', proposal: { id: 'p1', title: 'Add cabinets', reason: 'They fit', groups: [] } },
    { type: 'done', usage: { inputTokens: 1200, outputTokens: 40, costUsd: 0.02 } });
  await idle(page);
  assert.equal(await page.locator('.chat-text').innerText(), 'Yes, <img src=x onerror="window.pwned=1"> they fit.');
  assert.equal(await page.locator('.chat-log img').count(), 0);
  assert.equal(await page.locator('.chat-msg.agent .proposal-card').count(), 1);
  assert.match(await page.locator('.chat-msg.agent').innerText(), /1,200 tokens in, 40 out/);

  // the view chip follows the view, and keys typed in the box are not shortcuts
  await page.click('.chat-restore');
  await page.click('#views [data-view=floor]');
  await page.waitForFunction(() => document.querySelector('.chat-chip[data-key=view]')?.textContent?.startsWith('View: 3D'));
  await page.click('#views [data-view=plan]');
  await page.locator('.chat-input').pressSequentially('lg');
  assert.equal(await page.locator('#tools [data-tool=select]').getAttribute('aria-pressed') !== 'false', true, 'typing does not pick a tool');
  await shot(page, 'answer-1280');

  // Stop aborts the request and keeps what had arrived
  await ask(page, 'Again');
  await push(page, start, { type: 'text', delta: 'Half an ans' });
  await page.waitForFunction(() => document.querySelectorAll('.chat-text').length === 2);
  await page.click('.chat-stop');
  await idle(page);
  assert.equal(await agent(page, 'aborted'), 1);
  assert.match(await page.locator('.chat-msg.agent').last().innerText(), /Half an ans[\s\S]*Stopped\./);
  assert.equal((await agent<any[]>(page, 'requests'))[1].conversation, first.conversation, 'the conversation continues');

  // New conversation forgets the old one
  await page.click('.chat-new');
  assert.equal(await page.locator('.chat-msg').count(), 0);
  assert.deepEqual(await agent(page, 'deletes'), [first.conversation]);
  await ask(page, 'Fresh');
  const second = (await agent<any[]>(page, 'requests'))[2].conversation;
  assert.notEqual(second, first.conversation);

  // errors: from the stream, a stream that just ends, and a refused request
  await push(page, start, { type: 'error', code: 'provider_failed', message: 'The login expired.' });
  await page.waitForSelector('.chat-error');
  await idle(page);
  assert.match(await page.locator('.chat-error').innerText(), /The agent failed\. The login expired\./);
  await ask(page, 'Cut off');
  await page.evaluate(() => (window as any).__agent.end());
  await page.waitForFunction(() => document.querySelector('.chat-log')!.textContent!.includes('stopped early'));
  await idle(page);
  await page.evaluate(() => { (window as any).__agent.fail = 429; });
  await ask(page, 'Too many');
  await page.waitForFunction(() => document.querySelector('.chat-log')!.textContent!.includes('The agent is busy. Two turns'));
  await idle(page);
  assert.equal(await page.inputValue('.chat-input'), 'Too many', 'an unanswered message is kept');
  await page.evaluate(() => { (window as any).__agent.fail = 0; });

  // editing goes on while an answer is pending
  await ask(page, 'Meanwhile');
  const before = await page.evaluate(() => (window as any).studio.ed.doc.toString());
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'walls', 2, 'openings'], [{ type: 'door', offset: 2, width: 0.9 }])));
  await page.click('#undo');
  assert.equal(await page.evaluate(() => (window as any).studio.ed.doc.toString()), before);

  // changing provider offers the choice again; opening another house starts over
  const deletes = (await agent<unknown[]>(page, 'deletes')).length;
  await page.click('.chat-change');
  assert(await page.locator('.chat-go').isVisible());
  await page.click('.chat-go');
  assert(await page.locator('.chat-msg').count() > 0, 'the same provider keeps the conversation');
  await page.evaluate(() => { const ed = (window as any).studio.ed; ed.load(ed.doc.toString(), ed.source); });
  await page.waitForFunction(() => document.querySelector('.chat-log')!.textContent!.includes('Another house'));
  assert.equal(await page.locator('.chat-msg').count(), 0);
  assert.equal((await agent<unknown[]>(page, 'deletes')).length, deletes + 1);

  // a proposal sent again (same id) replaces its card
  const card = (title: string) => ({ type: 'proposal', proposal: { id: 'again', title, reason: 'r', groups: [] } });
  for (const title of ['First version', 'Rebased version']) {
    await ask(page, title);
    await push(page, start, card(title), { type: 'done' });
    await idle(page);
  }
  assert.equal(await page.locator('.proposal-card').count(), 1);
  assert.match(await page.locator('.proposal-card').innerText(), /Rebased version/);

  // Escape in the dock closes it and the canvas takes the room back
  await page.press('.chat-input', 'Escape');
  assert(await page.locator('#chat').isHidden());
  assert.equal((await box(page, '#viewport')).width, canvas.width);
  await page.close();

  // a narrower window: the dock takes the panel's place; a phone: a sheet under the canvas; both themes
  for (const [width, theme] of [[1000, 'dark'], [375, 'light'], [375, 'dark']] as const) {
    const p = await load(width, true, theme);
    await p.click('#chat-button');
    await p.click('.chat-go');
    await selectWall(p);
    await ask(p, 'Is this wall long enough for a sofa?');
    await push(p, start, { type: 'text', delta: 'It is 6 m long, so a 2.4 m sofa fits with room to spare.' }, { type: 'done' });
    await idle(p);
    const chat = await box(p, '#chat'), view = await box(p, '#viewport'), sendBox = await box(p, '.chat-send');
    assert(await p.locator('#panel').isHidden(), `the dock takes the panel's place at ${width}`);
    assert(chat.x >= 0 && chat.x + chat.width <= width + 0.5, `the dock fits ${width}`);
    assert(sendBox.y + sendBox.height <= chat.y + chat.height + 0.5, `Send is inside the dock at ${width}`);
    if (width === 375) {
      assert(chat.y - view.y > 80, 'the canvas shows above the sheet');      // the sheet grows over its foot (#219)
      assert(await p.evaluate(() => document.documentElement.scrollWidth) <= width, 'no sideways scrolling');
      await p.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'walls', 2, 'openings'], [{ type: 'door', offset: 2, width: 0.9 }])));   // Save shows
      await p.waitForSelector('#save.primary');
      for (const id of ['#save', '#tasks-button', '#chat-button', '#help-button', '#settings-button']) {
        const b = await box(p, id);
        assert(b, `${id} is visible`);
        assert(b.x + b.width <= width + 0.5, `${id} stays on screen with the Chat button`);
      }
    } else assert(view.x + view.width <= chat.x + 0.5 && view.width > 400, 'the dock is beside the canvas');
    await shot(p, `answer-${width}-${theme}`);
    await p.close();
  }
  for (const [width, theme] of [[1280, 'light'], [390, 'dark']] as const) await choices(width, theme);
  await endToEnd();
  assert.deepEqual(errors, []);
  console.log('Chat dock: connect, context, streaming, stop, errors, new conversation and layouts passed');
} finally { await browser.close(); server.stop(); rmSync(tasks, { recursive: true, force: true }); }
