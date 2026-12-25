// Owner-filed bugs (#89 task sketch undo, #91 floor change keeps the camera, #93 flip a door, #95 Move tool and doors).
// Run with `bun test/browser/bugs.ts` (installed Chrome or CHROME_PATH). Screenshots go to $BUGS_SHOTS or the temp folder.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { answerAsks } from './ask.ts';
import { chromium, type Page } from './guard.ts';
import { serveEditor } from './guard.ts';

const tasks = join(mkdtempSync(join(tmpdir(), 'bugs-tasks-')), 'tasks');
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]), 0, true, tasks);
const shots = process.env.BUGS_SHOTS ?? tmpdir();
mkdirSync(shots, { recursive: true });
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });

async function open(query: string): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`${server.url}?example=workshop&${query}`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready && !(window as any).studio.ed.building);
  return page;
}
const frame = (page: Page) => page.evaluate(() => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
const ready = (page: Page) => page.waitForFunction(() => (window as any).studio.ed.ready && !(window as any).studio.ed.building);
const raw = (page: Page, path: string) => page.evaluate(p => p.split('.').reduce((o: any, k) => o?.[k], (window as any).studio.ed.raw), path);
const undoDepth = (page: Page) => page.evaluate(() => (window as any).studio.ed.history.undoStack.length);
const shot = (page: Page, name: string) => page.screenshot({ path: join(shots, `${name}.png`) });
const screen = (page: Page, x: number, y: number) => page.evaluate(([x, y]) => {
  const { vp } = (window as any).studio;
  const r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
  return { x: u + r.left, y: v + r.top };
}, [x, y]);
async function drag(page: Page, from: [number, number], to: [number, number]) {
  const a = await screen(page, ...from), b = await screen(page, ...to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 3 });
  await page.mouse.move(b.x, b.y, { steps: 3 });
  await page.waitForTimeout(100);
  await page.mouse.up();
}
/** A door in the south wall (y 4, x from 6 to 0): offset 2 puts it at x 4 → 3.1 on the plan. */
const addDoor = (page: Page) => page.evaluate(() => (window as any).studio.ed.edit((d: any) =>
  d.set(['floors', 0, 'walls', 2, 'openings'], [{ type: 'door', offset: 2, width: 0.9, door: { name: 'Front' } }])));

