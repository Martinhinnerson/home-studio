// #448: the planting brush in the site view. Paint a stroke (preview while dragging, one undo step), plants kept off
// the house and a path, a tap, the eraser, selecting a planting and changing it in the inspector, delete, a few
// hundred plants, a phone-width touch stroke in Swedish, and the kind of selected trees (#782). Run with bun test/browser/planting.ts.
// Screenshots: PLANT_SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor, stepTimeout, deadline, track } from './guard.ts';

stepTimeout(60000);
deadline(300000);
const dir = await mkdtemp(join(tmpdir(), 'planting-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.PLANT_SHOTS ?? join(dir, 'shots');
await mkdir(shots, { recursive: true });
await writeFile(join(dir, 'house.yaml'), `house: Planted   # keep me
site:
  plot: [-12, -10, 22, 18]
  features:
    - {type: path, points: [[-10, 9], [20, 9]], width: 2}
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
    rooms:
      - {key: hall, name: Hall, rects: [[0, 0, 8, 6]]}
`);
await mkdir(join(dir, 'trees'));
await writeFile(join(dir, 'trees', 'house.yaml'), `house: Trees   # keep me
site:
  plot: [-12, -10, 22, 18]
  outdoor:
    - {id: a, type: tree, shape: conifer, at: [-4, -4], r: 2, h: 10, name: North spruce}   # by the gate
    - {id: b, type: tree, at: [6, -4], r: 1.5, trunk: 2}
  features:
    - {id: bed, type: bed, name: Long bed, points: [[12, 8], [18, 8], [18, 12], [12, 12]]}   # sunny
    - {id: hedge, type: hedge, points: [[-10, 14], [8, 14]]}
  plantings:
    - {id: grasses, species: grass, area: [[-10, -9], [-6, -9], [-6, -7], [-10, -7]]}
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
    rooms:
      - {key: hall, name: Hall, rects: [[0, 0, 8, 6]]}
`);
const server = serveEditor(() => new Map([['planted', dir], ['trees', join(dir, 'trees')]]));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
});

