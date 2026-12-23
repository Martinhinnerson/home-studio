// Tasks #46 and #49 in the browser: drawing a wall onto an existing wall (plan and 3D) snaps to the
// wall, not the grid; a selected door slides along its wall with Select and Move (plan and 3D),
// the Openings tool's ghost follows the face under the pointer, and the inspector's quick settings.
// Run with `bun test/browser/tools-open.ts` (also run at the end of test:tools). Screenshots: temp folder.
import { stripIds } from '../stable-id-strip.ts';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium, type Page } from './guard.ts';
import { serveEditor } from './guard.ts';

const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const errors: string[] = [];
const shots: string[] = [];

function helpers(page: Page) {
  const ready = () => page.waitForFunction(() => (window as any).studio.ed.ready);
  const frame = () => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  /** screen point of house x, y at z above the floor */
  const point = (x: number, y: number, z = 0) => page.evaluate(([x, y, z]) => {
    const { vp } = (window as any).studio;
    const r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ() + z]);
    return { x: u + r.left, y: v + r.top };
  }, [x, y, z]);
  const raw = async (path: string) => stripIds(await page.evaluate((p) => p.split('.').reduce((o: any, k) => o?.[k], (window as any).studio.ed.raw), path));   // generated D5 ids left out
  const undo = () => page.evaluate(() => (window as any).studio.ed.history.undoStack.length);
  const ov = (tool: string) => page.evaluate((t) => {
    const o = (window as any).studio.tools[t].ov;
    return { names: o.names() as string[], note: o.noteText as string | null, tags: Object.fromEntries(o.names().map((n: string) => [n, o.tagText(n)])) };
  }, tool);
  const click = async (x: number, y: number, z = 0) => { const p = await point(x, y, z); await page.mouse.move(p.x, p.y, { steps: 2 }); await page.waitForTimeout(60); await page.mouse.click(p.x, p.y); };
  const hover = async (x: number, y: number, z = 0) => { const p = await point(x, y, z); await page.mouse.move(p.x, p.y, { steps: 2 }); await page.waitForTimeout(120); };
  const drag = async (from: [number, number, number], to: [number, number, number], check?: () => Promise<void>) => {
    const a = await point(...from), b = await point(...to);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
    await page.mouse.move(b.x, b.y, { steps: 4 });
    await page.waitForTimeout(150);
    if (check) await check();
    await page.mouse.up();
  };
  const shot = async (name: string) => { const path = join(tmpdir(), `tools-open-${name}.png`); await page.screenshot({ path }); shots.push(path); };
  const tool = async (name: string) => { await page.click(`[data-tool=${name}]`); await frame(); };
  const view = async (name: string) => { await page.click(`[data-view=${name}]`); await frame(); await page.waitForTimeout(200); };
  const camera = () => page.evaluate(() => { const { vp } = (window as any).studio; const c = vp.mode === 'plan' ? vp.ortho : vp.persp; return [c.position.x, c.position.y, c.position.z, c.zoom]; });
  const reset = async (text: string) => {
    await page.evaluate((t) => { const { ed } = (window as any).studio; ed.load(t, ed.source, { keepHistory: true }); ed.select(null); }, text);
    await ready();
    await frame();
  };
  return { ready, frame, point, raw, undo, ov, click, hover, drag, shot, tool, view, camera, reset };
}

const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch((e) => { server.stop(true); throw e; });

