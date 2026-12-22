// #196: a placed area edited from the option bar. With a freehand lawn selected under the Areas tool the type
// chips show its type and a chip retypes it; Redraw sketches a new outline over it; Simplify removes corners.
// Each is one step of undo and the feature's id and name never change. Also the same on a path (Paths tool).
// Run with bun test/browser/site-retype.ts (installed Chrome or CHROME_PATH). Screenshots: RETYPE_SHOTS.
import { chromium, serveEditor } from './guard.ts';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';

const shots = process.env.RETYPE_SHOTS;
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
    const sel = () => p.evaluate(() => { const s = (window as any).studio.ed.selection; return s ? { path: s.path.join('.'), uid: s.uid } : null; });
    const settle = () => p.waitForFunction(() => (window as any).studio.ed.ready);
    const [x0, y0, x1, y1] = await p.evaluate(() => (window as any).studio.ed.house.site.plot) as number[];
    const mx = (t: number) => x0 + (x1 - x0) * t, my = (t: number) => y0 + (y1 - y0) * t;
    const R = Math.min(x1 - x0, y1 - y0) * 0.12;
    const loop = async (cx: number, cy: number, r: number, wobble: number) => {
      const pts: [number, number][] = [];
      for (let i = 0; i <= 120; i++) { const a = (i / 120) * Math.PI * 2, q = r * (1 + wobble * Math.sin(5 * a)); pts.push(await at(cx + q * Math.cos(a), cy + q * Math.sin(a))); }
      await p.mouse.move(...pts[0]);
      await p.mouse.down();
      for (const q of pts.slice(1)) await p.mouse.move(...q);
      await p.mouse.up();
    };
    const n0 = (await features()).length;

    // a freehand lawn
    await p.click('#tools [data-tool=areas]');
    await p.click('#site-freehand');
    await loop(mx(0.3), my(0.7), R, 0.1);
    await p.waitForFunction((n) => (window as any).studio.ed.raw.site.features.length === n, n0 + 1);
    await settle();
    const idx = n0;
    const first = (await features())[idx];
    const who = await sel();
    assert.equal(first.type, 'lawn');
    assert.equal(who!.path, `site.features.${idx}`);
    const uid = who!.uid;
    // a feature just drawn is still selected, but the chips choose the next type, not retype it
    await p.click('#site-types [data-value=paving]');
    await p.click('#site-types [data-value=lawn]');
    assert.equal((await features())[idx].type, 'lawn', 'a chip right after drawing does not retype it');
    assert.equal((await features()).length, n0 + 1);
    // picking it (as a click on it does) makes the chips its own
    await p.evaluate((u) => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: u })); }, uid);
    assert.ok(await p.isVisible('#site-redraw') && await p.isVisible('#site-simplify'), 'Redraw and Simplify show for the selection');
    assert.equal(await p.getAttribute('#site-types [data-value=lawn]', 'aria-pressed'), 'true');
    const corners0 = first.points.length;
    assert.ok(corners0 >= 8, `a wobbly loop has corners: ${corners0}`);

    // retype: a chip changes the selected lawn into a bed; same id, name and points; one undo step
    await p.click('#site-types [data-value=bed]');
    await p.waitForFunction((i) => (window as any).studio.ed.raw.site.features[i].type === 'bed', idx);
    await settle();
    let f = (await features())[idx];
    assert.equal((await features()).length, n0 + 1);
    assert.deepEqual(f.points, first.points);
    assert.equal((await sel())!.uid, uid, 'the id is unchanged');
    assert.equal(f.id ?? uid, uid);
    assert.equal(f.name ?? 'Lawn', first.name ?? 'Lawn', 'the name is unchanged');
    assert.equal(await p.getAttribute('#site-types [data-value=bed]', 'aria-pressed'), 'true');
    assert.equal(await p.getAttribute('#site-types [data-value=lawn]', 'aria-pressed'), 'false');
    await shot('retype-bed');
    await p.keyboard.press('Control+z');
    await p.waitForFunction((i) => (window as any).studio.ed.raw.site.features[i].type === 'lawn', idx);
    await p.keyboard.press('Control+Shift+z');
    await p.waitForFunction((i) => (window as any).studio.ed.raw.site.features[i].type === 'bed', idx);
    await settle();
    assert.equal((await features()).length, n0 + 1, 'one undo step: no extra feature');
    // undo and redo bring the id in and out of the file: select the feature again
    await p.evaluate((u) => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: u })); }, uid);
    await p.waitForFunction(() => !document.querySelector('#site-redraw')!.hasAttribute('hidden'));

    // redraw: a new, smaller sketch replaces the points, same id and type
    const before = (await features())[idx].points;
    await p.click('#site-redraw');
    assert.equal(await p.getAttribute('#site-redraw', 'aria-pressed'), 'true');
    assert.match(await p.textContent('#hint') ?? '', /sketch/i);
    await loop(mx(0.3), my(0.7), R * 0.6, 0.05);
    await p.waitForFunction(([i, old]) => JSON.stringify((window as any).studio.ed.raw.site.features[i].points) !== old, [idx, JSON.stringify(before)] as [number, string]);
    await settle();
    f = (await features())[idx];
    assert.equal((await features()).length, n0 + 1);
    assert.equal(f.type, 'bed');
    assert.equal((await sel())!.uid, uid);
    for (const [x, y] of f.points) { const d = Math.hypot(x - mx(0.3), y - my(0.7)); assert.ok(d < R * 0.75, `the new outline is the smaller loop: ${d} vs ${R}`); }
    assert.equal(await p.getAttribute('#site-redraw', 'aria-pressed'), 'false', 'Redraw disarms after one sketch');
    await shot('redraw-done');
    const redrawn = f.points;
    await p.keyboard.press('Control+z');
    await p.waitForFunction(([i, old]) => JSON.stringify((window as any).studio.ed.raw.site.features[i].points) === old, [idx, JSON.stringify(before)] as [number, string]);
    await p.keyboard.press('Control+Shift+z');
    await p.waitForFunction(([i, now]) => JSON.stringify((window as any).studio.ed.raw.site.features[i].points) === now, [idx, JSON.stringify(redrawn)] as [number, string]);

    // Esc cancels an armed redraw and changes nothing
    await p.click('#site-redraw');
    await p.keyboard.press('Escape');
    assert.equal(await p.getAttribute('#site-redraw', 'aria-pressed'), 'false');

    // simplify: fewer corners, one undo step
    const n1 = redrawn.length;
    assert.ok(n1 > 4, `enough corners to simplify: ${n1}`);
    await p.click('#site-simplify');
    await p.waitForFunction(([i, n]) => (window as any).studio.ed.raw.site.features[i].points.length < n, [idx, n1] as [number, number]);
    await settle();
    f = (await features())[idx];
    assert.ok(f.points.length >= 3 && f.points.length < n1, `simplified ${n1} -> ${f.points.length}`);
    assert.equal(f.type, 'bed');
    assert.equal((await sel())!.uid, uid);
    await shot('simplify-done');
    await p.keyboard.press('Control+z');
    await p.waitForFunction(([i, n]) => (window as any).studio.ed.raw.site.features[i].points.length === n, [idx, n1] as [number, number]);

    // nothing selected: the chips are for the next feature again and the edit buttons go
    await p.keyboard.press('Escape');
    await p.evaluate(() => (window as any).studio.ed.select(null));
    await p.waitForFunction(() => document.querySelector('#site-redraw')!.hasAttribute('hidden'));
    assert.ok(!(await p.isVisible('#site-simplify')));

    // a path: Paths tool, retype keeps it a line; a path cannot become an area (not offered)
    await p.click('#tools [data-tool=paths]');
    const nPaths = (await features()).length;
    await p.click('#site-points');
    for (const [tx, ty] of [[0.15, 0.2], [0.3, 0.22], [0.45, 0.3]]) await p.mouse.click(...await at(mx(tx), my(ty)));
    await p.keyboard.press('Enter');
    await p.waitForFunction((n) => (window as any).studio.ed.raw.site.features.length === n + 1, nPaths);
    await settle();
    const pi = nPaths, pUid = (await sel())!.uid;
    await p.click('#site-types [data-value=kerb]');
    await p.click('#site-types [data-value=path]');
    assert.equal((await features())[pi].type, 'path', 'not retyped right after drawing');
    await p.evaluate((u) => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: u })); }, pUid);
    assert.equal(await p.getAttribute('#site-types [data-value=path]', 'aria-pressed'), 'true');
    await p.click('#site-types [data-value=road]');
    await p.waitForFunction((i) => (window as any).studio.ed.raw.site.features[i].type === 'road', pi);
    await settle();
    assert.equal((await sel())!.uid, pUid);
    assert.equal((await p.evaluate(() => (window as any).studio.ed.house.site.features.length)), nPaths + 1);
    await p.keyboard.press('Control+z');
    await p.waitForFunction((i) => (window as any).studio.ed.raw.site.features[i].type === 'path', pi);
    assert.deepEqual(errors, []);
  } finally { await b.close(); }
} finally { server.stop(true); }
console.log('site-retype: ok');
