// #92: the Areas tool's option bar (type chips, draw modes) and freehand areas. A chip changes the type
// the next area gets; a freehand drag round a wobbly loop that ends where it began becomes one area of that
// type with a sensible number of corners, one step of undo; a rectangle drag gives four corners; a tap in
// freehand mode adds nothing. At 375 px the chips stay visible and the bar keeps every option in view.
// Run with bun test/browser/site-freehand.ts (installed Chrome or CHROME_PATH). Screenshots: FREEHAND_SHOTS.
import { chromium, serveEditor } from './guard.ts';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';

const shots = process.env.FREEHAND_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
try {
  const b = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] });
  try {
    const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
    const errors: string[] = [];
    p.on('pageerror', e => errors.push(e.message));
    await p.goto(server.url + '?example=workshop&view=plan');
    await p.waitForFunction(() => (window as any).studio.ed.ready);
    const shot = async (name: string) => { if (shots) await p.screenshot({ path: join(shots, name + '.png') }); };
    await p.click('#floors [data-site]');
    await p.waitForFunction(() => (window as any).studio.vp.site);
    await p.click('#frame');
    const at = (x: number, y: number) => p.evaluate(([x, y]) => {
      const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), s = vp.toScreen([x, y, vp.floorZ()]);
      return [r.left + s[0], r.top + s[1]] as [number, number];
    }, [x, y]);
    const features = () => p.evaluate(() => (window as any).studio.ed.raw.site?.features ?? []);
    const count = (n: number) => p.waitForFunction((n) => ((window as any).studio.ed.raw.site?.features ?? []).length === n && (window as any).studio.ed.ready, n);
    const [x0, y0, x1, y1] = await p.evaluate(() => (window as any).studio.ed.house.site.plot) as number[];
    const mx = (t: number) => x0 + (x1 - x0) * t, my = (t: number) => y0 + (y1 - y0) * t;
    const n0 = (await features()).length;

    // the option bar: type chips, not a dropdown; the draw modes
    await p.click('#tools [data-tool=areas]');
    const chips = p.locator('#context-bar #site-types button');
    assert.deepEqual(await chips.allTextContents(), ['Lawn', 'Paving', 'Deck', 'Bed', 'Pond', 'Terrace', 'Pool']);
    assert.ok(await chips.first().isVisible());
    assert.ok((await p.locator('#tool-options .opt-native').first().boundingBox())!.width <= 2, 'the dropdown is out of sight');
    assert.equal(await p.getAttribute('#site-types [data-value=lawn]', 'aria-pressed'), 'true');
    assert.deepEqual(await p.locator('#site-mode button').allTextContents(), ['Points', 'Rectangle', 'Freehand']);

    // a chip changes the type
    await p.click('#site-types [data-value=bed]');
    assert.equal(await p.getAttribute('#site-types [data-value=bed]', 'aria-pressed'), 'true');
    assert.equal(await p.getAttribute('#site-types [data-value=lawn]', 'aria-pressed'), 'false');
    assert.equal(await p.inputValue('#site-type'), 'bed');

    // freehand: a wobbly loop, ending where it began
    await p.click('#site-freehand');
    assert.match(await p.textContent('#hint') ?? '', /sketch/i);
    const cx = mx(0.3), cy = my(0.7), R = Math.min(x1 - x0, y1 - y0) * 0.12;
    const loop: [number, number][] = [];
    for (let i = 0; i <= 72; i++) { const a = (i / 72) * Math.PI * 2, r = R * (1 + 0.08 * Math.sin(3 * a)); loop.push(await at(cx + r * Math.cos(a), cy + r * Math.sin(a))); }
    await p.mouse.move(...loop[0]);
    await p.mouse.down();
    for (const q of loop.slice(1)) await p.mouse.move(...q);
    await shot('freehand-drawing');
    await p.mouse.up();
    await count(n0 + 1);
    const area = (await features())[n0];
    assert.equal(area.type, 'bed');
    assert.ok(area.points.length >= 6 && area.points.length <= 30, `a sensible number of corners: ${area.points.length}`);
    // every corner lies near the sketched loop
    for (const [x, y] of area.points) { const d = Math.hypot(x - cx, y - cy); assert.ok(d > R * 0.8 && d < R * 1.2, `corner on the loop: ${d} vs ${R}`); }
    await p.waitForFunction((n) => (window as any).studio.ed.selection?.path.join('.') === `site.features.${n}`, n0);
    await shot('freehand-done');
    // one step of undo
    await p.keyboard.press('Control+z');
    await count(n0);
    await p.keyboard.press('Control+Shift+z');
    await count(n0 + 1);

    // a tap in freehand mode adds nothing
    await p.click('#tools [data-tool=select]');
    await p.click('#tools [data-tool=areas]');
    assert.equal(await p.getAttribute('#site-freehand', 'aria-pressed'), 'true', 'the mode is kept');
    await p.mouse.click(...await at(mx(0.75), my(0.75)));
    await p.waitForTimeout(100);
    assert.equal((await features()).length, n0 + 1);

    // rectangle: a drag from corner to corner, a pond
    await p.click('#site-types [data-value=water]');
    await p.click('#site-rect');
    await p.mouse.move(...await at(mx(0.65), my(0.6)));
    await p.mouse.down();
    await p.mouse.move(...await at(mx(0.72), my(0.65)), { steps: 4 });
    await p.mouse.move(...await at(mx(0.8), my(0.7)), { steps: 4 });
    await p.mouse.up();
    await count(n0 + 2);
    const pond = (await features())[n0 + 1];
    assert.equal(pond.type, 'water');
    assert.equal(pond.points.length, 4);


    // #194: freehand for the line tools. Draw modes Points and Freehand (no rectangle), a path with a width chip, a hedge
    const added = async (type: string) => { await p.waitForFunction((t) => { const { ed } = (window as any).studio; return ed.raw.site.features[ed.selection?.path[2]]?.type === t && ed.ready; }, type); return p.evaluate(() => { const { ed } = (window as any).studio; return ed.raw.site.features[ed.selection.path[2]]; }); };
    const mpp = () => p.evaluate(() => (window as any).studio.vp.metresPerPixel() as number);
    const stroke = async (pts: [number, number][], opts: { shift?: boolean } = {}) => {
      const px: [number, number][] = [];
      for (const q of pts) px.push(await at(q[0], q[1]));
      if (opts.shift) await p.keyboard.down('Shift');
      await p.mouse.move(...px[0]);
      await p.mouse.down();
      for (const q of px.slice(1)) await p.mouse.move(...q);
      await p.mouse.up();
      if (opts.shift) await p.keyboard.up('Shift');
    };
    const sCurve = (x: number, y: number, w: number, h: number): [number, number][] =>
      Array.from({ length: 61 }, (_, i) => { const t = i / 60; return [x + w * t, y + h * Math.sin(t * Math.PI * 2)] as [number, number]; });
    let n = n0 + 2;
    await p.click('#tools [data-tool=paths]');
    assert.deepEqual(await p.locator('#site-mode button').allTextContents(), ['Points', 'Freehand']);
    await p.click('#site-freehand');
    assert.match(await p.textContent('#hint') ?? '', /sketch a path/i);
    await p.click('#site-types [data-value=path]');
    await p.click('#site-width-path [data-value="1.5"]');
    await stroke(sCurve(mx(0.1), my(0.88), (x1 - x0) * 0.3, (y1 - y0) * 0.05));
    await shot('freehand-path');
    await count(n + 1);
    const path = await added('path');
    assert.equal(path.type, 'path');
    assert.equal(path.width, 1.5);
    assert.ok(path.points.length >= 4 && path.points.length <= 14, `an S path has a few points: ${path.points.length}`);
    await p.keyboard.press('Control+z');
    await count(n);
    await p.keyboard.press('Control+Shift+z');
    await count(n + 1);
    n++;
    // a hedge
    await p.click('#tools [data-tool=fences]');
    await p.click('#site-freehand');
    await p.click('#site-types [data-value=hedge]');
    await stroke(sCurve(mx(0.1), my(0.2), (x1 - x0) * 0.3, (y1 - y0) * 0.05));
    await count(n + 1);
    const hedge = await added('hedge');
    assert.equal(hedge.type, 'hedge');
    assert.ok(hedge.points.length >= 4 && hedge.points.length <= 14, `an S hedge has a few points: ${hedge.points.length}`);
    await p.keyboard.press('Control+z');
    await count(n);
    // the keys of the draw modes work for the line tools too
    await p.click('#site-points');
    await p.keyboard.press('z');
    assert.equal(await p.getAttribute('#site-freehand', 'aria-pressed'), 'true');

    // #195: a freehand bed whose start/end lies 3 px from a corner of the pond closes exactly on it; Shift does not snap
    const m = await mpp();
    const corner = pond.points[0] as [number, number];
    const tri = (dx: number, dy: number): [number, number][] => {
      const A: [number, number] = [corner[0] + dx, corner[1] + dy], B: [number, number] = [corner[0] - 3, corner[1] - 0.5], C: [number, number] = [corner[0] - 2.5, corner[1] + 3];
      const out: [number, number][] = [];
      for (const [a, b] of [[A, B], [B, C], [C, A]] as [number, number][][]) for (let i = 0; i < 12; i++) out.push([a[0] + (b[0] - a[0]) * i / 12, a[1] + (b[1] - a[1]) * i / 12]);
      out.push(A);
      return out;
    };
    await p.click('#tools [data-tool=areas]');
    await p.click('#site-freehand');
    await p.click('#site-types [data-value=bed]');
    await stroke(tri(3 * m, 2 * m));
    await count(n + 1);
    const bed = await added('bed');
    assert.ok(bed.points.some((q: number[]) => q[0] === corner[0] && q[1] === corner[1]), `the bed closes exactly on the pond corner ${corner}: ${JSON.stringify(bed.points)}`);
    await shot('freehand-snap');
    n++;
    await stroke(tri(-3 * m, 4 * m).map(([x, y]) => [x + 9, y] as [number, number]), { shift: true });
    await count(n + 1);
    // (no snapping with Shift: no corner of this one lies exactly on a feature corner)
    const free = await added('bed');
    assert.ok(free.points.every((q: number[]) => !(Math.abs(q[0] - (corner[0] + 9)) < 1e-9 && q[1] === corner[1])), 'Shift: no snapping');
    n++;

    // a rectangle flush with the house wall: its corner 3 px off the footprint's east wall lands on it
    const [fx0, fy0, fx1, fy1] = await p.evaluate(() => (window as any).studio.ed.house.site.footprint) as number[];
    await p.click('#site-types [data-value=paving]');
    await p.click('#site-rect');
    const ry = fy0 + (fy1 - fy0) * 0.35;
    await p.mouse.move(...await at(fx1 + 3 * m, ry));
    await p.mouse.down();
    await p.mouse.move(...await at(fx1 + 1.5, ry + 0.8), { steps: 4 });
    await shot('rect-snap-drag');
    await p.mouse.move(...await at(fx1 + 2.4, ry + 1.6), { steps: 4 });
    await p.mouse.up();
    await count(n + 1);
    const pave = await added('paving');
    assert.equal(pave.type, 'paving');
    assert.equal(Math.min(...pave.points.map((q: number[]) => q[0])), fx1, `flush with the wall at x=${fx1}: ${JSON.stringify(pave.points)}`);
    await shot('rect-flush');
    void fx0;

    // points mode still clicks corners
    await p.click('#site-points');
    assert.equal(await p.getAttribute('#site-points', 'aria-pressed'), 'true');

    // 375 px: the chips show and nothing in the bar is cut off past its right edge
    await p.setViewportSize({ width: 375, height: 740 });
    await p.waitForTimeout(200);
    assert.ok(await chips.first().isVisible(), 'chips at 375 px');
    assert.ok(await p.locator('#site-freehand').isVisible(), 'the draw modes at 375 px');
    const clip = await p.evaluate(() => { const bar = document.querySelector('#context-bar')!.getBoundingClientRect(), m = document.querySelector('#site-mode')!.getBoundingClientRect(); return { bar: bar.right, mode: m.right }; });
    assert.ok(clip.mode <= clip.bar + 1, `the draw modes fit the bar: ${JSON.stringify(clip)}`);
    const floors = await p.evaluate(() => [document.querySelector('#floors')!.getBoundingClientRect().bottom, document.querySelector('#context-bar')!.getBoundingClientRect().top]);
    assert.ok(floors[0] <= floors[1] + 1, `the floor switcher clears the bar: ${floors}`);
    await shot('freehand-375');

    assert.deepEqual(errors, []);
  } finally { await b.close(); }
} finally { server.stop(true); }
console.log('site-freehand: ok');
