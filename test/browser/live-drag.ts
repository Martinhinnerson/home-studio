// What is dragged moves with the pointer (#487): in 3D and in the plan the thing itself is drawn where it would land,
// the file changes only on release (one undo step), and Escape puts everything back.
// Run with bun run test:live-drag (installed Chrome or CHROME_PATH). SHOTS=<folder> saves screenshots.
import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';

const HOUSE = `house: Live # kept
site:
  roofs:
    - {id: main-roof, floor: main, type: gable, pitch: 35, overhang: 0.4, chimney: {at: [3, 3]}, dormers: [{at: 5, side: s}]}
floors:
  - id: main
    name: Main
    z: 0
    walls:
      - {from: [0, 0], to: [10, 0], outer: true, thickness: 0.3, openings: [{type: window, offset: 2, width: 1.2}]}
      - {from: [10, 0], to: [10, 7], outer: true}
      - {from: [10, 7], to: [0, 7], outer: true, openings: [{type: window, offset: 0.8, width: 1}]}
      - {from: [0, 7], to: [0, 0], outer: true}
      - {from: [6, 0], to: [6, 7]}
    rooms:
      - {key: a, name: A, rects: [[0, 0, 6, 7]], floor: wood_floor}
      - {key: b, name: B, rects: [[6, 0, 10, 7]], floor: wood_floor}
`;
const folder = await mkdtemp(join(tmpdir(), 'live-'));
await Bun.write(join(folder, 'house.yaml'), HOUSE);
const server = serveEditor(() => new Map([['live', folder]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(async (error) => { server.stop(true); await rm(folder, { recursive: true }); throw error; });

try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 800 }, locale: 'en' });
    const page = await context.newPage(), errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    const shot = async (name: string) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `${name}-${width}.png`) }); };
    const ready = () => page.waitForFunction(() => (window as any).studio?.ed.ready && !(window as any).studio.ed.building);
    const open = async (view: string, floor: string) => { await page.goto(server.url + `?example=live&view=${view}&floor=${floor}`); await ready(); };
    const yaml = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
    const undos = () => page.evaluate(() => (window as any).studio.ed.history.undoStack.length as number);
    const select = (src: string) => page.evaluate((src) => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src })); }, src);
    /** The box of everything drawn in 3D for a src (its start), rounded: x0, y0, z0, x1, y1, z1 in house coordinates. */
    const box = (src: string) => page.evaluate((src) => {
      const { vp } = (window as any).studio;
      let b: number[] | null = null;
      for (const o of vp.objectsWhere((x: any) => String(x.src ?? '').startsWith(src))) o.traverse((m: any) => {
        if (!m.isMesh) return;
        m.updateWorldMatrix(true, false);
        m.geometry.computeBoundingBox();
        const inv = vp.root.matrixWorld.clone().invert(), q = m.geometry.boundingBox.clone().applyMatrix4(m.matrixWorld).applyMatrix4(inv);
        const v = [q.min.x, q.min.y, q.min.z, q.max.x, q.max.y, q.max.z];
        b = b ? b.map((x, i) => (i < 3 ? Math.min(x, v[i]!) : Math.max(x, v[i]!))) : v;
      });
      return b && (b as number[]).map((x) => Math.round(x * 100) / 100);
    }, src);
    const screen = (p: number[]) => page.evaluate((p) => {
      const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [x, y] = vp.toScreen(p);
      return [x + r.left, y + r.top] as [number, number];
    }, p);
    const text = await (async () => { await open('floor', 'roof'); return yaml(); })();
    const settled = (what: string, f: () => Promise<boolean>) => page.waitForFunction(() => true).then(async () => {
      for (let i = 0; i < 60; i++) { if (await f()) return; await page.waitForTimeout(50); }
      assert.fail(what);
    });

    // --- the roof in 3D: its ridge follows the pointer, and with it the chimney's foot
    await page.evaluate(() => (window as any).studio.ed.vp.controls.update?.());
    await select('site.roofs[0]');
    if (width === 1280) {
      await page.locator('#floors button', { hasText: 'Roof' }).click();
      await page.click('#tools [data-tool=roof]');
      await select('site.roofs[0]');
      await page.waitForTimeout(600);
      const roof = await box('site.roofs[0]');
      assert.ok(roof, 'the roof is drawn');
      const ridge = 7 / 2 * Math.tan(35 * Math.PI / 180);
      const eave = await page.evaluate(() => { const f = (window as any).studio.ed.house.floors[0]; return f.z + f.height as number; });
      const grip = await page.evaluate(() => { const { ed } = (window as any).studio; return ed.house.site.roofs[0].pitch as number; });
      assert.equal(grip, 35);
      const [px, py] = await screen([5, 3.5, eave + ridge]);
      const u = await undos();
      await page.mouse.move(px, py);
      await page.mouse.down();
      await page.mouse.move(px, py - 40, { steps: 4 });
      await settled('the ridge rises while the button is down', async () => { const b = await box('site.roofs[0]'); return !!b && b[5]! > roof[5]! + 0.3; });
      await shot('roof-dragging');
      assert.equal(await yaml(), text, 'nothing is written while dragging');
      assert.equal(await undos(), u);
      // Escape puts the roof back
      await page.keyboard.press('Escape');
      await page.mouse.up();
      await ready();
      assert.deepEqual(await box('site.roofs[0]'), roof);
      assert.equal(await yaml(), text);
      // released: the same, as one undo step
      await page.click('#tools [data-tool=roof]');
      await select('site.roofs[0]');
      await page.mouse.move(px, py);
      await page.mouse.down();
      await page.mouse.move(px, py - 40, { steps: 4 });
      // the last step of the drag, built: under load an earlier step can already be past the first 0.3 m
      const last = () => page.evaluate(() => { const { ed } = (window as any).studio; return ed.drawnHouse.site.roofs[0].pitch === 45 && !ed.liveNext && !ed.building; });
      await settled('it follows again', async () => (await last()) && (await box('site.roofs[0]'))![5]! > roof[5]! + 0.3);
      const live = await box('site.roofs[0]');
      await page.mouse.up();
      await ready();
      assert.equal(await undos(), u + 1);
      assert.match(await yaml(), /pitch: 45/);
      assert.deepEqual(await box('site.roofs[0]'), live, 'the release changes nothing on the screen');
      await page.click('#undo');
      await ready();
      // the chimney
      const chimney = await screen([3, 3, eave + ridge + 0.7]);
      const c0 = await page.evaluate(() => JSON.stringify((window as any).studio.ed.raw.site.roofs[0].chimney));
      await select('site.roofs[0]');
      await page.mouse.move(...chimney);
      await page.mouse.down();
      await page.mouse.move(chimney[0] + 90, chimney[1], { steps: 5 });
      await page.waitForTimeout(400);
      await shot('chimney-dragging');
      assert.equal(await page.evaluate(() => JSON.stringify((window as any).studio.ed.raw.site.roofs[0].chimney)), c0);
      await page.mouse.up();
      await ready();
      assert.notEqual(await page.evaluate(() => JSON.stringify((window as any).studio.ed.raw.site.roofs[0].chimney)), c0, 'the chimney was moved');
      await page.click('#undo');
      await ready();
      assert.equal(await yaml(), text);
      await page.click('#tools [data-tool=select]');
    }

    // --- a window in 3D slides with the pointer, hole and all
    if (width === 1280) {
      await open('floor', 'main');
      await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.openingSel('main.walls[2]', 0)); });
      const sum = () => page.evaluate(() => {
        let n = 0;
        for (const o of (window as any).studio.ed.vp.objectsWhere(() => true)) o.traverse((m: any) => {
          const p = m.isMesh && m.geometry.attributes.position;
          if (p) for (let i = 0; i < p.count; i += 7) n += Math.abs(p.getX(i) + m.position.x) * 1.7;
        });
        return Math.round(n * 100);
      });
      const at = await sum(), from = await screen([8.7, 7, 1]), to = await screen([7.7, 7, 1]);
      await page.mouse.move(...from);
      await page.mouse.down();
      await page.mouse.move(...to, { steps: 6 });
      await shot('window-3d-try');
      await settled('the window slides in 3D', async () => (await sum()) !== at);
      await shot('window-3d');
      assert.equal(await yaml(), text);
      await page.keyboard.press('Escape');
      await page.mouse.up();
      await ready();
      assert.equal(await sum(), at, 'Escape puts the window back');
    }

    // --- the plan: a wall and the rooms beside it are drawn where they would land
    await open('plan', 'main');
    await select('main.walls[4]');
    const paper = () => page.evaluate(() => document.querySelector('#plan-paper')!.innerHTML);
    const labels = () => page.locator('#viewport').innerText();
    const before = await paper(), a = await screen([6, 4.6, 0]), b = await screen([7, 4.6, 0]), u = await undos();
    // inside the walls (#712): A is 5.79 x 6.7 = 38.79 m² between 0.3 outer and the 0.12 middle wall, 6.79 x 6.7 = 45.49 1 m on
    assert.match(await labels(), /38\.79/);
    await page.mouse.move(...a);
    await page.mouse.down();
    await page.mouse.move(...b, { steps: 5 });
    await settled('the plan shows the moved wall', async () => (await paper()) !== before && /45\.49/.test(await labels()));
    assert.doesNotMatch(await labels(), /5\.79/, 'the measurements follow too');
    await shot('plan-wall');
    assert.equal(await yaml(), text);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await settled('Escape puts the plan back', async () => (await paper()) === before && /38\.79/.test(await labels()));
    await select('main.walls[4]');
    await page.mouse.move(...a);
    await page.mouse.down();
    await page.mouse.move(...b, { steps: 5 });
    await page.mouse.up();
    await ready();
    assert.equal(await undos(), u + 1);
    assert.match(await labels(), /45\.49/);
    await page.click('#undo');
    await ready();
    assert.equal(await yaml(), text);
    if (width === 1280) {      // on a phone the floor chip lies over it
      // the window in the plan
      const w0 = await screen([2.6, 0, 0]), w1 = await screen([4, 0, 0]), still = await paper();
      await page.mouse.click(...w0);
      await page.mouse.move(...w0);
      await page.mouse.down();
      await page.mouse.move(...w1, { steps: 5 });
      await settled('the window slides in the plan', async () => (await paper()) !== still);
      await shot('plan-window');
      assert.equal(await yaml(), text);
      await page.mouse.up();
      await ready();
      assert.notEqual(await yaml(), text);
    }
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('Live dragging passed at 1280px and 390px');
} finally {
  await browser.close();
  server.stop(true);
  await rm(folder, { recursive: true });
}
