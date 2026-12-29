// #120: the Stair tool. On small-villa's ground floor: a U stair placed with two clicks climbs to the
// upper floor (one undo step), its run and turn handles change it through stair.set, the 3D view draws
// it, and the inspector's selection follows. Then `edit` with stair.add rebuilds the owner's split-level
// stair hall on a scratch copy of the three-storey fixture (override with STAIRS_HOUSE).
// Run with bun test/browser/stairs.ts (installed Chrome or CHROME_PATH). Screenshots: STAIRS_SHOTS
// (default a temporary folder).
import { strict as assert } from 'node:assert';
import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';

const shots = process.env.STAIRS_SHOTS ?? await mkdtemp(join(tmpdir(), 'stairs-shots-'));
await mkdir(shots, { recursive: true });
const houses = await mkdtemp(join(tmpdir(), 'stairs-houses-'));
await cp(join(import.meta.dir, '../fixtures/viewer/small-villa'), join(houses, 'villa'), { recursive: true });
const server = serveEditor(() => new Map([['villa', join(houses, 'villa')]]));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });
try {
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(server.url + '?example=villa&view=plan&floor=ground');
  const ready = () => page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
  await ready();
  const text = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  const stairs = () => page.evaluate(() => (window as any).studio.ed.raw.floors[0].stairs as any[]);
  const point = (x: number, y: number) => page.evaluate(([x, y]) => {
    const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
    return { x: u + r.left, y: v + r.top };
  }, [x, y]);
  const click = async (x: number, y: number, shift = true) => {
    const p = await point(x, y);
    if (shift) await page.keyboard.down('Alt');        // no snapping: the exact points
    await page.mouse.click(p.x, p.y);
    if (shift) await page.keyboard.up('Alt');
  };
  const initial = await text();
  assert.equal((await stairs()).length, 1, 'small-villa has its hall stair');

  // The tool: U, turning left, 1 m flights, both rails; the foot in the living room, up west.
  await page.keyboard.press('u');
  assert.equal(await page.evaluate(() => (window as any).studio.tools.stairs && document.querySelector('#tools [data-tool=stairs]')!.classList.contains('on')), true, 'U picks the Stair tool');
  await page.selectOption('[aria-label="Stair kind"]', 'u');
  await page.selectOption('[aria-label="Stair turn"]', 'left');
  await page.fill('[aria-label="Stair width"]', '1');
  await page.locator('[aria-label="Stair width"]').press('Tab');
  // a width the tool cannot use is named beside the field, not silently reverted; the tool keeps the last good one
  await page.fill('[aria-label="Stair width"]', '9');
  await page.locator('[aria-label="Stair width"]').press('Tab');
  assert.equal(await page.inputValue('[aria-label="Stair width"]'), '9');
  assert.match((await page.locator('#stair-width-l [role=alert]').textContent())!, /At most 4 m/);
  assert.equal(await page.evaluate(() => (window as any).studio.tools.stairs.width), 1);
  await page.fill('[aria-label="Stair width"]', '1');
  await page.locator('[aria-label="Stair width"]').press('Tab');
  await page.selectOption('[aria-label="Stair railing"]', 'both');
  await click(5.5, 4.0);
  const end = await point(3.2, 4.0);
  await page.keyboard.down('Alt');
  await page.mouse.move(end.x, end.y, { steps: 4 });
  await page.keyboard.up('Alt');
  const tag = await page.evaluate(() => document.querySelector('.tool-labels')?.textContent ?? '');
  assert.match(tag, /\d+ steps · [\d.]+ cm each · rise 2\.70 m → upper/, 'the preview shows the steps and the rise');
  await page.screenshot({ path: join(shots, '1-preview.png') });
  await click(3.2, 4.0);
  await ready();
  let list = await stairs();
  assert.equal(list.length, 2);
  assert.deepEqual(list[1], { rect: [3.2, 2.5, 5.5, 4.5], up: 'w', shape: 'u', turn: 'left', width: 1, landing: 1, rise: 2.7, railing: 'both' });
  assert.equal(await page.evaluate(() => (window as any).studio.ed.selection?.src), 'ground.stairs[1]', 'the new stair is selected');
  await page.screenshot({ path: join(shots, '2-placed-plan.png') });
  await page.click('#undo');
  await ready();
  assert.equal(await text(), initial, 'one undo removes the stair');
  await page.click('#redo');
  await ready();
  assert.equal((await stairs()).length, 2);

  // Handles: drag the run handle (the top of the first flight) 0.3 m further west.
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'ground.stairs[1]' })); });
  await page.keyboard.press('v');
  await page.keyboard.press('u');
  const drag = async (from: [number, number], to: [number, number]) => {
    const a = await point(...from), b = await point(...to);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 3 });
    await page.mouse.move(b.x, b.y, { steps: 3 });
    await page.mouse.up();
    await ready();
  };
  await drag([3.2, 4.0], [2.9, 4.0]);
  list = await stairs();
  assert.deepEqual(list[1].rect, [2.9, 2.5, 5.5, 4.5], 'the run handle lengthens it: ' + JSON.stringify(list[1]));
  // the turn handle (the far side, now at y 2.5) dragged over the first flight: it turns right instead
  await drag([4.2, 2.5], [4.2, 5.6]);
  list = await stairs();
  assert.equal(list[1].turn, 'right', 'the turn handle flips it: ' + JSON.stringify(list[1]));
  assert.deepEqual(list[1].rect, [2.9, 3.5, 5.5, 5.6]);
  await page.screenshot({ path: join(shots, '3-handles-plan.png') });

  // The Stairs section of Properties (#733): the figures, and one stair.set and undo step per control.
  await page.keyboard.press('v');
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'ground.stairs[1]' })); });
  const panel = page.locator('#panel-body');
  const shown = (id: string) => panel.locator(`#${id}`).textContent();
  await panel.locator('#stair-own-steps').waitFor();
  assert.equal(await panel.locator('#stair-own-kind').inputValue(), 'u');
  assert.equal(await panel.locator('#stair-own-up').inputValue(), 'w');
  assert.equal(await shown('stair-own-steps'), '15');
  assert.equal(await shown('stair-own-riser'), '18 cm');
  assert.match((await shown('stair-own-going'))!, /^\d+(\.\d)? cm/);
  const before = await text();
  const step = async (act: () => Promise<unknown>, check: (st: any) => void) => {
    const was = await text();
    await act();
    await ready();
    const now = await text();
    assert.notEqual(now, was, 'the control writes');
    check((await stairs())[1]);
    await page.click('#undo');
    await ready();
    assert.equal(await text(), was, 'one undo step');
    await page.click('#redo');
    await ready();
    assert.equal(await text(), now);
  };
  const field = async (id: string, value: string) => { await panel.locator(`#${id}`).fill(value); await panel.locator(`#${id}`).press('Enter'); };
  await step(() => panel.locator('#stair-own-railing').selectOption('left'), (st) => assert.equal(st.railing, 'left'));
  await step(() => field('stair-own-flights', '8, 7'), (st) => assert.deepEqual(st.flights, [8, 7]));
  await step(() => panel.getByRole('button', { name: 'Left', exact: true }).click(), (st) => assert.equal(st.turn, 'left'));
  await step(() => field('stair-own-width', '90 cm'), (st) => assert.equal(st.width, 0.9));
  await step(() => panel.locator('#stair-own-up').selectOption('n'), (st) => assert.equal(st.up, undefined));
  await step(() => field('stair-own-z', '0.5'), (st) => assert.deepEqual([st.z, st.rise], [0.5, 2.2]));
  await step(() => panel.locator('#stair-own-kind').selectOption('straight'), (st) => assert.deepEqual([st.shape, st.turn, st.width, st.flights], [undefined, undefined, undefined, undefined]));
  // a list that does not fit the stair is said beside the field and nothing is written
  const kept = await text();
  await field('stair-own-flights', '8, 7');
  assert.match((await panel.locator('[role=alert]:visible').first().textContent())!, /One whole number/);
  assert.equal(await text(), kept);
  await field('stair-own-flights', '9');
  await ready();
  assert.match((await panel.locator('[data-stair-warning]').allTextContents()).join(' '), /Steep: each step rises/);
  // the plan's outline goes round the whole stair, not only what stands below the cut
  const outline = await page.evaluate(() => {
    const { ed, vp } = (window as any).studio, marks: any[] = [], set = vp.highlight.set;
    vp.highlight.set = (m: any[], h: any) => { marks.push(...m); return set.call(vp.highlight, m, h); };
    try { ed.drawSelection(); } finally { vp.highlight.set = set; }
    const pos = marks.flatMap((m) => m.meshes).flatMap((m: any) => { m.geometry.computeBoundingBox(); const b = m.geometry.boundingBox; return [[b.min.x, b.min.y], [b.max.x, b.max.y]]; });
    const xs = pos.map((q) => q[0]), ys = pos.map((q) => q[1]);
    return { mode: vp.mode, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map((v) => Math.round(v * 1000) / 1000), rect: ed.raw.floors[vp.floor].stairs[ed.selection.path[3]].rect };
  });
  assert.equal(outline.mode, 'plan');
  assert.deepEqual(outline.box, outline.rect);
  await page.screenshot({ path: join(shots, '4-section.png') });
  assert.notEqual(before, await text());

  // 3D: the stair is built (treads and railings, role stairs).
  await page.keyboard.press('3');
  await ready();
  await page.waitForFunction(() => {
    const names: string[] = [];
    (window as any).studio.vp.scene.traverse((o: any) => names.push(o.name));
    return names.some((n) => /Stairs 2 railing/.test(n));
  }, null, { timeout: 30000 }).catch(() => {});
  const names = await page.evaluate(() => { const n: string[] = []; (window as any).studio.vp.scene.traverse((o: any) => n.push(o.name)); return n.filter((x) => /^Stairs/.test(x)); });
  assert(names.some((n) => /Stairs 2\b/.test(n)), '3D has the stair: ' + names.join(', '));
  await page.screenshot({ path: join(shots, '4-3d.png') });

  // #876: a spiral is drawn out from its pole in one drag; its handles, Properties and one undo step each
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(null); });
  await page.keyboard.press('2');
  await ready();
  await page.waitForFunction(() => (window as any).studio.vp.mode === 'plan');
  await page.keyboard.press('u');
  await page.selectOption('[aria-label="Stair kind"]', 'spiral');
  assert.equal(await page.locator('#stair-width-l').isVisible(), false, 'a spiral has no flights to give a width');
  assert.equal(await page.locator('#stair-degrees-l').isVisible(), true);
  await page.selectOption('[aria-label="Stair turn"]', 'left');
  await page.locator('#stair-outer-rail').check();
  const count = (await stairs()).length, was = await text();
  await page.keyboard.down('Alt');
  await drag([4.4, 1.7], [4.4, 0.7]);
  await page.keyboard.up('Alt');
  const near = (a: number[], b: number[]) => assert(a.every((v, i) => Math.abs(v - b[i]!) < 0.03), `${a} is about ${b}`);
  const last = async () => (await stairs()).at(-1);
  assert.equal((await stairs()).length, count + 1, 'one drag places it');
  let s = await last();
  near(s.rect, [3.4, 0.7, 5.4, 2.7]);
  assert.deepEqual([s.shape, s.turn, s.up, s.railing, s.rise], ['spiral', 'left', 'e', 'right', 2.7]);
  await page.screenshot({ path: join(shots, '6-spiral.png') });
  await page.keyboard.down('Alt');
  await drag([4.4, 0.7], [3.4, 1.7]);          // the end of the turn wound back a quarter
  await page.keyboard.up('Alt');
  assert.equal((await last()).degrees, 270);
  await page.keyboard.press('v');
  await page.evaluate((k) => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: `ground.stairs[${k}]` })); }, count);
  await panel.locator('#stair-own-degrees').waitFor();
  assert.equal(await panel.locator('#stair-own-kind').inputValue(), 'spiral');
  assert.equal(await panel.locator('#stair-own-winders').count(), 0, 'only what means something for a spiral');
  await field('stair-own-degrees', '300');
  await ready();
  assert.equal((await last()).degrees, 300);
  await panel.locator('#stair-own-well').selectOption('square');
  await ready();
  assert.equal((await last()).well_shape, 'square');
  await panel.locator('#stair-under').selectOption('solid');
  await ready();
  assert.equal((await last()).under, 'solid');
  // solid cannot go on under a second turn: refused in words, nothing written
  const solid = await text();
  await field('stair-own-degrees', '450');
  assert.match((await panel.locator('[role=alert]:visible').first().textContent())!, /cannot be solid under the steps/);
  assert.equal(await text(), solid);
  // #875: the same stair as a U on six wedge steps
  await panel.locator('#stair-own-kind').selectOption('uw');
  await ready();
  s = await last();
  assert.deepEqual([s.shape, s.winders, s.landing, s.degrees, s.well_shape], ['u', 6, undefined, undefined, undefined]);
  await panel.locator('#stair-own-winders').selectOption('4');
  await ready();
  assert.equal((await last()).winders, 4);
  // #893: under the steps of several stairs at once, one undo step
  await page.evaluate(() => { const { ed } = (window as any).studio; const all = ed.raw.floors[0].stairs.map((_: any, i: number) => ed.selectionFrom({ src: `ground.stairs[${i}]` })); ed.select(all[0], all.slice(1)); });
  assert.equal(await page.evaluate(() => (window as any).studio.ed.selected.length), count + 1);
  const several = await text();
  await panel.locator('#stair-under').selectOption('closed');
  await ready();
  assert((await stairs()).every((x) => typeof x.under === 'number'), 'all of them: ' + JSON.stringify((await stairs()).map((x) => x.under)));
  await page.click('#undo');
  await ready();
  assert.equal(await text(), several, 'one undo step');
  // Search: the row for the selection, and a kind of stair, which picks the tool with it
  const find = async (words: string, id: string) => {
    await page.keyboard.press('Control+k');
    await page.locator('#find-input').fill(words);
    assert.equal(await page.locator('#find .cmd-row').first().getAttribute('data-command'), id, words);
    await page.keyboard.press('Enter');
    await ready();
  };
  await find('under the steps: open', 'under:open');
  assert((await stairs()).every((x) => x.under === undefined));
  await find('vindeltrappa', 'stair:spiral');
  assert.equal(await page.inputValue('[aria-label="Stair kind"]'), 'spiral');
  await page.keyboard.press('Escape');          // a stair with handles counts as being drawn: Search says so and waits
  await find('kvartssvängd', 'stair:lw');
  assert.deepEqual([await page.inputValue('[aria-label="Stair kind"]'), await page.locator('#stair-wedges').isChecked()], ['l', true]);
  // two clicks place it, three wedge steps in the corner
  await click(2.0, 1.0);
  await click(2.0, 3.6);
  await ready();
  assert.deepEqual([(await last()).shape, (await last()).winders], ['l', 3]);
  await page.screenshot({ path: join(shots, '7-wedges.png') });
  assert.notEqual(await text(), was);

  assert.deepEqual(errors, []);
  console.log('Stair tool: U stair placed to the floor above, undo, run and turn handles, the Stairs section in Properties, 3D passed');
} finally { await browser.close(); server.stop(true); await rm(houses, { recursive: true }); }

