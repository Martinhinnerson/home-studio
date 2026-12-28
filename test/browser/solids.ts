// #223: a selected solid block has a handle on each side face and, in 3D, on the top. A drag pushes that
// face along its normal (one undo step, Escape leaves nothing); the inspector adds recesses and holes.
import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';
import { pressInShow } from './show-open.ts';

const HOUSE = `house: Solids # kept
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0]}
      - {from: [8, 0], to: [8, 5]}
      - {from: [8, 5], to: [0, 5]}
      - {from: [0, 5], to: [0, 0]}
    rooms: [{key: hall, name: Hall, rects: [[0, 0, 8, 5]], floor: wood_floor}]
    blocks:
      - {rect: [1, 1.5, 3, 3], height: 2.2, name: Core} # the core
      - {points: [[5, 1.5], [6.732, 2.5], [6.232, 3.366], [4.5, 2.366]], height: 1.6}
`;
const folder = await mkdtemp(join(tmpdir(), 'solids-'));
await Bun.write(join(folder, 'house.yaml'), HOUSE);
const server = serveEditor(() => new Map([['solids', folder]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(async (error) => { server.stop(true); await rm(folder, { recursive: true }); throw error; });

try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const shot = async (name: string) => { if (process.env.SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: join(process.env.SHOTS, name + '.png') }); } };
  await page.goto(server.url + '?example=solids&view=plan&floor=main');
  /** The model is built from the document as it is. */
  const built = () => page.waitForFunction(() => { const ed = (window as any).studio?.ed; return !!ed?.ready && ed.lastBuild?.revision === ed.revision; });
  await built();
  const yaml = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  const block = (k: number) => page.evaluate((k) => (window as any).studio.ed.raw.floors[0].blocks[k], k);
  const px = () => page.evaluate(() => 1 / (window as any).studio.vp.metresPerPixel() as number);
  const drawn = () => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  const select = async (k: number) => {
    await page.evaluate((k) => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: `main.blocks[${k}]` })); }, k);
    await page.locator('.block-handle:visible').first().waitFor();
    await drawn();             // the handles of the last selection stand until the next frame
  };
  const handles = page.locator('.block-handle:visible');
  const centre = async (side: number | string): Promise<[number, number]> => { const b = (await page.locator(`.block-handle[data-side="${side}"]:visible`).boundingBox())!; return [b.x + b.width / 2, b.y + b.height / 2]; };
  const pull = async (side: number | string, dx: number, dy: number) => {
    const [x, y] = await centre(side);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx / 2, y + dy / 2);
    await page.mouse.move(x + dx, y + dy);
  };
  const release = async () => { await page.mouse.up(); await built(); };
  const undo = async () => { await page.click('#undo'); await built(); };
  const file = await yaml(), m = await px();

  // the plan: a handle per side, a push, one undo step
  await select(0);
  assert.equal(await handles.count(), 4);
  await shot('01-selected-plan');
  await pull(1, 0.52 * m, 4);
  await page.waitForTimeout(150);
  await shot('02-pushing-plan');
  assert.equal(await yaml(), file, 'nothing written while dragging');
  await release();
  { const b = await block(0); assert.ok(Math.abs(b.rect[2] - 3.5) < 0.051, `pushed: ${b.rect}`); assert.deepEqual([b.rect[0], b.rect[1], b.rect[3]], [1, 1.5, 3]); }
  assert.match(await yaml(), /# the core/);
  await undo();
  assert.equal(await yaml(), file, 'one step, back to the exact file');

  // Escape
  await select(0);
  await pull(1, 0.5 * m, 0);
  await page.keyboard.press('Escape');
  await release();
  assert.equal(await yaml(), file);
  assert.ok(await page.locator('#undo').isDisabled(), 'no history entry');

  // too thin is refused: the last allowed size stays and the reason is said
  await select(0);
  await pull(1, -2.6 * m, 0);
  await page.getByText('thinner than 1 cm').first().waitFor();
  await page.keyboard.press('Escape');
  await release();
  assert.equal(await yaml(), file);

  // a turned block: its side moves along its own normal
  await select(1);
  assert.equal(await handles.count(), 4);
  const n = [0.866, 0.5];                          // side 1 faces 30 degrees north of east
  await pull(1, n[0]! * 0.5 * m, -n[1]! * 0.5 * m);
  await shot('03-turned-pushing');
  await release();
  {
    const p = (await block(1)).points as number[][];
    assert.deepEqual([p[0], p[3]], [[5, 1.5], [4.5, 2.366]], 'the other side stays');
    const d = [p[1]![0]! - 6.732, p[1]![1]! - 2.5];
    assert.ok(Math.abs(d[0]! * n[1]! - d[1]! * n[0]!) < 0.003 && Math.abs(Math.hypot(d[0]!, d[1]!) - 0.5) < 0.06, `along its normal: ${d}`);
  }
  await undo();
  assert.equal(await yaml(), file);

  // the inspector: a recess and a hole, each one step
  await select(0);
  await page.getByRole('button', { name: 'Add recess', exact: true }).click();
  await built();
  { const c = (await block(0)).cuts; assert.equal(c.length, 1); assert.ok(c[0].depth > 0); }
  await page.locator('#cut-0-depth').fill('30 cm');
  await page.locator('#cut-0-depth').press('Enter');
  await built();
  assert.equal((await block(0)).cuts[0].depth, 0.3);
  await page.locator('#cut-0-depth').fill('9');
  await page.locator('#cut-0-depth').press('Enter');
  await page.getByText('deeper than the block').first().waitFor();
  assert.equal((await block(0)).cuts[0].depth, 0.3, 'refused');
  await page.getByRole('button', { name: 'Add hole', exact: true }).click();
  await built();
  assert.equal((await block(0)).cuts[1].hole, true);
  await shot('04-recess-and-hole-plan');
  await undo();
  assert.equal((await block(0)).cuts.length, 1);
  await undo();
  await undo();
  assert.equal(await yaml(), file);

  // 3D: a side and the top; a recess and a hole seen
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '3D', exact: true }).click();
  await page.waitForFunction(() => !(window as any).studio.vp.drafting);
  await built();
  await select(0);
  assert.equal(await handles.count(), 5);
  await shot('05-selected-3d');
  /** A drag along the handle's direction on the screen, `by` metres of it. */
  const push3d = async (side: number | string, dir: number[], by: number) => {
    const at = await page.evaluate(([dir, by, side]) => {
      const { vp } = (window as any).studio;
      const el = [...document.querySelectorAll<HTMLElement>('.block-handle')].find((e) => !e.hidden && e.dataset.side === String(side))!;
      const r = el.getBoundingClientRect(), v = vp.el.getBoundingClientRect();
      const top = side === 'top', p = top ? [2, 1.65, 2.2] : [3, 2.25, 0.625];
      const a = vp.toScreen(p), b = vp.toScreen(p.map((x: number, i: number) => x + (dir as number[])[i]! * (by as number)));
      return [r.x + r.width / 2, r.y + r.height / 2, b[0] - a[0], b[1] - a[1], v.x];
    }, [dir, by, side] as const);
    await page.mouse.move(at[0]!, at[1]!);
    await page.mouse.down();
    await page.mouse.move(at[0]! + at[2]! / 2, at[1]! + at[3]! / 2);
    await page.mouse.move(at[0]! + at[2]!, at[1]! + at[3]!);
  };
  await push3d(1, [1, 0, 0], 0.5);
  await page.waitForTimeout(300);
  await shot('06-pushing-side-3d');
  await release();
  { const b = await block(0); assert.ok(b.rect[2] > 3.25 && b.rect[2] < 3.75, `pushed in 3D: ${b.rect}`); }
  await undo();
  await select(0);
  await push3d('top', [0, 0, 1], -0.5);
  await release();
  { const b = await block(0); assert.ok(b.height > 1.45 && b.height < 1.95, `lower: ${b.height}`); assert.deepEqual(b.rect, [1, 1.5, 3, 3]); }
  await undo();
  assert.equal(await yaml(), file);
  await select(0);
  await page.getByRole('button', { name: 'Add recess', exact: true }).click();
  await built();
  await page.getByRole('button', { name: 'Add hole', exact: true }).click();
  await built();
  await shot('07-recess-and-hole-3d');
  // whole walls, to see the block above the floor view's cut
  await pressInShow(page, '#whole');
  await shot('07b-whole-3d');
  // the recess moved to the top, and a hole in the turned block
  await page.locator('#cut-0-face').selectOption('top');
  await built();
  assert.equal((await block(0)).cuts[0].side, 'top');
  await shot('08-top-recess-3d');
  await select(1);
  await page.getByRole('button', { name: 'Add hole', exact: true }).click();
  await built();
  await shot('09-turned-hole-3d');
  for (let i = 0; i < 4; i++) await undo();
  assert.equal(await yaml(), file);

  // a narrow window
  await page.getByRole('button', { name: 'Plan', exact: true }).click();
  await page.waitForFunction(() => (window as any).studio.vp.drafting);
  await select(0);
  await page.getByRole('button', { name: 'Add recess', exact: true }).click();
  await built();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(400);
  await shot('10-phone');
  await page.locator('[data-act=add-hole]').scrollIntoViewIfNeeded().catch(() => {});
  await shot('11-phone-inspector');

  // #859: a chimney drawn once goes through the floors: one selection on each of them, one side handle drag, one fireplace
  await page.setViewportSize({ width: 1280, height: 800 });
  const wall = (a: string, b: string) => `      - {from: ${a}, to: ${b}, outer: true, thickness: 0.3}\n`;
  const walls = `    walls:\n${wall('[0, 0]', '[8, 0]')}${wall('[8, 0]', '[8, 6]')}${wall('[8, 6]', '[0, 6]')}${wall('[0, 6]', '[0, 0]')}`;
  await page.evaluate((text) => { const { ed } = (window as any).studio; ed.load(text, ed.source); },
    `house: Stack\nsite: {ground: false}\nfloors:\n  - id: low\n    z: 0\n    height: 2.4\n${walls}  - id: high\n    z: 2.7\n    height: 2.4\n${walls}  - id: roof\n    name: Roof\n    kind: roof\n    roofs:\n      - {name: Roof, floor: high, type: gable, pitch: 40}\n`);
  await built();
  const chimney = () => page.evaluate(() => (window as any).studio.ed.raw.floors[0].chimneys?.[0]);
  const at = (q: [number, number]) => page.evaluate(([x, y]) => { const { vp } = (window as any).studio, b = vp.el.getBoundingClientRect(), [sx, sy] = vp.toScreen([x, y, vp.floorZ()]); return [b.left + sx, b.top + sy] as [number, number]; }, q);
  const floor = async (key: 'PageUp' | 'PageDown', i: number) => { await page.keyboard.press(key); await page.waitForFunction((i) => (window as any).studio.vp.floor === i, i); await built(); };
  const selected = (src: string) => page.waitForFunction((src) => (window as any).studio.ed.selection?.src === src, src);
  await page.waitForFunction(() => (window as any).studio.vp.floor === 0);
  await page.locator('#tools [data-tool=walls]').click();
  await page.locator('#wall-types button[data-value=block]').click();
  await page.locator('#block-kinds button[data-value=chimney]').click();
  for (const q of [[3.5, 2.5], [4.5, 3.25]] as [number, number][]) await page.mouse.click(...await at(q), { delay: 30 });
  await selected('low.chimneys[0]');
  await built();
  await page.locator('#tools [data-tool=select]').click();
  await page.locator('[data-act=add-fireplace]').click();
  await built();
  assert.equal((await chimney()).openings.length, 1);
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await floor('PageUp', 1);                                  // the same chimney on the floor above
  await page.mouse.click(...await at([4, 2.9]));
  await selected('low.chimneys[0]');
  await handles.first().waitFor();
  await drawn();
  assert.equal(await handles.count(), 4, 'a handle on each side');
  const wide = (await chimney()).size[0];
  await pull(1, 0.5 * await px(), 0);
  await release();
  assert.ok((await chimney()).size[0] > wide + 0.3, 'its east side was dragged from the upper floor');
  await shot('12-chimney-upper-floor');
  await page.locator('#chimney-to').selectOption('low');
  await built();
  assert.equal((await chimney()).to, 'low');

  assert.deepEqual(errors, []);
  console.log('solids: ok');
} finally {
  await browser.close();
  server.stop(true);
  await rm(folder, { recursive: true });
}
