// #385: "Bring in heights from a file…" for the ground. A file in survey coordinates leads to the survey points and goes
// on with the same file; the height above the sea is asked for and what it does to the ground is said; one undo step;
// an earlier file is replaced and what is made by hand stays; a deflated GeoTIFF, and one packed with LZW in
// another coordinate system than the survey points (#674, #675); files that cannot be used; nothing
// while a design alternative is shown; no request leaves the page. At 1440 px, and at 390 px in Swedish, feet and dark.
// Invented coordinates. Run with bun test/browser/heights-import.ts. Screenshots: HEIGHTS_SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { converter, systemOf } from '../../src/io/crs.ts';
import { packLzw } from '../lzw-encode.ts';
import { chromium, deadline, serveEditor, track } from './guard.ts';
import { closeSettings, openSection } from './sections.ts';

deadline(240000);
const dir = await mkdtemp(join(tmpdir(), 'heights-import-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.HEIGHTS_SHOTS ?? join(dir, 'shots');
await mkdir(shots, { recursive: true });
const E0 = 500100, N0 = 6500200, UP = 32;
const house = (site: string) => `house: Hill test   # keep me
${site}floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
`;
const BARE = house('');
const MADE = house(`site:
  plot: [-20, -20, 30, 25]
  registration:
    units: m
    rigid: true
    datum: ${UP}
    controls:
      - {local: [0, 0], survey: [${E0}, ${N0}]}
      - {local: [8, 0], survey: [${E0 + 8}, ${N0}]}
  terrain:
    points:
      - {name: Knoll, at: [20, 18], h: 1.4}   # by the oak
    lines:
      - {name: Patio, points: [[1, -8], [7, -8], [7, -3], [1, -3]], closed: true, flat: true, h: -0.1}
`);
/** The same house with its points in SWEREF 99 15 00, as the municipality gives them. */
const zone = ([x, y]: [number, number]) => converter(systemOf('EPSG:3006')!, systemOf('EPSG:3009')!)([E0 + x, N0 + y]).map((v) => v.toFixed(3)).join(', ');
const ZONE = house(`site:
  plot: [-20, -20, 30, 25]
  registration:
    units: m
    crs: EPSG:3009
    rigid: true
    datum: ${UP}
    controls:
      - {local: [0, 0], survey: [${zone([0, 0])}]}
      - {local: [8, 0], survey: [${zone([8, 0])}]}
`);
/** The hill, above the sea, by the plan's x and y. */
const hill = (x: number, y: number) => UP - 0.4 + 0.05 * x - 0.08 * y + 1.5 * Math.exp(-((x - 18) ** 2 + (y + 8) ** 2) / 60);
/** `n` x `n` heights 1 m apart round the house. */
const asc = (n: number, h = hill) => `ncols ${n}\nnrows ${n}\nxllcorner ${E0 - n / 2}\nyllcorner ${N0 - n / 2}\ncellsize 1\nNODATA_value -9999\n${
  Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => h(c + 0.5 - n / 2, n / 2 - r - 0.5).toFixed(2)).join(' ')).join('\n')}\n`;
/** The same as a GeoTIFF: 32-bit floats in one packed strip, SWEREF 99 TM. */
function tif(n: number, lzw = false): Buffer {
  const data = Buffer.alloc(n * n * 4);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) data.writeFloatLE(hill(c + 0.5 - n / 2, n / 2 - r - 0.5), (r * n + c) * 4);
  const packed = lzw ? Buffer.from(packLzw(data)) : deflateSync(data), head = Buffer.alloc(1024);
  head.write('II'); head.writeUInt16LE(42, 2); head.writeUInt32LE(8, 4);
  let at = 10, extra = 512, count = 0;
  const tag = (id: number, type: 3 | 4 | 12, values: number[]) => {
    const size = { 3: 2, 4: 4, 12: 8 }[type], long = values.length * size > 4;
    head.writeUInt16LE(id, at); head.writeUInt16LE(type, at + 2); head.writeUInt32LE(values.length, at + 4);
    if (long) head.writeUInt32LE(extra, at + 8);
    values.forEach((v, i) => { const o = (long ? extra : at + 8) + i * size; if (type === 3) head.writeUInt16LE(v, o); else if (type === 4) head.writeUInt32LE(v, o); else head.writeDoubleLE(v, o); });
    if (long) extra += values.length * size;
    at += 12; count++;
  };
  tag(256, 4, [n]); tag(257, 4, [n]); tag(258, 3, [32]); tag(259, 3, [lzw ? 5 : 8]); tag(273, 4, [1024]); tag(278, 4, [n]); tag(279, 4, [packed.length]); tag(339, 3, [3]);
  tag(33550, 12, [1, 1, 0]); tag(33922, 12, [0, 0, 0, E0 - n / 2, N0 + n / 2, 0]);
  tag(34735, 3, [1, 1, 0, 3, 1024, 0, 1, 1, 1025, 0, 1, 1, 3072, 0, 1, 3006]);
  head.writeUInt16LE(count, 8);
  return Buffer.concat([head, packed]);
}

const server = serveEditor(() => new Map([['hill', dir]]));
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
    const open = async (text: string) => {
      await writeFile(join(dir, 'house.yaml'), text);
      await page.goto(server.url + '?example=hill&view=plan');
      await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
      await byScript('#floors [data-site]');
      await page.waitForFunction(() => (window as any).studio.vp.site);
      await byScript('[data-tool=terrain]');
    };
    const text = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
    const site = () => page.evaluate(() => JSON.parse(JSON.stringify((window as any).studio.ed.raw.site ?? null)));
    const dialog = page.locator('dialog[open]'), ok = page.locator('dialog[open] [data-ask=ok]'), zero = page.locator('dialog[open] #heights-zero');
    const give = async (name: string, content: string | Buffer, until: string) => {
      const chooser = page.waitForEvent('filechooser');
      await openSection(page, 'plot:ground');
      await byScript('[data-terrain-act=import]');
      await (await chooser).setFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(content as string) });
      await page.waitForSelector(until, { timeout: 40000 });
      await settle();
    };
    const RANGE = 'dialog[open] [data-heights-range]', PROBLEM = 'dialog[open] [data-heights-problem]', GROUND = 'dialog[open] [data-heights-ground]';
    const cancel = async () => { await byScript('dialog[open] [data-ask=cancel]'); assert.equal(await page.locator('dialog[open]').count(), 0); };
    const fits = () => page.evaluate(() => { const d = document.querySelector('dialog[open]')!, r = d.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && d.scrollWidth <= d.clientWidth + 1; });
    const end = () => dialog.evaluate((d) => { d.scrollTop = d.scrollHeight; });

    /** The file's worker has ended; the browser tells of it a moment later. */
    const letGo = async () => {
      for (let i = 0; i < 50 && page.workers().length > workers; i++) await page.waitForTimeout(100);
      assert.equal(page.workers().length, workers, 'the file is let go');
    };

    // ---- a square kilometre in survey coordinates: the survey points first, then the same file goes on ------
    await open(BARE);
    const clean = await text();
    const workers = page.workers().length;
    await give('dem.asc', asc(1000), PROBLEM);
    assert.equal(await page.locator(PROBLEM).getAttribute('data-heights-problem'), 'unregistered');
    assert.ok(await ok.isDisabled());
    assert.equal(page.workers().length, workers + 1, 'read off the page\'s own thread');
    await shot('unregistered');
    await page.click('dialog[open] [data-heights-points]');
    await page.waitForSelector('dialog.survey-points[open]');
    const L = phone ? (m: number) => `${m} m` : String;
    for (const [i, x, y] of [[0, 0, 0], [1, 8, 0]] as const) {
      const field = (k: string) => page.locator(`dialog[open] [data-survey-point="${i}"] [data-survey=${k}]`);
      await field('x').fill(L(x)); await field('y').fill(L(y)); await field('e').fill(String(E0 + x)); await field('n').fill(String(N0 + y));
    }
    await ok.click();
    await page.waitForSelector(RANGE);
    assert.ok(await ok.isDisabled(), 'the height above the sea is not known');
    assert.equal(await page.locator(GROUND).count(), 0);
    assert.ok(await fits(), 'the dialog fits the screen');
    assert.ok(await page.locator('dialog[open] svg path.ground').count() > 3);
    await shot('height-asked');
    // a wrong height is seen by where the ground lands
    await zero.fill(L(12));
    await page.waitForSelector('dialog[open] [data-heights-odd]');
    await end();
    await shot('height-wrong');
    await page.click('dialog[open] [data-heights-guess]');
    await page.waitForFunction(() => !document.querySelector('[data-heights-odd]'));
    assert.ok(await zero.inputValue());
    await zero.fill(L(UP));
    await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('dialog[open] [data-ask=ok]')!.disabled && document.querySelector('[data-heights-ground]'));
    if (!phone) assert.match(await page.locator(GROUND).innerText(), /from −0\.(8|9)\d m to \+0\.1\d m/);      // the hill at two corners of the house, by hand: -0.88 and +0.1
    await end();
    await shot('ready');
    await zero.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => (window as any).studio.ed.raw.site?.terrain?.lines?.length > 3);
    assert.equal(await page.locator('dialog[open]').count(), 0);
    await letGo();
    const s = await site();
    assert.equal(s.plot.length, 4, 'a plot that followed the walls is written down');
    assert.equal(s.registration.datum, UP, 'kept with the survey points');
    assert.ok([...s.terrain.lines, ...(s.terrain.points ?? [])].every((c: any) => c.source === 'import'));
    assert.match(await text(), /# keep me/);
    await page.waitForFunction(() => (window as any).studio.ed.ready);
    await shot('added');
    await byScript('#undo');
    assert.equal((await site()).terrain, undefined, 'one step for the heights');
    assert.equal((await site()).registration.controls.length, 2);
    await byScript('#undo');
    assert.equal(await text(), clean, 'and one for the points');

    // ---- the points have heights, and part of the ground is made by hand: a deflated GeoTIFF ----------------
    await open(MADE);
    await give('dem.tif', tif(120), GROUND);
    assert.equal(await page.locator('dialog[open] #heights-units').count(), 0, 'the file says metres');
    assert.match(await dialog.innerText(), /EPSG:3006/);
    assert.ok(await ok.isEnabled(), 'nothing to type');
    assert.doesNotMatch(await dialog.innerText(), phone ? /Höjden sparas/ : /height is kept/, 'the known height is not changed by how it is shown');
    assert.equal(await page.locator('dialog[open] [data-heights-hand]').count(), 1);
    await end();
    await shot('by-hand');
    await ok.click();
    await page.waitForFunction(() => (window as any).studio.ed.raw.site.terrain.lines.length > 4);
    let t = (await site()).terrain;
    assert.equal(t.points[0].name, 'Knoll');
    assert.equal(t.lines[0].name, 'Patio');
    assert.match(await text(), /# by the oak/);
    const first = t.lines.length + t.points.length - 2;
    // the same file again; then without what is made by hand
    await give('dem.tif', tif(120), GROUND);
    assert.match(await page.locator('dialog[open] [data-heights-replaces]').innerText(), new RegExp(String(first)));
    await dialog.locator('#heights-overwrite').check();
    await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('dialog[open] [data-ask=ok]')!.disabled);
    await ok.click();
    await page.waitForFunction(() => !(window as any).studio.ed.raw.site.terrain.points?.some((p: any) => p.name === 'Knoll'));
    t = (await site()).terrain;
    assert.equal(t.lines[0].name, 'Patio', 'a flat area stays');
    await byScript('#undo');
    assert.equal((await site()).terrain.points[0].name, 'Knoll');
    // House settings offers it
    await byScript('[data-tool=select]');
    await openSection(page, 'plot:ground');
    await page.locator('[data-terrain-act=import]').first().evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await shot('house-tab');
    await closeSettings(page);

    // ---- the points in a local zone, the file in the national system ----------------------------------------
    await open(ZONE);
    await give('national.tif', tif(120, true), GROUND);
    const system = page.locator('dialog[open] #heights-crs');
    assert.equal(await system.inputValue(), 'EPSG:3006', 'the file says it');
    assert.match(await page.locator('dialog[open] [data-heights-system]').first().innerText(), /SWEREF 99 TM .*SWEREF 99 15 00/);
    assert.ok(await fits());
    await shot('converted');
    await system.selectOption('');
    await page.waitForSelector(PROBLEM);
    assert.match(await page.locator(PROBLEM).innerText(), /SWEREF 99 TM/, 'what would put it right');
    await shot('converted-wrong');
    await system.selectOption('EPSG:3006');
    await page.waitForSelector(GROUND);
    await ok.click();
    await page.waitForFunction(() => (window as any).studio.ed.raw.site.terrain?.lines?.length > 3);
    // each contour line lies where the hill has its height, in the file's own system
    for (const l of (await site()).terrain.lines) for (const [x, y] of l.points) assert.ok(Math.abs(hill(x, y) - UP - l.h) < 0.09, `${x}, ${y}: ${l.h}`);
    await letGo();
    await open(MADE);

    // ---- what cannot be used ------------------------------------------------------------------------------
    await byScript('[data-tool=terrain]');
    const whole = asc(60), before = await text();
    await give('beside.asc', whole.replace(/xllcorner \d+/, `xllcorner ${E0 + 200}`), PROBLEM);
    assert.equal(await page.locator(PROBLEM).getAttribute('data-heights-problem'), 'beside');
    await shot('beside');
    await cancel();
    for (const [name, content, words] of [
      ['cut.asc', whole.slice(0, 9000), phone ? /avbruten/ : /cut off/],
      ['cut.tif', tif(60).subarray(0, 3000), phone ? /avbruten/ : /cut off/],
      ['big.asc', whole.replace(/60\nnrows 60/, '9000\nnrows 9000'), phone ? /för stor/ : /too large/],
      ['notes.txt', 'not heights', /GeoTIFF/],
    ] as const) {
      await give(name, content, 'dialog[open][data-ask-dialog]');
      assert.match(await dialog.innerText(), words);
      assert.equal(await ok.count(), 0, 'only Cancel');
      if (name === 'cut.asc') await shot('refused');
      await cancel();
    }
    await give('degrees.asc', 'ncols 2\nnrows 2\nxllcorner 15\nyllcorner 59\ncellsize 0.0001\n1 2\n3 4\n', PROBLEM);
    assert.match(await dialog.innerText(), /SWEREF 99/);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('dialog[open]').count(), 0);
    assert.equal(await text(), before, 'nothing changed');
    await letGo();

    // ---- not while a design alternative is shown ------------------------------------------------------------
    await give('dem.tif', tif(120), GROUND);
    await page.evaluate(async () => { const { ed } = (window as any).studio; await ed.showAlternative('Other', ed.doc.toString()); });
    await ok.evaluate((e: HTMLButtonElement) => e.click());
    assert.equal(await text(), before, 'the house behind it is left alone');
    if (await page.locator('dialog[open]').count()) await cancel();
    assert.equal(await page.locator('[data-terrain-act=import]').count(), 0);
    await context.close();
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(outside, [], 'nothing leaves the computer');
  console.log('heights import: ok');
} finally {
  await browser.close();
  server.stop(true);
}