async function open(size: { width: number; height: number }, language = 'en', touch = false, example = 'planted') {
  const context = await browser.newContext({ viewport: size, hasTouch: touch });
  await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), language);
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/ha/**', (r) => r.fulfill({ status: 404, body: '{}' }));   // never a real Home Assistant
  await page.goto(server.url + `?example=${example}&view=plan`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  if (size.width <= 820) await page.locator('#floor-current').click();   // the phone's floor list is behind its chip (#481)
  await page.locator('#floors [data-site]').click();
  await page.waitForFunction(() => (window as any).studio.vp.site);
  await page.locator('#frame').click();
  const at = (x: number, y: number) => page.evaluate(([x, y]) => {
    const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), s = vp.toScreen([x, y, vp.floorZ()]);
    return [r.left + s[0], r.top + s[1]] as [number, number];
  }, [x, y] as [number, number]);
  const ready = async () => { await page.waitForFunction(() => (window as any).studio.ed.ready); await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))); };
  const list = () => page.evaluate(() => (window as any).studio.ed.raw.site?.plantings ?? []);
  return { page, at, ready, list };
}

try {
  const { page, at, ready, list } = await open({ width: 1280, height: 860 });
  const planted = () => page.locator('#view svg [data-item^="planting-"], svg [data-item^="planting-"]').count();
  const meshes = () => page.evaluate(() => (window as any).studio.vp.objectsWhere((x: any) => String(x.src ?? '').startsWith('site.plantings[')).length);
  const text = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  const drag = async (points: [number, number][], release = true) => {
    await page.mouse.move(...await at(...points[0]!));
    await page.mouse.down();
    for (const p of points.slice(1)) await page.mouse.move(...await at(...p), { steps: 6 });
    if (release) await page.mouse.up();
  };

  // --- paint: a preview while dragging, then one planting, in the plan and the model ------------------------------
  await page.locator('#tools [data-tool=planting]').click();
  assert.equal(await page.locator('#plant-kind').inputValue(), 'shrubs-grass');
  await drag([[-6, -5], [6, -5], [14, -3]], false);
  assert.match(await page.locator('.tool-tag', { hasText: 'plant' }).innerText(), /\d+ plants/);
  await page.screenshot({ path: join(shots, 'desktop-painting.png') });
  assert.equal((await list()).length, 0, 'nothing in the file before letting go');
  const before = await text();
  await page.mouse.up();
  await ready();
  const first = (await list())[0];
  assert.equal(first.id, 'planting-1');
  assert.equal(await page.locator('#planting-density').inputValue(), '70', 'the new planting is shown in the inspector at once');
  assert.equal(first.area.width, 1.5);
  assert.ok(first.area.stroke.length >= 3 && first.area.stroke.length < 12, `a short stroke: ${first.area.stroke.length}`);
  const n = await planted();
  assert.ok(n > 10, `plants in the plan: ${n}`);
  assert.ok(await meshes() >= n, 'plants in the model');
  assert.match(await text(), /# keep me/);

  // one undo step for the stroke
  await page.keyboard.press('Control+z'); await ready();
  assert.equal(await text(), before);
  assert.equal(await planted(), 0);
  await page.keyboard.press('Control+Shift+z'); await ready();
  assert.equal(await planted(), n);

  // --- the house and the path stay free, and it says so --------------------------------------------------------------
  await drag([[2, 3], [6, 3]]);
  await ready();
  assert.equal((await list()).length, 1, 'nothing inside the house');
  assert.match(await page.locator('.tool-note').innerText(), /Nothing planted/);
  await drag([[16, 5], [16, 14]]);
  await ready();
  assert.equal((await list()).length, 2);
  assert.match(await page.locator('.tool-note').innerText(), /\d+ places? left out/);
  const ys = await page.evaluate(() => [...document.querySelectorAll('svg [data-item^="planting-2:"]')].map((e) => Number(e.getAttribute('cy'))));
  assert.ok(ys.length && ys.every((y) => Math.abs(y - 9) > 1), 'no plant on the path');

  // --- the eraser: one undo step ------------------------------------------------------------------------------------
  await page.locator('#plant-erase').click();
  assert.ok(await page.locator('#plant-kind').isHidden());
  const whole = await planted(), untouched = await text();
  await drag([[-2, -7], [-2, -3]]);
  await ready();
  const after = await planted();
  assert.ok(after < whole, `${after} < ${whole}`);
  assert.ok(Object.keys((await list())[0].overrides).length === whole - after);
  await page.screenshot({ path: join(shots, 'desktop-erased.png') });
  await page.keyboard.press('Control+z'); await ready();
  assert.equal(await text(), untouched);

  // --- select a planting and change it ------------------------------------------------------------------------------
  await page.locator('#tools [data-tool=select]').click();
  await page.evaluate(() => (window as any).studio.ed.select(null));
  const one = await page.evaluate(() => { const e = document.querySelector('svg [data-item^="planting-1:"]')!; return [Number(e.getAttribute('cx')), Number(e.getAttribute('cy'))] as [number, number]; });
  await page.mouse.click(...await at(...one));
  await page.waitForFunction(() => (window as any).studio.ed.selection?.src === 'site.plantings[0]');
  await page.locator('#planting-mix').selectOption('birch');
  await ready();
  assert.equal((await list())[0].species, 'birch');
  assert.equal((await list())[0].mix, undefined);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.selection?.src), 'site.plantings[0]', 'still selected');
  await page.locator('#planting-density').fill('50');
  await page.keyboard.press('Enter');
  await ready();
  assert.equal((await list())[0].density, 0.5);
  await page.locator('#planting-spacing').fill('2.5');
  await page.keyboard.press('Enter');
  await ready();
  assert.equal((await list())[0].spacing, 2.5);
  const seed = (await list())[0].seed;
  await page.locator('[data-shuffle]').click();
  await ready();
  assert.equal((await list())[0].seed, seed + 1);
  await page.screenshot({ path: join(shots, 'desktop-inspector.png') });
  await page.locator('#panel .actions button.danger').click();
  await ready();
  assert.deepEqual((await list()).map((p: any) => p.id), ['planting-2']);
  await page.keyboard.press('Control+z'); await ready();
  assert.equal((await list()).length, 2);

  // the overview lists them, and 3D shows them
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await page.locator('#panel-tabs [data-tab=house]').click();
  assert.match(await page.locator('[data-garden]').innerText(), /^Garden: \d+ areas and lines/);
  await page.locator('[data-act=garden-contents]').click();
  const rows = page.locator('.nav-row[data-id^="site.plantings["]');
  assert.equal(await rows.count(), 2);
  assert.match(await rows.nth(1).locator('.nav-detail').innerText(), /^\d+ plants?$/);
  await page.locator('.nav-row[data-id="site.plantings[1]"] .nav-name').click();
  assert.deepEqual(await page.evaluate(() => (window as any).studio.ed.selection?.path), ['site', 'plantings', 1]);
  const shown = await planted();
  await page.evaluate(() => (window as any).studio.setView('floor'));
  await ready();
  assert.ok(shown > 0 && await meshes() >= shown, 'every plant is in the 3D view');
  await page.screenshot({ path: join(shots, 'desktop-3d.png') });
  await page.evaluate(() => (window as any).studio.setView('plan'));
  await page.locator('#frame').click();
  await ready();

  // --- a few hundred plants stay usable ------------------------------------------------------------------------------
  await page.locator('#tools [data-tool=planting]').click();
  await page.locator('#plant-paint').click();
  await page.locator('#plant-kind').selectOption('grass');
  await page.locator('#plant-widths [data-value="6"]').click();
  await page.locator('#plant-density').selectOption('1');
  const t0 = Date.now();
  await drag([[-8, 13], [12, 14]]);
  await ready();
  const many = await planted();
  const built = await page.evaluate(() => (window as any).studio.ed.lastBuild.total);
  console.log(`planting: ${many} plants in the plan, stroke to built ${Date.now() - t0} ms, last build ${Math.round(built)} ms`);
  assert.ok(many > 250, `${many}`);
  await page.screenshot({ path: join(shots, 'desktop-many.png') });

  // --- phone width, touch, Swedish: a finger paints and the page does not pan ----------------------------------------
  const phone = await open({ width: 390, height: 800 }, 'sv', true);
  await phone.page.locator('#tools [data-tool=planting]').tap();
  const cdp = await phone.page.context().newCDPSession(phone.page);
  const finger = async (points: [number, number][]) => {
    const px: [number, number][] = [];
    for (const p of points) px.push(await phone.at(...p));
    const touch = (type: string, p?: [number, number]) => cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: p ? [{ x: p[0], y: p[1] }] : [] });
    await touch('touchStart', px[0]);
    for (let i = 1; i < px.length; i++) for (let k = 1; k <= 8; k++) await touch('touchMove', [px[i - 1]![0] + (px[i]![0] - px[i - 1]![0]) * k / 8, px[i - 1]![1] + (px[i]![1] - px[i - 1]![1]) * k / 8]);
    await touch('touchEnd');
  };
  const view = () => phone.page.evaluate(() => { const { vp } = (window as any).studio; return [...vp.toScreen([0, 0, 0])] as number[]; });
  const still = await view();
  await phone.page.screenshot({ path: join(shots, 'phone-tool-sv.png') });
  // the option bar is one row by itself (#577, before that a fold button #454), and steps off the plan while a stroke is painted
  const box = phone.page.locator('#context-bar'), height = async () => (await box.boundingBox())!.height;
  assert.ok(await phone.page.locator('#plant-fold').isHidden(), 'no second way to fold');
  const low = await height();
  assert.ok(low <= 104, `one row and the step: ${low}`);
  await phone.page.locator('#bar-more').tap();
  assert.ok(await height() > low, `all options: ${await height()} > ${low}`);
  await phone.page.screenshot({ path: join(shots, 'phone-all-options-sv.png') });
  await phone.page.locator('#bar-more').tap();
  assert.equal(await height(), low);
  const from = await phone.at(-6, 14), to = await phone.at(6, 14);
  const hold = (type: string, p?: [number, number]) => cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: p ? [{ x: p[0], y: p[1] }] : [] });
  await hold('touchStart', from);
  await hold('touchMove', to);
  await box.waitFor({ state: 'hidden' });
  await phone.page.screenshot({ path: join(shots, 'phone-painting-sv.png') });
  await hold('touchCancel');
  await box.waitFor({ state: 'visible' });
  await finger([[-6, 14], [6, 14]]);
  await phone.ready();
  await box.waitFor({ state: 'visible' });
  assert.equal((await phone.list()).length, 1);
  const moved = await view();
  assert.ok(Math.hypot(moved[0]! - still[0]!, moved[1]! - still[1]!) <= 3, `the view did not pan: ${still} -> ${moved}`);
  assert.equal(await phone.page.evaluate(() => window.scrollX + window.scrollY), 0);
  const wide = await phone.page.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(wide <= 390, `page is ${wide}px wide`);
  await phone.page.screenshot({ path: join(shots, 'phone-painted-sv.png') });
  await phone.page.locator('#plant-erase').tap();
  const had = (await phone.list())[0].overrides;
  assert.equal(had, undefined);
  await finger([[0, 16], [0, 12]]);
  await phone.ready();
  assert.ok((await phone.list())[0].overrides);
  await phone.page.locator('#panel-tabs [data-tab=properties]').tap();
  await phone.page.screenshot({ path: join(shots, 'phone-inspector-sv.png') });

  // --- the kind of a tree (#782): Round, Birch, Spruce, Pine, changed in place and drawn anew in 3D --------------
  for (const [size, language] of [[{ width: 1440, height: 900 }, 'en'], [{ width: 390, height: 800 }, 'sv']] as const) {
    const tr = await open(size, language, false, 'trees'), p = tr.page;
    const item = (i: number) => p.evaluate((i) => (window as any).studio.ed.raw.site.outdoor[i], i);
    const source = () => p.evaluate(() => (window as any).studio.ed.doc.toString() as string);
    const select = (...ids: string[]) => p.evaluate((ids) => {
      const { ed } = (window as any).studio;
      const [first, ...others] = ids.map((id) => ed.selectionFrom({ uid: id }));
      ed.select(first, others);
    }, ids);
    // what is drawn of the trees: the batch's materials, and how low tree a's foliage reaches
    const drawn = () => p.evaluate(() => {
      const { vp } = (window as any).studio;
      // the world's y is up
      let low = Infinity;
      for (const o of vp.objectsWhere((x: any) => x.uid === 'a')) o.traverse((m: any) => {
        if (!m.isMesh) return;
        const mats = [m.material].flat(), at = m.geometry.getAttribute('position'), v = m.position.clone();
        const groups = m.geometry.groups.length ? m.geometry.groups : [{ start: 0, count: at.count, materialIndex: 0 }];
        m.updateWorldMatrix(true, false);
        for (const g of groups) {
          if (!['conifer', 'pine_needles'].includes(mats[g.materialIndex ?? 0].userData.key)) continue;
          for (let i = g.start; i < Math.min(g.start + g.count, at.count); i++) low = Math.min(low, v.fromBufferAttribute(at, i).applyMatrix4(m.matrixWorld).y);
        }
      });
      return { keys: vp.trees.group.children.map((m: any) => m.material.userData.key).sort() as string[], low, plants: vp.trees.stats().plants };
    });
    const until = (key: string, there = true) => p.waitForFunction(([key, there]) =>
      (window as any).studio.vp.trees.group.children.some((m: any) => m.material.userData.key === key) === there, [key, there] as const);
    const press = async (kind: string) => {
      if (size.width <= 820) await p.locator('#panel-tabs [data-tab=properties]').click();
      await p.locator(`#panel .tree-kind [data-kind=${kind}]`).click();
    };
    const pressed = () => p.locator('#panel .tree-kind [aria-pressed=true]').allInnerTexts();
    await p.evaluate(() => (window as any).studio.setView('floor'));
    await until('conifer');
    await select('a');
    if (size.width <= 820) await p.locator('#panel-tabs [data-tab=properties]').click();
    await p.locator('#panel .tree-kind').waitFor();
    assert.deepEqual(await p.locator('#panel .tree-kind button').allTextContents(), language === 'sv' ? ['Lövträd', 'Björk', 'Gran', 'Tall'] : ['Round', 'Birch', 'Spruce', 'Pine']);
    assert.deepEqual(await pressed(), [language === 'sv' ? 'Gran' : 'Spruce']);
    // which plant it is (#1014): typed, cleared, undone; a hedge, a planting and a bed's list the same way
    const at = (path: string) => p.evaluate((path) => path.split('.').reduce((o: any, k) => o?.[k], (window as any).studio.ed.raw.site), path);
    const type = async (id: string, value: string) => { const f = p.locator(`#panel [id="${id}"]`); await f.fill(value); await f.press('Enter'); await tr.ready(); };
    const pickOne = async (id: string) => { await select(id); if (size.width <= 820) await p.locator('#panel-tabs [data-tab=properties]').click(); };
    const untouched = await source();
    await type('item-plant', 'Picea abies');
    await type('item-cultivar', 'Nidiformis');
    await type('item-planted', '2019');
    assert.deepEqual([await at('outdoor.0.plant'), await at('outdoor.0.cultivar'), await at('outdoor.0.planted')], ['picea-abies', 'Nidiformis', 2019]);
    assert.equal(await p.locator('#item-plant').inputValue(), 'picea-abies');
    await p.locator('#item-plant').scrollIntoViewIfNeeded();
    await p.screenshot({ path: join(shots, `plant-tree-${size.width}.png`) });
    await type('item-planted', 'last spring');
    assert.equal(await at('outdoor.0.planted'), 2019, 'a date that is none is not written');
    await type('item-planted', '');
    assert.equal(await at('outdoor.0.planted'), undefined);
    await pickOne('hedge');
    await type('feature-plant', 'fagus-sylvatica');
    assert.equal(await at('features.1.plant'), 'fagus-sylvatica');
    await p.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'site.plantings[0]' })); });
    if (size.width <= 820) await p.locator('#panel-tabs [data-tab=properties]').click();
    await type('planting-plant', 'molinia-caerulea');
    assert.equal(await at('plantings.0.plant'), 'molinia-caerulea');
    await pickOne('bed');
    await type('bed-plant-add', 'Salvia nemorosa');
    await type('bed-count-0', '7');
    await type('bed-plant-add', 'hosta-sieboldiana');
    await type('bed-planted-1', '2024-05-12');
    assert.deepEqual(await at('features.0.plants'), [{ plant: 'salvia-nemorosa', count: 7 }, { plant: 'hosta-sieboldiana', planted: '2024-05-12' }]);
    await p.locator('#bed-plant-add').scrollIntoViewIfNeeded();
    await p.screenshot({ path: join(shots, `plant-bed-${size.width}.png`) });
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth) <= size.width, 'the bed\'s rows fit');
    await p.locator('#panel button[aria-label$=": salvia-nemorosa"]').click();
    await tr.ready();
    assert.deepEqual(await at('features.0.plants'), [{ plant: 'hosta-sieboldiana', planted: '2024-05-12' }]);
    for (let i = 0; i < 20 && await source() !== untouched; i++) { await p.keyboard.press('Control+z'); await tr.ready(); }
    assert.equal(await source(), untouched, 'undo takes each change back');
    await pickOne('a');
    await p.locator('#panel .tree-kind').waitFor();

    const spruce = await drawn(), before = await source();
    await p.locator('#panel .tree-kind').scrollIntoViewIfNeeded();
    await p.screenshot({ path: join(shots, `tree-spruce-${size.width}.png`) });

    await press('pine');
    await until('pine_needles');
    const pine = await drawn();
    assert.deepEqual(await item(0), { id: 'a', type: 'tree', shape: 'pine', at: [-4, -4], r: 2, h: 10, name: 'North spruce' });
    assert.match(await source(), /# by the gate/);
    assert.ok(pine.keys.includes('pine_bark') && !pine.keys.includes('conifer'), pine.keys.join());
    assert.ok(pine.low > spruce.low + 2, `the pine's lowest branches are higher: ${spruce.low} -> ${pine.low}`);
    assert.equal(pine.plants, spruce.plants);
    await p.locator('#panel .tree-kind').scrollIntoViewIfNeeded();
    await p.screenshot({ path: join(shots, `tree-pine-${size.width}.png`) });
    await p.keyboard.press('Control+z');
    await until('pine_needles', false);
    await until('conifer');
    assert.equal(await source(), before);
    assert.deepEqual(await drawn(), spruce, 'the spruce is drawn again');

    // several at once, one undo step; the round tree keeps its height as a birch's trunk and a spruce's h
    await select('a', 'b');
    if (size.width <= 820) await p.locator('#panel-tabs [data-tab=properties]').click();
    await p.locator('#panel .tree-kind').waitFor();
    assert.deepEqual(await pressed(), [], 'mixed');
    await p.locator('#panel .tree-kind').scrollIntoViewIfNeeded();
    await p.screenshot({ path: join(shots, `tree-two-${size.width}.png`) });
    await press('birch');
    await until('birch_bark');
    assert.deepEqual([(await item(0)).shape, (await item(0)).trunk, (await item(0)).h], ['birch', 5.8, undefined]);
    assert.deepEqual([(await item(1)).shape, (await item(1)).trunk, (await item(1)).at, (await item(1)).r], ['birch', 1.25, [6, -4], 1.5]);
    await p.keyboard.press('Control+z');
    await until('birch_bark', false);
    assert.equal(await source(), before);
    await p.context().close();
  }

  assert.deepEqual(errors, []);
  console.log('planting: ok, screenshots in ' + shots);
} finally {
  await browser.close();
  server.stop(true);
}
