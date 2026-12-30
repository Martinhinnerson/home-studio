// #121: garden features as commands in the Site level: a glass fence with a gate, a deck with steps,
// a gravel area, a pond and a bed drawn with the Site tools (each one undo step, written through
// feature.add / feature.set / gate.add), a handle drag, and the type's own choices in Properties.
// Run with bun test/browser/garden.ts (installed Chrome or CHROME_PATH). Screenshots: GARDEN_SHOTS.
import { chromium, serveEditor } from './guard.ts';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';

const shots = process.env.GARDEN_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
try {
  const b = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] });
  try {
    const p = await b.newPage({ viewport: { width: 1280, height: 1000 } });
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
      return [r.left + s[0], r.top + s[1]];
    }, [x, y]);
    const features = () => p.evaluate(() => (window as any).studio.ed.raw.site?.features ?? []);
    const count = (n: number) => p.waitForFunction((n) => ((window as any).studio.ed.raw.site?.features ?? []).length === n && (window as any).studio.ed.ready, n);
    const tap = async (x: number, y: number) => { const [cx, cy] = await at(x, y); await p.keyboard.down('Shift'); await p.mouse.click(cx, cy); await p.keyboard.up('Shift'); };
    const [x0, y0, x1, y1] = await p.evaluate(() => (window as any).studio.ed.house.site.plot) as number[];
    const px = (t: number) => Math.round((x0 + (x1 - x0) * t) * 2) / 2, py = (t: number) => Math.round((y0 + (y1 - y0) * t) * 2) / 2;
    const draw = async (tool: string, type: string, pts: [number, number][]) => {
      await p.click(`#tools [data-tool=${tool}]`);
      await p.selectOption('#site-type', type);
      for (const [x, y] of pts) await tap(px(x), py(y));
      await p.keyboard.press('Enter');
    };

    // a glass fence, then a gate on it
    await draw('fences', 'fence', [[0.1, 0.15], [0.5, 0.15], [0.5, 0.2]].map(([x, y]) => [x, y] as [number, number]));
    await p.selectOption('#site-style', 'glass');           // applies to the next one; set before drawing it
    await count(1);
    assert.equal((await features())[0].type, 'fence');
    await p.click('#site-gate');
    await tap(px(0.3), py(0.15));
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features[0].gates?.length === 1);

    // #193: style, width and gate are chips (the native select stays in step)
    await p.click('#tools [data-tool=fences]');
    assert.deepEqual(await p.locator('#site-styles button').allTextContents(), ['Picket', 'Board', 'Panel', 'Mesh', 'Glass']);
    await p.click('#site-styles [data-value=mesh]');
    assert.equal(await p.inputValue('#site-style'), 'mesh');
    await p.click('#site-styles [data-value=glass]');
    assert.equal(await p.getAttribute('#site-styles [data-value=glass]', 'aria-pressed'), 'true');
    assert.deepEqual(await p.locator('#site-gate-mode button').allTextContents(), ['Draw', 'Add gate']);
    await p.click('#site-gate');
    assert.equal(await p.getAttribute('#site-gate', 'aria-pressed'), 'true');
    await p.click('#site-draw');
    assert.equal(await p.getAttribute('#site-draw', 'aria-pressed'), 'true');
    await p.click('#tools [data-tool=paths]');
    assert.deepEqual(await p.locator('#site-width-path button').allTextContents(), ['0.8 m', '1.2 m', '1.5 m']);
    await p.click('#site-width-path [data-value="1.2"]');
    assert.equal(await p.inputValue('#site-width'), '1.2');
    await p.fill('#site-width', '0.8');
    assert.equal(await p.getAttribute('#site-width-path [data-value="0.8"]', 'aria-pressed'), 'true');
    await p.selectOption('#site-type', 'driveway');
    assert.deepEqual(await p.locator('#site-width-driveway button').allTextContents(), ['3 m']);
    assert.equal(await p.getAttribute('#site-width-driveway [data-value="3"]', 'aria-pressed'), 'true');
    await p.selectOption('#site-type', 'road');
    await p.click('#site-width-road [data-value="5"]');
    assert.equal(await p.inputValue('#site-width'), '5');
    await p.selectOption('#site-type', 'path');
    await p.click('#tools [data-tool=fences]');

    // a glass fence drawn with the style chosen first
    await p.selectOption('#site-style', 'glass');
    await draw('fences', 'fence', [[0.1, 0.3], [0.5, 0.3]]);
    await count(2);
    assert.equal((await features())[1].style, 'glass');

    // a deck with steps, a gravel area, a pond, a bed
    await p.click('#tools [data-tool=areas]');
    await p.selectOption('#site-type', 'deck');
    await p.selectOption('#site-steps', 's');
    for (const [x, y] of [[0.55, 0.16], [0.8, 0.16], [0.8, 0.32], [0.55, 0.32]]) await tap(px(x), py(y));   // above the option bar (#92: chips, two rows)
    await p.keyboard.press('Enter');
    await count(3);
    assert.equal((await features())[2].steps, 's');
    await p.selectOption('#site-type', 'paving');
    for (const [x, y] of [[0.1, 0.45], [0.4, 0.45], [0.4, 0.6], [0.1, 0.6]]) await tap(px(x), py(y));
    await p.keyboard.press('Enter');
    await count(4);
    await p.selectOption('#site-type', 'water');
    for (const [x, y] of [[0.5, 0.45], [0.7, 0.45], [0.7, 0.6], [0.5, 0.6]]) await tap(px(x), py(y));
    await p.keyboard.press('Enter');
    await count(5);
    await p.selectOption('#site-type', 'bed');
    for (const [x, y] of [[0.1, 0.7], [0.3, 0.7], [0.3, 0.85], [0.1, 0.85]]) await tap(px(x), py(y));
    await p.keyboard.press('Enter');
    await count(6);

    // Properties: the type's own choices go through feature.set (null back to the default removes the key)
    const props = p.locator('#properties');
    await p.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'site:fence:fence-2' })); });
    await props.getByRole('button', { name: 'Board' }).click();
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features[1].style === 'board');
    await props.getByRole('button', { name: 'Picket' }).click();
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features[1].style === undefined);
    await p.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'site:bed:bed' })); });

    // #1015: a bed's own soil and moisture; the first choice takes the key away
    await props.locator('#bed-soil').selectOption('peat');
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features[5].soil === 'peat');
    await props.locator('#bed-moisture').selectOption('wet');
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features[5].moisture === 'wet');
    assert.equal(await props.locator('#bed-soil').inputValue(), 'peat');
    await shot('garden-bed-soil');
    await props.locator('#bed-soil').selectOption('');
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features[5].soil === undefined);

    // a handle drag is a feature.set of the points
    const before = JSON.stringify((await features())[5].points);
    const [fx, fy] = await at(px(0.3), py(0.85)), [tx, ty] = await at(px(0.38), py(0.95));
    await p.mouse.move(fx, fy); await p.mouse.down(); await p.mouse.move((fx + tx) / 2, (fy + ty) / 2, { steps: 4 }); await p.mouse.move(tx, ty, { steps: 4 }); await p.mouse.up();
    await p.waitForFunction((b) => JSON.stringify((window as any).studio.ed.raw.site.features[5].points) !== b, before, { timeout: 5000 }).catch(async () => {
      throw new Error('the handle drag changed nothing: ' + before + ' selection ' + JSON.stringify(await p.evaluate(() => (window as any).studio.ed.selection?.path)));
    });
    await shot('garden-plan');

    // a road: centre dashes by default (plan and 3D), the Properties choice goes through feature.set
    await draw('paths', 'road', [[0.05, 0.38], [0.6, 0.38], [0.9, 0.55]]);
    await count(7);
    assert.equal((await features())[6].type, 'road');
    assert.equal((await features())[6].centre, undefined);
    await p.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'site:road:road' })); });
    await p.waitForTimeout(300);
    await shot('garden-road-plan');
    const dashes = () => p.evaluate(() => {
      const { vp } = (window as any).studio;
      const n = vp.objectsWhere((x: any) => x.uid === 'site:road:road')[0];
      let tris = 0; n.traverse((o: any) => { if (o.isMesh && o.geometry.index === null) tris += o.geometry.attributes.position.count / 3; });
      return tris;
    });
    // 3D: the glass fence, the deck and the pond are built
    await p.click('#views [data-view=floor]');
    await p.waitForFunction(() => (window as any).studio.vp.mode === 'floor' && (window as any).studio.vp.site);
    await p.waitForTimeout(500);
    const built = await p.evaluate(() => (window as any).studio.vp.objectsWhere((x: any) => x.role === 'ground_item' && String(x.uid).startsWith('site:')).length);
    assert.ok(built >= 7, 'the garden features are built, got ' + built);
    await shot('garden-3d');
    const withDashes = await dashes();
    await p.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'site:road:road' })); });
    await p.locator('#properties').getByRole('button', { name: 'None' }).click();
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features[6].centre === 'none');
    await p.waitForTimeout(500);
    const without = await dashes();
    assert.ok(withDashes > without + 20, `the road draws centre dashes in 3D (${withDashes} triangles, ${without} with centre: none)`);
    await p.locator('#properties').getByRole('button', { name: 'Dashed' }).click();
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features[6].centre === undefined);
    await p.waitForTimeout(500);
    await p.evaluate(() => { const { vp } = (window as any).studio; const n = vp.objectsWhere((x: any) => x.uid === 'site:road:road')[0]; vp.frameObject?.(n); });
    await p.waitForTimeout(300);
    await shot('garden-road-3d');
    await p.click('#views [data-view=plan]');

    // undo takes it all back, one step per command
    for (let i = 0; i < 20; i++) if (await p.locator('#undo').isEnabled()) await p.click('#undo');
    assert.equal((await features()).length, 0);
    assert.deepEqual(errors, []);
    console.log('Garden: fence with style and gate, deck steps, gravel, pond, bed, handle drag, Properties and undo passed');
  } finally { await b.close(); }
} finally { server.stop(true); }
