// Walls and rooms move together (#214): dragging a shared wall reshapes both rooms, dragging a room's
// edge or corner takes the walls and neighbours along, with a preview from the same command.
// Run with bun run test:room-walls (installed Chrome or CHROME_PATH). SHOTS=<folder> saves screenshots.
import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';

const HOUSE = `house: Room walls # kept
site: {ground: false}
floors:
  - id: main
    name: Main
    z: 0
    walls:
      - {from: [0, 0], to: [9, 0], outer: true}
      - {from: [9, 0], to: [9, 6], outer: true}
      - {from: [9, 6], to: [0, 6], outer: true} # preserve
      - {from: [0, 6], to: [0, 0], outer: true}
      - {from: [5, 0], to: [5, 6], openings: [{type: door, offset: 4, width: 0.9}]}
      - {from: [0, 6], to: [0, 9], outer: true}
      - {from: [0, 9], to: [9, 9], outer: true}
      - {from: [9, 9], to: [9, 6], outer: true}
    rooms:
      - {key: living, name: Living, rects: [[0, 0, 5, 6]], floor: wood_floor}
      - {key: bedroom, name: Bedroom, rects: [[5, 0, 9, 6]], floor: wood_floor}
      - {key: loft, name: Loft, rects: [[0, 6, 9, 9]], floor: wood_floor}
`;
const folder = await mkdtemp(join(tmpdir(), 'room-walls-'));
await Bun.write(join(folder, 'house.yaml'), HOUSE);
const server = serveEditor(() => new Map([['rooms', folder]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(async (error) => { server.stop(true); await rm(folder, { recursive: true }); throw error; });

try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage(), errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const shot = async (name: string) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, name + '.png') }); };
  await page.goto(server.url + '?example=rooms&view=plan&floor=main');
  const ready = () => page.waitForFunction(() => (window as any).studio?.ed.ready);
  await ready();
  const at = (x: number, y: number) => page.evaluate(([x, y]) => {
    const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
    return [u + r.left, v + r.top] as [number, number];
  }, [x, y]);
  const state = () => page.evaluate(() => {
    const { ed } = (window as any).studio, f = ed.raw.floors[0];
    return { f, yaml: ed.doc.toString() as string, undo: ed.history.undoStack.length as number, refs: ed.selected.map((s: any) => s.src) as string[] };
  });
  /** The previews and tags a tool shows now, and its note. */
  const ov = () => page.evaluate(() => {
    const o = (window as any).studio.tools.rooms.ov;      // one overlay, shared by the tools
    return { names: o.names() as string[], note: o.noteText as string | null, tags: Object.fromEntries(o.names().map((n: string) => [n, o.tagText(n)])) as Record<string, string> };
  });
  /** Wait for a tag to read so: the preview follows the pointer a moment behind. */
  const reads = (name: string, text: string) => page.waitForFunction(([n, t]) => (window as any).studio.tools.rooms.ov.tagText(n) === t, [name, text], { timeout: 5000 });
  type XY = [number, number];
  /** Press at a and drag to b; the button stays down. */
  const hold = async (a: XY, b: XY) => {
    const p = await at(...a), q = await at(...b);
    await page.mouse.move(...p);
    await page.mouse.down();
    await page.mouse.move((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, { steps: 3 });
    await page.mouse.move(...q, { steps: 3 });
  };
  const click = async (x: number, y: number) => { await page.mouse.click(...await at(x, y)); };
  const original = (await state()).yaml;
  const rects = (s: Awaited<ReturnType<typeof state>>) => s.f.rooms.map((r: any) => r.rects[0]);
  /** Run, check one undo step was made, and take it back. */
  const once = async (what: string, act: () => Promise<void>, check: (s: Awaited<ReturnType<typeof state>>) => void) => {
    const u = (await state()).undo;
    await act();
    await ready();
    const s = await state();
    assert.equal(s.undo, u + 1, `${what}: one undo step`);
    assert.match(s.yaml, /# preserve/);
    check(s);
    await page.keyboard.press('Control+z');
    await ready();
    assert.equal((await state()).yaml, original, `${what}: undone`);
  };
  const near = (a: number[], b: number[], tol = 0.06) => assert.ok(a.length === b.length && a.every((v, i) => Math.abs(v - b[i]!) <= tol), `${JSON.stringify(a)} is not ${JSON.stringify(b)}`);
  const door = (s: Awaited<ReturnType<typeof state>>) => assert.deepEqual(s.f.walls[4].openings, [{ type: 'door', offset: 4, width: 0.9 }], 'the door stays');

  // Areas are inside the walls (#712): outer walls are 0.3 m and the shared one 0.12 m, on the rooms' outlines. Living is
  // (5 - 0.15 - 0.06) x (6 - 0.3) = 4.79 x 5.7 = 27.30 and Bedroom 3.79 x 5.7 = 21.60; with the shared wall at x = 4 they
  // swap (3.79 and 4.79 wide), and at 5.5 they are 5.29 x 5.7 = 30.15 and 3.29 x 5.7 = 18.75.
  // --- the shared wall with Select: both rooms, shown during the drag
  await click(5, 1.5);   // a drag moves what is selected (#483)
  await hold([5, 1.5], [4, 1.5]);
  await reads('move-room-living', '27.30 → 21.60 m²');
  let o = await ov();
  assert.match(o.tags['move-state']!, /2 rooms follow/, JSON.stringify(o));
  assert.equal(o.tags['move-room-living'], '27.30 → 21.60 m²');
  assert.equal(o.tags['move-room-bedroom'], '21.60 → 27.30 m²');
  await shot('wall-drag');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.deepEqual((await ov()).names.filter((n) => n.startsWith('move')), [], 'Escape clears the preview');
  assert.equal((await state()).yaml, original);
  await page.keyboard.press('Escape');
  await once('wall', async () => { await click(5, 1.5); await hold([5, 1.5], [4, 1.5]); await page.mouse.up(); }, (s) => {
    near(s.f.walls[4].from, [4, 0]);
    near(rects(s)[0], [0, 0, 4, 6]);
    near(rects(s)[1], [4, 0, 9, 6]);
    door(s);
  });
  assert.deepEqual((await ov()).names.filter((n) => n.startsWith('move')), []);

  // --- the Rooms tool: an edge takes the wall and the neighbour along
  await page.keyboard.press('Escape');
  await page.click('#tools [data-tool=rooms]');
  await click(2, 2);
  assert.deepEqual((await state()).refs, ['main.rooms[0]']);
  await page.mouse.move(...await at(5, 1.5));
  assert.match((await ov()).tags['room-handle-tag']!, /walls come along/);
  await hold([5, 1.5], [5.5, 1.5]);
  await reads('room-drag-room-bedroom', '21.60 m² → 18.75 m²');
  o = await ov();
  assert.ok(o.names.includes('room-drag-rooms') && o.names.includes('room-drag-walls'), JSON.stringify(o));
  assert.match(o.tags['room-drag-area']!, /27\.30 m² → 30\.15 m² \(\+2\.85\)/);
  assert.equal(o.tags['room-drag-room-bedroom'], '21.60 m² → 18.75 m²');
  await shot('room-edge-drag');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.deepEqual((await ov()).names.filter((n) => n.startsWith('room-drag')), [], 'Escape clears the preview');
  assert.equal((await state()).yaml, original);
  await once('edge', async () => { await hold([5, 1.5], [5.5, 1.5]); await page.mouse.up(); }, (s) => {
    near(s.f.walls[4].from, [5.5, 0]);
    near(rects(s)[0], [0, 0, 5.5, 6]);
    near(rects(s)[1], [5.5, 0, 9, 6]);
    door(s);
    assert.deepEqual(s.refs, ['main.rooms[0]'], 'the room stays selected');
  });

  // --- a corner: its two sides
  await click(2, 2);
  await once('corner', async () => { await hold([5, 6], [5.5, 6.5]); await page.mouse.up(); }, (s) => {
    near(rects(s)[0], [0, 0, 5.5, 6.5]);
    near(rects(s)[1], [5.5, 0, 9, 6.5]);
    near(rects(s)[2], [0, 6.5, 9, 9]);
    door(s);
  });

  // --- closing the neighbour is made and told of: the bedroom stays, under the living room that grew (#914)
  await click(2, 2);
  await once('closed', async () => {
    await hold([5, 1.5], [9, 1.5]);
    await page.mouse.up();
    await page.waitForFunction(() => /breaks a design rule/.test(document.querySelector('#toast')?.textContent ?? ''));
  }, (s) => {
    near(rects(s)[0], [0, 0, 9, 6]);
    near(rects(s)[1], [5, 0, 9, 6]);
  });

  // --- with the setting on it is refused and changes nothing
  const refuse = (on: boolean) => page.evaluate((on) => { const box = document.querySelector<HTMLInputElement>('#refuse-breaks')!; if (box.checked !== on) box.click(); }, on);
  await refuse(true);
  await click(2, 2);
  const u = (await state()).undo;
  await hold([5, 1.5], [9, 1.5]);
  await page.waitForFunction(() => (window as any).studio.tools.rooms.ov.noteText, undefined, { timeout: 5000 });
  await shot('room-refused');
  o = await ov();
  assert.ok(!o.names.includes('room-drag-rooms') && !o.names.includes('room-drag-walls'), JSON.stringify(o));
  await page.mouse.up();
  await ready();
  const s = await state();
  assert.equal(s.yaml, original);
  assert.equal(s.undo, u);
  await refuse(false);
  assert.deepEqual(s.refs, ['main.rooms[0]']);

  // --- a wall drawn from one wall to another splits both (#363); one part then moves on its own
  await page.keyboard.press('Escape');
  await page.click('#tools [data-tool=walls]');
  await click(3, 9);
  await click(3, 6);
  await page.keyboard.press('Escape');
  await ready();
  const drawn = await state();
  assert.equal(drawn.undo, u + 1, 'the wall and its splits are one undo step');
  assert.equal(drawn.f.walls.length, 11, 'the new wall and two split pieces');
  const piece = (s: Awaited<ReturnType<typeof state>>, from: XY, to: XY) => s.f.walls.findIndex((w: any) => [[w.from, w.to], [w.to, w.from]].some(([a, b]) => Math.hypot(a[0] - from[0], a[1] - from[1]) < 0.06 && Math.hypot(b[0] - to[0], b[1] - to[1]) < 0.06));
  const left = piece(drawn, [0, 9], [3, 9]), rightPart = piece(drawn, [3, 9], [9, 9]), stem = piece(drawn, [3, 9], [3, 6]);
  assert.ok(left >= 0 && rightPart >= 0 && stem >= 0, JSON.stringify(drawn.f.walls));
  await hold([6, 9], [6, 9.5]);
  await page.mouse.up();
  await ready();
  const dragged = await state();
  assert.equal(dragged.undo, u + 2);
  near(dragged.f.walls[rightPart].from.concat(dragged.f.walls[rightPart].to), [3, 9.5, 9, 9.5]);
  near(dragged.f.walls[left].from.concat(dragged.f.walls[left].to), [0, 9, 3, 9]);
  near(dragged.f.walls[stem].from.concat(dragged.f.walls[stem].to), [3, 9.5, 3, 6]);
  await shot('part-drag');
  await page.keyboard.press('Control+z');
  await ready();
  assert.equal((await state()).yaml, drawn.yaml, 'drag undone');
  await page.keyboard.press('Control+z');
  await ready();
  assert.equal((await state()).yaml, original, 'drawing undone');

  // --- “Split at joints” for a selected wall
  await page.click('#tools [data-tool=select]');
  await once('split at joints', async () => {
    await click(2, 0);
    await page.click('#selection-button');
    await page.click('#selection-menu [data-action=split]');
  }, (s) => {
    assert.equal(s.f.walls.length, 9);
    near(s.f.walls[0].to, [5, 0]);
    near(s.f.walls[8].from.concat(s.f.walls[8].to), [5, 0, 9, 0]);
    assert.deepEqual(s.refs, ['main.walls[0]'], 'the wall stays selected');
  });
  assert.deepEqual(errors, []);
  console.log('Walls and rooms move together passed');
} finally {
  await browser.close();
  server.stop(true);
  await rm(folder, { recursive: true });
}
