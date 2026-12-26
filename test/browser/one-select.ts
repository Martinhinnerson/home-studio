// One Select tool (#360): click then drag furniture, walls, doors, stairs and lamps without another tool, and never by accident (#483); Shift, Alt and
// Ctrl during a drag; arrows; copy, paste and duplicate; what draws a square (#773) and what still moves the view (touch, walls in 3D).
// Run with bun run test:one-select (installed Chrome or CHROME_PATH). SHOTS=<folder> saves screenshots.
import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';

const HOUSE = `house: One tool # kept
site: {ground: false, outdoor: [{id: tree, type: tree, at: [11, 2]}]}
floors:
  - id: main
    name: Main
    z: 0
    walls:
      - {from: [0, 0], to: [9, 0], outer: true}
      - {from: [9, 0], to: [9, 6], outer: true}
      - {from: [9, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
      - {from: [5, 0], to: [5, 6], openings: [{type: door, offset: 4, width: 0.9}]}
    rooms:
      - {key: living, name: Living, rects: [[0, 0, 5, 6]], floor: wood_floor}
      - {key: bedroom, name: Bedroom, rects: [[5, 0, 9, 6]], floor: wood_floor}
    furniture:
      - {id: chair, type: chair, name: Chair, at: [2, 2]} # preserve
      - {id: tv, type: box, name: TV, at: [2, 4], size: [1, 0.4, 0.5], entity: media_player.tv}
      - {id: bed, type: bed, name: Bed, at: [7, 4]}
    stairs:
      - {rect: [6, 0.5, 8.5, 1.4], up: e}
    lamps:
      - {kind: ceiling, at: [1, 5], entity: light.living}
  - id: upper
    name: Upper
    z: 2.8
    walls: [[0, 0, 9, 0], [9, 0, 9, 6], [9, 6, 0, 6], [0, 6, 0, 0]]
    rooms: []
`;
const folder = await mkdtemp(join(tmpdir(), 'one-select-'));
await Bun.write(join(folder, 'house.yaml'), HOUSE);
const server = serveEditor(() => new Map([['one', folder]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(async (error) => { server.stop(true); await rm(folder, { recursive: true }); throw error; });

try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true });
  const page = await context.newPage(), errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const shot = async (name: string) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, name + '.png') }); };
  // an old link to the Move tool still works
  await page.goto(server.url + '?example=one&view=plan&floor=main&tool=move');
  const ready = () => page.waitForFunction(() => (window as any).studio?.ed.ready);
  await ready();
  assert.equal(await page.locator('#tools [data-tool=move]').count(), 0);
  assert.equal(await page.getAttribute('#tools [data-tool=select]', 'aria-pressed'), 'true');
  const at = (x: number, y: number, z = 0) => page.evaluate(([x, y, z]) => {
    const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ() + z]);
    return [u + r.left, v + r.top] as [number, number];
  }, [x, y, z]);
  const state = () => page.evaluate(() => {
    const { ed, vp } = (window as any).studio, f = ed.raw.floors[0];
    return { f, yaml: ed.doc.toString() as string, undo: ed.history.undoStack.length as number, refs: ed.selected.map((s: any) => s.uid ?? s.src ?? `${s.wall}/${s.index}`) as string[],
      view: [...vp.controls.target.toArray(), ...vp.camera.position.toArray()].map((v: number) => Math.round(v * 100)).join() };
  });
  type XY = [number, number];
  /** Drag; `keys` go down after the drag has started, as the rule says. */
  const drag = async (a: XY, b: XY, keys: string[] = []) => {
    const p = await at(...a), q = await at(...b);
    await page.mouse.move(...p);
    await page.mouse.down();
    await page.mouse.move((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, { steps: 3 });
    for (const k of keys) await page.keyboard.down(k);
    await page.mouse.move(...q, { steps: 3 });
    await page.mouse.up();
    for (const k of keys) await page.keyboard.up(k);
    await ready();
  };
  const click = async (x: number, y: number) => { await page.mouse.click(...await at(x, y)); };
  const none = () => page.evaluate(() => (window as any).studio.ed.select(null));
  const original = (await state()).yaml;
  /** Run, check one undo step was made, and take it back. */
  const once = async (what: string, act: () => Promise<void>, check: (s: Awaited<ReturnType<typeof state>>) => void) => {
    const u = (await state()).undo, view = (await state()).view;
    await act();
    await ready();
    const s = await state();
    assert.equal(s.undo, u + 1, `${what}: one undo step`);
    assert.equal(s.view, view, `${what}: the view stays`);
    assert.match(s.yaml, /# preserve/);
    check(s);
    await page.keyboard.press('Control+z');
    await ready();
    assert.equal((await state()).yaml, original, `${what}: undone`);
  };
  const near = (a: number[], b: number[], tol = 0.06) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) <= tol), `${JSON.stringify(a)} is not ${JSON.stringify(b)}`);

  // --- click first, then drag; a drag on what is not selected moves nothing (#483): it draws a square (#773)
  const pans = async (what: string, act: () => Promise<void>) => {
    const s = await state();
    await act();
    const t = await state();
    assert.equal(t.yaml, original, `${what}: nothing moved`);
    assert.deepEqual([t.undo, t.refs], [s.undo, s.refs], `${what}: no step, the selection stays`);
    assert.notEqual(t.view, s.view, `${what}: the view moved`);
  };
  const squares = async (what: string, a: XY, b: XY) => {
    const s = await state();
    await drag(a, b);
    const t = await state();
    assert.equal(t.yaml, original, `${what}: nothing moved`);
    assert.deepEqual([t.undo, t.view], [s.undo, s.view], `${what}: no step, the view stays`);
  };
  for (const [what, from, to, tap, check] of [
    ['chair', [2, 2], [3, 3], [2, 2], (s) => { near(s.f.furniture[0].at, [3, 3]); assert.deepEqual(s.refs, ['chair']); }],
    ['lamp', [1, 5], [1.5, 4.5], [1, 5], (s) => near(s.f.lamps[0].at, [1.5, 4.5])],
    ['wall', [5, 1.5], [4.5, 1.5], [5, 2.5], (s) => { near(s.f.walls[4].from, [4.5, 0]); near(s.f.walls[4].to, [4.5, 6]); }],
    ['door', [5, 4.45], [5, 3.45], [5, 4.45], (s) => near([s.f.walls[4].openings[0].offset], [3])],
    ['stair', [7.2, 1], [7.2, 2], [7.2, 1], (s) => near(s.f.stairs[0].rect, [6, 1.5, 8.5, 2.4])],
  ] as [string, XY, XY, XY, (s: Awaited<ReturnType<typeof state>>) => void][]) {
    await none();
    await squares(what, from, to);
    await click(...tap);
    assert.equal((await state()).refs.length, 1, `${what} selected`);
    await once(what, () => drag(from, to), check);
  }
  // another thing selected: neither moves
  await click(2, 2);
  await squares('TV beside a selected chair', [2, 4], [2.6, 4.4]);
  // the middle button and Space move the view from the selected thing too
  await click(2, 2);
  await pans('middle button', async () => {
    const p = await at(2, 2);
    await page.mouse.move(...p); await page.mouse.down({ button: 'middle' }); await page.mouse.move(p[0] + 60, p[1] + 30, { steps: 4 }); await page.mouse.up({ button: 'middle' });
  });
  await pans('Space', async () => { await page.keyboard.down('Space'); await drag([2, 2], [2.5, 2.4]); await page.keyboard.up('Space'); });
  // an unsteady click on the selected thing moves nothing
  {
    const p = await at(2, 2);
    await page.mouse.move(...p); await page.mouse.down(); await page.mouse.move(p[0] + 7, p[1], { steps: 3 }); await page.mouse.up();
    assert.equal((await state()).yaml, original);
  }
  // the setting for those who want the old way
  await page.locator('#settings-button').click();
  await page.locator('#drag-any').check();
  await page.keyboard.press('Escape');
  await none();
  await once('chair, with the setting', () => drag([2, 2], [3, 3]), (s) => near(s.f.furniture[0].at, [3, 3]));
  await page.locator('#settings-button').click();
  await shot('setting');
  await page.locator('#drag-any').uncheck();
  await page.keyboard.press('Escape');
  await none();
  await squares('chair, setting off again', [2, 2], [2.4, 2.4]);
  // the floor draws a square, whether its room is selected or not
  for (let i = 0; i < 2; i++) {
    await squares('the floor', [3.5, 1], [3.8, 1.2]);
    assert.deepEqual((await state()).refs, []);
    // a click on the floor is a click on empty space, a double click selects its room (#366)
    await click(3.5, 1);
    assert.deepEqual((await state()).refs, []);
    await page.mouse.dblclick(...await at(3.5, 1));
    assert.deepEqual((await state()).refs, ['main.rooms[0]']);
  }

  // --- the modifiers, pressed once the drag is under way
  await click(2, 2);
  await once('Shift', () => drag([2, 2], [3, 2.4], ['Shift']), (s) => { near([s.f.furniture[0].at[0]], [3]); assert.equal(s.f.furniture[0].at[1], 2, 'level'); });
  await once('Alt', () => drag([2, 2], [3.013, 2.987], ['Alt']), (s) => assert.ok(s.f.furniture[0].at.some((v: number) => Math.abs(v * 20 - Math.round(v * 20)) > 0.02), 'off the grid'));
  await once('Control', () => drag([2, 2], [3, 3], ['Control']), (s) => {
    assert.deepEqual(s.f.furniture[0].at, [2, 2]);
    near(s.f.furniture[3].at, [3, 3]);
  });
  // a key alone changes the drag under a still pointer
  await click(2, 2);
  const p = await at(2, 2), q = await at(3, 2.4);
  await page.mouse.move(...p); await page.mouse.down(); await page.mouse.move(...q, { steps: 4 });
  const ghost = () => page.evaluate(() => (window as any).studio.tools.select.drag0.to as number[]);
  assert.notEqual((await ghost())[1], 2);
  await page.keyboard.down('Shift');
  assert.equal((await ghost())[1], 2, 'Shift shows at once');
  await page.keyboard.up('Shift');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.equal((await state()).yaml, original, 'Escape drops the drag');
  // Alt held at the press on a wall still takes it away from its neighbours
  await click(5, 2.5);
  await page.keyboard.down('Alt');
  await once('detach', async () => { await drag([5, 1.5], [4.5, 1.5]); await page.keyboard.up('Alt'); }, (s) => near(s.f.walls[4].from, [4.5, 0]));

  // --- arrows
  await click(2, 2);
  await once('arrow', () => page.keyboard.press('ArrowRight'), (s) => assert.deepEqual(s.f.furniture[0].at, [2.05, 2]));
  await once('Shift arrow', () => page.keyboard.press('Shift+ArrowUp'), (s) => assert.deepEqual(s.f.furniture[0].at, [2, 2.5]));
  await click(5, 1.5);
  await once('arrow, wall', () => page.keyboard.press('ArrowLeft'), (s) => { assert.equal(s.f.walls[4].from[0], 4.95); assert.deepEqual(s.refs, ['main.walls[4]']); });
  await click(5, 4.45);
  await once('arrow, door', () => page.keyboard.press('ArrowDown'), (s) => near([s.f.walls[4].openings[0].offset], [3.95], 0.001));

  // --- a typed distance; the digits stay views
  await click(2, 2);
  await page.keyboard.press('Enter');
  await page.keyboard.type('0.5 w');
  await once('distance', () => page.keyboard.press('Enter'), (s) => assert.ok(s.f.furniture[0].at[0] < 1.2));
  await click(2, 2);
  await page.keyboard.press('2');
  assert.equal(await page.evaluate(() => (window as any).studio.vp.mode), 'plan');
  assert.equal(await page.locator('.move-input:visible, #move-input:visible').count(), 0);

  // --- copy, paste, duplicate
  await click(2, 2);
  await page.keyboard.press('Control+c');
  await page.mouse.move(...await at(3.5, 4.5));
  await once('paste', () => page.keyboard.press('Control+v'), (s) => { near(s.f.furniture[3].at, [3.5, 4.5], 0.05); assert.equal(s.refs.length, 1); assert.notEqual(s.refs[0], 'chair'); });
  await click(2, 4);
  await once('duplicate', () => page.keyboard.press('Control+d'), (s) => {
    assert.equal(s.f.furniture[1].entity, 'media_player.tv');
    assert.equal(s.f.furniture[3].entity, undefined, 'the copy has no Home Assistant link');
    assert.deepEqual(s.f.furniture[3].at, [2.5, 3.5]);
  });
  assert.match(await page.textContent('#toast') ?? '', /1 Home Assistant link not copied/);
  await click(5, 1.5);
  await once('wall copy', () => page.keyboard.press('Control+d'), (s) => { assert.equal(s.f.walls.length, 6); assert.equal(s.f.walls[5].from[0], 5.5); });
  await click(5, 4.45);
  await page.keyboard.press('Control+d');
  assert.equal((await state()).yaml, original);
  assert.match(await page.textContent('#toast') ?? '', /copies with its wall/);
  // to another floor
  await click(2, 2);
  await page.keyboard.press('Control+c');
  await page.keyboard.press('PageUp');
  await ready();
  await page.mouse.move(5, 5);
  await page.keyboard.press('Control+v');
  await ready();
  assert.deepEqual(await page.evaluate(() => (window as any).studio.ed.raw.floors[1].furniture.map((i: any) => i.at)), [[2, 2]], 'the same place upstairs');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('PageDown');
  await ready();
  assert.equal((await state()).yaml, original);

  // --- Alt-click goes on from what was selected, though the press takes the top thing first
  await click(2, 2);
  await page.keyboard.down('Alt');
  await click(2, 2);
  await page.keyboard.up('Alt');
  assert.deepEqual((await state()).refs, ['main.rooms[0]']);

  // --- by touch: a drag moves what is selected, else the view
  await none();
  const cdp = await context.newCDPSession(page);
  const swipe = async (a: XY, b: XY, hold = 0) => {
    const p = await at(...a), q = await at(...b);
    const send = (type: any, t?: XY) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: t ? [{ x: t[0], y: t[1], id: 1 }] : [] });
    await send('touchStart', p);
    if (hold) await page.waitForTimeout(hold);
    for (let i = 1; i <= 5; i++) await send('touchMove', [p[0] + ((q[0] - p[0]) * i) / 5, p[1] + ((q[1] - p[1]) * i) / 5]);
    await send('touchEnd');
    await ready();
  };
  const v0 = (await state()).view;
  await swipe([2, 2], [3, 3]);
  assert.equal((await state()).yaml, original);
  assert.notEqual((await state()).view, v0, 'a finger on an unselected chair pans');
  await page.touchscreen.tap(...await at(2, 2));
  await once('touch', () => swipe([2, 2], [3, 3]), (s) => near(s.f.furniture[0].at, [3, 3], 0.05));
  // held for a moment, an unselected thing is taken with the same press
  await none();
  await once('long press', () => swipe([2, 4], [3, 4.5], 600), (s) => { near(s.f.furniture[1].at, [3, 4.5], 0.05); assert.deepEqual(s.refs, ['tv']); });
  await none();
  const v1 = (await state()).view;
  await swipe([3.5, 1], [3.8, 1.4], 600);
  assert.equal((await state()).yaml, original);
  assert.notEqual((await state()).view, v1, 'held on the floor, a finger still pans');

  // --- 3D: the same: what is selected moves, anything else orbits
  await page.keyboard.press('3');
  await ready();
  await page.keyboard.press('Escape');
  await page.keyboard.press('f');
  await page.waitForTimeout(700);
  await shot('3d');
  const chair = await at(2, 2, 0.4), moved = await at(3, 2.5, 0.4), v3 = (await state()).view;
  await page.mouse.move(...chair); await page.mouse.down(); await page.mouse.move(chair[0] + 40, chair[1] + 5, { steps: 5 }); await page.mouse.move(...chair, { steps: 5 }); await page.mouse.up();
  assert.equal((await state()).yaml, original, 'an unselected chair stays in 3D');
  assert.ok(v3);
  await page.mouse.click(...chair);
  assert.deepEqual((await state()).refs, ['chair']);
  await page.mouse.move(...chair); await page.mouse.down(); await page.mouse.move(...moved, { steps: 5 }); await page.mouse.up();
  await ready();
  assert.notDeepEqual((await state()).f.furniture[0].at, [2, 2]);
  await page.keyboard.press('Control+z');
  await ready();
  await page.keyboard.press('Escape');
  const s3 = await state();
  const wall = await page.evaluate(() => {
    const { ed, vp } = (window as any).studio, r = vp.el.getBoundingClientRect();
    for (let y = 80; y < r.height - 120; y += 12) for (let x = 200; x < r.width - 200; x += 12) {
      const s = ed.pickSelection({ clientX: x + r.left, clientY: y + r.top });
      if (s?.kind === 'wall') return [x + r.left, y + r.top] as [number, number];
    }
    return null;
  });
  assert.ok(wall, 'a wall shows in 3D');
  await page.mouse.move(...wall); await page.mouse.down(); await page.mouse.move(wall[0] + 90, wall[1] + 10, { steps: 5 }); await page.mouse.up();
  const s4 = await state();
  assert.equal(s4.yaml, s3.yaml);
  assert.notEqual(s4.view, s3.view, 'a drag on a wall orbits');
  assert.deepEqual(errors, []);
  console.log('One Select tool passed');
} finally {
  await browser.close();
  server.stop(true);
  await rm(folder, { recursive: true });
}
