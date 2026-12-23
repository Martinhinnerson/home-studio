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

  // --- the shared wall with Select: both rooms, shown during the drag
  await hold([5, 1.5], [4, 1.5]);
  await reads('move-room-living', '30.00 → 24.00 m²');
  let o = await ov();
  assert.match(o.tags['move-state']!, /2 rooms follow/, JSON.stringify(o));
  assert.equal(o.tags['move-room-living'], '30.00 → 24.00 m²');
  assert.equal(o.tags['move-room-bedroom'], '24.00 → 30.00 m²');
  await shot('wall-drag');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.deepEqual((await ov()).names.filter((n) => n.startsWith('move')), [], 'Escape clears the preview');
  assert.equal((await state()).yaml, original);
  await page.keyboard.press('Escape');
  await once('wall', async () => { await hold([5, 1.5], [4, 1.5]); await page.mouse.up(); }, (s) => {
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
  await reads('room-drag-room-bedroom', '24.00 m² → 21.00 m²');
  o = await ov();
  assert.ok(o.names.includes('room-drag-rooms') && o.names.includes('room-drag-walls'), JSON.stringify(o));
  assert.match(o.tags['room-drag-area']!, /30\.00 m² → 33\.00 m²/);
  assert.equal(o.tags['room-drag-room-bedroom'], '24.00 m² → 21.00 m²');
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

  // --- closing the neighbour is refused and changes nothing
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
  assert.deepEqual(s.refs, ['main.rooms[0]']);
  assert.deepEqual(errors, []);
  console.log('Walls and rooms move together passed');
} finally {
  await browser.close();
  server.stop(true);
  await rm(folder, { recursive: true });
}
