// #118: furniture through commands. Placing from the Furniture tab (a built-in and a Library model) is one
// undo step, size and colour change in Properties (item.set), and `edit` with item.add furnishes a scratch
// copy of a real house. Run with bun test/browser/items.ts (installed Chrome or CHROME_PATH).
// Screenshots go to ITEMS_SHOTS (default: a temporary folder).
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';
import { pressInShow } from './show-open.ts';

const shots = process.env.ITEMS_SHOTS ?? process.env.SHOTS ?? await mkdtemp(join(tmpdir(), 'items-shots-'));
await mkdir(shots, { recursive: true });
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });
try {
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(server.url + '?example=workshop&view=plan');
  const ready = () => page.waitForFunction(() => (window as any).studio?.ed.ready);
  await ready();
  const text = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  const furniture = () => page.evaluate(() => (window as any).studio.ed.raw.floors[0].furniture as any[]);
  const point = (x: number, y: number) => page.evaluate(([x, y]) => {
    const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
    return { x: u + r.left, y: v + r.top };
  }, [x, y]);
  const initial = await text();

  // A built-in from the Furniture tab: one click in the view, one undo step.
  await page.click('#panel-tabs [data-tab=furniture]');
  await page.click('[data-place="sofa"]');
  let p = await point(1.5, 3);
  await page.mouse.click(p.x, p.y);
  await ready();
  let list = await furniture();
  assert.equal(list.length, 2);
  assert.deepEqual({ type: list[1].type, id: list[1].id, name: list[1].name, at: list[1].at }, { type: 'sofa', id: 'sofa-1', name: 'Sofa 1', at: [1.5, 3] });
  await page.click('#undo');
  assert.equal(await text(), initial, 'one undo removes the sofa');
  await page.click('#panel-tabs [data-tab=furniture]');
  await page.click('[data-place="sofa"]');
  p = await point(1.5, 3);
  await page.mouse.click(p.x, p.y);
  await ready();

  // A Library model: a box with model and the measured size; one undo step.
  const withSofa = await text();
  const placeCabinet = async () => {
    await page.click('#panel-tabs [data-tab=furniture]');
    await page.click('[data-model="lib:cabinet-blue"]');
    const q = await point(4.5, 1);
    await page.mouse.click(q.x, q.y);
    await ready();
    // a Library model is measured and placed asynchronously: ready() can be true before the item exists (a race under parallel load)
    await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].furniture.some((f: any) => f.model === 'lib:cabinet-blue') && (window as any).studio.ed.selection?.uid);
  };
  await placeCabinet();
  await page.click('#undo');
  await page.waitForFunction((t) => (window as any).studio.ed.doc.toString() === t, withSofa).catch(() => {});
  assert.equal(await text(), withSofa, 'one undo removes the library model');
  await placeCabinet();
  list = await furniture();
  const cab = list.find(f => f.model === 'lib:cabinet-blue');
  assert(cab, 'library model placed: ' + JSON.stringify(list));
  assert.equal(cab.type, 'box');
  assert(Array.isArray(cab.size) && cab.size.length === 3, 'measured size');
  await page.screenshot({ path: join(shots, '1-placed.png') });

  // #341 Recently placed: what was really placed (the Library model at its size, not a plain box), newest first,
  // once each; a cancelled placement is not remembered; a click places the same again.
  const recent = async () => {
    await page.click('#panel-tabs [data-tab=furniture]');
    return page.locator('.library [data-recent]').evaluateAll((l) => l.map((b) => (b as HTMLElement).dataset.recent!));
  };
  const cabKey = `box|lib:cabinet-blue|${cab.size.join('x')}`;
  assert.deepEqual(await recent(), [cabKey, 'sofa||']);
  await page.click('[data-place="bed"]');
  await page.keyboard.press('Escape');
  assert.deepEqual(await recent(), [cabKey, 'sofa||'], 'a cancelled placement is not remembered');
  const card = page.locator(`[data-recent="${cabKey}"]`);
  assert.equal(await card.locator('b').textContent(), await page.locator('.card[data-model="lib:cabinet-blue"]:not([data-recent]) b').last().textContent(), 'its Library name');
  assert.equal(await card.locator('img').count(), 1, 'its own picture');
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, '7-recent.png') });
  const before = (await furniture()).length;
  await page.click('[data-recent="sofa||"]');
  p = await point(1.5, 1.5);
  await page.mouse.click(p.x, p.y);
  await ready();
  assert.deepEqual(await recent(), ['sofa||', cabKey], 'the last placed is first, once');
  await card.click();
  p = await point(4.5, 2.5);
  await page.mouse.click(p.x, p.y);
  await page.waitForFunction((n) => (window as any).studio.ed.raw.floors[0].furniture.length === n, before + 2);
  const again = (await furniture()).at(-1);
  assert.deepEqual([again.type, again.model, again.size], ['box', 'lib:cabinet-blue', cab.size]);
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.undo(); ed.undo(); });
  await ready();
  // an old list of type names still works, an entry that is gone is left out, a broken value breaks nothing
  const store = (v: string) => page.evaluate((v) => localStorage.setItem('home-studio:recent-furniture', v), v);
  const reopen = async () => { await page.click('#panel-tabs [data-tab=properties]'); return recent(); };
  await store(JSON.stringify(['bed', 'gone-type', { type: 'box', model: 'lib:gone' }, { type: 'box', piece: 'gone' }]));
  assert.deepEqual(await reopen(), ['bed||']);
  await store('{broken');
  assert.deepEqual(await reopen(), []);
  assert(await page.locator('[data-place="sofa"]').count(), 'the tab still lists furniture');
  await page.evaluate(() => (window as any).studio.ed.select((window as any).studio.ed.selectionFrom({ uid: (window as any).studio.ed.raw.floors[0].furniture.find((f: any) => f.model === 'lib:cabinet-blue').id })));

  // Properties: size and colour of the (selected) library model go through item.set.
  const uid = await page.evaluate(() => (window as any).studio.ed.selection?.uid as string);
  assert(uid, 'the placed item is selected');
  await page.click('#panel-tabs [data-tab=properties]').catch(() => {});
  const w = page.getByLabel('W × D × H w');
  await w.waitFor();
  await w.fill('1.5');
  await w.press('Tab');
  await ready();
  assert.equal((await furniture()).find(f => f.id === uid)!.size[0], 1.5);
  const colour = page.locator('#properties input[type=color]').first();
  await colour.fill('#aa2233');
  await ready();
  assert.equal((await furniture()).find(f => f.id === uid)!.material, '#aa2233');
  const name = page.getByLabel('Name', { exact: true });
  const named = await name.inputValue();
  assert.match(named, /^Cabinet, tall, blue/, 'a library piece is placed under its own name (#937)');
  await name.fill('Tall cabinet');
  await name.press('Tab');
  await ready();
  assert.equal((await furniture()).find(f => f.id === uid)!.name, 'Tall cabinet');
  await page.screenshot({ path: join(shots, '2-properties.png') });
  await page.click('#undo');
  assert.equal((await furniture()).find(f => f.id === uid)!.name, named, 'a Properties edit is one undo step');

  // #458: furniture taller than the lowered walls stands whole in the floor view, never sliced or capped
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.insert(['floors', 0, 'furniture'], 0, {
    id: 'tallrobe', type: 'closet', name: 'Tall wardrobe', at: [3, 3.6], size: [1.6, 0.6, 2.4], material: '#ff00ff',
  })));
  await ready();
  await page.click('[data-view=floor]');
  await page.evaluate(() => { const { vp } = (window as any).studio; if (vp.wholeWalls) document.querySelector<HTMLElement>('#whole')!.click(); });
  const parts = () => page.evaluate(() => {
    const { vp } = (window as any).studio;
    let meshes = 0, clipped = 0, extra = 0;
    vp.model.traverse((o: any) => {
      let mine = false;
      for (let p = o; p; p = p.parent) if (String(p.userData?.uid ?? '').includes('tallrobe')) mine = true;
      if (!mine || !o.isMesh) return;
      meshes++;
      if ([o.material].flat().some((m: any) => m.clippingPlanes?.length)) clipped++;
      if (!o.userData.uid && o.geometry.type === 'PlaneGeometry') extra++;
    });
    return { meshes, clipped, extra };
  });
  const s1 = await parts();
  assert(s1.meshes > 0 && !s1.clipped && !s1.extra, 'the wardrobe is not cut: ' + JSON.stringify(s1));
  // pixels: its top (2.4 m) is drawn with the walls lowered and with Whole walls
  // highest drawn magenta pixel (screen v) against where the cut height and the 2.4 m top of the box project
  const topPixel = () => page.evaluate(() => {
    const { vp } = (window as any).studio;
    vp.renderer.render(vp.scene, vp.camera);
    const fz = vp.floorZ(), cut = vp.floors[vp.floor].cut;
    const corners = (z: number) => [[2.2, 3.3], [3.8, 3.3], [2.2, 3.9], [3.8, 3.9]].map(([x, y]) => vp.toScreen([x, y, fz + z])[1]);
    const c = document.createElement('canvas'); c.width = vp.renderer.domElement.width; c.height = vp.renderer.domElement.height;
    const g = c.getContext('2d')!; g.drawImage(vp.renderer.domElement, 0, 0);
    const k = c.width / vp.el.clientWidth, d = g.getImageData(0, 0, c.width, c.height).data;
    let top = 1e9;
    for (let y = 0; y < c.height && top === 1e9; y++) for (let x = 0; x < c.width; x++) {
      const i = (y * c.width + x) * 4;
      if (d[i] > 150 && d[i + 2] > 150 && d[i + 1] < 90) { top = y / k; break; }
    }
    return { top, cutV: Math.min(...corners(cut)), topV: Math.min(...corners(2.4)) };
  });
  const whole = (px: Awaited<ReturnType<typeof topPixel>>) => px.top < px.cutV - 20 && Math.abs(px.top - px.topV) < 8;
  const cutPx = await topPixel();
  await page.screenshot({ path: join(shots, '5-walls-lowered.png') });
  assert(whole(cutPx), 'drawn to its top over the lowered walls: ' + JSON.stringify(cutPx));
  await pressInShow(page, '#whole');
  const wholePx = await topPixel();
  await page.screenshot({ path: join(shots, '6-furniture-whole.png') });
  assert(whole(wholePx), 'and with Whole walls: ' + JSON.stringify(wholePx));
  await pressInShow(page, '#whole');
  await page.click('#undo');
  assert.deepEqual(errors, []);
  console.log('Furniture tab placement, undo, Properties size/colour/name through item.set passed');
} finally { await browser.close(); server.stop(true); }

