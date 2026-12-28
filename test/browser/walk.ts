// Walk at eye height (#586): bun test/browser/walk.ts (installed Chrome or CHROME_PATH). WALK_SHOTS=<dir> keeps the
// screenshots. Small villa at 1440: from the 3D view into Render on foot, through a door, not through a wall or the
// coffee table, up the stair and down, Escape back to the editor as it was; from Render's own button and Leave back
// to Render's camera; an edit while walking goes on where one stood. At 390 with touch: the pad walks, a drag looks.
// Then a cottage standing at an angle.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stageCommands } from '../../src/app/commands.ts';
import { toSite } from '../../src/core/frame.ts';
import { HouseDocument, normalize } from '../../src/core/index.ts';
import { COTTAGE } from '../fixtures/building/cottage-text.ts';
import { chromium, serveEditor, deadline, stepTimeout, type Page } from './guard.ts';
import { openShow } from './show-open.ts';

deadline(280000);
stepTimeout(90000);                                                    // software-rendered frames under load

const turned = stageCommands(COTTAGE, [{ op: 'building.turn', building: 'Cottage', deg: -24 }] as any).document.toString();
const frame = normalize(HouseDocument.parse(turned).raw()).floors.find((f) => f.id === 'cottage')!.frame!;
const dir = mkdtempSync(join(tmpdir(), 'walk-'));
writeFileSync(join(dir, 'house.yaml'), turned);
const shots = process.env.WALK_SHOTS ?? join(import.meta.dir, '../../out/walk-shots');
mkdirSync(shots, { recursive: true });

const server = serveEditor(() => new Map([['small-villa', join(import.meta.dir, '../fixtures/viewer/small-villa')], ['angle', dir]]));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });

