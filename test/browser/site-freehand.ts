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
