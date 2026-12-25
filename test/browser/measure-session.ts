// #588: the measuring session in the editor. Typing a value and Enter stores it and moves on; several pasted values are
// shown against the next targets, can be shifted, skipped, swapped and removed, and nothing changes the house until
// Apply. Desktop, dark and a phone in Swedish. Made-up house. Screenshots: MEASURE_SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseLog } from '../../src/core/measure-session.ts';
import { chromium, serveEditor, track } from './guard.ts';

const dir = await mkdtemp(join(tmpdir(), 'measure-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.MEASURE_SHOTS ?? join(dir, 'shots'), side = join(dir, 'house.measure.yaml');
await mkdir(shots, { recursive: true });
const HOUSE = `house: Measured
site: {ground: false}
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
      - {id: south, from: [0, 0], to: [8, 0], outer: true, openings: [{id: win1, type: window, offset: 2, width: 1.2}]}
      - {id: east, from: [8, 0], to: [8, 6], outer: true}
      - {id: north, from: [8, 6], to: [0, 6], outer: true}
      - {id: west, from: [0, 6], to: [0, 0], outer: true}
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0, 0, 8, 6]]}
`;
await writeFile(join(dir, 'house.yaml'), HOUSE);
// the same house without ids on its walls: they go by their number (#616)
const plainDir = await mkdtemp(join(tmpdir(), 'measure-plain-')), PLAIN = HOUSE.replaceAll(/id: (south|east|north|west|win1), /g, '');
track(() => rm(plainDir, { recursive: true, force: true }));
await writeFile(join(plainDir, 'house.yaml'), PLAIN);
const server = serveEditor(() => new Map([['measured', dir], ['plain', plainDir]]), 0, true);
const errors: string[] = [];
const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] });

async function open(size: { width: number; height: number }, language = 'en', theme = 'light', house = 'measured') {
  const context = await browser.newContext({ viewport: size, hasTouch: size.width < 500 });
  await context.addInitScript(([l, th]) => { localStorage.setItem('home-studio:language', l!); localStorage.setItem('home-studio:theme', th!); }, [language, theme]);
  const page = await context.newPage();
  page.on('pageerror', (e) => { errors.push(e.message); console.error('page:', e.message); });
  await page.route('**/api/ha/**', (r) => r.fulfill({ status: 404, body: '{}' }));
  await page.goto(server.url + `?example=${house}&view=plan`);
  await page.waitForFunction(() => (window as any).studio?.ed?.ready, undefined, { timeout: 60000 });
  await page.evaluate(() => (document.querySelector('#menu-measure') as HTMLButtonElement).click());
  await page.locator('#measure-panel [data-measure-target]').waitFor();
  return page;
}
type P = Awaited<ReturnType<typeof open>>;
const text = (page: P) => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const session = async () => parseLog(await readFile(side, 'utf8').catch(() => ''));
const stored = async (n: number) => { for (let i = 0; i < 100; i++) { const s = await session(); if (s.measurements.length === n) return s; await new Promise((r) => setTimeout(r, 50)); } return session(); };
/** A paste as the clipboard would give it. */
const paste = (page: P, selector: string, value: string) => page.evaluate(([sel, v]) => {
  const data = new DataTransfer(); data.setData('text/plain', v!);
  document.querySelector(sel!)!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
}, [selector, value]);

