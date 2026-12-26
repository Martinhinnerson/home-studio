// #153: the terrain on the Site plan: contour lines and labels, the controls' markup, the height readout under the
// cursor, and the relief toggle in the Show menu. Run with bun test/browser/terrain-plan.ts (installed Chrome or CHROME_PATH).
// Screenshots: TERRAIN_PLAN_SHOTS=<dir>.
import { chromium, serveEditor } from './guard.ts';
import { toggleLayers } from './show-open.ts';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';

const shots = process.env.TERRAIN_PLAN_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map([['terrain', join(import.meta.dir, '../fixtures/terrain')]]));
try {
  const b = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] });
  try {
    const p = await b.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    p.setDefaultTimeout(5000);
    const errors: string[] = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(server.url + '?example=terrain&view=plan');
    await p.waitForFunction(() => (window as any).studio?.ed.ready);
    await p.click('#floors [data-site]');
    await p.waitForFunction(() => (window as any).studio.vp.site);
    await p.click('#frame');
    const n = (sel: string) => p.locator('#plan-paper ' + sel).count();
    assert.ok(await n('path[data-contour]') > 8, 'contour lines');
    assert.ok(await n('text[data-contour-label]') >= 2, 'labels on the whole metres');
    assert.equal(await n('circle[data-terrain-point]'), 1, 'the spot height');
    assert.equal(await n('path[data-terrain-line]'), 2, 'the contour line and the pad');
    assert.equal(await n('path[data-terrain-hatch]'), 1, 'the pad is hatched');
    assert.equal(await n('[data-terrain-relief]'), 0, 'relief is off at first');
    if (shots) await p.screenshot({ path: join(shots, 'editor-plan.png') });

    // the names can be read with the whole plot in view, none lies over another, and closer in there is room for more (#608)
    const names = () => p.evaluate(() => [...document.querySelectorAll('#plan-paper text')].filter((t) => (t as SVGElement).style.display !== 'none').map((t) => {
      const r = t.getBoundingClientRect(), px = Number(t.getAttribute('font-size')) / (window as any).studio.vp.metresPerPixel();
      return { text: t.textContent, px, turned: /rotate/.test(t.getAttribute('transform')!), box: [r.left, r.top, r.right, r.bottom] };
    }));
    const wide = await names();
    assert.ok(wide.length >= 2);
    for (const t of wide) assert.ok(t.px > 10.4 && t.px < 18, `${t.text}: ${t.px} px`);
    const flat = wide.filter((t) => !t.turned);
    for (const a of flat) for (const c of flat) if (a !== c) {
      const over = Math.min(a.box[2]!, c.box[2]!) - Math.max(a.box[0]!, c.box[0]!) > 1 && Math.min(a.box[3]!, c.box[3]!) - Math.max(a.box[1]!, c.box[1]!) > 3;
      assert.ok(!over, `${a.text} lies over ${c.text}`);
    }
    const hidden = () => p.evaluate(() => [...document.querySelectorAll<SVGElement>('#plan-paper text')].filter((t) => t.style.display === 'none').length);
    const before = await hidden();
    await p.evaluate(() => { const { vp } = (window as any).studio; vp.zoomBy?.(6); });
    await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    if (before) assert.ok(await hidden() < before, 'room for more names closer in');
    await p.click('#frame');

    // the height readout: the status bar shows the ground's height under the cursor, from the solved grid
    const at = (x: number, y: number) => p.evaluate(([x, y]) => {
      const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), s = vp.toScreen([x, y, vp.floorZ()]);
      return [r.left + s[0], r.top + s[1]];
    }, [x, y]);
    const read = async (x: number, y: number) => {
      const [cx, cy] = await at(x, y);
      await p.mouse.move(cx - 3, cy - 3); await p.mouse.move(cx, cy);
      const t = (await p.locator('#coords').textContent()) ?? '';
      return t.match(/ground ([+−]?)([\d.]+) m/);
    };
    const north = await read(2, 12), south = await read(2, -8);
    assert.ok(north && south, 'a ground height in the status bar');
    const num = (m: RegExpMatchArray) => (m[1] === '−' ? -1 : 1) * Number(m[2]);
    assert.ok(num(north) - num(south) > 1.0, `the plot falls to the south: ${num(north)} vs ${num(south)}`);
    const pad = await read(3, -3);                  // on the flat pad (0 above grade)
    assert.ok(pad && Math.abs(num(pad)) < 0.02, 'the pad is level');

    // the Show menu: the Terrain section, relief on and off, contours off
    await toggleLayers(p);
    assert.ok(await p.locator('#show-terrain').isVisible());
    await p.check('#terrain-relief');
    assert.ok(await n('[data-terrain-relief]') === 1, 'relief on');
    if (shots) await p.screenshot({ path: join(shots, 'editor-plan-relief.png') });
    await p.uncheck('#terrain-relief');
    assert.equal(await n('[data-terrain-relief]'), 0);
    await p.uncheck('#terrain-contours');
    assert.equal(await n('path[data-contour]'), 0, 'contours off');
    assert.equal(await n('circle[data-terrain-point]'), 1, 'the controls stay');
    assert.deepEqual(errors, []);
    console.log('terrain-plan ok');
  } finally { await b.close(); }
} finally { server.stop(); }
