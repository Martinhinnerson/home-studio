// #154: the Terrain tool of the Site level and the Ground section of the House tab, on the terrain fixture.
// Places a spot height and types its height, draws a contour line and a pad, drags a pad's vertex, Alt-removes
// and Alt-adds a vertex, changes a height in the inspector, sets the corners with the slope helper, deletes a
// control, checks that every undo reverts exactly one step, and that the 3D ground follows the new slope.
// Run with bun test/browser/terrain-tools.ts (installed Chrome or CHROME_PATH). Screenshots: TERRAIN_TOOLS_SHOTS=<dir>.
import { chromium, serveEditor } from './guard.ts';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { closeSettings, openSection } from './sections.ts';

const shots = process.env.TERRAIN_TOOLS_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map([['terrain', join(import.meta.dir, '../fixtures/terrain')]]));
try {
  const b = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] });
  try {
    const p = await b.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    p.setDefaultTimeout(6000);
    const errors: string[] = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(server.url + '?example=terrain&view=plan');
    await p.waitForFunction(() => (window as any).studio?.ed.ready);
    const shot = async (name: string) => { if (shots) await p.screenshot({ path: join(shots, name + '.png') }); };
    const ready = () => p.waitForFunction(() => (window as any).studio.ed.ready);
    const text = () => p.evaluate(() => (window as any).studio.ed.doc.toString() as string);
    const terrain = () => p.evaluate(() => JSON.parse(JSON.stringify((window as any).studio.ed.raw.site?.terrain ?? null)));
    const at = (x: number, y: number) => p.evaluate(([x, y]) => {
      const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), s = vp.toScreen([x, y, vp.floorZ()]);
      return [r.left + s[0], r.top + s[1]];
    }, [x, y]);
    const tap = async (x: number, y: number, mods: ('Alt' | 'Shift')[] = []) => {
      const [cx, cy] = await at(x, y);
      for (const m of mods) await p.keyboard.down(m);
      await p.mouse.click(cx, cy);
      for (const m of mods) await p.keyboard.up(m);
    };
    // every change: its text after, to check that each undo goes back exactly one step
    const steps: string[] = [await text()];
    const step = async () => { const t = await text(); assert.notEqual(t, steps[steps.length - 1], 'a change was made'); steps.push(t); };

    await p.click('#floors [data-site]');
    await p.waitForFunction(() => (window as any).studio.vp.site);
    await p.click('#frame');
    const tool = p.locator('#tools [data-tool=terrain]');
    assert.ok(await tool.isVisible(), 'the Terrain tool is in the Site rail');
    await tool.click();
    await p.waitForFunction(() => (window as any).studio.tools.terrain && document.querySelector('#terrain-mode'));
    assert.ok(await p.locator('#context-bar #terrain-h').isVisible(), 'the height field is in the floating tool bar');

    // a spot height: click, then type its height and Enter
    const before = (await terrain()).points.length;
    await tap(-8, 2);
    await p.waitForFunction((n) => (window as any).studio.ed.raw.site.terrain.points.length === n + 1, before);
    await step();
    assert.equal(await p.evaluate(() => document.activeElement?.id), 'terrain-h', 'the height field takes the focus');
    await p.keyboard.type('0.9');
    await p.keyboard.press('Enter');
    await p.waitForFunction((n) => (window as any).studio.ed.raw.site.terrain.points[n].h === 0.9, before);
    await step();
    assert.deepEqual((await terrain()).points[before].at, [-8, 2]);
    assert.equal(await p.evaluate(() => (window as any).studio.ed.selection?.path.join('.')), `site.terrain.points.${before}`);
    await ready();
    await shot('point');

    // a contour line at 0.3 m: three clicks and Enter
    await p.click('#terrain-mode [data-mode=line]');
    await p.fill('#terrain-h', '0.3'); await p.press('#terrain-h', 'Enter');
    const lines0 = (await terrain()).lines.length;
    await tap(-10, -8); await tap(-5, -7); await tap(-1, -8);
    assert.match(await p.locator('#drawing-guide').innerText(), /Contour line at \+0\.30 m: 3 points/);
    await shot('contour-drawing');
    await p.keyboard.press('Enter');
    await p.waitForFunction((n) => (window as any).studio.ed.raw.site.terrain.lines.length === n + 1, lines0);
    await step();
    let line = (await terrain()).lines[lines0];
    assert.deepEqual(line.points, [[-10, -8], [-5, -7], [-1, -8]]);
    assert.equal(line.h, 0.3);
    assert.ok(!line.closed && !line.flat);
    await ready();
    await shot('contour');

    // a pad: four corners and a double-click; closed and flat
    await p.click('#terrain-mode [data-mode=pad]');
    await p.fill('#terrain-h', '0.2'); await p.press('#terrain-h', 'Enter');
    await tap(10, -8); await tap(15, -8); await tap(15, -4);
    const [dx, dy] = await at(10, -4);
    await p.mouse.dblclick(dx, dy);
    await p.waitForFunction((n) => (window as any).studio.ed.raw.site.terrain.lines.length === n + 2, lines0);
    await step();
    const pad = (await terrain()).lines[lines0 + 1];
    assert.deepEqual(pad.points, [[10, -8], [15, -8], [15, -4], [10, -4]]);
    assert.ok(pad.closed && pad.flat);
    assert.equal(pad.h, 0.2);
    // its inspector: name, height, closed and flat
    const props = p.locator('#properties');
    await props.locator('.ihead h3', { hasText: 'Pad' }).waitFor();
    assert.ok(await props.locator('[data-terrain-name]').isVisible());
    await ready();
    await shot('pad');

    // drag the pad's NE vertex
    const [fx, fy] = await at(15, -4), [tx, ty] = await at(16, -3);
    await p.mouse.move(fx, fy); await p.mouse.down();
    await p.mouse.move((fx + tx) / 2, (fy + ty) / 2, { steps: 4 }); await p.mouse.move(tx, ty, { steps: 4 });
    await shot('drag');
    await p.mouse.up();
    await p.waitForFunction((n) => { const q = (window as any).studio.ed.raw.site.terrain.lines[n].points[2]; return q[0] === 16 && q[1] === -3; }, lines0 + 1);
    await step();
    // Alt-click the contour line's middle vertex removes it; Alt-click its segment adds one
    await tap(-5, -7, ['Alt']);
    await p.waitForFunction((n) => (window as any).studio.ed.raw.site.terrain.lines[n].points.length === 2, lines0);
    await step();
    await tap(-5, -8, ['Alt']);
    await p.waitForFunction((n) => (window as any).studio.ed.raw.site.terrain.lines[n].points.length === 3, lines0);
    await step();
    line = (await terrain()).lines[lines0];
    assert.deepEqual(line.points[1], [-5, -8]);
    // the line's height in the inspector
    await props.locator('.ihead h3', { hasText: 'Contour line' }).waitFor();
    const hField = props.locator('.f', { hasText: 'Height' }).locator('input');
    await hField.fill(''); await hField.press('Enter');
    assert.equal(await hField.getAttribute('aria-invalid'), 'true');
    assert.equal((await terrain()).lines[lines0].h, 0.3, 'an empty height changes nothing');
    await hField.fill('45 cm'); await hField.press('Enter');
    await p.waitForFunction((n) => (window as any).studio.ed.raw.site.terrain.lines[n].h === 0.45, lines0);
    await step();
    await ready();
    await shot('inspector');

    // the slope helper in House settings: falls 3 m towards the south, level at the house
    await p.keyboard.press('Escape');                  // deselect
    await p.click('#tools [data-tool=select]');
    await openSection(p, 'plot:ground');
    const ground = p.locator('#house-settings [data-settings="plot:ground"]');
    // each corner's name keeps clear of its field (#868)
    const gaps = await ground.locator('label.corner').evaluateAll((ls) => ls.map((l) => {
      const words = document.createRange(); words.selectNodeContents(l.querySelector('span')!);
      return l.querySelector('input')!.parentElement!.getBoundingClientRect().left - words.getBoundingClientRect().right;
    }));
    assert.ok(gaps.length === 4 && gaps.every((g) => g >= 5), `gaps ${gaps}`);
    await ground.waitFor();
    const groundBefore = await groundRange();
    await p.fill('#terrain-fall', '3');
    await p.selectOption('#terrain-towards', 's');
    await p.click('#terrain-slope-apply');
    await p.waitForFunction(() => { const c = (window as any).studio.ed.raw.site.terrain.corners; return c && c[0] === c[1] && c[2] === c[3] && Math.abs(c[3] - c[0] - 3) < 1e-6; });
    await step();
    const corners = (await terrain()).corners as number[];
    // the house's centre (4, 3) on a 24 m deep plot from y = -10: 13/24 of the way up, level there
    assert.ok(Math.abs(corners[0] + 3 * 13 / 24) < 0.002, `corners ${corners}`);
    assert.match(await p.inputValue('#terrain-fall'), /^3(\.00?)?$/, 'the helper reads the slope back');
    // a corner by hand
    await ground.locator('input[data-corner=ne]').fill('2');
    await ground.locator('input[data-corner=ne]').press('Enter');
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.terrain.corners[2] === 2);
    await step();
    await ready();
    await shot('slope-helper');

    // the 3D ground follows: its height range changes
    const groundAfter = await groundRange();
    assert.ok(Math.abs((groundAfter.hi - groundAfter.lo) - (groundBefore.hi - groundBefore.lo)) > 0.3, `ground ${JSON.stringify(groundBefore)} -> ${JSON.stringify(groundAfter)}`);

    // delete the spot height: select it in Contents, where the plot's line leads (#868), then Delete
    assert.equal(await ground.locator('[data-terrain-src]').count(), 0, 'listed in one place');
    await closeSettings(p);
    await p.locator('#panel-tabs [data-tab=house]').click();
    if (await p.locator('[data-act=garden-contents]').count()) await p.locator('[data-act=garden-contents]').click();
    else await p.locator('#panel-tabs [data-tab=tree]').click();
    const group = p.locator('.nav-row[data-id="ground:site"]');
    if (!await group.count()) await p.locator('.nav-row[data-id="level:site"]').click();
    if (await group.getAttribute('aria-expanded') !== 'true') await group.click();
    const spot = p.locator(`.nav-row[data-id="site.terrain.points[${before}]"]`);
    assert.match(await spot.locator('.nav-detail').innerText(), /^Spot height · [+-]?\d/);
    assert.equal(await spot.locator('[data-act=lock]').count(), 0);
    await shot('contents-ground');
    // and Search finds it
    await p.keyboard.press('Control+k');
    await p.locator('#find-input').fill('spot height');
    await p.locator('#find-out', { hasText: /Point|spot/i }).waitFor();
    await p.keyboard.press('Escape');
    await spot.locator('.nav-name').click();
    await p.waitForFunction((n) => (window as any).studio.ed.selection?.path.join('.') === `site.terrain.points.${n}`, before);
    await p.locator('#viewport').hover();
    await p.keyboard.press('Delete');
    await p.waitForFunction((n) => (window as any).studio.ed.raw.site.terrain.points.length === n, before);
    await step();

    // every undo goes back exactly one step
    for (let k = steps.length - 2; k >= 0; k--) {
      await p.evaluate(() => (window as any).studio.ed.undo());
      assert.equal(await text(), steps[k], `undo to step ${k}`);
    }
    assert.equal(await p.evaluate(() => (window as any).studio.ed.history.canUndo), false);

    // the tool in 3D, and at 375 px
    await p.evaluate(() => (window as any).studio.ed.redo());
    await p.click('#views [data-view=floor]');
    await p.waitForFunction(() => (window as any).studio.vp.mode === 'floor');
    await tool.click();
    await ready();
    await p.waitForTimeout(300);
    await shot('tool-3d');
    await p.setViewportSize({ width: 375, height: 740 });
    await p.click('#views [data-view=plan]').catch(() => {});
    await p.waitForTimeout(300);
    // narrow: the native select stands in for the segment buttons
    assert.ok(await p.locator('#terrain-kind').isVisible(), 'the tool choice on a narrow screen');
    assert.ok(!(await p.locator('#terrain-mode').isVisible()));
    await p.selectOption('#terrain-kind', 'line');
    assert.ok(await p.locator('#terrain-ring').isVisible(), 'ring shows for contour lines');
    await shot('narrow-375');

    assert.deepEqual(errors, []);
    console.log(`terrain-tools: ok (${steps.length - 1} steps)`);

    async function groundRange(): Promise<{ lo: number; hi: number }> {
      await ready();
      return p.evaluate(() => {
        let lo = Infinity, hi = -Infinity;
        const { vp } = (window as any).studio;
        vp.scene.updateMatrixWorld(true);
        vp.scene.traverse((o: any) => {
          if (o.userData?.role !== 'ground' || !o.geometry) return;
          const pos = o.geometry.attributes.position, v = new (o.position.constructor)();
          for (let k = 0; k < pos.count; k++) { v.fromBufferAttribute(pos, k).applyMatrix4(o.matrixWorld); lo = Math.min(lo, v.y); hi = Math.max(hi, v.y); }
        });
        return { lo, hi };
      });
    }
  } finally {
    await b.close();
  }
} finally {
  server.stop();
}
