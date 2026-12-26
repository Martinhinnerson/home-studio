// #268: what is in the walls. The layer is off until asked for; draw a run in a wall's front view up to a socket,
// drag, add and remove its points, ask what is behind a spot, draw a run on the plan, and undo each step. Then the
// same by touch at 390 px. Run with bun test/browser/in-walls.ts. Screenshots: WALLS_SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor, track } from './guard.ts';

const dir = await mkdtemp(join(tmpdir(), 'in-walls-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.WALLS_SHOTS ?? join(dir, 'shots');
await mkdir(shots, { recursive: true });
const HOUSE = `house: Walls   # keep me
site: {ground: false}
defaults: {wall: 0.2, outer_wall: 0.2}
floors:
  - id: main
    z: 0
    height: 2.5
    walls:
      - {id: front, from: [0, 0], to: [6, 0], outer: true, electrical: [{id: o1, type: outlet, offset: 3, height: 0.3}]}
      - {from: [6, 0], to: [6, 4], outer: true}
      - {from: [6, 4], to: [0, 4], outer: true}
      - {from: [0, 4], to: [0, 0], outer: true}
    rooms:
      - {key: hall, name: Hall, rects: [[0, 0, 6, 4]]}
`;
for (const name of ['desk', 'phone']) {
  await mkdir(join(dir, name), { recursive: true });
  await writeFile(join(dir, name, 'house.yaml'), HOUSE);
}
const server = serveEditor(() => new Map([['desk', join(dir, 'desk')], ['phone', join(dir, 'phone')]]));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });
type P = [number, number];
try {
  for (const phone of [false, true]) {
    const context = await browser.newContext(phone ? { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true } : { viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(server.url + `?example=${phone ? 'phone' : 'desk'}&view=plan`);
    await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
    const settle = () => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
    const ready = async () => { await page.waitForFunction(() => (window as any).studio.ed.ready); await settle(); };
    const runs = () => page.evaluate(() => (window as any).studio.ed.raw.floors[0].hidden ?? []);
    const count = (n: number) => page.waitForFunction((n) => ((window as any).studio.ed.raw.floors[0].hidden ?? []).length === n, n);
    const undo = async () => { await page.keyboard.press('Control+z'); await ready(); };
    const tap = async (p: { x: number; y: number }) => {
      if (phone) await page.touchscreen.tap(p.x, p.y);
      else { await page.mouse.move(p.x, p.y, { steps: 3 }); await page.mouse.down(); await page.mouse.up(); }
      await ready();
    };
    const cdp = phone ? await context.newCDPSession(page) : null;
    const drag = async (a: { x: number; y: number }, b: { x: number; y: number }) => {
      if (cdp) {
        const touch = (type: string, p?: { x: number; y: number }) => cdp.send('Input.dispatchTouchEvent', { type: type as any, touchPoints: p ? [p] : [] });
        await touch('touchStart', a);
        for (let i = 1; i <= 5; i++) await touch('touchMove', { x: a.x + (b.x - a.x) * i / 5, y: a.y + (b.y - a.y) * i / 5 });
        await touch('touchEnd');
      } else { await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps: 5 }); await page.mouse.up(); }
      await ready();
    };
    /** A spot on the face of the open front view: x from its left end, z above the floor. */
    const face = (x: number, z: number) => page.locator('#front-walls').evaluate((svg: any, [x, z]) => {
      const [ox, oy, k] = svg.dataset.face.split(' ').map(Number), m = svg.getScreenCTM();
      const p = new DOMPoint(ox + x * k, oy - z * k).matrixTransform(m);
      return { x: p.x, y: p.y };
    }, [x, z] as P);
    const plan = (p: P) => page.evaluate(([x, y]) => {
      const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
      return { x: u + r.left, y: v + r.top };
    }, p);
    const inside = (css: string) => page.locator(css).evaluate((e) => { const r = e.getBoundingClientRect(); return r.left >= -0.5 && r.right <= innerWidth + 0.5 && r.top >= -0.5 && r.bottom <= innerHeight + 0.5; });
    const size = phone ? 'phone-390' : 'desktop-1440';
    /** Press a button the way a person does. */
    const press = async (css: string) => { if (phone) await page.locator(css).first().tap(); else await page.locator(css).first().click(); await ready(); };
    const tool = async (name: string) => {
      if (phone && !(await page.locator(`#tools [data-tool=${name}]`).isVisible())) await press('#tools-more');
      await press(`#tools [data-tool=${name}]`);
    };
    /** Pixels of the view that the layer's drawing changes: none when nothing of it can be seen. */
    const drawnPixels = async () => {
      await page.waitForFunction(() => !document.querySelector('.gliding'));
      await settle();
      const box = (await page.locator('#viewport').boundingBox())!;
      const clip = { x: box.x + box.width * 0.1, y: box.y + box.height * 0.2, width: box.width * 0.8, height: box.height * 0.6 };
      const show = (v: string) => page.locator('#plan-walls').evaluate((e: SVGElement, v) => { e.style.visibility = v; }, v);
      const on = (await page.screenshot({ clip })).toString('base64');
      await show('hidden');
      const off = (await page.screenshot({ clip })).toString('base64');
      await show('');
      return page.evaluate(async ([a, b]) => {
        const read = async (data: string) => {
          const img = new Image();
          img.src = 'data:image/png;base64,' + data;
          await img.decode();
          const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height }).getContext('2d')!;
          c.drawImage(img, 0, 0);
          return c.getImageData(0, 0, img.width, img.height).data;
        };
        const [p, q] = [await read(a!), await read(b!)];
        let n = 0;
        for (let i = 0; i < p.length; i += 4) if (Math.abs(p[i]! - q[i]!) + Math.abs(p[i + 1]! - q[i + 1]!) + Math.abs(p[i + 2]! - q[i + 2]!) > 60) n++;
        return n;
      }, [on, off]);
    };

    // ---- off until asked for --------------------------------------------------------------------------------
    assert.equal(await page.locator('#plan-walls [data-run]').count(), 0);
    assert.equal(await page.locator('#walls-legend').isVisible(), false);

    // ---- draw in the front view, up from the floor to the socket and across --------------------------------
    await tap(await plan([1, 0]));
    assert.equal(await page.evaluate(() => (window as any).studio.ed.selection?.src), 'main.walls[0]');
    if (phone) {                                   // the properties are a low sheet: raise it, as a person would
      await press('#sheet-handle');
      await page.waitForFunction(() => document.querySelector<HTMLElement>('#sheet-handle')!.dataset.size === 'half');
    }
    const front = page.getByRole('button', { name: 'Front view' }).first();
    if (phone) await front.tap(); else await front.click();
    await page.locator('#section-view img').waitFor();
    assert.equal(await page.locator('#front-walls-bar').isVisible(), false);
    await press('#walls-front');
    await page.locator('#front-walls[data-face]').waitFor();
    await settle();
    await press('#front-walls-bar [data-act=mode-draw]');
    assert(await inside('#front-walls') && await inside('#front-walls-bar [data-act=finish]') && await inside('#front-walls-bar [data-act=mode-ask]') && await inside('#walls-front'), 'the drawing and its buttons are on screen');
    assert((await page.locator('#section-view img').boundingBox())!.height > 150, 'the drawing has room');
    await tap(await face(3.02, 2.2));
    await tap(await face(3.0, 1.2));
    await tap(await face(3.0, 0.3));
    await press('#front-walls-bar [data-act=finish]');
    await count(1);
    await ready();
    let [run] = await runs();
    assert.equal(run.kind, 'wire');
    assert.equal(run.in_wall.wall, 'front');
    assert.equal(run.in_wall.points.length, 3);
    assert.deepEqual(run.in_wall.points.at(-1), [3, 0.3], 'snapped to the socket');
    assert.equal(run.in_wall.points[0][0], 3, 'straight up');
    assert.equal(await page.locator('#front-walls [data-run]').count(), 1);
    await undo();
    assert.equal((await runs()).length, 0, 'drawing is one undo step');
    await page.keyboard.press('Control+Shift+z');
    await count(1);
    await ready();

    // ---- select it, drag a point, add one, remove it ------------------------------------------------------
    await press('#front-walls-bar [data-act=mode-select]');
    await tap(await face(3.0, 0.8));
    assert.equal(await page.locator('#front-walls [data-vertex]').count(), 3);
    await drag(await face(...(run.in_wall.points[0] as P)), await face(2.0, run.in_wall.points[0][1]));
    assert.equal((await runs())[0].in_wall.points[0][0], 4, 'seen from inside, along runs the other way');
    await undo();
    assert.equal((await runs())[0].in_wall.points[0][0], 3);
    await page.locator('#front-walls [data-mid="2"]').waitFor();
    await drag(await face(3.0, 0.75), await face(3.6, 0.75));
    assert.equal((await runs())[0].in_wall.points.length, 4, 'a point added');
    await press('#front-walls-bar [data-act=remove-point]');
    assert.equal((await runs())[0].in_wall.points.length, 3);
    await page.screenshot({ path: join(shots, `${size}-front-selected.png`) });
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#section-view').count(), 1, 'Escape lets go of the run first');

    // ---- what is behind here -------------------------------------------------------------------------------
    await page.locator('#front-walls-bar [data-act=mode-select]').click();
    await tap(await face(3.0, 0.8));
    await page.fill('#front-walls-depth', '0.04');
    await page.press('#front-walls-depth', 'Enter');
    await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].hidden[0].in_wall.depth === 0.04);
    await ready();
    await press('#front-walls-bar [data-act=mode-ask]');
    await tap(await face(3.0, 1.0));
    let said = await page.locator('#walls-answer').innerText();
    assert.match(said, /Wire \(wire-1\).*40 mm in from this side.*position guessed, depth (not checked|guessed)/);
    assert.match(said, /detector/);
    await page.locator('#walls-answer .caution').scrollIntoViewIfNeeded();
    assert(await inside('#walls-answer'), 'the answer is on screen');
    await page.screenshot({ path: join(shots, `${size}-front-found.png`) });
    await tap(await face(5.5, 2.0));
    said = await page.locator('#walls-answer').innerText();
    assert.match(said, /Nothing entered here\./);
    assert.doesNotMatch(said, /safe/i);
    await page.screenshot({ path: join(shots, `${size}-front-behind.png`) });
    assert(await inside('#section-view') && await inside('#section-view [data-act=close]'));
    await press('#section-view [data-act=close]');

    // ---- the plan: the tool draws a run in the floor, drags and deletes it --------------------------------
    await page.evaluate(() => (window as any).studio.ed.select(null));
    await tool('hidden');
    assert.equal(await page.locator('#plan-walls [data-run]').count(), 1, 'the tool shows the layer');
    await page.selectOption('#walls-kind', 'pipe');
    await tap(await plan([1, 2]));
    await tap(await plan([4, 2]));
    await press('#walls-bar [data-act=finish]');
    await count(2);
    await ready();
    const pipe = (await runs())[1];
    assert.equal(pipe.kind, 'pipe');
    assert.deepEqual(pipe.path, [[1, 2], [4, 2]]);
    assert.equal(await page.locator('#plan-walls [data-vertex]').count(), 2);
    await drag(await plan([4, 2]), await plan([4, 3]));
    assert.deepEqual((await runs())[1].path, [[1, 2], [4, 3]]);
    await undo();
    assert.deepEqual((await runs())[1].path, [[1, 2], [4, 2]]);
    assert(await inside('#walls-bar'), 'the fields are on screen');
    if (!phone) {      // #739: the card does not cover the floor list
      const [card, list] = await Promise.all(['#walls-bar', '#floors'].map((c) => page.locator(c).boundingBox()));
      assert(card && list && (card.x >= list.x + list.width || card.y >= list.y + list.height || list.x >= card.x + card.width), 'the walls card is clear of the floor list');
    }
    await page.screenshot({ path: join(shots, `${size}-plan.png`) });
    // a measured pipe beside the guessed one: the difference is to be plain
    await press('#walls-bar [data-act=done]');
    await page.selectOption('#walls-sure', 'measured');
    await tap(await plan([1, 1]));
    await tap(await plan([4, 1]));
    await press('#walls-bar [data-act=finish]');
    await count(3);
    await ready();
    await press('#walls-bar [data-act=done]');
    assert.equal(await page.locator('#plan-walls [data-sure=true]').count(), 1);
    await page.screenshot({ path: join(shots, `${size}-plan-sure.png`) });
    await undo();
    assert.equal((await runs()).length, 2);
    await tap(await plan([2, 2]));
    await press('#walls-bar [data-act=delete]');
    await count(1);
    await undo();
    assert.equal((await runs()).length, 2);
    await tool('select');

    // ---- 3D shows it too, the same switch in the settings turns it off ------------------------------------
    if (phone) {
      assert(await inside('#walls-legend'), 'the legend is on a phone too');
      assert(await drawnPixels() > 100);
    }
    await press('[data-view=floor]');
    assert.equal(await page.locator('#plan-walls [data-run]').count(), 2);
    assert(await drawnPixels() > 300, 'the runs are seen in 3D, through the floor and walls');
    await page.screenshot({ path: join(shots, `${size}-3d.png`) });
    await page.locator('#walls-hidden-setting').evaluate((e: HTMLInputElement) => e.click());
    await settle();
    assert.equal(await page.locator('#plan-walls [data-run]').count(), 0);
    await context.close();
  }
  assert.deepEqual(errors, []);
  console.log('in-walls: ok');
} finally {
  await browser.close();
  server.stop(true);
}
