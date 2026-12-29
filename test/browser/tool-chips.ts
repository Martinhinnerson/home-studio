// #198: the Walls, Rooms, Openings and Stairs option bars are chips (the shared builder, #197). Each chip is
// picked and each draw mode draws one item; the hidden native selects still work; at 375 px nothing in the
// bar sticks out past its right edge. Run with bun test/browser/tool-chips.ts. Screenshots: CHIPS_SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';

const shots = process.env.CHIPS_SHOTS ?? await mkdtemp(join(tmpdir(), 'chips-shots-'));
await mkdir(shots, { recursive: true });
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });
try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(server.url + '?example=workshop&view=plan');
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
  const floor = () => page.evaluate(() => (window as any).studio.ed.raw.floors[0]);
  const count = async (k: string) => ((await floor())[k] ?? []).length;
  const pt = (x: number, y: number) => page.evaluate(([x, y]) => {
    const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
    return { x: u + r.left, y: v + r.top };
  }, [x, y]);
  const click = async (x: number, y: number) => { const p = await pt(x, y); await page.mouse.move(p.x, p.y, { steps: 2 }); await page.mouse.click(p.x, p.y); };
  const drag = async (a: [number, number], b: [number, number]) => {
    const p = await pt(...a), q = await pt(...b);
    await page.mouse.move(p.x, p.y); await page.mouse.down(); await page.mouse.move(q.x, q.y, { steps: 6 }); await page.mouse.up();
  };
  const tool = async (name: string) => { await page.locator(`[data-tool=${name}]`).first().evaluate((e: HTMLElement) => e.click()); await settle(); };
  const chip = (group: string, value: string) => page.click(`#${group} button[data-value="${value}"]`);
  const pressed = (group: string) => page.locator(`#${group} button[aria-pressed=true]`).evaluateAll((b) => (b[0] as HTMLElement | undefined)?.dataset.value ?? null);
  const settle = () => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  const box = await page.locator('#viewport').boundingBox();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  for (let i = 0; i < 12; i++) await page.mouse.wheel(0, 300);   // zoom out: the new work sits east and south of the house
  await settle();
  const corner = await pt(24, 10);
  assert(corner.x < box!.x + box!.width - 20 && corner.y < box!.y + box!.height - 120, `zoomed out far enough: ${JSON.stringify(corner)}`);

  // ---- Walls: Inner/Outer/Solid block × Chain/Rectangle, thickness presets and the custom field ------
  await tool('walls');
  assert.equal(await pressed('wall-types'), 'inner');
  assert.equal(await pressed('wall-modes'), 'chain');
  let walls = await count('walls');
  await click(8, 0); await click(10, 0); await click(10, 2); await page.keyboard.press('Escape');
  assert.equal(await count('walls'), walls + 2, 'chain: one wall per segment');
  walls = await count('walls');
  await chip('wall-modes', 'rect');
  await chip('wall-types', 'outer');
  assert.equal(await page.inputValue('#wall-type'), 'outer');
  await chip('wall-presets', '0.2');
  assert.equal(await page.inputValue('#wall-t'), '0.2');
  await click(12, 0); await click(14, 2);
  assert.equal(await count('walls'), walls + 4, 'rectangle: four walls');
  const w = (await floor()).walls.at(-1);
  assert.equal(w.outer, true); assert.equal(w.thickness, 0.2);
  await page.fill('#wall-t', '0.15');
  assert.equal(await pressed('wall-presets'), null, 'a custom thickness presses no preset');
  await page.fill('#wall-t', '0.12');
  assert.equal(await pressed('wall-presets'), '0.12');
  await chip('wall-presets', '');
  assert.equal(await page.inputValue('#wall-t'), '');
  await chip('wall-types', 'block');
  assert.equal(await pressed('wall-types'), 'block');
  assert(await page.locator('#wall-modes').isHidden(), 'a block has no draw modes');
  assert(await page.locator('#wall-presets').isHidden(), 'nor a thickness');
  assert.equal(await page.inputValue('#block-h'), '1.1', 'it asks for the height, with a low wall\'s to start from (#888)');
  const blocks = await count('blocks');
  await click(16, 1);
  await click(17, 2);
  assert.equal(await count('blocks'), blocks + 1, 'solid block: one block');
  assert.equal((await floor()).blocks.at(-1).height, 1.1);
  await chip('block-heights', '');
  await click(18, 1); await click(19, 2);
  assert.equal((await floor()).blocks.at(-1).height, undefined, 'full height: the ceiling\'s');
  await chip('block-heights', '1.1');
  await page.selectOption('#wall-type', 'inner');            // the native select moves the chips
  assert.equal(await pressed('wall-types'), 'inner');
  assert(await page.locator('#wall-modes').isVisible());
  await page.screenshot({ path: join(shots, 'walls-1280.png') });

  // ---- Rooms: drag or click / Points ----------------------------------------------------
  await tool('rooms');
  assert.equal(await pressed('room-modes'), 'detect');
  let rooms = await count('rooms');
  await click(13, 1);                                      // inside the rectangle of walls (12,0)-(14,2)
  assert.equal(await count('rooms'), rooms + 1, 'enclosure: click inside walls');
  rooms = await count('rooms');
  const before = await count('walls');
  await drag([8, 5], [10, 7]);
  assert.equal(await count('rooms'), rooms + 1, 'a drag makes a room');
  assert.equal(await count('walls'), before + 4, 'with its walls');
  await page.keyboard.press('ControlOrMeta+z');
  assert.deepEqual([await count('rooms'), await count('walls')], [rooms, before], 'one undo takes both');
  await drag([8, 5], [10, 7]);
  // the next room starts at the corner of the one just drawn: a room of its own, sharing the wall (#413)
  const first = (await page.evaluate(() => (window as any).studio.ed.raw.floors[(window as any).studio.vp.floor].rooms.at(-1).rects));
  await drag([10, 5], [12, 7]);
  assert.deepEqual([await count('rooms'), await count('walls')], [rooms + 2, before + 7]);
  assert.deepEqual(await page.evaluate(() => (window as any).studio.ed.raw.floors[(window as any).studio.vp.floor].rooms.at(-2).rects), first, 'the first room keeps its shape');
  await chip('room-modes', 'outline');
  rooms = await count('rooms');
  for (const [x, y] of [[12, 8], [14, 8], [14, 10]]) await click(x, y);
  await page.keyboard.press('Enter');
  assert.equal(await count('rooms'), rooms + 1, 'points: three corners and Enter');
  await page.selectOption('#room-mode', 'detect');
  assert.equal(await pressed('room-modes'), 'detect');
  await page.screenshot({ path: join(shots, 'rooms-1280.png') });

  // ---- Openings: kind chips and width presets ---------------------------------------------------
  await tool('openings');
  assert.equal(await pressed('op-kinds'), 'door');
  let ops = (await floor()).walls.reduce((n: number, w: any) => n + (w.openings ?? []).length, 0);
  const total = async () => (await floor()).walls.reduce((n: number, w: any) => n + (w.openings ?? []).length, 0);
  for (const [kind, x] of [['door', 9], ['window', 1.5], ['open', 4.5]] as const) {
    await chip('op-kinds', kind);
    assert.equal(await page.inputValue('#op-kind'), kind);
    await chip('op-presets', '1.2');
    await click(x, 0);
    assert.equal(await total(), ++ops, `${kind}: one opening`);
  }
  const added = (await floor()).walls.flatMap((w: any) => w.openings ?? []);
  assert.deepEqual(added.filter((o: any) => o.width === 1.2).map((o: any) => o.type ?? 'window').sort(), ['door', 'open', 'window']);
  await page.screenshot({ path: join(shots, 'openings-1280.png') });

  // ---- Stairs: kind chips -----------------------------------------------------------------------
  await tool('stairs');
  assert.equal(await pressed('stair-kinds'), 'straight');
  let stairs = await count('stairs');
  for (const [kind, y] of [['straight', 9], ['l', 11], ['u', 13]] as const) {
    await chip('stair-kinds', kind);
    assert.equal(await page.inputValue('[aria-label="Stair kind"]'), kind);
    assert.equal(await page.locator('#stair-turns').isHidden(), kind === 'straight');
    await click(20, y); await click(23, y);
    assert.equal(await count('stairs'), ++stairs, `${kind}: one stair`);
  }
  assert.deepEqual((await floor()).stairs.slice(-2).map((s: any) => s.shape), ['l', 'u']);
  await page.screenshot({ path: join(shots, 'stairs-1280.png') });

  // ---- 375 px: every option is inside the bar --------------------------------------------------
  await page.setViewportSize({ width: 375, height: 780 });
  for (const name of ['walls', 'rooms', 'openings', 'stairs']) {
    await tool(name);
    await page.screenshot({ path: join(shots, `${name}-375.png`) });
    const over = await page.evaluate(() => {
      const bar = document.querySelector('#context-bar')!.getBoundingClientRect();
      return [...document.querySelectorAll<HTMLElement>('#tool-options button, #tool-options label:not(.opt-native), #tool-options input')]
        .filter(e => e.offsetParent && !e.closest('.opt-native') && !e.closest('.chips.scroll'))
        .filter(e => e.getBoundingClientRect().right > bar.right + 1).map(e => `${e.id || e.textContent} ${Math.round(e.getBoundingClientRect().right)}>${Math.round(bar.right)}`);
    });
    assert.deepEqual(over, [], `${name}: nothing past the bar's right edge at 375 px`);
  }
  assert.deepEqual(errors, []);
  console.log('tool chips passed; screenshots in', shots);
} finally { await browser.close(); server.stop(true); }