/** Where the walker stands (house metres), the room, the floor and the eyes above the floor. */
const walker = (page: Page) => page.evaluate(() => {
  const c = (window as any).studio.render.viewer.core, g = c._game;
  return g && { x: g.pos.x as number, y: -g.pos.z as number, floor: g.floor as string, room: c._gameRoom() as string, face: g.face as number, cam: g.cam as string,
    eye: c._camera.position.y - g.figY, fov: c._camera.fov as number };
});
/** Put the walker somewhere (house metres), facing a compass heading: the walking itself is by key or pad. */
async function stand(page: Page, x: number, y: number, heading: number): Promise<void> {
  await page.evaluate(([x, y, heading]) => {
    const c = (window as any).studio.render.viewer.core, g = c._game, nav = c._buildNav(g.floor), a = (heading! * Math.PI) / 180;
    const h = c._navAt(nav, x, -y!, null);
    if (h == null) throw new Error(`nothing to stand on at ${x}, ${y}`);
    g.pos.set(x, 0, -y!);
    g.y = h;
    g.figY = null;
    g.snap = true;
    g.face = Math.atan2(Math.sin(a), -Math.cos(a));
    c._invalidate();
  }, [x, y, heading]);
}
/** Hold a key until the walker is where `until` says (a page function of the walker's x, y, floor). */
async function hold(page: Page, key: string, until: string): Promise<void> {
  await page.keyboard.down(key);
  try {
    await page.waitForFunction(`(() => { const g = window.studio.render.viewer.core._game; const x = g.pos.x, y = -g.pos.z, floor = g.floor; return ${until}; })()`, null, { timeout: 60_000 });
  } catch (e) { console.log(`stuck holding ${key} until ${until}:`, await walker(page)); await shot(page, 'stuck'); throw e; }
  finally { await page.keyboard.up(key); }
}
/** Hold a key until the walker has stopped moving (something is in the way). */
async function holdUntilStopped(page: Page, key: string): Promise<void> {
  await page.keyboard.down(key);
  try {
    await page.evaluate(() => new Promise<void>((done) => {
      const g = (window as any).studio.render.viewer.core._game;
      let last = '', same = 0;
      const tick = () => { const now = g.pos.x.toFixed(3) + g.pos.z.toFixed(3); same = now === last ? same + 1 : 0; last = now; if (same > 8) done(); else requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    }));
  } finally { await page.keyboard.up(key); }
}
const walking = (page: Page) => page.waitForFunction(() => {
  const r = (window as any).studio.render;
  return r.active && r.walking.active && r.viewer?.core._game?.cam === 'first' && r.viewer.core._game.figY != null;
}, null, { timeout: 90_000 });
const shown = (page: Page) => page.waitForFunction(() => { const r = (window as any).studio.render; return r.active && r.shown && r.shown === r.draftId(); }, null, { timeout: 90_000 });
const frames = (page: Page, n = 4) => page.evaluate((n) => new Promise<void>((res) => { let i = 0; const f = () => (++i >= n ? res() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
const shot = async (page: Page, name: string) => { await frames(page); await page.screenshot({ path: join(shots, name + '.png') }); };
const editorState = (page: Page) => page.evaluate(() => {
  const { ed, vp } = (window as any).studio;
  return { text: ed.doc.toString(), dirty: ed.dirty, floor: vp.floor, mode: vp.mode, camera: [...vp.camera.position.toArray(), ...vp.controls.target.toArray()].map((n: number) => Math.round(n * 1e4) / 1e4) };
});
const renderCamera = (page: Page) => page.evaluate(() => {
  const v = (window as any).studio.render.viewer, c = v.getCamera();
  return { floor: c.floor, numbers: [...c.target, c.distance, c.azimuth, c.polar].map((n: number) => Math.round(n * 100) / 100), fov: v.core._camera.fov, floors: Object.entries(v.core._floors as Record<string, any>).filter(([, f]) => f.node.visible).map(([k]) => k) };
});
async function open(width: number, height: number, example: string) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 500, isMobile: width < 500 });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url + `?example=${example}&view=floor`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  return { context, page };
}
const errors: string[] = [];

try {
  // ---------------------------------------------------------------- the small villa, 1440
  {
    const { context, page } = await open(1440, 900, 'small-villa');
    // look at the middle of the living room
    await page.evaluate(() => {
      const { vp } = (window as any).studio, by = vp.controls.target.clone().set(2.5, vp.controls.target.y, -3.2).sub(vp.controls.target);
      vp.controls.target.add(by);
      vp.camera.position.add(by);
      vp.controls.update();
      vp.requestRender();
    });
    await shot(page, 'editor-1440');
    const before = await editorState(page);
    await page.click('#walk');
    await walking(page);
    let w = (await walker(page))!;
    assert.equal(w.floor, 'ground');
    assert.equal(w.room, 'Living room', 'the walk starts in the room in view');
    assert(Math.hypot(w.x - 2.5, w.y - 3.2) < 0.6, `near the spot looked at (${w.x}, ${w.y})`);
    assert(Math.abs(w.eye - 1.6) < 0.05, `eyes at 1.6 m (${w.eye})`);
    assert(await page.isVisible('.walk-leave'), 'Leave is shown');
    assert(await page.isVisible('.walk-hint'), 'the keys are told');
    assert(!(await page.isVisible('.render-panel')), 'the panel steps aside');
    assert(!(await page.isVisible('.walk-stick')), 'no pad without touch');
    await shot(page, 'walk-living-1440');

    // the walk's own lens (#832): only the angle, the eyes stay where they are
    const eyes = () => page.evaluate(() => { const c = (window as any).studio.render.viewer.core._camera; return [...c.position.toArray().map((n: number) => +n.toFixed(2)), Math.round(c.fov)]; });
    await frames(page, 10);
    const seen = await eyes();
    assert.equal(seen[3], 72);
    await page.locator('.walk-bar #lens').evaluate((el: HTMLInputElement) => { el.value = '95'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await frames(page, 10);
    assert.deepEqual(await eyes(), [...seen.slice(0, 3), 95], 'a wider lens from the same spot');
    await shot(page, 'walk-wide-1440');
    await page.click('.walk-bar #lens-normal');
    await frames(page);
    assert.deepEqual(await eyes(), seen);

    // the keys walk, W and the up arrow alike
    await stand(page, 5.2, 6.0, 90);
    await hold(page, 'ArrowUp', 'x > 5.6');
    await shot(page, 'walk-to-door-1440');
    // through the bathroom door (closed: its leaf is not in the way), and back
    await hold(page, 'KeyW', 'x > 7.3');
    w = (await walker(page))!;
    assert.equal(w.room, 'Bathroom', 'through the door into the bathroom');
    await shot(page, 'walk-bathroom-1440');
    await hold(page, 'KeyS', 'x < 6.0');
    assert.equal((await walker(page))!.room, 'Hall');
    // a wall stops
    await stand(page, 1.0, 3.0, 270);
    await holdUntilStopped(page, 'KeyW');
    w = (await walker(page))!;
    assert(w.x > 0.2 && w.room === 'Living room', `the wall stops (${w.x})`);
    // the coffee table stops (2.4, 2.05, 0.65 deep)
    await stand(page, 2.4, 3.4, 180);
    await holdUntilStopped(page, 'KeyW');
    w = (await walker(page))!;
    assert(w.y > 2.4, `the coffee table stops (${w.y})`);

    // up the stair and off it onto the landing, and down again
    await stand(page, 4.1, 4.2, 0);
    await hold(page, 'KeyW', "floor === 'upper' && y > 7.3");
    await frames(page, 30);
    assert.equal((await walker(page))!.floor, 'upper', 'up the stair');
    await stand(page, 4.1, 7.45, 90);        // a fixed spot: after a slow frame one may stand past the landing
    await hold(page, 'KeyW', 'x > 5.2');
    w = (await walker(page))!;
    assert.equal(w.floor, 'upper', 'still up there');
    assert.equal(w.room, 'Landing');
    assert(Math.abs(w.eye - 1.6) < 0.1, `eyes at 1.6 m upstairs (${w.eye})`);
    assert(await page.evaluate(() => { const c = (window as any).studio.render.viewer.core; return c._camera.position.y > 4; }), 'the camera went up');
    await shot(page, 'walk-upstairs-1440');
    // the drop into the stairwell stops one
    await stand(page, 5.4, 6.0, 270);
    await holdUntilStopped(page, 'KeyW');
    assert.equal((await walker(page))!.floor, 'upper');
    assert((await walker(page))!.x > 4.5, 'not into the stairwell');
    await stand(page, 5.2, 7.45, 270);
    await hold(page, 'KeyW', 'x < 4.2');
    await stand(page, 4.1, 7.45, 180);
    await hold(page, 'KeyW', "floor === 'ground' && y < 4.6");
    assert.equal((await walker(page))!.room, 'Living room', 'down the stair');
    // Escape: back to the editor, as it was
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !(window as any).studio.render.active);
    assert.deepEqual(await editorState(page), before, 'the editor is as before the walk');
    await shot(page, 'back-in-editor-1440');

    // from Render's own button: Escape and Leave go back to Render, with its camera as it was
    await page.click('#render-button');
    await shown(page);
    await page.click('.render-floors [data-floor=ground]');
    await page.waitForFunction(() => { const c = (window as any).studio.render.viewer.core; return c._focus && ['x', 'y', 'z', 'dist'].every((k) => c._focus[k] === c._focusTo[k]); });
    await frames(page);
    const looked = await renderCamera(page);
    await shot(page, 'render-1440');
    await page.click('.render-walk');
    await walking(page);
    assert.equal((await walker(page))!.floor, 'ground');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !(window as any).studio.render.walking.active);
    assert(await page.isVisible('.render-panel'), 'still in Render, with its panel');
    await frames(page);
    assert.deepEqual(await renderCamera(page), looked, 'Render looks as before');
    await page.click('.render-walk');
    await walking(page);
    await stand(page, 4.1, 4.2, 0);
    await hold(page, 'KeyW', "floor === 'upper'");                     // leave from another floor than one came from
    await page.click('.walk-leave');
    await page.waitForFunction(() => !(window as any).studio.render.walking.active);
    await frames(page);
    assert.deepEqual(await renderCamera(page), looked, 'and after Leave from upstairs');
    await shot(page, 'render-after-leave-1440');

    // an edit while walking: the view is built again and the walk goes on where one stood
    await page.click('.render-walk');
    await walking(page);
    await stand(page, 2.4, 3.4, 90);
    await page.evaluate(() => { const { ed } = (window as any).studio; ed.edit((d: any) => d.set(['house'], ed.raw.house + ' again')); });
    await page.waitForFunction(() => { const r = (window as any).studio.render; return r.mounts === 2 && r.shown === r.draftId() && r.walking.active; }, null, { timeout: 90_000 });
    await walking(page);
    w = (await walker(page))!;
    assert(Math.hypot(w.x - 2.4, w.y - 3.4) < 0.2 && w.floor === 'ground', `on the same spot (${w.x}, ${w.y})`);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !(window as any).studio.render.active);
    // the command box finds it
    await page.keyboard.press('ControlOrMeta+k');
    await page.keyboard.type('eye height');
    await page.keyboard.press('Enter');
    await walking(page);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !(window as any).studio.render.active);
    // the same button in the plan
    await page.click('#views [data-view=plan]');
    await page.click('#walk');
    await walking(page);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !(window as any).studio.render.active);
    assert.equal(await page.evaluate(() => (window as any).studio.vp.mode), 'plan', 'back in the plan');
    console.log('small villa 1440: ok');
    await context.close();
  }

  // ---------------------------------------------------------------- the small villa, 390 with touch
  {
    const { context, page } = await open(390, 844, 'small-villa');
    await openShow(page);
    await page.locator('#walk').scrollIntoViewIfNeeded();
    await shot(page, 'editor-display-390');
    await page.tap('#walk');
    await walking(page);
    assert(await page.isVisible('.walk-stick'), 'the pad is shown on touch');
    assert(await page.isVisible('.walk-leave'), 'Leave is shown on touch');
    await stand(page, 2.4, 3.4, 90);
    await shot(page, 'walk-390');
    const boxes = await page.evaluate(() => ['.walk-bar', '.walk-stick', '.walk-use', '.walk-leave'].map((s) => { const r = document.querySelector(s)!.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; }));
    for (const [l, t, r, b] of boxes) assert(l! >= 0 && t! >= 0 && r! <= 390 && b! <= 844, `inside the screen (${[l, t, r, b]})`);
    const cdp = await context.newCDPSession(page);
    const touch = (type: string, points: { x: number; y: number }[]) => cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: points });
    const pad = (await page.locator('.walk-stick').boundingBox())!, cx = pad.x + pad.width / 2, cy = pad.y + pad.height / 2;
    const from = (await walker(page))!;
    await touch('touchStart', [{ x: cx, y: cy }]);
    await touch('touchMove', [{ x: cx, y: cy - 50 }]);                  // forward: east
    await page.waitForFunction((x) => (window as any).studio.render.viewer.core._game.pos.x > x + 0.5, from.x);
    await touch('touchEnd', []);
    await page.waitForFunction(() => !(window as any).studio.render.viewer.core._game.stick);
    const at = (await walker(page))!;
    await touch('touchStart', [{ x: 260, y: 350 }]);
    await touch('touchMove', [{ x: 160, y: 350 }]);
    await touch('touchEnd', []);
    await frames(page);
    assert(Math.abs((await walker(page))!.face - at.face) > 0.2, 'a drag looks around');
    await shot(page, 'walk-turned-390');
    await page.tap('.walk-leave');
    await page.waitForFunction(() => !(window as any).studio.render.active);
    // and from Render on the phone
    await page.tap('#render-button');
    await shown(page);
    assert(await page.isVisible('.render-walk'), 'Walk is in Render on the phone');
    await shot(page, 'render-390');
    await page.tap('.render-walk');
    await walking(page);
    await shot(page, 'walk-from-render-390');
    await page.tap('.walk-leave');
    await page.waitForFunction(() => { const r = (window as any).studio.render; return r.active && !r.walking.active; });
    console.log('small villa 390 touch: ok');
    await context.close();
  }

  // ---------------------------------------------------------------- a cottage at an angle
  {
    const { context, page } = await open(1440, 900, 'angle');
    await page.click('#render-button');
    await shown(page);
    await page.click('.render-floors [data-floor=cottage]');
    await page.click('.render-walk');
    await walking(page);
    let w = (await walker(page))!;
    assert.equal(w.floor, 'cottage', 'in the detached building');
    // inside its walls, whichever room
    const own = (x: number, y: number) => { const a = (-frame.rot * Math.PI) / 180, dx = x - frame.at[0], dy = y - frame.at[1]; return [dx * Math.cos(a) - dy * Math.sin(a), dx * Math.sin(a) + dy * Math.cos(a)]; };
    const inside = (x: number, y: number) => { const [u, v] = own(x, y); return u! > 12 && u! < 19 && v! > 1 && v! < 5; };
    assert(inside(w.x, w.y), `inside the turned cottage (${own(w.x, w.y)})`);
    // walking towards its south wall stops at it
    const [sx, sy] = toSite(frame, [17.5, 3]);
    await stand(page, sx!, sy!, (180 - frame.rot + 360) % 360);
    await holdUntilStopped(page, 'KeyW');
    w = (await walker(page))!;
    assert(inside(w.x, w.y) && own(w.x, w.y)[1]! < 1.8 && w.floor === 'cottage', `stopped at the cottage's south wall (${own(w.x, w.y)})`);
    await shot(page, 'walk-cottage-1440');
    // out by the front door (own x 13.05) into the garden, and in again
    const [dx, dy] = toSite(frame, [13.05, 1.7]);
    await stand(page, dx!, dy!, (180 - frame.rot + 360) % 360);
    await hold(page, 'KeyW', "floor === 'ground'");
    await hold(page, 'KeyS', "floor === 'cottage'");
    // and not in through its wall from outside
    const [ox, oy] = toSite(frame, [17.5, -1.5]);
    await page.evaluate(() => (window as any).studio.render.viewer.core._game.floor = 'ground');
    await stand(page, ox!, oy!, (360 - frame.rot) % 360);
    await holdUntilStopped(page, 'KeyW');
    w = (await walker(page))!;
    assert(w.floor === 'ground' && own(w.x, w.y)[1]! < 1, `the wall keeps one out (${w.floor} ${own(w.x, w.y)})`);
    console.log('cottage at an angle: ok');
    await context.close();
  }

  assert.deepEqual(errors, [], 'no page errors');
  console.log(`walk ok (${shots})`);
} finally {
  await browser.close();
  server.stop(true);
}
