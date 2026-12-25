// The selection highlight (#373) and floors and ground (#366): one outline round a thing with no inner
// edges, hover, a single click passing a floor or the ground, double click and the room's name tag, the
// Rooms tool and the Site view, drags on a surface, a lost WebGL context. Run with
// bun run test:selection-highlight (installed Chrome or CHROME_PATH). SHOTS=<folder> saves screenshots.
import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';

const HOUSE = `house: Highlight # kept
site:
  ground: false
  features:
    - {id: lawn, type: lawn, points: [[-1, -6], [9, -6], [9, -1], [-1, -1]]}
floors:
  - id: main
    name: Main
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
    rooms:
      - {key: living, name: Living, rects: [[0, 0, 8, 6]], floor: wood_floor}
    furniture:
      - {id: crate, type: box, name: Crate, at: [2.5, 2.5], size: [1.6, 1.2, 0.8]}
`;
const folder = await mkdtemp(join(tmpdir(), 'selection-highlight-'));
await Bun.write(join(folder, 'house.yaml'), HOUSE);
const server = serveEditor(() => new Map([['high', folder], ['workshop', process.cwd() + '/test/fixtures/editor']]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(async (error) => { server.stop(true); await rm(folder, { recursive: true }); throw error; });

try {
  // --- the outline shows in the plan and in 3D, at two widths
  for (const width of [1280, 375]) {
    const page = await browser.newPage({ viewport: { width, height: 840 }, reducedMotion: 'reduce' });
    await page.goto(server.url + '?example=workshop&view=plan');
    await page.waitForFunction(() => (window as any).studio?.ed.ready);
    const viewport = page.locator('#viewport');
    const capture = async () => {
      const screenshot = await viewport.screenshot();
      return page.evaluate(async (data) => {
        const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob());
        const canvas = new OffscreenCanvas(image.width, image.height);
        const context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0);
        const pixels = context.getImageData(0, 0, image.width, image.height).data;
        let accent = 0;
        for (let i = 0; i < pixels.length; i += 4) if (pixels[i] < 70 && pixels[i + 1] > 80 && pixels[i + 1] < 140 && pixels[i + 2] > 225) accent++;
        const { vp } = (window as any).studio;
        const [x, y] = vp.toScreen([3, 2, 0.92]);
        const center = Array.from(context.getImageData(Math.round(x), Math.round(y), 1, 1).data);
        return { accent, center };
      }, screenshot.toString('base64'));
    };
    const planBefore = await capture();
    await viewport.click({ position: await page.evaluate(() => {
      const [x, y] = (window as any).studio.vp.toScreen([3, 2, 0.92]);
      return { x, y };
    }) });
    assert.equal(await page.evaluate(() => (window as any).studio.ed.selection?.kind), 'item');
    const planAfter = await capture();
    assert(planAfter.accent > planBefore.accent + 20, `${width}: an outline in the plan`);
    assert.deepEqual(planAfter.center, planBefore.center);

    await page.locator('#views [data-view="floor"]').click();
    assert.equal(await page.evaluate(() => (window as any).studio.ed.selection?.kind), 'item');
    const selected = await capture();
    // the outline alone taken away (the ring and distances of the selection cross the middle)
    await page.evaluate(() => { const { vp } = (window as any).studio; vp.highlight.set([], null); vp.requestRender(); });
    const bare = await capture();
    assert.deepEqual(selected.center, bare.center, `${width}: the middle of the thing is not covered`);
    await page.keyboard.press('Escape');
    const cleared = await capture();
    assert(selected.accent > cleared.accent + 20, `${width}: an outline in 3D`);
    await page.close();
  }

  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.text().includes('THREE.WebGLProgram')) errors.push(m.text()); });
  await page.goto(server.url + '?example=high&view=floor&floor=main');
  const ready = () => page.waitForFunction(() => (window as any).studio?.ed.ready);
  await ready();
  const shot = async (name: string) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, name + '.png') }); };
  const frames = () => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => done())))));
  const at = (x: number, y: number, z = 0) => page.evaluate(([x, y, z]) => {
    const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ() + z]);
    return [u + r.left, v + r.top] as [number, number];
  }, [x, y, z]);
  const state = () => page.evaluate(() => {
    const { ed, vp } = (window as any).studio;
    const name = (s: any) => s ? s.uid ?? s.src : null;
    return { selected: name(ed.selection), hovered: name(ed.hovered), yaml: ed.doc.toString() as string,
      view: [...vp.controls.target.toArray(), ...vp.camera.position.toArray()].map((v: number) => Math.round(v * 100)).join() };
  });
  const select = (ref: string | null) => page.evaluate((ref) => {
    const { ed } = (window as any).studio;
    ed.select(ref && ed.selectionFrom(ref.includes('.') ? { src: ref } : { uid: ref }));
  }, ref);
  const click = async (x: number, y: number, z = 0) => { await page.mouse.click(...await at(x, y, z)); await frames(); };
  const twice = async (x: number, y: number) => { await page.mouse.dblclick(...await at(x, y)); await frames(); };
  const drag = async (a: [number, number], b: [number, number]) => {
    const p = await at(...a), q = await at(...b);
    await page.mouse.move(...p); await page.mouse.down(); await page.mouse.move(...q, { steps: 6 }); await page.mouse.up();
    await frames();
  };
  const ROOM = 'main.rooms[0]';

  // --- nothing selected costs nothing
  assert.equal(await page.evaluate(() => !!(window as any).studio.vp.highlight.target), false, 'no mask until something is marked');

  // --- one outline, no inner edges: every changed pixel lies along the box's silhouette
  await page.keyboard.press('t');      // Measure: no ring or distances round the selected box
  const grab = async () => (await page.locator('#viewport canvas').screenshot()).toString('base64');
  /** Changed pixels by their distance from the box's silhouette on screen (the hull of its corners). */
  const outline = async (before: string, after: string) => page.evaluate(async ([a, b]) => {
    const { vp } = (window as any).studio;
    const read = async (data: string) => {
      const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob());
      const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, image.width, image.height);
    };
    const [one, two] = [await read(a), await read(b)];
    const scale = one.width / vp.el.clientWidth;
    const corners: [number, number][] = [];
    for (const x of [1.7, 3.3]) for (const y of [1.9, 3.1]) for (const z of [0, 0.8]) corners.push(vp.toScreen([x, y, vp.floorZ() + z]));
    corners.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    const turn = (o: number[], p: number[], q: number[]) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
    const half = (pts: [number, number][]) => {
      const out: [number, number][] = [];
      for (const p of pts) { while (out.length > 1 && turn(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop(); out.push(p); }
      return out.slice(0, -1);
    };
    const hull = [...half(corners), ...half([...corners].reverse())];
    const away = (x: number, y: number) => Math.min(...hull.map((p, i) => {
      const q = hull[(i + 1) % hull.length], dx = q[0] - p[0], dy = q[1] - p[1];
      const t = Math.max(0, Math.min(1, ((x - p[0]) * dx + (y - p[1]) * dy) / (dx * dx + dy * dy)));
      return Math.hypot(x - p[0] - t * dx, y - p[1] - t * dy);
    }));
    let on = 0, off = 0;
    for (let y = 0; y < one.height; y++) for (let x = 0; x < one.width; x++) {
      const i = (y * one.width + x) * 4;
      if (Math.abs(one.data[i] - two.data[i]) + Math.abs(one.data[i + 1] - two.data[i + 1]) + Math.abs(one.data[i + 2] - two.data[i + 2]) < 40) continue;
      if (away((x + 0.5) / scale, (y + 0.5) / scale) <= 6) on++; else off++;
    }
    const length = hull.reduce((n, p, i) => n + Math.hypot(hull[(i + 1) % hull.length][0] - p[0], hull[(i + 1) % hull.length][1] - p[1]), 0);
    return { on, off, length: length * scale };
  }, [before, after]);
  await frames();
  const bare = await grab();
  await select('crate');
  await frames();
  await shot('highlight-box');
  const lined = await grab();
  const found = await outline(bare, lined);
  assert(found.on > found.length * 2, `an outline at least 2 device px wide round the box: ${JSON.stringify(found)}`);
  assert.equal(found.off, 0, `no edge inside the silhouette or away from it: ${JSON.stringify(found)}`);

  // --- a lost context comes back with the outline
  await page.evaluate(async () => {
    const lose = (window as any).studio.vp.renderer.getContext().getExtension('WEBGL_lose_context');
    lose.loseContext();
    await new Promise((done) => setTimeout(done, 100));
    lose.restoreContext();
    await new Promise((done) => setTimeout(done, 500));
  });
  await frames();
  const back = await grab();
  await select(null);
  await frames();
  const after = await outline(await grab(), back);
  assert(after.on > after.length * 2, `the outline after a lost context: ${JSON.stringify(after)}`);

  // --- hover: a thing lightly, a floor or the ground not at all
  await page.keyboard.press('v');
  await select(null);
  await page.mouse.move(...await at(2.5, 2.5, 0.8));
  await page.waitForFunction(() => (window as any).studio.ed.hovered?.uid === 'crate', null, { timeout: 4000 });
  await shot('highlight-hover');
  for (const p of [[6, 3], [6, -3]] as const) {
    await page.mouse.move(...await at(p[0], p[1]));
    await frames();
    assert.equal((await state()).hovered, null, `hover passes the floor and the lawn: ${p}`);
  }

  // --- 3D: a single click on the floor or the lawn is a click on empty space, a double click selects
  for (const [p, ref] of [[[6, 3], ROOM], [[6, -3], 'lawn']] as const) {
    await select('crate');
    await click(p[0], p[1]);
    assert.equal((await state()).selected, null, `a click on ${ref} clears the selection`);
    await page.waitForTimeout(600);      // not the second half of a double click
    await twice(p[0], p[1]);
    assert.equal((await state()).selected, ref, `a double click selects ${ref}`);
    await shot('highlight-' + ref.replace(/\W+/g, '-'));
    const before = await state();
    await drag([p[0], p[1]], [p[0] - 1, p[1] + 0.5]);
    const moved = await state();
    assert.notEqual(moved.view, before.view, `a drag on the selected ${ref} moves the view`);
    assert.equal(moved.yaml, before.yaml, `and not ${ref}`);
    await page.keyboard.press('f');
    await frames();
  }

  // --- the Rooms tool selects with one click
  await select(null);
  await page.keyboard.press('g');
  await click(6, 3);
  assert.equal((await state()).selected, ROOM, 'the Rooms tool');
  await page.keyboard.press('v');

  // --- the plan: the floor passes, the room's name tag takes the room
  await select(null);
  await page.keyboard.press('2');
  await ready();
  await frames();
  await click(6, 1);
  assert.equal((await state()).selected, null, 'the floor in the plan');
  await page.locator('.room-tag').click({ force: true });
  await frames();
  assert.equal((await state()).selected, ROOM, 'the name tag');
  await shot('highlight-plan-room');
  await select(null);
  await twice(6, 1);
  assert.equal((await state()).selected, ROOM, 'a double click in the plan');

  // --- the Site view selects ground with one click
  await page.keyboard.press('1');
  await ready();
  await select(null);
  await page.locator('#frame').click();
  await frames();
  await click(6, -3);
  assert.equal((await state()).selected, 'lawn', 'the Site view');
  assert.deepEqual(errors, []);
  console.log('Selection highlight: one outline with no inner edges, hover, floors and ground by double click or name tag');

  // --- a wall whose window has a curtain: the wall is outlined, not the hidden curtain (#594)
  {
    await Bun.write(join(folder, 'house.yaml'), HOUSE.replace('to: [8, 0], outer: true}', 'to: [8, 0], outer: true, openings: [{type: window, offset: 1, width: 2, covering: {type: curtain, material: linen}}]}'));
    const page = await browser.newPage({ viewport: { width: 1280, height: 840 }, reducedMotion: 'reduce' });
    await page.goto(server.url + '?example=high');
    await page.waitForFunction(() => (window as any).studio?.ed.ready);
    const wide = await page.evaluate(() => {
      const { ed, vp } = (window as any).studio;
      const src = ed.house.floors[0].walls[0].src;
      ed.select({ kind: 'wall', path: ed.doc.pathOf(src), src });
      let lo = Infinity, hi = -Infinity, hung = 0;
      vp.objectsWhere((x: any) => { if (x.src === src && x.role === 'window') hung++; return false; });
      for (const m of vp.highlight.selected) for (const mesh of m.meshes) {
        mesh.updateWorldMatrix(true, false);
        mesh.geometry.computeBoundingBox();
        const b = mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld);
        lo = Math.min(lo, b.min.x); hi = Math.max(hi, b.max.x);
      }
      return { width: hi - lo, hung };
    });
    assert.ok(wide.hung > 0, 'the curtain carries the src of its wall');
    assert.ok(wide.width >= 8, `the whole wall is outlined, not ${wide.width} m of it`);
    await page.close();
  }
} finally {
  await browser.close();
  server.stop(true);
  await rm(folder, { recursive: true });
}