const only = process.argv[2];
const run = (n: string) => !only || only === n;
try {
  if (run('95')) {
    // #95: a door can be picked and slid along its wall once it is selected (#483)
    for (const view of ['plan', 'floor']) {
      const page = await open(`view=${view}&floor=main`);
      await addDoor(page);
      // a doormat lying against the door: Move picks items first, but a press on the door still takes the door
      await page.evaluate(() => (window as any).studio.ed.edit((d: any) =>
        d.insert(['floors', 0, 'furniture'], 1, { id: 'mat', type: 'box', name: 'Doormat', at: [3.55, 3.8], size: [1.4, 0.6, 0.02], z: 0 })));
      await ready(page);
      await page.evaluate(() => (window as any).studio.vp.frame()); await frame(page);
      await page.click('[data-tool=select]'); await frame(page);
      const was = await raw(page, 'floors.0.walls.2.openings.0.offset');
      const depth = await undoDepth(page);
      if (view === 'floor') await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.openingSel('main.walls[2]', 0)); });
      else {
        // in the plan a click on the door takes the door, not the mat (#483: select, then drag)
        const door = await screen(page, 3.55, 4);
        await page.mouse.click(door.x, door.y);
        await ready(page);
      }
      await drag(page, [3.55, 4], [3.05, 4]);
      await ready(page);
      assert.equal(await page.evaluate(() => (window as any).studio.ed.selection?.kind), 'opening', `${view}: the door is selected`);
      const now = await raw(page, 'floors.0.walls.2.openings.0.offset');
      assert.notEqual(now, was, `${view}: the door slid`);
      assert.equal(await undoDepth(page), depth + 1, 'one undo step');
      await shot(page, `95-move-door-${view}`);
      await page.close();
    }
  }
  if (run('89')) {
    // #89: Ctrl+Z takes back a task rectangle; rectangles work in every view and lie on the surface they start on
    for (const view of ['floor', 'plan']) {
      const page = await open(`view=${view}&floor=main`);
      await page.evaluate(() => (window as any).studio.vp.frame()); await frame(page);
      await page.click('#tasks-button');
      await page.waitForSelector('#tasks-drawer:not(.hidden)');
      const polygons = () => page.locator('.task-marks polygon').count();
      const rect = async (from: [number, number], to: [number, number]) => {
        await page.click('[data-kind="rect"]');
        await page.mouse.move(...from); await page.mouse.down();
        await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 3 });
        await page.mouse.move(...to, { steps: 3 }); await page.mouse.up();
      };
      const box = (await page.locator('.task-marks').boundingBox())!;
      const at = (fx: number, fy: number): [number, number] => [box.x + box.width * fx, box.y + box.height * fy];
      await rect(at(.45, .5), at(.55, .6));
      await page.waitForFunction(() => document.querySelectorAll('.task-marks polygon').length === 1);
      await rect(at(.3, .35), at(.4, .45));
      await page.waitForFunction(() => document.querySelectorAll('.task-marks polygon').length === 2);
      const depth = await undoDepth(page);
      await page.keyboard.press('Control+z');
      assert.equal(await polygons(), 1, `${view}: Ctrl+Z took the last rectangle back`);
      await page.keyboard.press('Control+z');
      assert.equal(await polygons(), 0, `${view}: and the first`);
      assert.equal(await page.locator('.task-mark-controls .undo-mark').isDisabled(), true);
      assert.equal(await undoDepth(page), depth, `${view}: the house history is untouched`);
      // while drawing, too: Ctrl+Z leaves the drawing mode without touching the house
      await rect(at(.5, .5), at(.6, .6));
      await page.waitForFunction(() => document.querySelectorAll('.task-marks polygon').length === 1);
      await page.keyboard.press('Control+z');
      assert.equal(await polygons(), 0);
      // typing in the title keeps the text field's own undo
      await rect(at(.5, .5), at(.6, .6));
      await page.waitForFunction(() => document.querySelectorAll('.task-marks polygon').length === 1);
      await page.fill('#task-title', 'abc');
      await page.keyboard.press('Control+z');
      assert.equal(await polygons(), 1, `${view}: Ctrl+Z in the title field is the field's`);
      await shot(page, `89-undo-${view}`);
      // a text mark asks for its label in the editor's own dialog (#592): Cancel leaves no mark, an answer makes one
      const ask = await answerAsks(page, false);
      const labels = () => page.locator('.task-marks span').count();
      const before = await labels();
      await page.click('[data-kind="text"]');
      await page.mouse.click(...at(.7, .7));
      await ask.until(1);
      assert.match(ask.last(), /Label \(up to 80 characters\)|^Label/);
      assert.equal(await labels(), before, `${view}: Cancel makes no label`);
      ask.answer = true; ask.text = 'Move this';
      await page.click('[data-kind="text"]');
      await page.mouse.click(...at(.7, .7));
      await ask.until(2);
      await page.waitForFunction(() => [...document.querySelectorAll('.task-marks span')].some(s => s.textContent === 'Move this'));
      await page.close();
    }
    {
      // a rectangle started on a wall lies on that wall (not flattened onto the floor)
      const page = await open('view=floor&floor=main');
      await page.evaluate(() => {
        const { vp } = (window as any).studio;
        vp.persp.position.set(3, 2, -9.5); vp.controls.target.set(3, 1, 0); vp.controls.update(); vp.requestRender();
      });
      await frame(page);
      await page.click('#tasks-button');
      await page.click('[data-kind="rect"]');
      const [a, b] = await page.evaluate(() => {
        const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect();
        return [vp.toScreen([2, 0, .4]), vp.toScreen([4, 0, 1.2])].map(([x, y]: number[]) => [x + r.left, y + r.top]);
      });
      await page.mouse.move(a[0], a[1]); await page.mouse.down();
      await page.mouse.move(b[0], b[1], { steps: 6 }); await page.mouse.up();
      await page.waitForSelector('.task-marks polygon');
      await page.fill('#task-title', 'rectangle on a wall');
      await page.keyboard.press('Enter');
      await page.waitForSelector('#tasks-drawer .task-row');
      const file = readdirSync(join(tasks, 'files')).find(f => f.endsWith('-sketch.json'))!;
      const stroke = JSON.parse(readFileSync(join(tasks, 'files', file), 'utf8')).strokes[0];
      assert.equal(stroke.surface.role, 'wall');
      assert.deepEqual(stroke.surface.normal.map(Math.abs), [0, 1, 0]);
      assert.equal(new Set(stroke.points.map((p: number[]) => p[1])).size, 1, 'all four corners in the wall plane');
      assert(new Set(stroke.points.map((p: number[]) => p[2])).size > 1, 'it stands up, not flat');
      await shot(page, '89-rect-on-wall');
      await page.close();
    }
  }
  if (run('91')) {
    // #91: going between floors (and to and from the Site level) keeps the camera's zoom and target
    for (const view of ['floor', 'plan']) {
      const page = await open(`view=${view}&floor=upper`);
      const cam = () => page.evaluate(() => {
        const { vp } = (window as any).studio, c = vp.camera.position, t = vp.controls.target;
        return { off: [c.x - t.x, c.y - t.y, c.z - t.z].map(v => +v.toFixed(3)), at: [t.x, t.z].map(v => +v.toFixed(3)), zoom: +vp.camera.zoom.toFixed(3) };
      });
      await page.evaluate(() => {   // a camera away from the default framing
        const { vp } = (window as any).studio;
        if (vp.mode === 'plan') { vp.ortho.zoom = 0.3; vp.ortho.updateProjectionMatrix(); }
        else vp.persp.position.set(-5, 16, 14);
        vp.controls.target.set(3, vp.controls.target.y, -2); vp.controls.update();
      });
      await frame(page);
      const start = await cam();
      const atSite = () => page.evaluate(() => (window as any).studio.vp.site as boolean);
      let site: Awaited<ReturnType<typeof cam>> | null = null;
      for (const key of ['PageDown', 'PageDown', 'PageUp', 'PageUp', 'PageDown', 'PageDown', 'PageUp']) {
        await page.keyboard.press(key);
        await frame(page);
        if (!(await atSite())) {
          assert.deepEqual(await cam(), start, `${view}: ${key} keeps the floors' camera`);
          if (shots && key === 'PageDown') await shot(page, `91-floors-${view}`);
        } else if (!site) {                        // #569: the first visit to the site frames the plot
          const fitted = await cam();
          assert.notDeepEqual(fitted, start, `${view}: the site is fitted on first entry`);
          await page.evaluate(() => (window as any).studio.vp.zoomBy(1.4));   // the person's own zoom there
          await frame(page);
          site = await cam();
          assert.notDeepEqual(site, fitted);
        } else assert.deepEqual(await cam(), site, `${view}: the site keeps the zoom chosen there`);
      }
      assert(site, `${view}: the walk reached the site`);
      await page.close();
    }
  }
  if (run('93')) {
    // #93: flip a door's hinge and swing from Properties and with X / Shift+X, in any tool; one undo step each
    const page = await open('view=plan&floor=main');
    await addDoor(page); await ready(page);
    await page.evaluate(() => (window as any).studio.vp.frame()); await frame(page);
    const door = () => raw(page, 'floors.0.walls.2.openings.0.door');
    const sel = () => page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.openingSel('main.walls[2]', 0)); });
    await page.click('[data-tool=select]');
    await sel();
    await page.waitForSelector('button[data-flip=hinge]');
    await page.setViewportSize({ width: 1280, height: 1000 });
    await shot(page, '93-flip-buttons');
    await page.setViewportSize({ width: 1280, height: 800 });
    const depth = await undoDepth(page);
    assert.equal((await door()).hinge, undefined);
    await page.click('button[data-flip=hinge]');
    assert.equal((await door()).hinge, 'end');
    await page.click('button[data-flip=swing]');
    const swung = (await door()).opens;
    assert.ok(swung, 'the swing is written');
    assert.equal(await undoDepth(page), depth + 2, 'one undo step each');
    assert.equal(await page.evaluate(() => (window as any).studio.ed.selection?.kind), 'opening', 'still selected');
    await page.waitForSelector('button[data-flip=hinge]');     // the panel is still there for the next flip
    for (const tool of ['select', 'walls']) {
      await page.click(`[data-tool=${tool}]`); await sel();
      await page.keyboard.press('x');
      assert.equal((await door()).hinge, 'start', `${tool}: X flips the hinge back`);
      await page.keyboard.press('Shift+X');
      assert.notEqual((await door()).opens, swung, `${tool}: Shift+X flips the swing`);
      await page.keyboard.press('Shift+X');
      assert.equal((await door()).opens, swung);
      await page.keyboard.press('x');   // hinge: end
    }
    await page.evaluate(() => (window as any).studio.ed.undo());
    assert.equal((await door()).hinge, 'start', 'undo takes one flip back');
    // a window has no hinge: the buttons are not offered and X does nothing
    await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'walls', 2, 'openings', 0], { type: 'window', offset: 2, width: 1 })));
    await sel();
    assert.equal(await page.locator('button[data-flip]').count(), 0);
    const before = await undoDepth(page);
    await page.keyboard.press('x');
    assert.equal(await undoDepth(page), before);
    await page.close();
  }
  assert.deepEqual(errors, []);
  console.log('Bug checks passed');
} finally {
  await browser.close();
  server.stop(true);
  rmSync(join(tasks, '..'), { recursive: true, force: true });
}
