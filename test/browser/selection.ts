// Selections of several things (#209): box, type and room selection, moving them, hiding, isolating, locking,
// cycling through overlapping objects and copying to another floor. Run with bun run test:selection
// (installed Chrome or CHROME_PATH). SHOTS=<folder> saves screenshots.
import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { answerAsks } from './ask.ts';
import { chromium, serveEditor } from './guard.ts';

const HOUSE = `house: Selection # kept
site: {ground: false}
floors:
  - id: main
    name: Main
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 5], outer: true}
      - {from: [8, 5], to: [0, 5], outer: true}
      - {from: [0, 5], to: [0, 0], outer: true}
      - {from: [4, 0], to: [4, 5], openings: [{type: door, offset: 3.5, width: 0.9, door: {name: Inner door, entity: binary_sensor.inner_door}}]}
    rooms:
      - {key: living, name: Living, rects: [[0, 0, 4, 5]], floor: wood_floor}
      - {key: bedroom, name: Bedroom, rects: [[4, 0, 8, 5]], floor: wood_floor}
    furniture:
      - {id: table, type: table, name: Table, at: [2, 2], size: [1.2, 0.8, 0.74]} # preserve
      - {id: rug, type: rug, name: Rug, at: [2, 2], size: [1.6, 1.4, 0.02]}
      - {id: chair_1, type: chair, name: Chair 1, at: [1, 2]}
      - {id: chair_2, type: chair, name: Chair 2, at: [3, 2]}
      - {id: bed, type: bed, name: Bed, at: [6, 3.5]}
    lamps:
      - {kind: ceiling, at: [1, 4.2], entity: light.living}
  - id: upper
    name: Upper
    z: 2.8
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 5], outer: true}
      - {from: [8, 5], to: [0, 5], outer: true}
      - {from: [0, 5], to: [0, 0], outer: true}
    rooms: []
`;
const folder = await mkdtemp(join(tmpdir(), 'selection-'));
await Bun.write(join(folder, 'house.yaml'), HOUSE);
const server = serveEditor(() => new Map([['selection', folder]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(async (error) => { server.stop(true); await rm(folder, { recursive: true }); throw error; });

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const ask = await answerAsks(page), dialogs = ask.asked;
  const shot = async (name: string) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, name + '.png') }); };
  await page.goto(server.url + '?example=selection&view=plan&floor=main');
  const ready = () => page.waitForFunction(() => (window as any).studio?.ed.ready);
  await ready();
  const at = (x: number, y: number, z = 0) => page.evaluate(([x, y, z]) => {
    const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ() + z]);
    return [u + r.left, v + r.top] as [number, number];
  }, [x, y, z]);
  const click = async (x: number, y: number, key?: string) => {
    if (key) await page.keyboard.down(key);
    await page.mouse.click(...await at(x, y));
    if (key) await page.keyboard.up(key);
  };
  const drag = async (a: [number, number], b: [number, number], key?: string) => {
    const p = await at(...a), q = await at(...b);
    if (key) await page.keyboard.down(key);
    await page.mouse.move(...p);
    await page.mouse.down();
    await page.mouse.move((p[0] + q[0]) / 2, (p[1] + q[1]) / 2);
    await page.mouse.move(...q);
    return async () => { await page.mouse.up(); if (key) await page.keyboard.up(key); await ready(); };
  };
  const state = () => page.evaluate(() => {
    const { ed, vp } = (window as any).studio;
    return {
      refs: ed.selected.map((s: any) => s.uid ?? (s.kind === 'opening' ? `${s.wall}.openings[${s.index}]` : s.src)).sort() as string[], yaml: ed.doc.toString() as string, undo: ed.history.undoStack.length as number,
      raw: ed.raw, target: vp.controls.target.toArray().map((v: number) => Math.round(v * 1000)) as number[],
    };
  });
  /** The camera has stopped: a click lands where at() says. */
  const still = async () => {
    const eye = () => page.evaluate(() => (window as any).studio.vp.camera.position.toArray().map((v: number) => v.toFixed(4)).join());
    for (let i = 0, last = ''; i < 40; i++) { const now = await eye(); if (now === last) return; last = now; await page.waitForTimeout(150); }
    throw new Error('the camera did not stop');
  };
  const action = async (name: string) => { await page.click('#selection-button'); await page.click(`#selection-menu [data-action="${name}"]`); };
  const notice = page.locator('#object-states');
  const original = (await state()).yaml;

  // --- a plain drag on the floor draws a square, as does Shift-drag (#773)
  const t1 = (await state()).target;
  let drop = await drag([0.4, 0.8], [3.6, 3.2]);
  await shot('plain-square');
  await drop();
  assert.deepEqual((await state()).target, t1, 'a square does not pan');
  assert.deepEqual((await state()).refs, ['chair_1', 'chair_2', 'rug', 'table']);
  assert.match(await page.textContent('#ctx-sel') ?? '', /^4 selected: 4 items/);
  // the first plain square says once that a drag used to move the drawing
  const tip = page.locator('#toast [data-empty-drag]');
  assert.match(await page.textContent('#toast') ?? '', /now selects\. Hold Space and drag.*Move the drawing instead/);
  assert(await tip.isVisible());
  await shot('tip');
  // a plain square takes the place of what was selected; an empty one and a click clear it
  await (await drag([5.2, 2.2], [6.9, 4.8]))();
  assert.deepEqual((await state()).refs, ['bed']);
  await (await drag([5, 0.5], [5.5, 1]))();
  assert.deepEqual((await state()).refs, []);
  assert.match(await page.textContent('#toast') ?? '', /^Nothing in the box\. Hold Space and drag/);
  await click(6, 3.5);
  await click(5, 1);
  assert.deepEqual((await state()).refs, []);
  // several walls and pieces: round the whole floor
  await still();
  await (await drag([-0.4, -0.4], [8.4, 5.4]))();
  const all = (await state()).refs;
  assert.equal(all.filter((r) => /walls\[\d\]$/.test(r)).length, 5, String(all));
  for (const uid of ['table', 'bed', 'chair_1']) assert(all.includes(uid), uid);
  await shot('plain-square-all');
  // Escape drops a plain square and leaves the selection
  drop = await drag([5, 0.5], [6, 1]);
  await page.keyboard.press('Escape');
  await drop();
  assert.equal((await state()).refs.length, all.length);
  // Space, the middle button and the right button move the view, and leave the selection
  const panned = async (what: string, button: 'left' | 'middle' | 'right') => {
    const t0 = (await state()).target, p = await at(5, 1);
    if (button === 'left') await page.keyboard.down('Space');
    if (button === 'left') assert.equal(await page.evaluate(() => (window as any).studio.vp.el.style.cursor), 'grab');
    await page.mouse.move(...p);
    await page.mouse.down({ button });
    await page.mouse.move(p[0] + 40, p[1] + 30, { steps: 4 });
    await page.mouse.up({ button });
    if (button === 'left') await page.keyboard.up('Space');
    assert.notDeepEqual((await state()).target, t0, `${what} pans`);
    assert.equal((await state()).refs.length, all.length, `${what} keeps the selection`);
    await still();
  };
  await panned('Space-drag', 'left');
  await panned('middle drag', 'middle');
  await panned('right drag', 'right');
  // a finger moves the view
  const cdp = await page.context().newCDPSession(page);
  const swipe = async () => {
    const p = await at(5, 1);
    for (const [type, dx] of [['touchStart', 0], ['touchMove', 20], ['touchMove', 40], ['touchEnd', 0]] as const) {
      await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: p[0] + dx, y: p[1] + dx, id: 1 }] });
    }
  };
  await page.keyboard.press('Escape');
  const t2 = (await state()).target;
  await swipe();
  await still();
  assert.notDeepEqual((await state()).target, t2, 'a finger pans');
  assert.deepEqual((await state()).refs, []);
  // while another mode has the pointer no square starts: a new mode marks its banner
  await page.evaluate(() => { const b = document.createElement('div'); b.id = 'held'; b.dataset.holdsPointer = ''; (window as any).studio.vp.el.append(b); });
  await (await drag([0.4, 0.8], [3.6, 3.2]))();
  await (await drag([0.4, 0.8], [3.6, 3.2], 'Shift'))();
  assert.deepEqual((await state()).refs, []);
  await page.evaluate(() => document.getElementById('held')!.remove());
  // the setting gives the old way back, and is kept
  const setting = async (value: 'pan' | 'select') => {
    await page.click('#settings-button');
    await page.selectOption('#empty-drag', value);
    if (value === 'pan') await shot('setting');
    await page.keyboard.press('Escape');
  };
  await setting('pan');
  await page.reload();
  await ready();
  await still();
  assert.equal(await page.inputValue('#empty-drag'), 'pan');
  const t3 = (await state()).target;
  await (await drag([5, 1], [5.5, 1.5]))();
  assert.notDeepEqual((await state()).target, t3, 'set to move the drawing, a plain drag pans');
  assert.deepEqual((await state()).refs, []);
  await still();
  await (await drag([0.4, 0.8], [3.6, 3.2], 'Shift'))();
  assert.deepEqual((await state()).refs, ['chair_1', 'chair_2', 'rug', 'table'], 'Shift-drag still draws one');
  await page.keyboard.press('Escape');
  await setting('select');
  // "Try a house here…" has the pointer: a drag draws no square
  await page.keyboard.press('Control+k');
  await page.keyboard.type('Try a house here');
  await page.keyboard.press('Enter');
  await page.locator('#try-banner').waitFor();
  await still();
  await (await drag([0.4, 0.8], [3.6, 3.2], 'Shift'))();
  assert.deepEqual((await state()).refs, []);
  await page.keyboard.press('Escape');
  await page.locator('#try-banner').waitFor({ state: 'detached' });
  await page.goto(server.url + '?example=selection&view=plan&floor=main');
  await ready();
  await still();
  // told before: not again after a reload. Untold, on a phone: clear of the selection's bar, and the button sets it
  await (await drag([0.4, 0.8], [3.6, 3.2]))();
  assert.equal(await tip.count(), 0);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.evaluate(() => localStorage.removeItem('home-studio:empty-drag-told'));
  await page.reload();
  await ready();
  await still();
  await (await drag([0.4, 0.8], [3.6, 3.2], 'Shift'))();
  assert.equal(await tip.count(), 0, 'not for a Shift-drag');
  await (await drag([0.4, 0.8], [3.6, 3.2]))();
  await tip.waitFor();
  const [said, bar] = [(await page.locator('#toast').boundingBox())!, (await page.locator('#context-bar').boundingBox())!];
  assert(said.y + said.height <= bar.y || bar.y + bar.height <= said.y, `the tip covers the bar: ${JSON.stringify({ said, bar })}`);
  await shot('tip-390');
  await tip.click();
  assert.equal(await page.inputValue('#empty-drag'), 'pan');
  assert.equal(await page.evaluate(() => localStorage.getItem('home-studio:empty-drag')), 'pan');
  await setting('select');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.reload();
  await ready();
  await still();
  const t4 = (await state()).target;
  drop = await drag([0.4, 0.8], [3.6, 3.2], 'Shift');
  await shot('box');
  await drop();
  assert.deepEqual((await state()).target, t4, 'a box does not pan');
  assert.deepEqual((await state()).refs, ['chair_1', 'chair_2', 'rug', 'table']);
  // Escape abandons a box; to the left it takes what it touches; it adds
  drop = await drag([7.5, 4.5], [5, 2.8], 'Shift');
  await page.keyboard.press('Escape');
  await drop();
  assert.equal((await state()).refs.length, 4);
  await (await drag([6.4, 3.6], [5.8, 3.3], 'Shift'))();
  assert.deepEqual((await state()).refs, ['bed', 'chair_1', 'chair_2', 'rug', 'table']);
  // Shift-click takes out and puts back
  await click(6, 3.5, 'Shift');
  assert.equal((await state()).refs.length, 4);
  assert.match(await page.textContent('#ctx-sel') ?? '', /^4 selected: 4 items/);

  // R turns them together about the first (#360: Select is the Move tool too)
  await page.keyboard.press('r');
  await ready();
  assert.equal((await state()).undo, 1);
  await page.keyboard.press('Control+z');
  await ready();
  assert.equal((await state()).yaml, original);

  // --- type and room
  await click(1, 2);
  await page.keyboard.press('Shift+T');
  assert.deepEqual((await state()).refs, ['chair_1', 'chair_2']);
  await action('room');
  assert.deepEqual((await state()).refs, ['chair_1', 'chair_2', 'main:lamp:living', 'rug', 'table']);
  await click(4, 1);
  assert.deepEqual((await state()).refs, ['main.walls[4]']);
  await page.keyboard.press('Shift+T');
  assert.equal((await state()).refs.length, 5, 'every wall');

  // --- overlapping objects
  await click(2, 2);
  const first = (await state()).refs[0], seen = [first];
  for (let i = 0; i < 3; i++) { await click(2, 2, 'Alt'); seen.push((await state()).refs[0]); }
  assert.deepEqual([...new Set(seen)].sort(), ['main.rooms[0]', 'rug', 'table']);
  assert.equal(seen[3], first, 'round again');
  await action('next');
  assert.equal((await state()).refs[0], seen[1], 'the menu does the same');

  // --- a mixed selection moves in one step
  await click(4, 1);
  await click(6, 3.5, 'Shift');
  await click(5, 1, 'Shift');
  assert.deepEqual((await state()).refs, ['bed', 'main.rooms[1]', 'main.walls[4]']);
  await page.keyboard.press('m');
  assert.equal((await state()).refs.length, 3, 'the selection survives another tool');
  drop = await drag([6, 3.5], [5.5, 3.5]);
  await shot('move');
  await drop();
  let s = await state();
  assert.equal(s.undo, 1, 'one undo step');
  assert.deepEqual([s.raw.floors[0].walls[4].from, s.raw.floors[0].rooms[1].rects, s.raw.floors[0].furniture[4].at], [[3.5, 0], [[3.5, 0, 7.5, 5]], [5.5, 3.5]]);
  assert.match(s.yaml, /# preserve/);
  assert.equal(s.refs.length, 3);
  await page.keyboard.press('ArrowRight');
  await ready();
  assert.equal((await state()).undo, 2, 'arrows nudge it');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await ready();
  assert.equal((await state()).yaml, original);

  // --- locks: a group leaves them, a single one refuses
  await click(1, 2);
  await page.keyboard.press('Shift+L');
  assert.match(await notice.textContent() ?? '', /1 locked/);
  await click(3, 2, 'Shift');
  drop = await drag([3, 2], [3, 1.5]);
  await drop();
  s = await state();
  assert.deepEqual([s.raw.floors[0].furniture[2].at, s.raw.floors[0].furniture[3].at[1] < 2], [[1, 2], true]);
  assert.match(await page.textContent('#toast') ?? '', /1 locked, left in place/);
  await page.keyboard.press('Delete');
  await ready();
  s = await state();
  assert.deepEqual(s.raw.floors[0].furniture.map((f: any) => f.id), ['table', 'rug', 'chair_1', 'bed']);
  assert.deepEqual(s.refs, ['chair_1']);
  await page.keyboard.press('Delete');
  await page.keyboard.press('r');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('v');
  await page.keyboard.press('Delete');
  await page.keyboard.press('r');
  assert.equal((await state()).yaml, s.yaml, 'no key changes a locked chair');
  await notice.getByRole('button', { name: 'Unlock all' }).click();
  assert(await notice.isHidden());
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await ready();
  assert.equal((await state()).yaml, original);

  // --- a hidden wall is no snap target (#375): the same drag and the same clicks, before, hidden and shown again
  await still();
  const bedAt = async () => {
    await click(6, 3.5);
    await (await drag([6, 3.5], [7, 3.5]))();
    const x = (await state()).raw.floors[0].furniture[4].at[0] as number;
    await page.keyboard.press('Control+z');
    await ready();
    await page.keyboard.press('Escape');
    return x;
  };
  const wallFrom = async () => {
    await page.keyboard.press('l');
    await click(7.93, 1.23);
    await click(6, 1.23);
    await ready();
    const from = (await state()).raw.floors[0].walls[5].from as number[];
    await page.keyboard.press('Escape');
    await page.keyboard.press('v');
    await page.keyboard.press('Control+z');
    await ready();
    await page.keyboard.press('Escape');
    return from[0];
  };
  const seen0 = [await bedAt(), await wallFrom()];
  assert.equal(seen0[1], 8, 'a new wall starts on the wall it was pointed at');
  await click(8, 2.5);
  assert.deepEqual((await state()).refs, ['main.walls[1]']);
  await page.keyboard.press('Shift+H');
  await ready();
  const unsnapped = [await bedAt(), await wallFrom()];
  assert(unsnapped[0] !== seen0[0] && unsnapped[1] !== 8, `no snapping to the hidden wall: ${unsnapped} (shown: ${seen0})`);
  // but a wall cannot be drawn on top of it: the check for a wall already there sees hidden ones
  const count = async () => (await state()).raw.floors[0].walls.length as number, before = await count();
  const [end0, end1] = await page.evaluate(() => { const w = (window as any).studio.ed.raw.floors[0].walls[1]; return [w.from, w.to] as [number, number][]; });
  await page.keyboard.press('l');
  await click(end0[0], end0[1]);
  await click(end1[0], end1[1]);
  await ready();
  assert.equal(await count(), before, 'no second wall on the hidden one');
  assert.match(await page.locator('body').innerText(), /already/i);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.keyboard.press('v');
  await notice.getByRole('button', { name: 'Show all' }).click();
  await ready();
  assert.deepEqual([await bedAt(), await wallFrom()], seen0, 'shown again, it snaps again');
  assert.equal((await state()).yaml, original);

  // --- hide and isolate, in the plan and in 3D; nothing is written
  const drawn = (uid: string) => page.locator(`#plan-paper [data-uid="${uid}"]`).count();
  const built = (uid: string) => page.evaluate((uid) => (window as any).studio.vp.objectsWhere((x: any) => x.uid === uid).length, uid);
  await click(2, 2);
  assert.deepEqual((await state()).refs, ['table']);
  await page.keyboard.press('Shift+H');
  await ready();
  assert.deepEqual([await drawn('table'), await built('table'), (await state()).refs], [0, 0, []]);
  await click(2, 2);
  assert.deepEqual((await state()).refs, ['rug'], 'a click goes through to what is under it');
  await action('isolate');
  await ready();
  assert.deepEqual([await drawn('rug'), await drawn('bed'), await built('bed')], [1, 0, 0]);
  await shot('isolated');
  await page.keyboard.press('3');
  await ready();
  assert(await notice.isVisible());
  assert((await built('rug')) > 0);
  await shot('isolated-3d');
  await notice.getByRole('button', { name: 'Show all' }).click();
  await ready();
  assert((await built('bed')) > 0);
  assert(await notice.isHidden());
  assert.equal((await state()).yaml, original);

  // --- 3D: Shift-click adds
  await page.keyboard.press('f');      // it was framed on the rug alone
  await still();
  await click(6, 3.5);
  await still();
  await shot('3d-before');
  await page.keyboard.down('Shift');
  await page.mouse.click(...await at(3, 2, 0.44));      // on the seat: the floor point shows between the legs
  await page.keyboard.up('Shift');
  assert.deepEqual((await state()).refs, ['bed', 'chair_2']);
  await shot('3d');

  // --- to another floor
  await page.keyboard.press('2');
  await page.keyboard.press('Escape');
  await click(1, 2);
  await page.keyboard.press('Shift+G');
  await click(4, 1, 'Shift');
  await page.click('#selection-button');
  await shot('menu');
  await page.keyboard.press('Escape');
  assert(await page.locator('#selection-menu').isHidden());
  await page.click('#selection-button');
  await page.click('#selection-menu [data-floor="upper"]');
  await ready();
  s = await state();
  const [low, up] = s.raw.floors;
  assert.deepEqual(up.furniture.map((f: any) => [f.id, f.at]).sort(), [['chair_3', [1, 2]], ['chair_4', [3, 2]], ['rug_2', [2, 2]], ['table_2', [2, 2]]]);
  assert.deepEqual(up.lamps, [{ kind: 'ceiling', at: [1, 4.2] }]);
  assert.equal(up.walls.length, 5);
  assert.equal(up.walls[4].openings[0].door.entity, undefined);
  assert.equal(low.walls[4].openings[0].door.entity, 'binary_sensor.inner_door');
  assert.equal(s.undo, 1);

  // --- deleting several with a Home Assistant link asks once
  await page.keyboard.press('Delete');
  await ask.until(1);
  await ready();
  s = await state();
  assert.equal(dialogs.length, 1);
  assert.match(dialogs[0]!, /light\.living/);
  assert.deepEqual([s.raw.floors[0].furniture.map((f: any) => f.id), s.raw.floors[0].walls.length, s.undo], [['bed'], 4, 2]);

  assert.equal(s.raw.floors[0].rooms.length, 1, 'the rooms the deleted wall kept apart are one (#451)');

  // --- a phone: the menu fits, and a box can be drawn without Shift
  await page.setViewportSize({ width: 375, height: 700 });
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => { const { vp } = (window as any).studio; return vp.el.clientWidth <= 375 && Math.abs(vp.renderer.domElement.clientWidth - vp.el.clientWidth) < 2; });
  await page.keyboard.press('f');
  await still();
  await click(6, 3.5);
  await page.click('#selection-button');
  const box = (await page.locator('#selection-menu').boundingBox())!;
  assert(box.x >= 0 && box.x + box.width <= 375 && box.y >= 0, JSON.stringify(box));
  await shot('phone');
  await page.click('#selection-menu [data-action="box"]');
  await (await drag([8.4, 5.4], [-0.4, -0.4]))();
  assert.equal((await state()).refs.length, 4 + 1 + 1);   // walls, the one merged room, the bed
  assert.deepEqual(errors, []);
  console.log('Chrome passed box, type, room, overlap, group move, lock, hide, isolate, copy to floor and group delete.');
} finally {
  await browser.close();
  server.stop(true);
  await rm(folder, { recursive: true });
}