// edit with stair.add on a scratch copy of the three-storey house: the stair hall's two stacked U stairs.
const source = process.env.STAIRS_HOUSE ?? join(import.meta.dir, '../fixtures/editor/stacked-floors.yaml');
{
  const dir = await mkdtemp(join(tmpdir(), 'stairs-house-'));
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
    // the stair hall: two stacked U stairs, up west on the north side, a landing at the west end, back east
    const hall = { rect: [2, 2, 4.2, 4.2], up: 'w', shape: 'u', turn: 'left', width: 1.06, landing: 0.93, material: 'oak' };
    const batch = JSON.stringify([
      { op: 'stair.add', floor: 'basement', ...hall, steps: 15, under: 'solid' },
      { op: 'stair.add', floor: 'ground', ...hall, steps: 16, under: 0.25, railing: 'left', railing_material: '#2b2f33' },
    ]);
    const r = await run(['edit', copy, '--write', '--expect', rev], batch);
    assert.equal(r.code, 0, r.out + r.err);
    const changes = JSON.parse(r.out).changes as any[];
    assert.deepEqual(changes.map((c) => [c.id, c.rise, c.to]), [['basement.stairs[0]', 2.6, 'ground'], ['ground.stairs[0]', 2.7, 'upper']]);
    for (const f of ['basement', 'ground']) {
      const shot = await run(['preview', copy, '--fast', '--floor', f, '--focus', `${f}.stairs[0]`, '--out', join(shots, `5-rebuild-${f}.png`)]);
      if (shot.code !== 0) await run(['preview', copy, '--fast', '--floor', f, '--out', join(shots, `5-rebuild-${f}.png`)]);
    }
    console.log('edit with stair.add rebuilt the stair hall on a scratch copy of the house');
  } finally { await rm(dir, { recursive: true }); }
}
