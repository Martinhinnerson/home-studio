// #653: "Bring in from a file…" for the property line. The file is shown on the plan with its area and sides before
// anything changes; cancel; one undo step; several parcels; a confirmed line; files that cannot be placed or read; a
// registered house; the survey points, entered from the file's dialog and in the House tab (#655): picked on the
// plan, by mouse, finger and keyboard, checked, changed, removed; a file in another coordinate system than the points
// (#674); and no request leaves the page. At 1440 px, and at 390 px in Swedish, feet and dark. Invented
// coordinates. Run with bun test/browser/parcel-import.ts. Screenshots: PARCEL_SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { converter, systemOf } from '../../src/io/crs.ts';
import { chromium, deadline, serveEditor, track } from './guard.ts';
import { closeSettings, openSection } from './sections.ts';

deadline(300000);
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
/** Points in SWEREF 99 18 00 that do not say so, and a line 30 m square in SWEREF 99 TM that does. */
const ZONE = `${HOUSE}site:
  registration:
    units: m
    rigid: true
    controls:
      - {local: [0, 0], survey: [153200, 6581400]}
      - {local: [10, 0], survey: [153210, 6581400]}
`;
const NATIONAL = JSON.stringify({ type: 'Polygon', crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::3006' } },
  coordinates: [([[-10, -10], [20, -10], [20, 20], [-10, 20], [-10, -10]] as const).map(([x, y]) => converter(systemOf('EPSG:3011')!, systemOf('EPSG:3006')!)([153200 + x, 6581400 + y]))] });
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
      ['survey.csv', SURVEY, phone ? /minst två inmätta punkter/ : /at least two survey points/],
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
    // a north-first list with point numbers and heights, and the columns said and swapped (#708)
    const NORTH = 'Punkt;Nord;Öst;Höjd\n1;6 500 188,00;500 090,00;12,3\n2;6 500 188,00;500 120,00;12,4\n3;6 500 220,00;500 120,00;12,2\n4;6 500 220,00;500 090,00;12,1\n';
    await give('north.csv', NORTH);
    const columns = page.locator('dialog[open] [data-parcel-columns]');
    assert.match(await columns.innerText(), phone ? /Öst lästes från kolumn 3, nord från kolumn 2/ : /East read from column 3, north from column 2/);
    assert.ok(await ok.isEnabled());
    assert.ok(await fits());
    await shot('columns');
    await byScript('dialog[open] [data-parcel-swap]');
    assert.ok(await ok.isDisabled(), 'swapped, it lands nowhere near');
    assert.match(await columns.innerText(), phone ? /Öst lästes från kolumn 2/ : /East read from column 2/);
    await shot('columns-swapped');
    await byScript('dialog[open] [data-parcel-swap]');
    await byScript('dialog[open] [data-ask=ok]');
    assert.deepEqual((await parcel()).outline, [[-10, -12], [20, -12], [20, 20], [-10, 20]]);
    // no header and nothing that tells: said to be assumed, and swapped by the person
    await open(HOUSE);
    await give('list.csv', '-6,-5\n14,-5\n14,10\n-6,10\n');
    assert.equal(await columns.getAttribute('data-parcel-columns'), 'order');
    await shot('assumed');
    await byScript('dialog[open] [data-parcel-swap]');
    await byScript('dialog[open] [data-ask=ok]');
    assert.deepEqual((await parcel()).outline[1], [-5, 14]);
    await open(REGISTERED);
    await give('survey.csv', SURVEY);
    await byScript('dialog[open] [data-ask=ok]');
    // House settings offers it too
    await byScript('[data-tool=select]');
    await openSection(page, 'plot:line');
    assert.equal(await page.locator('#house-settings [data-parcel-act=import]').count(), 1);
    await closeSettings(page);

    // ---- a file in the national system, the points in a local zone ----------------------------------------
    await open(ZONE);
    await give('national.geojson', NATIONAL);
    assert.equal(await page.locator('dialog[open] #parcel-crs').count(), 0, 'nothing is converted while the points do not say their system');
    assert.match(await dialog(), phone ? /samma koordinatsystem/ : /same coordinate system/);
    assert.match(await dialog(), /SWEREF 99 18 00/, 'the file tells which one the points fit');
    assert.ok(await ok.isDisabled());
    await shot('system-unknown');
    await page.click('dialog[open] [data-parcel-points]');
    await page.waitForSelector('dialog.survey-points[open]');
    const mine = page.locator('dialog[open] #survey-crs');
    assert.equal(await mine.inputValue(), '', 'not guessed');
    await mine.selectOption('EPSG:3006');
    assert.deepEqual(await page.locator('dialog[open] [data-survey-trouble]').evaluateAll((all) => all.map((e) => (e as HTMLElement).dataset.surveyTrouble)), ['outside']);
    await page.locator('dialog[open] [data-survey-trouble]').scrollIntoViewIfNeeded();
    await shot('system-outside');
    await mine.selectOption('EPSG:3011');
    assert.equal(await page.locator('dialog[open] [data-survey-trouble]').count(), 0);
    assert.ok(await fits(), 'the systems fit the screen');
    await shot('system-points');
    await ok.click();
    // back with the same file, now converted
    await page.waitForSelector('dialog[open] [data-parcel-area]');
    const theirs = page.locator('dialog[open] #parcel-crs');
    assert.equal(await theirs.inputValue(), 'EPSG:3006', 'the file names its own system');
    assert.match(await page.locator('dialog[open] [data-parcel-area]').innerText(), phone ? /9\s?688 ft²/ : /900 m²/);
    assert.match(await page.locator('dialog[open] [data-parcel-system]').first().innerText(), /SWEREF 99 TM .*SWEREF 99 18 00/);
    assert.ok(await fits());
    await shot('system-converted');
    await theirs.selectOption('');
    assert.ok(await ok.isDisabled());
    assert.match(await page.locator('dialog[open] [data-parcel-problem]').innerText(), /SWEREF 99 TM/, 'what would put it right');
    await shot('system-wrong');
    await theirs.selectOption('EPSG:3006');
    await ok.click();
    const line: [number, number][] = (await parcel()).outline;
    [[-10, -10], [20, -10], [20, 20], [-10, 20]].forEach(([x, y], i) => assert.ok(Math.hypot(line[i]![0] - x!, line[i]![1] - y!) < 0.003, `corner ${i}: ${line[i]}`));
    assert.equal(await page.evaluate(() => (window as any).studio.ed.raw.site.registration.crs), 'EPSG:3011');
    await byScript('#undo');
    await byScript('#undo');
    assert.equal(await page.evaluate(() => (window as any).studio.ed.doc.toString()), ZONE, 'one step each');

    // ---- the survey points, entered from the file's dialog -----------------------------------------------
    const points = () => page.evaluate(() => (window as any).studio.ed.raw.site?.registration ?? null);
    const field = (i: number, k: string) => page.locator(`dialog[open] [data-survey-point="${i}"] [data-survey=${k}]`);
    const trouble = () => page.locator('dialog[open] [data-survey-trouble]').evaluateAll((all) => all.map((e) => (e as HTMLElement).dataset.surveyTrouble));
    /** Where a spot of the house is on the screen. */
    const onScreen = (x: number, y: number) => page.evaluate(([px, py]) => {
      const { vp } = (window as any).studio, r = vp.renderer.domElement.getBoundingClientRect(), [a, b] = vp.toScreen([px, py, vp.floorZ()]);
      return { x: r.left + a, y: r.top + b };
    }, [x, y] as const);
    /** Picks a spot, a little beside a corner. */
    const pick = async (i: number, x: number, y: number) => {
      await field(i, 'pick').click();
      await page.waitForSelector('.geo-pick');
      assert.equal(await page.locator('dialog[open]').count(), 0, 'the plan is free');
      await page.waitForTimeout(400);       // the sheet has moved aside
      const at = await onScreen(x, y);
      if (phone) await page.touchscreen.tap(at.x + 5, at.y - 5); else await page.mouse.click(at.x + 5, at.y - 5);
      await page.waitForSelector('dialog[open]');
      assert.equal(await page.locator('.geo-pick').count(), 0);
    };
    await open(HOUSE);
    const clean = await page.evaluate(() => (window as any).studio.ed.doc.toString());
    await give('survey.csv', SURVEY);
    await page.click('dialog[open] [data-parcel-points]');
    await page.waitForSelector('dialog.survey-points[open]');
    assert.equal(await page.locator('dialog[open]').count(), 1);
    assert.ok(await ok.isDisabled(), 'two points are needed');
    // cancelled: the file is still there, and nothing in the house
    await byScript('dialog[open] [data-ask=cancel]');
    await page.waitForSelector('dialog[open] [data-parcel-points]');
    await page.click('dialog[open] [data-parcel-points]');
    // the outer corners of the walls, which the pick takes
    const [x0, y0, x1, y1] = await page.evaluate(() => {
      const w = (window as any).studio.ed.house.floors[0].walls.map((k: any) => k.rect);
      return [Math.min(...w.map((q: any) => q[0])), Math.min(...w.map((q: any) => q[1])), Math.max(...w.map((q: any) => q[2])), Math.max(...w.map((q: any) => q[3]))] as [number, number, number, number];
    });
    await pick(0, x0, y0);
    assert.ok(await field(0, 'e').evaluate((e) => e === document.activeElement), 'on to the coordinates');
    // a pair fills both fields; Escape in the pick comes back with what was typed
    await field(0, 'e').fill(`${500100 + x0}, ${6500200 + y0}`);
    await field(0, 'e').press('Tab');
    assert.equal(await field(0, 'n').inputValue(), String(6500200 + y0));
    await field(1, 'pick').click();
    await page.waitForSelector('.geo-pick');
    await page.waitForTimeout(400);
    await shot('survey-pick');
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog[open]');
    assert.equal(await field(0, 'n').inputValue(), String(6500200 + y0));
    assert.equal(await field(1, 'x').inputValue(), '');
    // the keyboard: step to a corner and take it
    await field(1, 'pick').press('Enter');
    await page.waitForSelector('.geo-pick');
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('ArrowRight');
      const at = await onScreen(x1, y0), dot = page.locator('.geo-pick-marks .at');
      const box = (await dot.boundingBox())!;
      if (Math.hypot(box.x + box.width / 2 - at.x, box.y + box.height / 2 - at.y) < 3) break;
    }
    await shot('survey-corner');
    await page.keyboard.press('Enter');
    await page.waitForSelector('dialog[open]');
    // swapped, as in many Swedish lists, and put right
    await field(1, 'e').fill(String(6500200 + y0));
    await field(1, 'n').fill(String(500100 + x1));
    assert.deepEqual(await trouble(), ['swapped']);
    await shot('survey-swapped');
    await page.click('dialog[open] [data-survey-swap]');
    assert.deepEqual(await trouble(), []);
    assert.equal(await field(1, 'e').inputValue(), String(500100 + x1));
    // a third point that does not agree, then one that does
    await page.click('dialog[open] [data-survey-add]');
    await pick(2, x1, y1);
    await field(2, 'e').fill(String(500103 + x1));
    await field(2, 'n').fill(String(6500200 + y1));
    assert.deepEqual(await trouble(), ['odd']);
    assert.match(await page.locator('dialog[open] [data-survey-off]').last().innerText(), /\d/);
    assert.ok(await fits(), 'the points fit the screen');
    await page.locator('dialog[open] [data-survey-trouble]').scrollIntoViewIfNeeded();
    await shot('survey-odd');
    await field(2, 'e').fill(String(500100 + x1));
    assert.deepEqual(await trouble(), []);
    assert.equal(await page.locator('dialog[open] [data-survey-fit]').count(), 1);
    assert.equal(await page.locator('dialog[open] svg circle').count(), 3);
    await page.locator('dialog[open] [data-survey-fit]').scrollIntoViewIfNeeded();
    await shot('survey-good');
    assert.equal(await points(), null, 'nothing is written before Save');
    await ok.click();
    // the same file goes on, now placed
    await page.waitForSelector('dialog[open] [data-parcel-area]');
    assert.equal((await points()).controls.length, 3);
    assert.equal((await points()).rigid, true, 'the house and the line keep their sizes');
    await shot('survey-placed');
    await ok.click();
    assert.deepEqual((await parcel()).outline, [[-10, -10], [20, -10], [20, 20], [-10, 20]]);
    await byScript('#undo');
    assert.equal(await parcel(), null, 'one step for the line');
    assert.equal((await points()).controls.length, 3);
    await byScript('#undo');
    assert.equal(await page.evaluate(() => (window as any).studio.ed.doc.toString()), clean, 'one step for the points');
    await byScript('#redo');

    // ---- and seen, changed and removed in House settings ------------------------------------------------------
    await byScript('[data-tool=select]');
    await openSection(page, 'plot:line');
    await page.waitForFunction(() => /3/.test(document.querySelector('[data-survey-summary]')?.textContent ?? ''));
    await page.locator('[data-parcel-act=points]').first().evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await shot('survey-house-tab');
    const tab = async () => { await openSection(page, 'plot:line'); await byScript('[data-parcel-act=points]'); await page.waitForSelector('dialog.survey-points[open]'); };
    await tab();
    await page.locator('dialog[open] [data-survey-remove]').first().click();
    await cancel();
    assert.equal((await points()).controls.length, 3, 'cancel changes nothing');
    await tab();
    await page.locator('dialog[open] [data-survey-remove]').first().click();
    await ok.click();
    assert.equal((await points()).controls.length, 2);
    await tab();
    for (let i = 0; i < 2; i++) await page.locator('dialog[open] [data-survey-remove]').first().click();
    await ok.click();
    assert.equal(await points(), null);
    await byScript('#undo');
    assert.equal((await points()).controls.length, 2, 'one step');

    // ---- not while a design alternative is shown: the pick ends, and nothing of the house stays over it ---------
    await tab();
    await field(0, 'pick').click();
    await page.waitForSelector('.geo-pick');
    await page.evaluate(async () => { const { ed } = (window as any).studio; await ed.showAlternative('Other', ed.doc.toString()); });
    assert.equal(await page.locator('.geo-pick, dialog[open], .geo-pick-marks circle').count(), 0);
    assert.equal(await page.locator('[data-parcel-act=points]').count(), 0);
    await context.close();
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(outside, [], 'nothing leaves the computer');
  console.log('parcel import: ok');
} finally {
  await browser.close();
  server.stop(true);
}
