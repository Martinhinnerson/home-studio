// #246: the sculpting brushes of the Terrain tool, on the terrain fixture. Paints with Raise, Lower, Smooth and
// Flatten in the site plan and in 3D: the ground is drawn while it is painted, one stroke is one undo step, a tap
// is one dab, Escape during a stroke drops it, and the ground at the spot height stays put. Prints how long a live
// frame takes. Run with bun test/browser/sculpt.ts. Screenshots: SCULPT_SHOTS=<dir>.
import { chromium, serveEditor } from './guard.ts';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { groundAt, solveTerrain } from '../../src/geom/terrain.ts';

const shots = process.env.SCULPT_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map([['terrain', join(import.meta.dir, '../fixtures/terrain')]]));
try {
  const b = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
  try {
    const p = await b.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    p.setDefaultTimeout(10000);
    const errors: string[] = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(server.url + '?example=terrain&view=plan');
    await p.waitForFunction(() => (window as any).studio?.ed.ready);
    const shot = async (name: string) => { if (shots) await p.screenshot({ path: join(shots, name + '.png') }); };
    await p.click('#floors [data-site]');
    await p.waitForFunction(() => (window as any).studio.vp.site);
    await p.click('#frame');
    await p.locator('#tools [data-tool=terrain]').click();
    await p.click('#terrain-mode [data-mode=sculpt]');
    assert.ok(await p.locator('#sculpt-brush').isVisible());
    assert.ok(!(await p.locator('#terrain-h').isVisible()), 'the height of new controls is not asked while sculpting');

    // how long the live frames take: the trial house, and in 3D its model
    await p.evaluate(() => {
      const { ed } = (window as any).studio, w = window as any;
      w.ms = { trial: [] as number[], build: [] as number[] };
      const tryOut = ed.tryOut.bind(ed), build = ed.builder.build.bind(ed.builder);
      ed.tryOut = (c: unknown) => { const t = performance.now(), r = tryOut(c); w.ms.trial.push(performance.now() - t); return r; };
      ed.builder.build = async (...a: unknown[]) => { const t = performance.now(), r = await build(...a); w.ms.build.push(performance.now() - t); return r; };
    });
    const timing = async (name: string) => {
      const ms = await p.evaluate(() => { const w = window as any, r = w.ms; w.ms = { trial: [], build: [] }; return r; });
      const say = (a: number[]) => (a.length ? `${a.length} x, median ${Math.round([...a].sort((x, y) => x - y)[a.length >> 1])} ms, worst ${Math.round(Math.max(...a))} ms` : 'none');
      console.log(`  ${name}: trial ${say(ms.trial)}; model ${say(ms.build)}`);
    };

    const text = () => p.evaluate(() => (window as any).studio.ed.doc.toString() as string);
    /** The ground above the garden's level at (x, y): of the file, or of what is drawn (the live stroke). Solved
     *  here from the house the page holds, as the builder does. */
    const siteOf = (drawn: boolean) => p.evaluate((drawn) => { const { ed } = (window as any).studio; return JSON.parse(JSON.stringify((drawn ? ed.drawnHouse : ed.house).site)) as any; }, drawn);
    const ground = async (x: number, y: number, drawn = false) => {
      const site = await siteOf(drawn), g = solveTerrain(site);
      return g ? groundAt(g, x, y) - site.grade : 0;
    };
    const at = async (x: number, y: number) => {
      const mode = await p.evaluate(() => (window as any).studio.vp.mode);
      const site = await siteOf(false), g = mode === 'plan' ? null : solveTerrain(site);
      return p.evaluate(([x, y, z]) => {
        const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect();
        const s = vp.toScreen([x, y, z ?? vp.floorZ()]);
        return [r.left + s[0], r.top + s[1]];
      }, [x, y, g ? groundAt(g, x, y) : null] as const);
    };
    const committed = (sculpted: boolean) => p.waitForFunction((yes) => {
      const { ed } = (window as any).studio;
      return !!ed.house?.site.terrain?.sculpt === yes && !ed.building && !ed.rebuildTimer;
    }, sculpted);
    /** A stroke from a to b; `during` runs with the button still down. */
    const stroke = async (a: [number, number], to: [number, number], during?: () => Promise<void>) => {
      const [ax, ay] = await at(...a), [bx, by] = await at(...to);
      await p.mouse.move(ax, ay); await p.mouse.down();
      await p.mouse.move((ax + bx) / 2, (ay + by) / 2, { steps: 6 });
      await p.mouse.move(bx, by, { steps: 6 });
      await during?.();
      await p.mouse.up();
    };
    const changedFrom = (before: string) => p.waitForFunction((t) => (window as any).studio.ed.doc.toString() !== t, before);
    const undo = async (to: string) => { await p.evaluate(() => (window as any).studio.ed.undo()); assert.equal(await text(), to, 'one undo takes the whole stroke'); };

    for (const view of ['plan', '3d'] as const) {
      if (view === '3d') {
        await p.click('#views [data-view=floor]');
        await p.waitForFunction(() => (window as any).studio.vp.mode === 'floor');
        await p.locator('#tools [data-tool=terrain]').click();
        if (!(await p.locator('#sculpt-brush').isVisible())) await p.click('#terrain-mode [data-mode=sculpt]');
        await p.click('#frame');
        await p.waitForTimeout(400);         // the camera's glide
      }
      const original = await text();
      const base = await ground(-6, 2), knoll = await ground(14, 10);
      const clean = async () => { await p.waitForFunction(() => !(window as any).studio.ed.house.site.terrain.sculpt); };

      // hovering shows the circle and the height under it
      const [hx, hy] = await at(-6, 2);
      await p.mouse.move(hx, hy);
      await p.waitForFunction(() => [...document.querySelectorAll('.tool-tag.dim')].some((e) => /\d (m|cm|mm|ft)|"|^\+?-?\d/.test(e.textContent ?? '')));
      await shot(`${view}-hover`);

      // Raise: drawn while painting, one command on release
      await p.selectOption('#sculpt-brush', 'raise');
      await p.fill('#sculpt-strength', '0.8'); await p.press('#sculpt-strength', 'Enter');
      await p.fill('#sculpt-radius', '3'); await p.press('#sculpt-radius', 'Enter');
      await stroke([-8, 2], [-3, 2], async () => {
        await p.waitForFunction(() => !!(window as any).studio.ed.drawnHouse.site.terrain.sculpt);
        assert.equal(await text(), original, 'the file is untouched while painting');
        assert.ok((await ground(-6, 2, true)) > base + 0.5, 'the live ground is raised');
        await p.waitForTimeout(250);
        await shot(`${view}-painting`);
      });
      await changedFrom(original);
      await committed(true);
      assert.ok((await ground(-6, 2)) > base + 0.7, 'raised');
      assert.ok(Math.abs((await ground(14, 10)) - knoll) < 1e-5, 'the spot height stays');
      await timing(`${view}: raise`);
      await shot(`${view}-raised`);
      const raised = await text();

      // Smooth, Flatten and Lower: each one step
      const steps = [original, raised];
      for (const brush of ['smooth', 'flatten', 'lower']) {
        await p.selectOption('#sculpt-brush', brush);
        await stroke(brush === 'flatten' ? [-8, 2] : [-6, 3], brush === 'flatten' ? [-3, 2] : [-4, 1]);
        await changedFrom(steps.at(-1)!);
        await committed(true);
        steps.push(await text());
      }
      await timing(`${view}: smooth, flatten, lower`);
      await shot(`${view}-brushes`);
      for (let k = steps.length - 2; k >= 0; k--) await undo(steps[k]);
      await clean();

      // a tap is one dab
      await p.selectOption('#sculpt-brush', 'raise');
      const [tx, ty] = await at(-6, 2);
      await p.mouse.click(tx, ty);
      await changedFrom(original);
      await undo(original);
      await clean();

      // Escape during a stroke drops it, and the drawing goes back
      await stroke([-8, 2], [-3, 2], async () => {
        await p.waitForFunction(() => !!(window as any).studio.ed.drawnHouse.site.terrain.sculpt);
        await p.keyboard.press('Escape');
        await p.waitForFunction(() => !(window as any).studio.ed.drawnHouse.site.terrain.sculpt);
      });
      await p.waitForFunction(() => { const { ed } = (window as any).studio; return !ed.building && !ed.rebuildTimer; });
      assert.equal(await text(), original, 'Escape drops the stroke');
      assert.ok(Math.abs((await ground(-6, 2, true)) - base) < 1e-5);
    }

    // at 390 px: the plan with the brush bar
    await p.setViewportSize({ width: 390, height: 780 });
    await p.click('#views [data-view=plan]');
    await p.waitForFunction(() => (window as any).studio.vp.mode === 'plan');
    await p.locator('#tools [data-tool=terrain]').click().catch(() => {});
    if (await p.locator('#terrain-kind').isVisible()) await p.selectOption('#terrain-kind', 'sculpt');
    assert.ok(await p.locator('#sculpt-brush').isVisible(), 'the brush choice on a narrow screen');
    await p.click('#frame');
    await p.waitForTimeout(300);
    const original = await text();
    // the bar leaves room to paint: a stroke near the top of the plot, above it
    const bar = (await p.locator('#context-bar').boundingBox())!, [, sy] = await at(-6, 9);
    assert.ok(sy < bar.y - 10, `the plot's north is clear of the brush bar (${Math.round(sy)} < ${Math.round(bar.y)})`);
    await stroke([-6, 9], [-2, 10], async () => { await p.waitForTimeout(150); await shot('narrow-390-painting'); });
    await changedFrom(original);
    await committed(true);
    await shot('narrow-390');

    assert.deepEqual(errors, []);
    console.log('sculpt: ok');
  } finally {
    await b.close();
  }
} finally {
  server.stop();
}
