// L9 dashboard designer: bun test/browser/designer.ts (installed Chrome; sibling ha-home-studio checkout).
// The public small-villa example and the public Rounds fixture. The designer opens the "Leaving home" view in the
// card at phone, tablet and desktop sizes; an edit shows in all three; a rename keeps the id; a broken view falls back
// to the last working one; Reset drops the draft; Export, then Import of the edited file, round-trips; Save survives a
// reload. Screenshots go to KEEP_PNG (a folder) or a temporary folder. No Home Assistant instance is contacted.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { chromium, deadline, serveEditor, stepTimeout } from './guard.ts';
import { cardFrontend } from '../../src/app/designer-api.ts';

deadline(170000);
stepTimeout(60000);
if (!cardFrontend()) { console.log('designer: skipped, ha-home-studio checkout not found (set HOME_STUDIO_FRONTEND)'); process.exit(0); }
const shots = process.env.KEEP_PNG ?? mkdtempSync(join(tmpdir(), 'designer-'));
mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map([['another', join(import.meta.dir, '../../examples/city-apartment')], ['small-villa', join(import.meta.dir, '../fixtures/viewer/small-villa')]]), 0, true);
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
});
try {
  const ctx = await browser.newContext({ viewport: { width: 1760, height: 1000 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.route('**/*', (r) => (r.request().url().startsWith('http://127.0.0.1:') ? r.continue() : r.abort()));
  await page.addInitScript(() => localStorage.setItem('home-studio:render-graphics', 'Low'));
  await page.goto(server.url + 'designer?house=small-villa');
  const applied = () => page.evaluate(() => (window as any).designer.applied);
  const allShow = (want: Record<string, unknown>, ms = 60000) => page.waitForFunction((w) => {
    const a = (window as any).designer?.applied || {};
    return ['phone', 'tablet', 'desktop'].every((k) => a[k] && Object.entries(w).every(([f, v]) => a[k][f] === v));
  }, want, { timeout: ms });

  // three sizes, each the card itself at that size, all showing Leaving home as a checklist
  await allShow({ id: 'leaving-home', representation: 'list', rounds: true, recovered: false }, 90000);
  const sizes = await page.evaluate(() => Object.fromEntries(Object.entries((window as any).designer.frames).map(([k, f]: any) =>
    [k, [f.el.contentWindow.innerWidth, f.el.contentWindow.innerHeight, f.el.contentWindow.HOME_STUDIO_DEVICE ?? f.el.contentWindow.HOUSE3D_DEVICE]])));
  assert.deepEqual(sizes, { phone: [390, 844, 'phone'], tablet: [820, 1180, 'tablet'], desktop: [1280, 800, 'desktop'] });
  // the checklist inside each card says what L3 says: the open kitchen window, the garage light, the unreadable contact
  const verdicts = (k: string) => page.evaluate((key) => {
    const f = (window as any).designer.frames[key].el.contentWindow;
    return Object.fromEntries([...f.document.querySelector('home-studio-card').shadowRoot.querySelectorAll('.h3rd .rd-r')].map((r: any) => [r.dataset.id, r.dataset.verdict]));
  }, k);
  for (const k of ['phone', 'tablet', 'desktop']) {
    const v = await verdicts(k);
    assert.equal(v['binary_sensor.kitchen_window'], 'exception', k);
    assert.equal(v['light.garage'], 'exception', k);
    assert.equal(v['binary_sensor.office_contact'], 'unknown', k);
  }
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(shots, 'designer-1-leaving-home.png') });

  // one edit: show it as the plan with the climate layer and all labels; all three previews follow
  await page.selectOption('#f-representation', 'plan');
  await page.selectOption('#f-layer', 'climate');
  await page.selectOption('#f-labels', 'all');
  await allShow({ id: 'leaving-home', representation: 'plan', plan: true, rounds: false, planLayer: 'climate', labels: 'all' });
  const json = JSON.parse(await page.inputValue('#json'));
  assert.equal(json.representation, 'plan');
  assert.equal(json.layer, 'climate');
  assert.equal(await page.textContent('#state'), 'Unsaved changes');
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(shots, 'designer-2-plan-climate.png') });

  // a rename keeps the id; the previews show the new name
  await page.fill('#f-name', 'Off to work');
  await allShow({ id: 'leaving-home', name: 'Off to work' });
  assert.equal(await page.textContent('#views li[aria-selected=true] small'), 'leaving-home');

  // a view the house cannot show (a floor it does not have): each card keeps the last working one, the problem is listed
  await page.selectOption('#f-representation', '3d');
  await allShow({ representation: '3d', plan: false, rounds: false });
  const broken = { ...JSON.parse(await page.inputValue('#json')), scope: { floors: ['attic'], rooms: [] } };
  await page.fill('#json', JSON.stringify(broken, null, 2));
  await allShow({ recovered: true, representation: '3d' });
  assert.ok((await applied()).phone.problems.some((p: any) => p.path === 'scope.floors[0]'));
  assert.match((await page.textContent('#problems'))!, /scope\.floors\[0\]\s*no floor attic/);
  await page.screenshot({ path: join(shots, 'designer-3-recovered.png') });

  // Reset (cancel the edits): the saved Leaving home is back everywhere
  await page.click('#reset');
  await allShow({ id: 'leaving-home', name: 'Leaving home', representation: 'list', recovered: false });
  assert.equal(await page.textContent('#state'), 'Saved');

  // duplicate, rename the copy, move it first
  await page.click('#duplicate');
  // a preview that loads just then can take the keyboard between the click and the text, so it is typed again;
  // a rename that never arrives still fails, and says where the keyboard was
  let renamed = false;
  for (let i = 0; i < 4 && !renamed; i++) {
    await page.fill('#f-name', 'Bedtime check');
    renamed = await page.waitForFunction(() => (window as any).designer.draft.some((v: any) => v.name === 'Bedtime check'), undefined, { timeout: 5000 }).then(() => true, () => false);
  }
  if (!renamed) assert.fail('the rename did not reach the draft: ' + await page.evaluate(() => JSON.stringify({ field: (document.querySelector('#f-name') as HTMLInputElement).value, focus: document.activeElement?.outerHTML.slice(0, 80), names: (window as any).designer.draft.map((v: any) => v.name) })));
  await page.click('#up');
  assert.deepEqual(await page.$$eval('#views li small', (s) => s.map((x) => x.textContent)), ['leaving-home-copy', 'leaving-home']);

  // export, change the file, import it: the edited views come back, and show
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#export')]);
  const file = join(shots, 'home-studio-views.json');
  await dl.saveAs(file);
  const exported = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(exported.format, 'home-studio-views');
  assert.deepEqual(exported.views.map((v: any) => [v.id, v.name]), [['leaving-home-copy', 'Bedtime check'], ['leaving-home', 'Leaving home']]);
  exported.views[0].representation = 'plan';
  exported.views[0].layer = 'openings';
  const edited = join(shots, 'home-studio-views-edited.json');
  writeFileSync(edited, JSON.stringify(exported));
  await page.click('#reset');
  assert.equal(await page.$$eval('#views li', (l) => l.length), 1);
  await page.setInputFiles('#import-file', edited);
  await page.waitForFunction(() => (window as any).designer.draft.length === 2);
  assert.deepEqual(await page.$$eval('#views li small', (s) => s.map((x) => x.textContent)), ['leaving-home-copy', 'leaving-home']);
  await allShow({ id: 'leaving-home-copy', name: 'Bedtime check', representation: 'plan', planLayer: 'openings' });
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(shots, 'designer-4-imported.png') });

  // Save keeps them in this browser: a reload opens them
  await page.click('#save');
  await page.reload();
  await page.waitForFunction(() => (window as any).designer?.draft.length === 2);
  assert.deepEqual(await page.$$eval('#views li small', (s) => s.map((x) => x.textContent)), ['leaving-home-copy', 'leaving-home']);
  await allShow({ id: 'leaving-home-copy', representation: 'plan' }, 90000);

  // from the editor's menu (#946): the house on the screen, unsaved change and all, not the first of the examples; also in
  // a house the server does not know, as one opened from a file
  const edit = await ctx.newPage();
  await edit.goto(server.url + '?example=small-villa');
  await edit.waitForFunction(() => (window as any).studio?.ed?.lastBuild);
  await edit.evaluate(() => { const { ed } = (window as any).studio; ed.edit((d: any) => { d.set(['house'], 'Not saved'); d.set(['floors', 0, 'name'], 'Not saved floor'); }); ed.source = { ...ed.source, example: undefined }; });
  const [mine] = await Promise.all([ctx.waitForEvent('page'), edit.evaluate(() => document.querySelector<HTMLElement>('#menu-designer')!.click())]);
  await mine.waitForURL(/designer\?house=open-/);
  await mine.waitForFunction(() => ['phone', 'tablet', 'desktop'].every((k) => (window as any).designer?.applied[k]), undefined, { timeout: 90000 });
  assert.equal(await mine.textContent('#house'), 'Not saved');
  assert.ok((await mine.$$eval('#f-floor option', (l) => l.map((o) => o.textContent))).includes('Not saved floor'), 'the floors are those on the screen');
  await mine.selectOption('#f-representation', '3d');
  await mine.waitForFunction(() => ['phone', 'tablet', 'desktop'].every((k) => (window as any).designer.applied[k].representation === '3d'), undefined, { timeout: 60000 });
  await mine.waitForTimeout(800);
  await mine.screenshot({ path: join(shots, 'designer-5-from-the-editor.png') });

  // one that the server no longer holds says so, and shows no other house
  await mine.goto(server.url + 'designer?house=open-gone');
  assert.match((await mine.textContent('#missing'))!, /Open the designer again from the editor/);

  assert.deepEqual(errors.filter((e) => !/WebGL|GPU|swiftshader|devices\/index\.json|404/i.test(e)), []);
  console.log('designer passed; screenshots in', shots);
} finally { await browser.close(); server.stop(true); }
