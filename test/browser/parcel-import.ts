// #653: "Bring in from a file…" for the property line. The file is shown on the plan with its area and sides before
// anything changes; cancel; one undo step; several parcels; a confirmed line; files that cannot be placed or read; a
// registered house; and no request leaves the page. At 1440 px, and at 390 px in Swedish, feet and dark. Invented
// coordinates. Run with bun test/browser/parcel-import.ts. Screenshots: PARCEL_SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, track } from './guard.ts';

deadline(200000);
const dir = await mkdtemp(join(tmpdir(), 'parcel-import-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.PARCEL_SHOTS ?? join(dir, 'shots');
await mkdir(shots, { recursive: true });
const HOUSE = `house: Plot test   # keep me
floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
`;
const REGISTERED = `${HOUSE}site:
  registration:
    units: m
    controls:
      - {local: [0, 0], survey: [500100, 6500200]}
      - {local: [10, 0], survey: [500110, 6500200]}
`;
const LOCAL = 'x,y\n-6,-5\n14,-5\n14,10\n-6,10\n';
const SURVEY = 'x,y\n500090,6500190\n500120,6500190\n500120,6500220\n500090,6500220\n';
const ring = (a: number, b: number) => [[a, a], [b, a], [b, b], [a, b], [a, a]];
const TWO = JSON.stringify({ type: 'FeatureCollection', features: [
  { type: 'Feature', properties: { beteckning: 'Test 1:2 <b>' }, geometry: { type: 'Polygon', coordinates: [ring(-8, 16)] } },
  { type: 'Feature', properties: { beteckning: 'Test 1:3' }, geometry: { type: 'Polygon', coordinates: [ring(20, 30)] } },
] });

const server = serveEditor(() => new Map([['plot', dir]]));
const errors: string[] = [], outside: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
});
try {
  for (const phone of [false, true]) {
    const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, hasTouch: phone, isMobile: phone, colorScheme: phone ? 'dark' : 'light' });
    if (phone) await context.addInitScript(() => { localStorage.setItem('home-studio:language', 'sv'); localStorage.setItem('home-studio:theme', 'dark'); localStorage.setItem('home-studio:units', 'ft-in'); });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (r) => { if (!r.url().startsWith(String(server.url)) && !/^(data|blob):/.test(r.url())) outside.push(r.url()); });
    const settle = () => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
    const byScript = async (selector: string) => { await page.locator(selector).first().evaluate((e: HTMLElement) => e.click()); await settle(); };
    const shot = async (name: string) => { await settle(); await page.screenshot({ path: join(shots, `${name}-${phone ? 390 : 1440}.png`) }); };
    const open = async (house: string) => {
      await writeFile(join(dir, 'house.yaml'), house);
      await page.goto(server.url + '?example=plot&view=plan');
      await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
      await byScript('#floors [data-site]');
      await page.waitForFunction(() => (window as any).studio.vp.site);
      await byScript('[data-tool=parcel]');
      await page.waitForSelector('#parcel-from-file');
    };
    const parcel = () => page.evaluate(() => (window as any).studio.ed.raw.site?.parcel ?? null);
    const give = async (name: string, content: string) => {
      // a real click, as a person's: the browser's own file window opens from it
      const chooser = page.waitForEvent('filechooser');
      if (!await page.locator('#parcel-from-file').isVisible()) await byScript('#bar-more');
      await page.click('#parcel-from-file');
      await (await chooser).setFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(content) });
      await page.waitForSelector('dialog[open]');
      await settle();
    };
    const dialog = () => page.locator('dialog[open]').innerText();
    const ok = page.locator('dialog[open] [data-ask=ok]');
    const cancel = async () => { await byScript('dialog[open] [data-ask=cancel]'); assert.equal(await page.locator('dialog').filter({ has: page.locator('[data-parcel-preview]') }).count(), 0); };
    const fits = () => page.evaluate(() => { const d = document.querySelector('dialog[open]')!, r = d.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && d.scrollWidth <= d.clientWidth + 1; });

    // ---- shown first, cancelled, then added as one step ------------------------------------------------
    await open(HOUSE);
    await give('line.csv', LOCAL);
    assert.match(await dialog(), phone ? /Area 3\s?229 ft²/ : /Area 300 m²/);
    assert.equal(await page.locator('dialog[open] .parcel-sides li').count(), 4);
    assert.equal(await page.locator('dialog[open] svg path.new').count(), 1);
    assert.ok(await fits(), 'the dialog fits the screen');
    await shot('preview');
    await cancel();
    assert.equal(await parcel(), null, 'cancel changes nothing');
    await give('line.csv', LOCAL);
    await page.keyboard.press('Escape');
    assert.equal(await parcel(), null, 'Escape changes nothing');
    await give('line.csv', LOCAL);
    await page.locator('dialog[open] #parcel-units').selectOption('ft');
    assert.match(await dialog(), phone ? /Area 300 ft²/ : /Area 28 m²/);
    await page.locator('dialog[open] #parcel-units').selectOption('m');
    await ok.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => (window as any).studio.ed.raw.site?.parcel?.outline.length === 4);
    assert.deepEqual((await parcel()).outline[0], [-6, -5]);
    await byScript('#undo');
    assert.equal(await parcel(), null, 'one undo step');
    await byScript('#redo');
    assert.match(await page.evaluate(() => (window as any).studio.ed.doc.toString()), /# keep me/);
    await shot('added');

    // ---- the same file again, and several parcels replacing the line ------------------------------------
    await give('line.csv', LOCAL);
    assert.ok(await ok.isDisabled(), 'nothing to change');
    await cancel();
    await give('two.geojson', TWO);
    assert.ok(await ok.isDisabled(), 'a parcel has to be chosen');
    assert.equal(await page.locator('dialog[open] svg path.new').count(), 2);
    assert.equal(await page.locator('dialog[open] b').count(), 0, 'names from the file are text');
    await shot('choose');
    await page.locator('dialog[open] #parcel-pick').selectOption('1');
    assert.equal(await page.locator('dialog[open] svg path.old').count(), 1);
    assert.equal(await page.locator('dialog[open] svg path.new').count(), 1);
    await page.locator('dialog[open] #parcel-pick').selectOption('0');
    await shot('replace');
    await byScript('dialog[open] [data-ask=ok]');
    assert.deepEqual((await parcel()).outline[0], [-8, -8]);
    assert.doesNotMatch(await page.evaluate(() => (window as any).studio.ed.doc.toString()), /Test 1:|beteckning/);

    // ---- a confirmed line stays ------------------------------------------------------------------------
    await byScript('#parcel-confirm-position');
    await page.waitForFunction(() => (window as any).studio.ed.raw.site.parcel.confirmed?.includes('position'));
    await give('line.csv', LOCAL);
    assert.ok(await ok.isDisabled(), 'a confirmed line is not replaced');
    assert.equal(await page.locator('dialog[open] [data-parcel-problem]').count(), 1);
    await shot('confirmed');
    await cancel();

    // ---- what cannot be placed or read --------------------------------------------------------------------
    for (const [name, content, words] of [
      ['survey.csv', SURVEY, /home-studio register/],
      ['degrees.geojson', JSON.stringify({ type: 'Polygon', coordinates: [[[15.001, 59.001], [15.002, 59.001], [15.002, 59.002], [15.001, 59.001]]] }), /SWEREF 99/],
    ] as const) {
      await give(name, content);
      assert.match(await dialog(), words);
      assert.ok(await ok.isDisabled());
      await shot(name.split('.')[0]!);
      await cancel();
    }
    for (const content of ['not an outline', '\0\0\0', '1,2\n'.repeat(1_300_000)]) {
      await give('bad.csv', content);
      assert.equal(await page.locator('dialog[open] [data-ask=ok]').count(), 0, 'only Cancel');
      await shot('refused');
      await byScript('dialog[open] [data-ask=cancel]');
    }

    // ---- a house with survey points takes survey coordinates -------------------------------------------
    await open(REGISTERED);
    await give('survey.csv', SURVEY);
    assert.equal(await page.locator('dialog[open] #parcel-units').count(), 0, 'the survey points give the units');
    await byScript('dialog[open] [data-ask=ok]');
    assert.deepEqual((await parcel()).outline, [[-10, -10], [20, -10], [20, 20], [-10, 20]]);
    assert.equal(await page.locator('#parcel-file').count(), 0);
    // the House tab offers it too
    await byScript('[data-tool=select]');
    assert.ok(await page.locator('[data-parcel-act=import]').count() >= 1, 'in the House tab');
    await context.close();
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(outside, [], 'nothing leaves the computer');
  console.log('parcel import: ok');
} finally {
  await browser.close();
  server.stop(true);
}
