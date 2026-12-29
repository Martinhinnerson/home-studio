// #133 and #132: a stair is cut at the floor's view height like the walls (the part above is hidden in
// the floor view, shown with whole walls and from outside), and the floor above a stair is open over
// it with a balustrade round the opening: in 3D (the room floor is cut, the railing stands on it) and
// in the plan (opening and balustrade). On small-villa, then on a scratch copy of the three-storey fixture (override with STAIRWELL_HOUSE) with the stair hall's two stacked U stairs added by `edit`.
// Run with bun test/browser/stairwell.ts (installed Chrome or CHROME_PATH). Screenshots: STAIRWELL_SHOTS
// (default a temporary folder).
import { strict as assert } from 'node:assert';
import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';
import { pressInShow } from './show-open.ts';

const shots = process.env.STAIRWELL_SHOTS ?? await mkdtemp(join(tmpdir(), 'stairwell-shots-'));
await mkdir(shots, { recursive: true });
const houses = await mkdtemp(join(tmpdir(), 'stairwell-houses-'));
await cp(join(import.meta.dir, '../fixtures/viewer/small-villa'), join(houses, 'villa'), { recursive: true });

// Add the stacked stairs to a scratch house the editor can open.
const source = process.env.STAIRWELL_HOUSE ?? join(import.meta.dir, '../fixtures/editor/stacked-floors.yaml');
const run = async (args: string[], stdin?: string) => {
  const p = Bun.spawn(['bun', join(import.meta.dir, '../../src/cli/main.ts'), ...args], { stdin: stdin ? new Blob([stdin]) : undefined, stdout: 'pipe', stderr: 'pipe' });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  await p.exited;
  return { out, err, code: p.exitCode };
};
{
  await mkdir(join(houses, 'rebuild'), { recursive: true });
  const copy = join(houses, 'rebuild', 'house.yaml');
  await Bun.write(copy, await Bun.file(source).text());
  const rev = JSON.parse((await run(['inspect', copy])).out).revision as string;
  const hall = { rect: [2, 2, 4.2, 4.2], up: 'w', shape: 'u', turn: 'left', width: 1.06, landing: 0.93, material: 'oak' };
  const batch = JSON.stringify([
    { op: 'stair.add', floor: 'basement', ...hall, steps: 15, under: 'solid' },
    { op: 'stair.add', floor: 'ground', ...hall, steps: 16, under: 0.25, railing: 'left', railing_material: '#2b2f33' },
    { op: 'stairwell.set', stair: 'ground.stairs[0]', height: 1.0, material: '#2b2f33' },
  ]);
  const r = await run(['edit', copy, '--write', '--expect', rev], batch);
  assert.equal(r.code, 0, r.out + r.err);
  const changes = JSON.parse(r.out).changes as any[];
  assert.deepEqual(changes.map((c) => c.op), ['stair.add', 'stair.add', 'stairwell.set']);
  assert.equal(changes[2].opens, 'upper', JSON.stringify(changes[2]));
}