// edit with item.add on a scratch copy of the three-storey house: a sofa and table in the basement, a bed upstairs.
const source = process.env.ITEMS_HOUSE ?? join(import.meta.dir, '../fixtures/editor/stacked-floors.yaml');
{
  const dir = await mkdtemp(join(tmpdir(), 'items-house-'));
  const copy = join(dir, 'house.yaml');
  await Bun.write(copy, await Bun.file(source).text());
  const run = async (args: string[], stdin?: string) => {
    const p = Bun.spawn(['bun', join(import.meta.dir, '../../src/cli/main.ts'), ...args], { stdin: stdin ? new Blob([stdin]) : undefined, stdout: 'pipe', stderr: 'pipe' });
    const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
    await p.exited;
    return { out, err, code: p.exitCode };
  };
  try {
    const rev = JSON.parse((await run(['inspect', copy])).out).revision as string;
    const batch = JSON.stringify([
      { op: 'item.add', floor: 'basement', type: 'sofa', name: 'Sofa', at: [4, 4], rot: 180, size: [2.917, 0.818, 0.82], material: '#8a8f98', as: 'sofa' },
      { op: 'item.add', floor: 'basement', type: 'table', name: 'Coffee table', at: [4, 3], size: [0.972, 0.486, 0.36], material: '#b08a5a' },
      { op: 'item.add', floor: 'upper', type: 'bed', name: 'Bed', at: [3, 2], rot: 180, size: [1.929, 2.107, 0.95], material: '#e8e4dc' },
    ]);
    const r = await run(['edit', copy, '--write', '--expect', rev], batch);
    assert.equal(r.code, 0, r.out + r.err);
    const after = await Bun.file(copy).text();
    for (const id of ['basement:sofa:sofa', 'basement:table:coffee-table', 'upper:bed:bed']) assert(JSON.parse(r.out).changes.some((c: any) => c.id === id), `${id} in ${r.out}`);
    assert(after.includes('Coffee table') && after.includes('type: bed'));
    const shot = await run(['preview', copy, '--fast', '--floor', 'basement', '--out', join(shots, '3-basement.png')]);
    assert.equal(shot.code, 0, shot.out + shot.err);
    const upper = await run(['preview', copy, '--fast', '--floor', 'upper', '--out', join(shots, '4-upper.png')]);
    assert.equal(upper.code, 0, upper.out + upper.err);
    console.log('edit with item.add furnished a scratch copy of the house');
  } finally { await rm(dir, { recursive: true }); }
}
