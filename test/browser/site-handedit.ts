// #771: a driveway ramp, a retaining wall, a pad and imported contour lines edited by hand on the Site level
// (test/fixtures/terrain/ramp-site.yaml). The ramp is picked on the plan and in 3D; with the Select tool its
// centre-line points are dragged, Alt-click adds one (its level taken from the line) and removes one; its
// Properties change a level, the width and the walls; its ground profile has a handle per point whose level the
// arrow keys change. The retaining wall's stations are typed and one is added. An imported contour's vertex is
// dragged (it is the owner's own after: `source` goes). "Level here" makes a pad under a paving (or selects the one
// there, whose height is typed); "Level an area"
// from Ctrl/⌘+K draws one at the ground's height. Each change is one undo step.
// Run with bun test/browser/site-handedit.ts (installed Chrome or CHROME_PATH). Screenshots: SITE_HANDEDIT_SHOTS=<dir>.
import { chromium, serveEditor } from './guard.ts';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';

const shots = process.env.SITE_HANDEDIT_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map([['ramp', join(import.meta.dir, '../fixtures/terrain')]]));
try {
  const b = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] });
  try {
    const p = await b.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    p.setDefaultTimeout(6000);
    const errors: string[] = [];
    p.on('pageerror', (e) => errors.push(e.message));
    // the fixture folder has several houses: load this one's text into the editor
    await p.goto(server.url + '?example=ramp&view=plan');
    await p.waitForFunction(() => (window as any).studio?.ed.ready);
    const ready = () => p.waitForFunction(() => (window as any).studio.ed.ready);
    const fixture = await Bun.file(join(import.meta.dir, '../fixtures/terrain/ramp-site.yaml')).text();
    await p.evaluate((text) => { const { ed } = (window as any).studio; ed.load(text, ed.source); }, fixture);
    await ready();
    const shot = async (name: string) => { if (shots) await p.screenshot({ path: join(shots, name + '.png') }); };
    const text = () => p.evaluate(() => (window as any).studio.ed.doc.toString() as string);
    const raw = <T = any>(f: string) => p.evaluate((f) => JSON.parse(JSON.stringify(new Function('raw', `return ${f}`)((window as any).studio.ed.raw) ?? null)), f) as Promise<T>;
    const sel = () => p.evaluate(() => (window as any).studio.ed.selection?.path.join('.') ?? null);
    const at = (x: number, y: number) => p.evaluate(([x, y]) => {
      const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), s = vp.toScreen([x, y, vp.floorZ()]);
      return [r.left + s[0], r.top + s[1]];
    }, [x, y]);
    const tap = async (x: number, y: number, alt = false) => {
      const [cx, cy] = await at(x, y);
      if (alt) await p.keyboard.down('Alt');
      await p.mouse.click(cx, cy);
      if (alt) await p.keyboard.up('Alt');
    };
    const drag = async (from: [number, number], to: [number, number]) => {
      const [ax, ay] = await at(...from), [bx, by] = await at(...to);
      await p.mouse.move(ax, ay); await p.mouse.down(); await p.mouse.move(bx, by, { steps: 6 }); await p.mouse.up();
    };
    const type = async (sel: string, v: string) => { await p.fill(sel, v); await p.press(sel, 'Enter'); };
    // every change: its text after, so each undo can be checked to go back exactly one step
    const steps: string[] = [await text()];
    const step = async () => { await ready(); const t = await text(); assert.notEqual(t, steps[steps.length - 1], 'a change was made'); steps.push(t); };

    await p.click('#floors [data-site]');
    await p.waitForFunction(() => (window as any).studio.vp.site);
    await p.click('#frame');

    // --- the ramp: picked on the plan, its Properties
    await tap(-6, -1.6);
    await p.waitForFunction(() => (window as any).studio.ed.selection?.path.join('.') === 'site.ramps.0');
    const props = p.locator('#properties');
    await props.locator('[data-ramp-points]').waitFor();
    assert.equal(await props.locator('[data-ramp-point]').count(), 3, 'a row per point');
    assert.match(await props.innerText(), /Driveway ramp/);
    await shot('ramp-selected');

    // drag the middle point 1 m north: the levels stay
    await drag([-2, -1], [-2, 0]);
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.ramps[0].points[1][1] === 0);
    await step();
    assert.deepEqual(await raw('raw.site.ramps[0].levels'), [0, -1.6, -1.6]);
    // Alt-click on the first stretch adds a point, its level the line's there; Alt-click on it removes it
    await tap(-6, -0.5, true);
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.ramps[0].points.length === 4);
    await step();
    const added = await raw<number[]>('raw.site.ramps[0].levels');
    assert.equal(added.length, 4);
    assert.ok(added[1]! < 0 && added[1]! > -1.6, `the new point's level is between its neighbours': ${added}`);
    assert.equal(await sel(), 'site.ramps.0', 'the ramp stays selected (Alt-click is not a pick)');
    const np = await raw<number[]>('raw.site.ramps[0].points[1]');
    await tap(np[0]!, np[1]!, true);
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.ramps[0].points.length === 3);
    await step();
    assert.deepEqual(await raw('raw.site.ramps[0].levels'), [0, -1.6, -1.6]);

    // a level, the width and the walls typed in Properties: one ramp.set each
    await type('#ramp-0-level1', '-1.2');
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.ramps[0].levels[1] === -1.2);
    await step();
    await type('#ramp-0-width', '3.2');
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.ramps[0].width === 3.2);
    await step();
    await props.locator('.seg button', { hasText: /^Left$/ }).first().click();
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.ramps[0].walls?.sides === 'left');
    await step();
    await type('#ramp-0-wall-height', '0.5');
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.ramps[0].walls?.height === 0.5);
    await step();
    await shot('ramp-edited');

    // the ground profile along it: a handle at each point; ArrowUp raises the last point's level by a step
    await props.locator('[data-ramp-profile]').click();
    await p.locator('#ground-profile .gp-handle.ramp').first().waitFor();
    assert.equal(await p.locator('#ground-profile .gp-handle.ramp').count(), 3, 'a level handle per point');
    await p.locator('#ground-profile .gp-handle.ramp').last().focus();
    await p.keyboard.press('ArrowUp');
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.ramps[0].levels[2] === -1.55);
    await step();
    await shot('ramp-profile');
    await p.keyboard.press('Escape');
    await p.evaluate(() => (document.querySelector('#ground-profile .gp-close, #ground-profile [data-close]') as HTMLElement | null)?.click());

    // --- the retaining wall: its stations typed, one added
    await tap(-6, -3.25);
    await p.waitForFunction(() => (window as any).studio.ed.selection?.path.join('.') === 'site.features.2');
    await props.locator('[data-retain-stations]').waitFor();
    assert.equal(await props.locator('[data-retain-station]').count(), 2);
    await type('#retain-2-upper1', '0.45');
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features[2].retain.stations[1].upper === 0.45);
    await step();
    await props.locator('[data-retain-add]').click();
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features[2].retain.stations.length === 3);
    await step();
    const st = await raw<{ at: number }[]>('raw.site.features[2].retain.stations');
    assert.deepEqual(st.map((s) => s.at), [0, 8, 10.5], 'the new station at the wall\'s end');

    // --- an imported contour line: a vertex dragged with Select; it is the owner's own after
    await tap(10, 4.75);
    await p.waitForFunction(() => (window as any).studio.ed.selection?.path.join('.') === 'site.terrain.lines.3');
    await props.locator('[data-terrain-imported]').waitFor();
    await drag([16, 5], [15, 6]);
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.terrain.lines[3].points[2][1] === 6);
    await step();
    assert.equal(await raw('raw.site.terrain.lines[3].source'), null, 'no longer marked as imported');
    assert.equal(await raw('raw.site.terrain.lines[4].source'), 'import', 'the others are');
    assert.equal(await props.locator('[data-terrain-imported]').count(), 0);

    // --- "Level here" under the front gravel: a pad at the ground's height there, selected
    await tap(-8, -9.5);
    await p.waitForFunction(() => (window as any).studio.ed.selection?.path.join('.') === 'site.features.0');
    const lines0 = (await raw<any[]>('raw.site.terrain.lines')).length;
    await props.locator('[data-level-here]').click();
    await p.waitForFunction((n) => (window as any).studio.ed.raw.site.terrain.lines.length === n + 1, lines0);
    await step();
    const pad = (await raw<any[]>('raw.site.terrain.lines'))[lines0];
    assert.ok(pad.closed && pad.flat && pad.name === 'Front gravel pad', JSON.stringify(pad));
    assert.ok(pad.h < 0, 'the ground slopes down there');
    await p.waitForFunction((n) => (window as any).studio.ed.selection?.path.join('.') === `site.terrain.lines.${n}`, lines0);
    await shot('level-here');

    // the yard has a pad under it already: its button selects that pad, whose height is then typed
    await p.click('#frame');
    await tap(-9, 8.5);
    await p.waitForFunction(() => (window as any).studio.ed.selection?.path.join('.') === 'site.features.1');
    assert.match(await props.locator('[data-level-here]').innerText(), /Select the pad under it/);
    await props.locator('[data-level-here]').click();
    await p.waitForFunction(() => (window as any).studio.ed.selection?.path.join('.') === 'site.terrain.lines.0');
    await type('[id="site.terrain.lines[0]-h"]', '0.6');
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.terrain.lines[0].h === 0.6);
    await step();

    // --- "Level an area" from Ctrl/⌘+K: the Terrain tool draws a pad at the ground's height
    await p.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
    await p.locator('#find-input').fill('>level an area');
    await p.locator('#find .cmd-row[data-command=level-area]').click();
    await p.waitForFunction(() => { const h = document.querySelector<HTMLInputElement>('#terrain-h'); return !!h && h.value === '' && h.placeholder === 'ground'; });
    await tap(6, 7); await tap(12, 7); await tap(12, 11);
    await p.keyboard.press('Enter');
    await p.waitForFunction((n) => (window as any).studio.ed.raw.site.terrain.lines.length === n + 2, lines0);
    await step();
    const drawn = (await raw<any[]>('raw.site.terrain.lines'))[lines0 + 1];
    assert.ok(drawn.flat && drawn.closed && drawn.h > 0.5, `a pad at the ground's height: ${JSON.stringify(drawn)}`);
    await shot('level-area');

    // every undo goes back exactly one step
    await p.click('#tools [data-tool=select]');
    for (let k = steps.length - 2; k >= 0; k--) {
      await p.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
      await p.waitForFunction((want) => (window as any).studio.ed.doc.toString() === want, steps[k]);
    }

    // --- in 3D a click on the ramp selects it
    await p.click('#views [data-view=floor]');
    await p.waitForFunction(() => (window as any).studio.vp.mode !== 'plan');
    await p.evaluate(() => { const { vp } = (window as any).studio; vp.focusBox([-10, -3, -2], [1, 1, 1]); });
    await ready();
    await p.waitForTimeout(300);
    const picked = await p.evaluate(() => {
      const { vp, ed } = (window as any).studio, r = vp.el.getBoundingClientRect();
      const [u, v] = vp.toScreen([-5, -1, ed.house.site.grade - 0.8]);
      return ed.pickSelection({ clientX: r.left + u, clientY: r.top + v })?.path.join('.') ?? null;
    });
    assert.equal(picked, 'site.ramps.0', 'the ramp is picked in 3D');
    await shot('ramp-3d');
    assert.deepEqual(errors, []);
  } finally { await b.close(); }
  console.log('site-handedit: ok');
} finally { server.stop(); }
