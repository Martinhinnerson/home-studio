// #247: the ground profile of the Site view, on the sloped terrain fixture. Draws the line with two clicks,
// drags a contour line's handle (raw file value, rebuilt 3D ground, Site label, one undo), Escape, arrow keys and
// typing, the line from a selection, leaving the Site level, Swedish, dark, and 390 px by touch.
// Run with bun test/browser/ground-profile.ts (installed Chrome or CHROME_PATH). Screenshots: GROUND_PROFILE_SHOTS=<dir>.
import { chromium, serveEditor } from './guard.ts';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';

const shots = process.env.GROUND_PROFILE_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map([['terrain', join(import.meta.dir, '../fixtures/terrain')], ['hillside', join(import.meta.dir, '../../examples/hillside-house')]]));
try {
  const b = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] });
  try {
    const errors: string[] = [];
    const open = async (example: string, o: { width: number; height: number; touch?: boolean; sv?: boolean; dark?: boolean }) => {
      const c = await b.newContext({ viewport: { width: o.width, height: o.height }, reducedMotion: 'reduce', hasTouch: !!o.touch, isMobile: !!o.touch, colorScheme: o.dark ? 'dark' : 'light' });
      if (o.sv) await c.addInitScript(() => localStorage.setItem('home-studio:language', 'sv'));
      const p = await c.newPage();
      p.setDefaultTimeout(8000);
      p.on('pageerror', (e) => errors.push(e.message));
      await p.goto(server.url + `?example=${example}&view=plan`);
      await p.waitForFunction(() => (window as any).studio?.ed.ready);
      await p.evaluate(() => document.querySelector<HTMLButtonElement>('#floors [data-site]')!.click());
      await p.waitForFunction(() => (window as any).studio.vp.site);
      await p.click('#frame').catch(() => {});
      await p.evaluate(() => document.querySelector<HTMLButtonElement>('#tools [data-tool=terrain]')!.click());
      await p.waitForFunction(() => document.querySelector('#terrain-mode'));
      return p;
    };
    type Page = Awaited<ReturnType<typeof open>>;
    const shot = async (p: Page, name: string) => { if (shots) await p.screenshot({ path: join(shots, name + '.png') }); };
    const at = (p: Page, x: number, y: number) => p.evaluate(([x, y]) => {
      const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), s = vp.toScreen([x, y, vp.floorZ()]);
      return [r.left + s[0], r.top + s[1]] as [number, number];
    }, [x, y]);
    const draw = async (p: Page, a: [number, number], z: [number, number]) => {
      const [x0, y0] = await at(p, ...a);
      await p.mouse.click(x0, y0);
      const [x1, y1] = await at(p, ...z);
      await p.mouse.click(x1, y1);
      await p.waitForSelector('#ground-profile .gp-handle');
    };
    const text = (p: Page) => p.evaluate(() => (window as any).studio.ed.doc.toString() as string);
    const line = (p: Page, name: string) => p.evaluate((name) => (window as any).studio.ed.raw.site.terrain.lines.find((l: any) => l.name === name).h as number, name);
    const uid = (p: Page, name: string) => p.evaluate((name) => {
      const t = (window as any).studio.ed.house.site.terrain;
      return [...t.points, ...t.lines].find((c: any) => c.name === name).uid as string;
    }, name);
    const valueOf = (p: Page, id: string) => p.locator(`#ground-profile [data-handle="${id}"]`).first().getAttribute('aria-valuenow').then(Number);
    const centre = async (p: Page, id: string) => {
      const r = (await p.locator(`#ground-profile [data-handle="${id}"] .dot`).first().boundingBox())!;
      return [r.x + r.width / 2, r.y + r.height / 2] as [number, number];
    };
    /** The 3D ground's height at the vertex nearest (x, y) (house coordinates), once it is built. */
    const groundAt = async (p: Page, x: number, y: number) => {
      await p.waitForFunction(() => (window as any).studio.ed.ready);
      return p.evaluate(([x, y]) => {
        const { vp } = (window as any).studio;
        let best = Infinity, z = 0;
        vp.scene.updateMatrixWorld(true);
        vp.scene.traverse((o: any) => {
          if (o.userData?.role !== 'ground' || !o.geometry) return;
          const pos = o.geometry.attributes.position, v = new (o.position.constructor)();
          for (let k = 0; k < pos.count; k++) {
            v.fromBufferAttribute(pos, k).applyMatrix4(o.matrixWorld);
            const d = Math.hypot(v.x - x, -v.z - y);
            if (d < best - 1e-6 || (Math.abs(d - best) < 1e-6 && v.y > z)) { best = d; z = v.y; }
          }
        });
        return z;
      }, [x, y]);
    };

    // ---- 1440 px: draw, drag, undo, Escape, keys, typing, selection ----
    let p = await open('terrain', { width: 1440, height: 900 });
    const start = await text(p);
    await p.click('#terrain-mode [data-mode=profile]');
    assert.ok(!(await p.locator('#terrain-h').isVisible()), 'no height field for the profile');
    const [sx, sy] = await at(p, 3, -7);
    await p.mouse.click(sx, sy);
    assert.match(await p.locator('#drawing-guide [role=status]').textContent() ?? '', /Click where the profile ends/);
    await p.keyboard.press('Escape');
    assert.equal(await p.locator('#ground-profile').count(), 0, 'Escape drops the first point');
    await draw(p, [3, -7], [3, 12]);
    assert.equal(await text(p), start, 'the line writes nothing');
    assert.ok((await p.locator('#ground-profile [data-crossing]').count()) >= 2, 'the house and the path are shown');
    assert.match(await p.locator('#ground-profile svg').textContent() ?? '', /House floor 0\.00 m|House floor \+?0/);
    const bank = await uid(p, 'Bank top');
    assert.equal(await valueOf(p, bank), 0.6);
    await shot(p, 'desktop-light');

    // hovering the chart puts a marker on the plan where the line is
    const box = (await p.locator('#ground-profile svg').boundingBox())!;
    await p.mouse.move(box.x + box.width / 2, box.y + 20);
    const mark = (await p.locator('#ground-profile').getAttribute('data-at'))!.split(',').map(Number);
    assert.equal(mark[0], 3);
    assert.ok(mark[1]! > -2 && mark[1]! < 5, `marker ${mark}`);

    // drag the contour line's handle up: live in the chart, one edit on release
    const ground0 = await groundAt(p, 3, 8);
    let [hx, hy] = await centre(p, bank);
    await p.mouse.move(hx, hy); await p.mouse.down();
    await p.mouse.move(hx, hy - 30, { steps: 5 });
    const during = await valueOf(p, bank);
    assert.ok(during > 0.7, `preview in the chart: ${during}`);
    assert.equal(await text(p), start, 'nothing is written while dragging');
    await shot(p, 'desktop-drag');
    await p.mouse.up();
    await p.waitForFunction(() => (window as any).studio.ed.history.canUndo);
    const set = await line(p, 'Bank top');
    assert.equal(set, during, 'the file has what the chart showed');
    assert.ok((await groundAt(p, 3, 8)) - ground0 > (set - 0.6) * 0.7, 'the 3D ground followed');
    assert.match(await p.locator(`[data-terrain-label="${bank}"]`).textContent() ?? '', new RegExp(`\\+${String(set).replace('.', '\\.')}`), 'the Site label');
    await p.evaluate(() => (window as any).studio.ed.undo());
    assert.equal(await text(p), start, 'one undo step');
    await p.waitForFunction((id) => document.querySelector(`#ground-profile [data-handle="${id}"]`)?.getAttribute('aria-valuenow') === '0.6', bank);
    assert.equal(await p.evaluate(() => (window as any).studio.ed.history.canUndo), false);

    // Escape cancels a drag
    [hx, hy] = await centre(p, bank);
    await p.mouse.move(hx, hy); await p.mouse.down();
    await p.mouse.move(hx, hy + 25, { steps: 3 });
    assert.ok((await valueOf(p, bank)) < 0.6);
    await p.keyboard.press('Escape');
    assert.equal(await valueOf(p, bank), 0.6);
    await p.mouse.up();
    assert.equal(await text(p), start);

    // arrow keys on a focused handle: one step each release; Escape while held cancels
    const handle = p.locator(`#ground-profile [data-handle="${bank}"]`).first();
    await handle.focus();
    await p.keyboard.press('ArrowUp');
    await p.waitForFunction(() => (window as any).studio.ed.history.canUndo);
    assert.equal(await line(p, 'Bank top'), 0.65);
    assert.equal(await p.evaluate(() => document.activeElement?.getAttribute('data-handle')), bank, 'the handle keeps the focus');
    await p.evaluate(() => (window as any).studio.ed.undo());
    assert.equal(await text(p), start);
    await handle.focus();
    await p.keyboard.down('ArrowDown');
    await p.keyboard.press('Escape');
    await p.keyboard.up('ArrowDown');
    assert.equal(await text(p), start);
    assert.equal(await valueOf(p, bank), 0.6);

    // typing a height
    await handle.focus();
    const field = p.locator('#ground-profile-height');
    await field.fill('90 cm'); await field.press('Enter');
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.terrain.lines[0].h === 0.9);
    assert.equal(await valueOf(p, bank), 0.9);
    await p.evaluate(() => (window as any).studio.ed.undo());
    assert.equal(await text(p), start);
    await p.waitForFunction(() => document.querySelector<HTMLInputElement>('#ground-profile-height')?.value === '0.6');

    // 3D keeps the panel, and a change there shows
    await p.click('#views [data-view=floor]');
    await p.waitForFunction(() => (window as any).studio.vp.mode === 'floor');
    assert.ok(await p.locator('#ground-profile').isVisible());
    await groundAt(p, 3, 8);
    await shot(p, 'desktop-3d');
    await p.click('#views [data-view=plan]');

    // the line from a selected path
    await p.click('#ground-profile .gp-close');
    assert.equal(await p.locator('#ground-profile').count(), 0);
    await p.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'site.terrain.lines[1]' })); });
    await p.click('#terrain-profile-line');
    await p.waitForSelector('#ground-profile .gp-handle');
    assert.ok((await p.locator(`#ground-profile [data-handle="${await uid(p, 'Patio pad')}"]`).count()) >= 2, 'the pad\'s corners along its own edge');
    assert.equal(await text(p), start);

    // leaving the Site level closes it
    await p.evaluate(() => document.querySelectorAll<HTMLButtonElement>('#floors button:not([data-site])')[0]!.click());
    await p.waitForFunction(() => !document.querySelector('#ground-profile'));
    await p.context().close();

    // ---- hillside example: retaining walls, both themes ----
    for (const dark of [false, true]) {
      p = await open('hillside', { width: 1440, height: 900, dark });
      await p.click('#terrain-mode [data-mode=profile]');
      await draw(p, [-8, -9], [4, 18]);
      await shot(p, `hillside-${dark ? 'dark' : 'light'}`);
      await p.context().close();
    }

    // ---- Swedish ----
    p = await open('terrain', { width: 1440, height: 900, sv: true });
    await p.click('#terrain-mode [data-mode=profile]');
    await draw(p, [3, -7], [3, 12]);
    const panel = await p.locator('#ground-profile').innerText();
    assert.match(panel, /Markprofil/);
    assert.match(await p.locator('#ground-profile svg').textContent() ?? '', /Avstånd, m.*Höjd, m.*Hus, golv/);
    await shot(p, 'swedish');
    await p.context().close();

    // ---- 390 px, by touch ----
    for (const dark of [false, true]) {
      p = await open('terrain', { width: 390, height: 780, touch: true, dark });
      await p.selectOption('#terrain-kind', 'profile');
      for (const [x, y] of [[3, -7], [3, 12]] as const) { const [cx, cy] = await at(p, x, y); await p.touchscreen.tap(cx, cy); }
      await p.waitForSelector('#ground-profile .gp-handle');
      const r = (await p.locator('#ground-profile').boundingBox())!, view = (await p.locator('#viewport').boundingBox())!;
      assert.ok(r.x >= 0 && r.x + r.width <= 390, 'inside the screen');
      assert.ok(r.height <= view.height * 0.6 && r.y - view.y >= view.height * 0.3, `a low sheet, the plan shows: ${JSON.stringify([r, view])}`);
      // the plan glides up from under the panel: read where the line is once it stands still
      let [, y0] = await at(p, 3, -7), [, y1] = await at(p, 3, 12);
      for (let i = 0, still = 0; i < 100 && still < 3; i++) {
        await p.waitForTimeout(100);
        const [, a] = await at(p, 3, -7), [, b] = await at(p, 3, 12);
        still = Math.abs(a - y0) + Math.abs(b - y1) < 0.5 ? still + 1 : 0;
        [y0, y1] = [a, b];
      }
      assert.ok((y0 + y1) / 2 < r.y && y1 > view.y, `the line shows above the panel: ${[y0, y1, r.y]}`);
      await shot(p, `phone-${dark ? 'dark' : 'light'}`);
      if (!dark) {
        const bank2 = await uid(p, 'Bank top');
        const [tx, ty] = await centre(p, bank2);
        const cdp = await p.context().newCDPSession(p);
        const touch = (type: string, y: number) => cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: type === 'touchEnd' ? [] : [{ x: tx + 8, y }] });
        await touch('touchStart', ty + 8);
        for (let k = 1; k <= 5; k++) await touch('touchMove', ty + 8 - k * 5);
        await touch('touchEnd', 0);
        await p.waitForFunction(() => (window as any).studio.ed.history.canUndo);
        assert.ok((await line(p, 'Bank top')) > 0.65, 'dragged by finger');
        await shot(p, 'phone-dragged');
      }
      await p.context().close();
    }

    assert.deepEqual(errors, []);
    console.log('ground-profile: ok');
  } finally {
    await b.close();
  }
} finally {
  server.stop();
}
