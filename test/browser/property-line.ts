// #384: the property line in the plot view. Draw it corner by corner and by typed sides, close on the first corner,
// take back a corner, cancel; drag, add and remove corners and type a side's length, one undo step each; setbacks
// with the dashed inner line and the red mark that agrees with the check; a confirmed line stays. With a mouse at
// 1440 px and by touch at 390 px. Invented house. Run with bun test/browser/property-line.ts. Screenshots:
// PARCEL_SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, track } from './guard.ts';

deadline(300000);
const dir = await mkdtemp(join(tmpdir(), 'property-line-'));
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

type P = [number, number];
const server = serveEditor(() => new Map([['plot', dir]]));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
});
try {
  for (const touch of [false, true]) {
    await writeFile(join(dir, 'house.yaml'), HOUSE);
    const context = await browser.newContext({ viewport: touch ? { width: 390, height: 844 } : { width: 1440, height: 900 }, hasTouch: touch, isMobile: touch });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(server.url + '?example=plot&view=plan');
    await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
    const settle = () => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
    const byScript = async (selector: string) => { await page.locator(selector).first().evaluate((e: HTMLElement) => e.click()); await settle(); };
    const shot = async (name: string) => {
      // the bar from its top, as it stands when a tool is taken up (typing in it scrolls it on a phone)
      await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); document.querySelector('#context-bar')!.scrollTop = 0; });
      await settle(); await page.screenshot({ path: join(shots, `${name}-${touch ? 390 : 1440}.png`) }); };
    await byScript('#floors [data-site]');
    await page.waitForFunction(() => (window as any).studio.vp.site);
    await byScript('[data-tool=parcel]');
    await page.waitForSelector('#parcel-next');

    const at = (p: P) => page.evaluate(([x, y]) => {
      const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
      return { x: u + r.left, y: v + r.top };
    }, p);
    // every point used is on the drawing, not under a panel
    for (const p of [[-6, -5], [14, -5], [14, 10], [-6, 10]] as P[]) {
      const q = await at(p);
      assert.ok(await page.evaluate(([x, y]) => !!document.elementFromPoint(x!, y!)?.closest('#viewport canvas'), [q.x, q.y]), `${p} is on the drawing`);
    }
    const tap = async (p: P) => {
      const q = await at(p);
      if (touch) await page.touchscreen.tap(q.x, q.y); else { await page.mouse.move(q.x, q.y, { steps: 3 }); await page.mouse.down(); await page.mouse.up(); }
      await settle();
    };
    const cdp = touch ? await context.newCDPSession(page) : null;
    const drag = async (a: P, b: P) => {
      const from = await at(a), to = await at(b), mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
      if (cdp) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...from, id: 1 }] });
        for (const p of [mid, to]) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...p, id: 1 }] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else { await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(mid.x, mid.y, { steps: 4 }); await page.mouse.move(to.x, to.y, { steps: 4 }); await page.mouse.up(); }
      await settle();
    };
    const parcel = () => page.evaluate(() => (window as any).studio.ed.raw.site?.parcel ?? null);
    const outline = async () => ((await parcel())?.outline ?? null) as P[] | null;
    const until = (what: string, test: string) => page.waitForFunction(`(() => { const p = window.studio.ed.raw.site?.parcel; return ${test}; })()`, null, { timeout: 8000 })
      .catch(async () => { throw new Error(`${touch ? 'touch' : 'mouse'}: ${what}: ${JSON.stringify(await parcel())}`); });
    const near = (a: P | undefined, b: P, what: string) => assert.ok(a && Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.4, `${what}: ${JSON.stringify(a)} is not ${JSON.stringify(b)}`);
    const count = async (selector: string) => { await settle(); return page.locator(selector).count(); };
    const undo = async () => { await byScript('#undo'); };
    const typeSide = async (text: string) => { await page.fill('#parcel-next', text); await byScript('#parcel-next-add'); };
    const field = async (id: string, value: string) => { await page.fill(`#${id}`, value); await page.locator(`#${id}`).dispatchEvent('change'); await settle(); };

    // ---- draw: tapped corners, one taken back, a typed side, closed on the first corner -----------------
    await tap([-6, -5]);
    await tap([14, -5]);
    await tap([12, 2]);
    assert.equal(await count('#plan-parcel [data-parcel-point]'), 3);
    await byScript('#parcel-undo');
    assert.equal(await count('#plan-parcel [data-parcel-point]'), 2);
    await typeSide('15 < 90');
    assert.equal(await count('#plan-parcel [data-parcel-point]'), 3);
    await tap([-6, 10]);
    await shot('drawing');
    // on a phone the bar is folded: opened, the field for a side and Undo corner are there
    const opened = async (name: string) => { if (!touch) return; await byScript('#bar-more'); await shot(name); await byScript('#bar-more'); };
    await opened('drawing-open');
    assert.equal(await parcel(), null, 'nothing is written before the line is closed');
    await tap([-6, -5]);
    await until('closing on the first corner', 'p?.outline.length === 4');
    const first = (await outline())!;
    near(first[0], [-6, -5], 'first corner');
    near(first[2], [14, 10], 'typed side');
    assert.equal((await parcel()).setbacks, undefined, 'a new line has no setback');
    assert.equal(await count('#plan-parcel [data-parcel-guide]'), 0);
    assert.equal(await count('#plan-parcel [data-parcel-bad]'), 0);
    await undo();
    await until('one undo step for the whole line', '!p');
    // ---- Escape drops a draft; Finish closes -------------------------------------------------------------
    await tap([-6, -5]);
    await tap([14, -5]);
    await page.keyboard.press('Escape');
    await settle();
    assert.equal(await count('#plan-parcel [data-parcel-point]'), 0);
    for (const p of first) await tap(p);
    await page.locator('#drawing-guide button', { hasText: 'Finish' }).evaluate((e: HTMLElement) => e.click());
    await settle();
    await until('Finish', 'p?.outline.length === 4');
    await shot('line');

    // ---- corners: drag, add on a side, remove, each one step -------------------------------------------
    await drag([14, 10], [13, 9]);
    await until('dragging a corner', 'Math.abs(p.outline[2][0] - 13) < 0.5');
    near((await outline())![2], [13, 9], 'dragged corner');
    await undo();
    await until('undo of the drag', 'Math.abs(p.outline[2][0] - 14) < 0.5');
    await tap([4, -5]);      // a side
    await page.waitForSelector('#parcel-add');
    await byScript('#parcel-add');
    await until('adding a corner', 'p.outline.length === 5');
    await page.waitForSelector('#parcel-remove-corner');
    await byScript('#parcel-remove-corner');
    await until('removing it', 'p.outline.length === 4');

    // ---- a typed length --------------------------------------------------------------------------------
    await tap([4, -5]);
    await page.waitForSelector('#parcel-length');
    await field('parcel-length', '18');
    await until('typed length', 'Math.abs(Math.hypot(p.outline[1][0] - p.outline[0][0], p.outline[1][1] - p.outline[0][1]) - 18) < 0.01');
    await undo();
    await byScript('#parcel-done').catch(() => {});

    // ---- setbacks: all sides, then one; the guide and the mark -----------------------------------------
    await page.waitForSelector('#parcel-setback');
    await field('parcel-setback', '2');
    await until('setback', 'p.setbacks === 2');
    assert.equal(await count('#plan-parcel [data-parcel-guide]'), 1);
    assert.equal(await count('#plan-parcel [data-parcel-bad]'), 0);
    await field('parcel-setback', '7');
    await until('a wide setback', 'p.setbacks === 7');
    assert.equal(await count('#plan-parcel [data-parcel-bad]'), 1);
    assert.match(await page.locator('#plan-parcel [data-parcel-flag]').innerHTML(), /inside the setback/);
    await shot('setback');
    await field('parcel-setback', '');
    await until('no setback', '!p.setbacks');
    await tap([14, 2]);
    await page.waitForSelector('#parcel-side-setback');
    await field('parcel-side-setback', '7');
    await until('one side', 'p.setbacks?.edges?.[1] === 7');
    assert.equal(await count('#plan-parcel [data-parcel-bad]'), 1);
    await shot('own-setback');
    await byScript('#parcel-done');
    // ---- the same in 3D, and in the dark ---------------------------------------------------------------
    await byScript('[data-view="floor"]');
    await page.waitForFunction(() => (window as any).studio.vp.mode !== 'plan' && !(window as any).studio.ed.building);
    assert.equal(await count('#plan-parcel [data-parcel-outline]'), 1);
    assert.equal(await count('#plan-parcel [data-parcel-bad]'), 1);
    await page.waitForTimeout(800);     // the camera glides there
    await shot('3d');
    await byScript('[data-view="plan"]');
    await page.waitForFunction(() => (window as any).studio.vp.mode === 'plan');
    await page.emulateMedia({ colorScheme: 'dark' });
    await byScript('#dark-canvas');
    await page.waitForFunction(() => document.documentElement.dataset.canvas === 'dark');
    await page.waitForTimeout(800);
    await shot('dark');
    await byScript('#dark-canvas');
    await page.emulateMedia({ colorScheme: 'light' });
    await page.waitForTimeout(800);

    // ---- confirmed corners stay ------------------------------------------------------------------------
    await byScript('#parcel-confirm-position');
    await until('confirm', 'p.confirmed?.includes("position")');
    const before = JSON.stringify(await outline());
    await drag([14, 10], [13, 9]);
    await settle();
    assert.equal(JSON.stringify(await outline()), before, 'a confirmed corner does not move');
    await byScript('#parcel-confirm-position');
    await until('unconfirm', '!p.confirmed');

    // ---- from the Select tool a tap on the line takes it up; the file keeps its comment -----------------
    await byScript('[data-tool=select]');
    await tap([4, -5]);
    await page.waitForSelector('#parcel-length');
    assert.equal(await count('#plan-parcel [data-parcel-picked]'), 1);
    assert.match(await page.evaluate(() => (window as any).studio.ed.doc.toString()), /# keep me/);
    await shot('selected');
    await opened('selected-open');
    // ---- Show ▸ Property line (#865): hidden it is neither drawn nor picked, and it is remembered ------
    await byScript('[data-tool=select]');       // the tap took up the line's own tool, which always shows it
    await byScript('#property-line');
    assert.equal(await count('#plan-parcel [data-parcel-outline]'), 0);
    await tap([4, -5]);
    assert.equal(await count('#plan-parcel [data-parcel-picked]'), 0, 'a hidden line is not taken up');
    assert.equal(await page.evaluate(() => localStorage.getItem('home-studio:property-line')), 'false');
    await byScript('[data-tool=parcel]');
    assert.equal(await count('#plan-parcel [data-parcel-outline]'), 1, 'its own tool shows it');
    await byScript('[data-tool=select]');
    await byScript('#property-line');
    assert.equal(await count('#plan-parcel [data-parcel-outline]'), 1);
    await context.close();
  }
  assert.deepEqual(errors, []);
  console.log('property line: ok');
} finally {
  await browser.close();
  server.stop(true);
}