try {
  const page = await open({ width: 1280, height: 900 });
  const panel = page.locator('#measure-panel'), field = panel.locator('[data-measure-value]');
  const target = () => panel.locator('[data-measure-target]').getAttribute('data-measure-target');
  const before = await text(page);

  // --- a meter that types: value, Enter, next target ---------------------------------------------------------------
  const first = await target();
  assert.equal(await field.evaluate((e) => e === document.activeElement), true, 'the field has the keyboard');
  await page.screenshot({ path: join(shots, 'desktop-start.png') });
  // what to measure, between which faces, and the model's value of that same distance (#614)
  const card = panel.locator('[data-measure-target]');
  assert.equal(first, 'south|wall.length');
  assert.match(await card.innerText(), /Inside Kitchen, along the wall: from the face of west to the face of east/);
  assert.match(await card.innerText(), /The model says 7\.70 m/);
  await panel.locator('[data-measure-choice]').selectOption('right');
  assert.match(await card.innerText(), /Outside, along the wall: from the outer corner at west to the outer corner at east\s+The model says 8\.30 m/);
  await page.screenshot({ path: join(shots, 'desktop-outside.png') });
  await panel.locator('[data-measure-choice]').selectOption('left');
  await page.keyboard.type('7,6 m'); await page.keyboard.press('Enter');
  const second = await target();
  assert.notEqual(second, first);
  await page.keyboard.type('150'); await page.keyboard.press('Enter');
  assert.match(await panel.innerText(), /more than one way/);
  assert.equal(await target(), second, 'an unclear value stays on its target');
  await page.keyboard.type('2.4'); await page.keyboard.press('Enter');
  let s = await stored(2);
  assert.deepEqual(s.measurements.map((m) => [`${m.target}|${m.what}`, m.value, m.source]), [[first, 7.6, 'laser'], [second, 2.4, 'laser']]);
  assert.equal(s.measurements[0]!.span, 'left', 'the log keeps which distance it was');
  assert.match(await panel.innerText(), /No unit given: read as m/);
  assert.equal(await text(page), before, 'storing does not touch the house');

  // --- several pasted values ---------------------------------------------------------------------------------------
  await paste(page, '#measure-panel [data-measure-value]', 'No\tDistance\n1\t1,3 m\n2\t<img src=x onerror="window.pwned=1">\n3\t40 m\n4\t2.2');
  const rows = panel.locator('[data-row]');
  assert.equal(await rows.count(), 4);
  assert.equal(await page.locator('#measure-panel img').count(), 0, 'pasted text is text');
  assert.match(await panel.innerText(), /<img src=x/);
  assert.equal(await rows.nth(1).getAttribute('data-state'), 'blocked');
  assert.equal(await rows.nth(2).getAttribute('data-state'), 'conflict');
  assert.match(await panel.innerText(), /Lines with no value/);
  await page.screenshot({ path: join(shots, 'desktop-preview.png') });
  const pairs = () => rows.evaluateAll((l) => l.map((li) => `${li.querySelector('input')!.value} @ ${li.querySelector('strong')!.textContent}`));
  const start = await pairs();
  await rows.nth(0).locator('[data-act=skip-target]').click();
  assert.equal((await pairs())[0]!.split(' @ ')[1], start[1]!.split(' @ ')[1], 'skip moves the values down a target');
  await panel.locator('[data-act=earlier]').click();
  await panel.locator('[data-act=later]').click();
  assert.deepEqual(await pairs(), start, 'shift and back');
  await rows.nth(1).locator('[data-act=remove]').click();
  assert.equal(await rows.count(), 3);
  await rows.nth(0).locator('[data-act=swap]').click();
  assert.equal(await rows.nth(1).locator('input').inputValue(), '1,3 m');
  await rows.nth(0).locator('[data-act=swap]').click();
  await rows.nth(1).locator('input').fill('1.1'); await rows.nth(1).locator('input').press('Enter');
  assert.match(await rows.nth(1).innerText(), /1\.10 m/);
  assert.equal((await session()).measurements.length, 2, 'nothing stored before confirming');
  await panel.locator('[data-act=confirm]').click();
  s = await stored(5);
  assert.deepEqual(s.measurements.slice(2).map((m) => [m.value, m.source]), [[1.3, 'laser'], [1.1, 'laser'], [2.2, 'laser']]);
  assert.equal(await text(page), before);

  // --- take one back, then apply -----------------------------------------------------------------------------------
  await panel.locator('[data-measure-list] summary').click();
  const conflict = panel.locator('[data-measured][data-state=conflict]');
  while (await conflict.count()) await conflict.first().locator('[data-act=drop]').click();
  await panel.locator('[data-measure-apply] summary').click();
  await panel.locator('[data-act=apply]').waitFor();
  await page.screenshot({ path: join(shots, 'desktop-apply.png') });
  assert.match(await panel.locator('[data-measure-unmarked]').innerText(), /thickness of these walls is: .*(west|east)/);
  assert.equal(await panel.locator('[data-act=anyway]').count(), 0, 'walls stay straight');
  await panel.locator('[data-act=apply]').click();
  const after = await text(page);
  assert.notEqual(after, before);
  assert.doesNotMatch(after, /confirmed/, 'the thickness it rests on is not confirmed');
  // the wall across the end moved whole, and the room with it (#613)
  assert.match(after, /id: south, from: \[0, 0\], to: \[7\.9, 0\]/);
  assert.match(after, /id: east, from: \[7\.9, 0\], to: \[7\.9, 6\]/);
  assert.match(after, /id: north, from: \[7\.9, 6\], to: \[0, 6\]/);
  assert.match(after, /rects: \[\[0, 0, 7\.9, 6\]\]/);
  assert.equal(await panel.locator('[data-measured="south|wall.length"]').getAttribute('data-state'), 'confirms', 'measured again it agrees');
  await page.screenshot({ path: join(shots, 'desktop-applied.png') });
  for (let i = 0; i < 100 && !(await session()).entries.some((e) => e.k === 'applied'); i++) await page.waitForTimeout(50);
  assert.ok((await session()).entries.some((e) => e.k === 'applied'));
  assert.equal(await readFile(join(dir, 'house.yaml'), 'utf8'), HOUSE, 'the file changes on save only');
  await page.evaluate(() => (window as any).studio.ed.undo());
  assert.equal(await text(page), before, 'one step of undo');
  await field.focus(); await page.keyboard.press('Escape');
  assert.equal(await panel.count(), 0);

  // --- opposite sides measured differently, and a value from an older log ------------------------------------------
  const kept = await readFile(side, 'utf8');
  const line = (e: object) => `- ${JSON.stringify({ k: 'measure', what: 'wall.length', unit: 'm', input: '', source: 'laser', taken_at: '2026-01-01T00:00:00.000Z', ...e })}\n`;
  await writeFile(side, line({ target: 'south', value: 7.6, span: 'left' }) + line({ target: 'north', value: 7.8, span: 'left' }) + line({ target: 'east', value: 5.9 }));
  const clash = await open({ width: 1280, height: 900 });
  assert.match(await clash.locator('#measure-panel .measure-older').innerText(), /1 older value .* centre line/);
  await clash.locator('#measure-panel [data-measure-apply] summary').click();
  await clash.locator('#measure-panel [data-held=disagrees]').first().waitFor();
  assert.equal(await clash.locator('#measure-panel [data-held=disagrees]').count(), 2, 'neither side is picked');
  assert.match(await clash.locator('#measure-panel [data-act=apply]').innerText(), /Apply 1 change/);
  await clash.locator('#measure-panel [data-measure-apply]').scrollIntoViewIfNeeded();
  await clash.screenshot({ path: join(shots, 'desktop-disagree.png') });
  await clash.close();
  await writeFile(side, kept);

  // --- a wall added, then the measured one removed, between measuring and applying (#616) --------------------------
  const plain = await open({ width: 1280, height: 900 }, 'en', 'light', 'plain');
  const pp = plain.locator('#measure-panel'), showing = () => pp.locator('[data-measure-target]').getAttribute('data-measure-target');
  const logged = async (k: string) => { const f = join(plainDir, 'house.measure.yaml'); for (let i = 0; i < 100; i++) { const l = parseLog(await readFile(f, 'utf8').catch(() => '')).entries.filter((e) => e.k === k); if (l.length) return l; await plain.waitForTimeout(50); } return []; };
  assert.equal(await showing(), 'ground.walls[0]|wall.length');
  await pp.locator('[data-measure-value]').fill('7.6 m'); await pp.locator('[data-measure-value]').press('Enter');
  assert.ok((await logged('measure')).every((e: any) => e.place), 'the reading keeps where its wall was');
  assert.equal(await text(plain), PLAIN, 'storing does not touch the house, no ids either');
  const next = await showing();
  assert.match(next!, /^ground\.walls\[1\]/);
  await plain.evaluate(() => (window as any).studio.ed.edit((d: any) => d.insert(['floors', 0, 'walls'], 0, { from: [20, 0], to: [24, 0] })));
  assert.equal(await showing(), 'ground.walls[2]|wall.length', 'the wall being measured stays the one shown');
  await pp.locator('[data-measure-list] summary').click();
  assert.equal(await pp.locator('[data-measured]').getAttribute('data-measured'), 'ground.walls[1]|wall.length');
  await pp.locator('[data-measure-apply] summary').click();
  await pp.locator('[data-act=apply]').click();
  assert.match(await text(plain), /from: \[7\.9, 0\], to: \[7\.9, 6\]/);
  assert.ok((await logged('moved')).length, 'the log says where apply put it');
  const agrees = () => pp.locator('[data-measured]').getAttribute('data-state');
  assert.equal(await agrees(), 'confirms');
  await plain.evaluate(() => (window as any).studio.ed.undo());
  assert.equal(await agrees(), 'update', 'undo');
  await plain.evaluate(() => (window as any).studio.ed.redo());
  assert.equal(await agrees(), 'confirms', 'redo');
  const kept1 = await text(plain);
  await plain.evaluate(() => (window as any).studio.ed.edit((d: any) => d.remove(['floors', 0, 'walls', 1])));
  await pp.locator('[data-stray=changed]').waitFor();
  assert.equal(await pp.locator('[data-measured]').count(), 0, 'no other wall gets the reading');
  assert.match(await pp.locator('[data-held=changed]').innerText(), /wall 1 when measured: held back/);
  assert.equal(await pp.locator('[data-act=apply]').isDisabled(), true);
  await plain.screenshot({ path: join(shots, 'desktop-stray.png') });
  await plain.evaluate(() => (window as any).studio.ed.undo());
  assert.equal(await text(plain), kept1);
  assert.equal(await agrees(), 'confirms', 'back with its wall');
  await plain.close();

  // --- dark, and the session is still there ------------------------------------------------------------------------
  const dark = await open({ width: 1280, height: 900 }, 'en', 'dark');
  assert.match(await dark.locator('#measure-panel .measure-progress').innerText(), /[1-9]\d* measured/);
  await paste(dark, '#measure-panel [data-measure-value]', '3.1\nErr\n99\n1.2');
  await dark.screenshot({ path: join(shots, 'dark-preview.png') });

  // --- a phone, in Swedish, one hand -------------------------------------------------------------------------------
  const phone = await open({ width: 390, height: 780 }, 'sv');
  const p = phone.locator('#measure-panel');
  assert.match(await p.innerText(), /Mätrunda/);
  await phone.screenshot({ path: join(shots, 'phone-start.png') });
  const n = (await session()).measurements.length;
  await p.locator('[data-measure-value]').fill('2,45'); await p.locator('[data-act=store]').tap();
  await stored(n + 1);
  await p.locator('[data-act=paste-many]').tap();
  await p.locator('textarea').fill('1,2 m\n2,3 m');
  await p.locator('[data-act=preview]').tap();
  assert.equal(await p.locator('[data-row]').count(), 2);
  await phone.screenshot({ path: join(shots, 'phone-preview.png') });
  for (const b of await p.locator('button:visible').all()) assert.ok((await b.boundingBox())!.height >= 44, `a finger-sized button: ${await b.innerText()}`);
  assert.equal(await p.evaluate((e) => e.querySelector('.measure-body')!.scrollWidth <= e.clientWidth), true, 'no sideways scroll');

  assert.equal(await page.evaluate(() => (window as any).pwned), undefined);
  assert.deepEqual(errors, []);
  console.log(`measure-session: ok (${shots})`);
} finally {
  await browser.close();
  server.stop(true);
}