const server = serveEditor(() => new Map([['villa', join(houses, 'villa')], ['rebuild', join(houses, 'rebuild')]]));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });
try {
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  page.on('pageerror', e => errors.push(e.message));
  const open = async (example: string, query: string) => {
    await page.goto(`${server.url}?example=${example}&${query}`);
    await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
    await page.waitForTimeout(400);
  };
  /** Name, visible (itself and its parents) and triangle count of every scene object whose name starts with `prefix`. */
  const objects = (prefix: string) => page.evaluate((p) => {
    const out: { name: string; visible: boolean; floor: unknown }[] = [];
    (window as any).studio.vp.scene.traverse((o: any) => {
      if (!o.name?.startsWith(p)) return;
      let v = true;
      for (let q = o; q; q = q.parent) if (!q.visible) v = false;
      out.push({ name: o.name, visible: v, floor: o.userData?.upper });
    });
    return out;
  }, prefix);
  const view = (v: string) => page.click(`#views [data-view=${v}]`).then(() => page.waitForTimeout(500));

  // ---- #133: the ground floor's stair, cut at the floor's view height
  await open('villa', 'view=floor&floor=ground');
  let st = await objects('Stairs 1');
  const lower = st.find((o) => o.name === 'Stairs 1'), upperPart = st.find((o) => o.name === 'Stairs 1 upper');
  assert(lower && upperPart, 'the stair has a part below the cut and one above: ' + JSON.stringify(st));
  assert.equal(lower.visible, true, 'the part below the cut shows in the floor view');
  assert.equal(upperPart.visible, false, 'the part above the cut is hidden in the floor view, as the walls\' are');
  await page.screenshot({ path: join(shots, '1-villa-ground-cut.png') });
  await pressInShow(page, '#whole');
  await page.waitForTimeout(500);
  st = await objects('Stairs 1');
  assert.equal(st.find((o) => o.name === 'Stairs 1 upper')!.visible, true, 'whole walls show the whole stair');
  await page.screenshot({ path: join(shots, '2-villa-ground-whole.png') });
  await pressInShow(page, '#whole');                                    // back to cut
  await page.click('#floors [data-site]');                       // the Site level shows the whole house
  await page.waitForTimeout(500);
  st = await objects('Stairs 1');
  assert.equal(st.find((o) => o.name === 'Stairs 1 upper')!.visible, true, 'the Site level shows the whole stair');
  await page.screenshot({ path: join(shots, '3-villa-outside.png') });
  await page.click('#floors button:not([data-site])');         // back to a floor

  // ---- #132: the upper floor is open over the stair, with a balustrade
  await open('villa', 'view=floor&floor=upper');
  const rail = await objects('Stairwell railing');
  assert.equal(rail.length, 1, 'one balustrade round the opening: ' + JSON.stringify(rail));
  assert.equal(rail[0].visible, true);
  const inWell = () => page.evaluate(() => {
    // triangles of the upper floor's room floors whose centre is over the stair's treads (x 3.65..4.55, y 4.75..7.4)
    let n = 0;
    (window as any).studio.vp.scene.traverse((o: any) => {
      if (!o.isMesh || o.userData?.role !== 'floor' || !o.geometry?.attributes?.position) return;
      let up = false;
      for (let q = o; q; q = q.parent) if (q.userData?.floor === 'upper') up = true;
      if (!up) return;
      const p = o.geometry.attributes.position, idx = o.geometry.index;
      o.updateWorldMatrix(true, false);
      const v = new (o.position.constructor as any)();
      const at = (i: number) => v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld).clone();
      const count = idx ? idx.count : p.count;
      for (let t = 0; t < count; t += 3) {
        const a = at(idx ? idx.getX(t) : t), b = at(idx ? idx.getX(t + 1) : t + 1), c = at(idx ? idx.getX(t + 2) : t + 2);
        const x = (a.x + b.x + c.x) / 3, y = -(a.z + b.z + c.z) / 3;      // three.js: y up, house y is -z
        if (x > 3.7 && x < 4.5 && y > 4.8 && y < 7.3) n++;
      }
    });
    return n;
  });
  assert.equal(await inWell(), 0, 'no room floor over the stair on the upper floor (the cut itself: test/stairwell.test.ts)');
  await page.screenshot({ path: join(shots, '4-villa-upper-3d.png') });
  await view('plan');
  const plan = await page.evaluate(() => ({
    wells: document.querySelectorAll('[data-well]').length,
    src: document.querySelector('[data-well]')?.getAttribute('data-src'),
    heavy: !!document.querySelector('[data-well] path[stroke-width=".035"]'),
  }));
  assert.deepEqual(plan, { wells: 1, src: 'ground.stairs[0]', heavy: true }, 'the plan draws the opening and its balustrade');
  await page.screenshot({ path: join(shots, '5-villa-upper-plan.png') });

  // editing the stair's keys (what stairwell.set writes) redraws: balustrade off, then the opening closed
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'stairs', 0, 'well_rail'], false)));
  await page.waitForFunction(() => (window as any).studio.ed.ready && !document.querySelector('[data-well] path[stroke-width=".035"]'), null, { timeout: 30000 });
  assert.equal(await page.evaluate(() => document.querySelectorAll('[data-well]').length), 1, 'the opening stays without its balustrade');
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'stairs', 0, 'well'], false)));
  await page.waitForFunction(() => (window as any).studio.ed.ready && !document.querySelector('[data-well]'), null, { timeout: 30000 });
  await view('floor');
  assert.equal((await objects('Stairwell railing')).length, 0, 'no balustrade once the floor is closed');
  await page.screenshot({ path: join(shots, '6-villa-upper-closed.png') });

  // ---- #876: over a spiral the opening is round, leaves the floor where one steps off, and follows the stair
  {
    const put = async (d: number, more: object = {}) => {
      await page.evaluate((st) => (window as any).studio.ed.edit((doc: any) => doc.set(['floors', 0, 'stairs', 0], st)), { rect: [3.65, 4.75, 3.65 + d, 4.75 + d], up: 'n', shape: 'spiral', turn: 'left', rise: 2.7, steps: 15, railing: 'right', ...more });
      await page.waitForFunction(() => (window as any).studio.ed.ready && !!document.querySelector('[data-well]'), null, { timeout: 30000 });
    };
    const opening = async () => { const b = await page.locator('[data-well]').first().boundingBox(); return b!.width; };
    await view('plan');
    await put(1.8);
    const small = await opening();
    const lines = await page.evaluate(() => document.querySelector('[data-well] path')!.getAttribute('d')!.split(/[ML]/).length);
    assert(lines > 10, `a round outline: ${lines} points`);
    await page.screenshot({ path: join(shots, '6b-spiral-plan.png') });
    await put(2.2);
    assert(await opening() > small * 1.1, 'the opening follows the diameter');
    await view('floor');
    assert.equal((await objects('Stairwell railing')).length, 1, 'one balustrade round it');
    await page.screenshot({ path: join(shots, '6c-spiral-upper-3d.png') });
  }

  // ---- the three-storey house with the stair hall
  {
    for (const [floor, view3] of [['ground', 'floor'], ['upper', 'floor'], ['upper', 'plan'], ['ground', 'outside']] as const) {
      await open('rebuild', `view=${view3}&floor=${floor}`);
      await page.screenshot({ path: join(shots, `7-rebuild-${floor}-${view3}.png`) });
    }
    await open('rebuild', 'view=floor&floor=upper');
    assert((await objects('Stairwell railing')).length >= 1, 'the three-storey house\'s upper floor has the balustrade');
    await open('rebuild', 'view=floor&floor=ground');
    assert((await objects('Stairwell railing')).length >= 1, 'and its ground floor, round the basement stair');
    await pressInShow(page, '#site');                                   // surroundings off: the floors below stand whole, with their stairs
    const parts = await objects('Stairs');
    assert(parts.filter((o) => /upper$/.test(o.name)).every((o) => !o.visible), 'the ground floor\'s stair parts above the cut are hidden');
    console.log('three-storey house: stair hall cut at the view height, wells with balustrades');
  }
  assert.deepEqual(errors, []);
  console.log('Stairwell: stair cut at the view height, floor open over the stair with a balustrade (3D and plan) passed');
} finally { await browser.close(); server.stop(true); await rm(houses, { recursive: true }); }