try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text()); });
  const h = helpers(page);
  try {
    await page.goto(server.url + '?example=workshop&view=plan&tool=select');
    await page.waitForFunction(() => (window as any).studio?.ed.ready);
    await page.evaluate(() => { (window as any).studio.ed.gridStep = 0.05; });
    await page.click('#zoom-out'); await page.waitForTimeout(300);   // the taller view (#142) fits closer; keep the east side on screen
    await h.frame();
    const source: string = await page.evaluate(() => (window as any).studio.ed.doc.toString());
    // the drawn wall follows the ones there were; after it come the pieces of walls it split (#363)
    const before = (await h.raw('floors.0.walls')).length;
    const newWall = async () => (await h.raw('floors.0.walls'))[before];

    // ---- #46 plan: a wall started just off the east wall's centre line (x 6, 0.12 thick) -------------
    await h.tool('walls');
    await h.hover(6.015, 2.6);
    const snapTag = (await h.ov('walls')).tags.snap ?? '';
    assert.match(snapTag, /on-wall-line · 6\.00, 2\.60/, 'the centre line, not a face or the grid: ' + snapTag);
    await h.shot('46-plan-snap');
    await h.click(6.015, 2.6);
    await h.click(8.02, 2.61);
    await page.keyboard.press('Escape');
    await h.ready();
    assert.deepEqual(await newWall(), { from: [6, 2.6], to: [8.02, 2.6] }, 'joined at the centre line, square from it');
    const east = (await h.raw('floors.0.walls')).slice(before + 1);
    assert.deepEqual(east.map((w: any) => [w.from[0], w.to[0]]), [[6, 6]], 'the wall it ends on is split there');
    // zoomed far in: the reach in pixels is under the wall's half thickness; inside the wall it still snaps
    await h.reset(source);
    await page.evaluate(() => { const { vp } = (window as any).studio; vp.ortho.zoom *= 6; vp.ortho.updateProjectionMatrix(); vp.controls.target.set(6, 0, -2); vp.ortho.position.set(6, 100, -2); vp.controls.update(); vp.requestRender(); });
    await h.frame();
    const tol = await page.evaluate(() => 12 * (window as any).studio.vp.metresPerPixel());
    assert(tol < 0.03, 'zoomed in: ' + tol);
    await h.hover(6.028, 2.2);
    assert.match((await h.ov('walls')).tags.snap ?? '', /on-wall-(line|face) · 6\.0[06], 2\.20/);
    await h.click(6.028, 2.2);
    await h.click(6.7, 2.2);
    await page.keyboard.press('Escape');
    await h.ready();
    assert.deepEqual((await newWall()).from, [6, 2.2], 'from the centre line');
    await h.shot('46-plan-zoomed');

    // ---- #46 3D: pointing at the wall itself (above the floor) -----------------------------------------
    await h.reset(source);
    await h.view('floor');
    await h.tool('walls');
    await h.hover(6, 2, 0.8);
    const s3 = (await h.ov('walls')).tags.snap ?? '';
    assert.match(s3, /on-wall-(line|face) · (6\.0[06]|5\.94), 2\.00|midpoint · 6\.00, 2\.00/, 'on the wall, not the floor behind it: ' + s3);
    await h.shot('46-3d-snap');
    await h.click(6, 2, 0.8);
    await h.click(4, 2.6);
    await page.keyboard.press('Escape');
    await h.ready();
    const w3 = await newWall();
    assert.deepEqual(w3.from, [6, 2], '3D: the end on the wall joins it: ' + JSON.stringify(w3));

    // ---- #49 Select tool: drag a selected door along its wall -------------------------------------------
    await h.reset(source);
    await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'walls', 2, 'openings'], [{ type: 'door', offset: 1, width: 0.9, door: { name: 'Shop door' } }])));
    await h.ready();
    await h.view('plan');
    await page.evaluate(() => (window as any).studio.vp.frame());
    await h.frame();
    await h.tool('select');
    // wall 2 runs from (6, 4) to (0, 4): the door's centre is at x 4.55
    await h.click(4.55, 4);
    assert.equal(await page.evaluate(() => (window as any).studio.ed.selection?.kind), 'opening');
    let u = await h.undo();
    let cam = await h.camera();
    const selDims = () => page.evaluate(() => [...document.querySelectorAll('.dim')].filter(e => /^(centre|clear) /.test(e.textContent ?? '')).length);
    assert((await selDims()) >= 2, 'the plan shows the selection dimensions before the slide');
    await h.drag([4.55, 4, 0], [3.55, 4, 0], async () => {
      assert.equal(await selDims(), 0, '#65: the old position\'s selection dimensions are hidden while sliding');
      const o = await h.ov('select');
      assert(o.names.includes('op-ghost'), JSON.stringify(o));
      assert.match(o.tags['op-at'] ?? '', /2\.00 m from the start · 3\.10 m from the end/, JSON.stringify(o.tags));
      assert.match(o.tags['op-before'] ?? '', /1\.94 m/);   // free wall: from the east wall's face
      assert.match(o.tags['op-after'] ?? '', /3\.04 m/);
      await h.shot('49-plan-slide');
    });
    await h.ready();
    assert((await selDims()) >= 2, '#65: the selection dimensions are back after the slide');
    assert.equal(await h.raw('floors.0.walls.2.openings.0.offset'), 2);
    assert.equal(await h.raw('floors.0.walls.2.openings.0.door.name'), 'Shop door');
    assert.equal(await h.undo(), u + 1, 'one undo step');
    assert.deepEqual(await h.camera(), cam, 'the camera stayed put');
    // a drag that does not start on the selected door still pans/orbits (nothing changes)
    await h.drag([2, 2, 0], [2.5, 2, 0]);
    assert.equal(await h.undo(), u + 1);

    // ---- #49 3D: the owner's case, floor view, drag the door at its middle height ----------------------
    await h.view('floor');
    await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.openingSel('main.walls[2]', 0)); });
    await h.frame();
    u = await h.undo();
    cam = await h.camera();
    await h.drag([3.55, 4, 1.0], [2.55, 4, 1.0], async () => {
      const o = await h.ov('select');
      assert.match(o.tags['op-at'] ?? '', /3\.00 m from the start/, JSON.stringify(o.tags));
      await h.shot('49-3d-slide');
    });
    await h.ready();
    assert.equal(await h.raw('floors.0.walls.2.openings.0.offset'), 3, '3D slide follows the pointer on the wall');
    assert.equal(await h.undo(), u + 1);
    assert.deepEqual(await h.camera(), cam, '3D: the camera stayed put');
    // unselected, a drag on it turns the view in 3D and changes nothing (#360); selected, it slides
    const kept = await h.undo();
    await page.evaluate(() => (window as any).studio.ed.select(null));
    await h.tool('select');
    await h.drag([2.55, 4, 1.0], [2.75, 4, 1.0]);
    assert.equal(await h.undo(), kept, 'an unselected door stays');
    await page.evaluate(() => { const { ed, vp } = (window as any).studio; vp.frame(); ed.select(ed.openingSel('main.walls[2]', 0)); });
    await h.frame();
    await h.drag([2.55, 4, 1.0], [3.55, 4, 1.0]);
    await h.ready();
    assert.equal(await h.raw('floors.0.walls.2.openings.0.offset'), 2, 'Select slide');
    assert.equal(await page.evaluate(() => (window as any).studio.ed.selection?.kind), 'opening');

    // ---- #49 inspector: quick settings --------------------------------------------------------------
    await page.click('button.centre-on-wall');
    await h.ready();
    assert.equal(await h.raw('floors.0.walls.2.openings.0.offset'), 2.55, 'centred: (6 - 0.9) / 2');
    await page.click('.op-presets [data-preset="Double door"]');
    await h.ready();
    const dd = await h.raw('floors.0.walls.2.openings.0');
    assert.equal(dd.width, 1.6);
    assert.equal(dd.offset, 2.2, 'the centre stays');
    assert.equal(dd.door.name, 'Shop door');
    await page.click('.op-presets [data-preset="Small window"]');
    await h.ready();
    assert.deepEqual({ ...(await h.raw('floors.0.walls.2.openings.0')) }, { type: 'window', offset: 2.7, width: 0.6, sill: 1.5, head: 2.1 });
    await h.shot('49-presets');

    // ---- #49 Openings tool in 3D: the ghost on the face under the pointer; a door opens to that side ----
    await h.reset(source);
    await h.view('floor');
    await h.tool('openings');
    await page.selectOption('#op-kind', 'door');
    await h.hover(3, 4, 1.0);
    const g = await h.ov('openings');
    assert(g.names.includes('op-ghost') && g.names.includes('op-swing'), JSON.stringify(g.names));
    assert.match(g.tags['op-at'] ?? '', /centred/, 'the wall\'s middle pulls: ' + g.tags['op-at']);
    await h.shot('49-3d-ghost');
    await h.click(3, 4, 1.0);
    await h.ready();
    const camY = await page.evaluate(() => -(window as any).studio.vp.persp.position.z);
    const added = await h.raw('floors.0.walls.2.openings.0');
    assert.equal(added.type, 'door');
    assert.equal(added.offset, 2.55);
    assert.equal(added.door.opens, camY < 4 ? 's' : 'n', 'opens towards the side it was added from');
    assert.deepEqual(errors, []);
    console.log('Tools (#46, #49) passed. Screenshots:\n  ' + shots.join('\n  '));
  } catch (e) {
    const path = join(tmpdir(), 'tools-open-failure-' + process.pid + '.png');
    await page.screenshot({ path });
    console.error(path, errors);
    throw e;
  } finally { await context.close(); }
} finally {
  await browser.close();
  server.stop(true);
}
