// The Arrange button (#422): align, space out and mirror a selection of several things, one undo step each.
// Run with bun run test:align (installed Chrome or CHROME_PATH). SHOTS=<folder> saves screenshots.
import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';

const HOUSE = `house: Align # kept
site: {ground: false}
floors:
  - id: main
    name: Main
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, openings: [{type: window, offset: 5.8, width: 1}]}
      - {from: [8, 0], to: [8, 5], outer: true}
      - {from: [8, 5], to: [0, 5], outer: true}
      - {from: [0, 5], to: [0, 0], outer: true}
    rooms: [{key: living, name: Living, rects: [[0, 0, 8, 5]], floor: wood_floor}]
    furniture:
      - {id: a, type: box, name: A, at: [1.2, 1], size: [1.2, 0.6, 0.8]} # preserve
      - {id: b, type: box, name: B, at: [2.5, 2.4], size: [0.6, 0.6, 0.8]}
      - {id: c, type: box, name: C, at: [5.5, 3.5], size: [1.4, 0.4, 0.8], rot: 90}
      - {id: fixed, type: box, name: Measured, at: [7, 1.5], size: [0.5, 0.5, 0.5], confirmed: [position]}
    lamps:
      - {kind: ceiling, at: [3.5, 4.2], entity: light.living}
`;
const folder = await mkdtemp(join(tmpdir(), 'align-'));
await Bun.write(join(folder, 'house.yaml'), HOUSE);
const server = serveEditor(() => new Map([['align', folder]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(async (error) => { server.stop(true); await rm(folder, { recursive: true }); throw error; });

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const shot = async (name: string) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, name + '.png') }); };
  const ready = () => page.waitForFunction(() => (window as any).studio?.ed.ready);
  const open = async () => { await page.goto(server.url + '?example=align&view=plan&floor=main'); await ready(); };
  await open();

  const select = (refs: string[]) => page.evaluate((refs) => {
    const { ed } = (window as any).studio;
    const all = refs.map((r) => ed.selectionFrom(/\]$/.test(r) ? { src: r } : { uid: r }));
    ed.select(all[0] ?? null, all.slice(1));
  }, refs);
  const state = () => page.evaluate(() => {
    const { ed } = (window as any).studio;
    return {
      refs: ed.selected.map((s: any) => s.uid ?? (s.kind === 'opening' ? `${s.wall}.openings[${s.index}]` : s.src)) as string[],
      undo: ed.history.undoStack.length as number, yaml: ed.doc.toString() as string,
      items: Object.fromEntries(ed.raw.floors[0].furniture.map((f: any) => [f.id, { at: f.at as number[], rot: (f.rot ?? 0) as number }])) as Record<string, { at: number[]; rot: number }>,
      window: ed.raw.floors[0].walls[0].openings[0].offset as number,
    };
  });
  const original = (await state()).yaml;
  const panel = page.locator('#arrange-menu'), button = page.locator('#arrange-button'), toast = page.locator('#toast');
  const openPanel = async () => { if (!await panel.isVisible()) await button.click(); };
  const press = async (name: string) => { await openPanel(); await page.click(`#arrange-menu [data-arrange="${name}"]`); await ready(); };
  const disabled = (name: string) => page.locator(`#arrange-menu [data-arrange="${name}"]`).isDisabled();
  const undo = async () => { await page.keyboard.press('Control+z'); await ready(); assert.equal((await state()).yaml, original); };
  /** Footprints of the boxes on the plan: c is turned a quarter, so its width runs along y. */
  const box = (items: Record<string, { at: number[] }>, id: string) => {
    const [w, d] = ({ a: [1.2, 0.6], b: [0.6, 0.6], c: [0.4, 1.4] } as Record<string, number[]>)[id]!, [x, y] = items[id]!.at as [number, number];
    return { left: x - w / 2, right: x + w / 2, bottom: y - d / 2, top: y + d / 2 };
  };
  const same = (values: number[], what: string) => assert.ok(Math.max(...values) - Math.min(...values) < 0.002, `${what}: ${values}`);

  // the plan shows +x to the right and +y up, so left and top mean what the buttons say
  const [u0, ux, uy] = await page.evaluate(() => { const { vp } = (window as any).studio; return [[0, 0], [1, 0], [0, 1]].map(([x, y]) => vp.toScreen([x, y, 0]) as number[]); });
  assert.ok(ux![0]! > u0![0]! + 5 && Math.abs(ux![1]! - u0![1]!) < 1 && uy![1]! < u0![1]! - 5 && Math.abs(uy![0]! - u0![0]!) < 1, 'plan directions');

  // --- what is offered
  assert.equal(await button.isVisible(), false, 'nothing selected');
  await select(['a']);
  // one thing: only what mirrors it
  await openPanel();
  assert.deepEqual(await page.$$eval('#arrange-menu .row', (rows) => rows.filter((r) => (r as HTMLElement).offsetParent).map((r) => r.getAttribute('aria-label'))), ['Mirror']);
  assert.equal(await disabled('mirror-line'), false, 'one thing');
  await select(['a', 'main.walls[1]']);
  await openPanel();
  assert.deepEqual([await disabled('align-left'), await disabled('space-x'), await disabled('mirror-x')], [true, true, false]);
  await select(['a', 'b']);
  assert.deepEqual([await disabled('align-left'), await disabled('space-x')], [false, true]);
  await select(['a', 'b', 'c']);
  assert.equal(await disabled('space-x'), false);
  assert.equal(await page.locator('#arrange-menu button[aria-label][title]').count(), 10, 'every button is named');
  await shot('desktop-panel');

  // --- align by true outlines, one undo step, the selection stays
  for (const [edge, side] of [['left', 'left'], ['right', 'right'], ['top', 'top'], ['bottom', 'bottom']] as const) {
    await press('align-' + edge);
    const s = await state();
    same(['a', 'b', 'c'].map((id) => box(s.items, id)[side]), edge);
    assert.equal(s.undo, 1, 'one undo step');
    assert.deepEqual(s.refs, ['a', 'b', 'c']);
    assert.match(s.yaml, /# preserve/);
    if (edge === 'left') await shot('desktop-aligned-left');
    await undo();
  }
  for (const [edge, lo, hi] of [['centre-x', 'left', 'right'], ['centre-y', 'bottom', 'top']] as const) {
    await press('align-' + edge);
    const { items } = await state();
    same(['a', 'b', 'c'].map((id) => (box(items, id)[lo] + box(items, id)[hi]) / 2), edge);
    await undo();
  }
  // by keyboard: the button takes focus on opening, arrows walk, Enter presses, Escape gives focus back
  await page.keyboard.press('Escape');
  await button.focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.arrange), 'align-left');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await ready();
  assert.equal((await state()).undo, 1);
  await undo();
  await page.keyboard.press('Escape');
  assert.equal(await panel.isVisible(), false);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'arrange-button');
  assert.deepEqual((await state()).refs, ['a', 'b', 'c'], 'Escape closes the panel only');

  // --- space out: even gaps
  await press('space-x');
  let s = await state();
  const row = ['a', 'b', 'c'].map((id) => box(s.items, id)).sort((p, q) => p.left - q.left);
  same([row[1]!.left - row[0]!.right, row[2]!.left - row[1]!.right], 'gaps');
  assert.equal(s.undo, 1);
  assert.deepEqual(s.refs, ['a', 'b', 'c']);
  await undo();

  // --- mirror in place, then keeping a copy
  await press('mirror-x');
  s = await state();
  assert.ok(s.items.a!.at[0]! > s.items.c!.at[0]!, 'left and right change places');
  assert.deepEqual([s.undo, s.refs], [1, ['a', 'b', 'c']]);
  await undo();
  await openPanel();
  await page.check('#arrange-copy');
  await press('mirror-y');
  s = await state();
  assert.equal(s.undo, 1);
  assert.deepEqual(s.refs, ['a_2', 'b_2', 'c_2'], 'the copies are selected');
  assert.deepEqual([s.items.a!.at, s.items.c!.at], [[1.2, 1], [5.5, 3.5]], 'the originals stay');
  assert.ok(['a', 'b', 'c'].every((id) => s.items[id + '_2']!.at[1]! < 0.7), 'the copies go below the lowest edge');
  await shot('desktop-mirror-copy');
  await undo();
  await select(['a', 'main:lamp:living']);
  await press('mirror-x');
  s = await state();
  assert.equal(s.yaml.match(/light\.living/g)?.length, 1, 'a copy has no Home Assistant link');
  assert.match(await toast.textContent() ?? '', /1 Home Assistant link not copied/);
  await undo();

  // --- what is left out is said
  await select(['a', 'b', 'main.walls[1]']);
  await openPanel();
  await page.uncheck('#arrange-copy');
  await press('align-left');
  assert.match(await toast.textContent() ?? '', /1 left out \(walls and rooms stay where they are\)/);
  await undo();
  await select(['a', 'b', 'main.walls[0].openings[0]']);
  await press('align-top');
  s = await state();
  assert.equal(s.window, 5.8, 'the window cannot leave its wall');
  same(['a', 'b'].map((id) => box(s.items, id).top), 'the others align');
  assert.match(await toast.textContent() ?? '', /a door or window stays on its wall/);
  assert.equal(s.refs.length, 3);
  await undo();
  // along its wall it goes
  await press('align-left');
  assert.ok((await state()).window < 5.8);
  await undo();

  // --- a locked thing stays; a confirmed place refuses the whole step
  await select(['a']);
  await page.keyboard.press('Shift+L');
  await select(['a', 'b', 'c']);
  await press('align-right');
  s = await state();
  assert.deepEqual(s.items.a!.at, [1.2, 1], 'locked');
  same(['b', 'c'].map((id) => box(s.items, id).right), 'the free ones align');
  assert.match(await toast.textContent() ?? '', /1 locked, left in place/);
  await undo();
  await page.click('#object-states button');
  await select(['a', 'fixed']);
  await press('align-left');
  s = await state();
  assert.deepEqual([s.yaml, s.undo], [original, 0], 'nothing changed');
  assert.match(await toast.textContent() ?? '', /confirmed/);
  assert.deepEqual(s.refs, ['a', 'fixed']);

  // --- phone width: one small button in the bar, the panel inside the view
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 390, height: 780 });
  await open();
  await select(['a', 'b', 'c']);
  await shot('phone-bar');
  const b = (await button.boundingBox())!;
  assert.ok(b.width <= 56 && b.x >= 0 && b.x + b.width <= 390, `the button fits: ${JSON.stringify(b)}`);
  await button.click();
  const p = (await panel.boundingBox())!;
  assert.ok(p.x >= 0 && p.x + p.width <= 390 && p.y >= 0 && p.y + p.height <= b.y, `the panel fits: ${JSON.stringify(p)}`);
  await shot('phone-panel');
  await press('align-bottom');
  assert.equal((await state()).undo, 1);
  await shot('phone-aligned');

  // --- Swedish
  await page.evaluate(() => localStorage.setItem('home-studio:language', 'sv'));
  await open();
  await select(['a', 'b', 'main.walls[1]']);
  await press('align-left');
  assert.match(await toast.textContent() ?? '', /väggar och rum står kvar/);
  await shot('phone-swedish');

  assert.deepEqual(errors, []);
  console.log('align: ok');
} finally {
  await browser.close();
  server.stop(true);
  await rm(folder, { recursive: true });
}
