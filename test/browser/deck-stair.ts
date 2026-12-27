// #793: Make steps a stair: a deck's steps become a stair of its own from the deck's Properties (stair.free, one undo
// step, the stair selected), the stair is dragged like any stair, and both are undone step by step. Ctrl/Cmd+K has the
// same command. Run with bun test/browser/deck-stair.ts (installed Chrome or CHROME_PATH). SHOTS=<folder> saves
// screenshots: the deck in 3D with its built-in steps and with the stair.
import { strict as assert } from 'node:assert';
import { mkdirSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';

const HOUSE = `house: Deck stair
site:
  plot: [-5, -5, 20, 15]
  features:
    - {type: deck, name: Deck, points: [[8, 0], [12, 0], [12, 4], [8, 4]], height: 0.6, steps: {side: e, width: 1.2, offset: 0.5}, sides: lattice, material: decking_grey, railing: true}
floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
`;
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const folder = await mkdtemp(join(tmpdir(), 'deck-stair-'));
await Bun.write(join(folder, 'house.yaml'), HOUSE);
const server = serveEditor(() => new Map([['deck', folder]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(async (error) => { server.stop(true); await rm(folder, { recursive: true }); throw error; });

try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage(), errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url + '?example=deck&view=plan&floor=ground');
  const ready = () => page.waitForFunction(() => (window as any).studio?.ed.ready);
  await ready();
  const state = () => page.evaluate(() => {
    const { ed } = (window as any).studio;
    return { yaml: ed.doc.toString() as string, undo: ed.history.undoStack.length as number, deck: ed.raw.site.features[0], stairs: ed.raw.floors[0].stairs as any[] | undefined, sel: ed.selection?.src as string | undefined };
  });
  const view = async (v: string) => { await page.click(`#views [data-view=${v}]`); await page.waitForFunction((v) => (window as any).studio.vp.mode === v, v); await ready(); await page.waitForTimeout(400); };
  const deckShot = async (name: string) => {
    if (!shots) return;
    await view('floor');
    // from the south-east, onto the deck's steps (three's y is up and its z the plan's -y)
    await page.evaluate(() => { const { vp, ed } = (window as any).studio; ed.select(null); vp.camera.position.set(16, 3.2, 3.5); vp.controls.target.set(11, 0.2, -2.2); vp.controls.update(); vp.requestRender(); });
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(shots, name + '.png') });
    await view('plan');
  };
  const selectDeck = () => page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'site:deck:deck' })); });
  const at = (x: number, y: number) => page.evaluate(([x, y]) => {
    const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
    return [u + r.left, v + r.top] as [number, number];
  }, [x, y]);
  const drag = async (a: [number, number], b: [number, number]) => {
    const p = await at(...a), q = await at(...b);
    await page.mouse.move(...p);
    await page.mouse.down();
    await page.mouse.move((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, { steps: 3 });
    await page.mouse.move(...q, { steps: 3 });
    await page.mouse.up();
    await ready();
  };

  await deckShot('1-deck-steps');
  const original = await state();
  assert.ok(original.deck.steps && !original.stairs, 'the deck has steps and the floor no stair');

  await selectDeck();
  const button = page.locator('#properties [data-make-stair]');
  assert.equal(await button.textContent(), 'Make steps a stair');
  await button.click();
  await ready();
  let s = await state();
  assert.equal(s.undo, original.undo + 1, 'one undo step');
  assert.equal(s.deck.steps, undefined, 'the deck has no steps');
  assert.deepEqual(s.deck.railing, { gaps: [{ side: 'e', width: 4.1, offset: 0 }] }, 'its railing still leaves the steps\' edge out');
  assert.deepEqual(s.stairs, [{ rect: [12, 1.9, 12.9, 3.1], up: 'w', rise: 0.45, steps: 3, material: 'decking_grey', under: 'solid', under_material: 'lattice' }]);
  assert.equal(s.sel, 'ground.stairs[0]', 'the new stair is selected');
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await deckShot('2-deck-stair');

  // the stair drags like any stair: click it, then drag it 1 m north; undo takes the drag back, then the stair
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'ground.stairs[0]' })); });
  await page.click('#frame', { modifiers: ['Shift'] });   // fit the selection: the stair stands outside the walls
  await page.waitForTimeout(400);
  if (shots) await page.screenshot({ path: join(shots, '3-stair-selected.png') });
  await drag([12.45, 2.5], [12.45, 3.5]);
  s = await state();
  assert.deepEqual(s.stairs![0].rect.map((v: number) => Math.round(v * 10) / 10), [12, 2.9, 12.9, 4.1], 'dragged: ' + JSON.stringify(s.stairs));
  await page.keyboard.press('Control+z');
  await ready();
  assert.deepEqual((await state()).stairs![0].rect, [12, 1.9, 12.9, 3.1], 'the drag is undone');
  await page.keyboard.press('Control+z');
  await ready();
  assert.equal((await state()).yaml, original.yaml, 'the stair is undone: the deck has its steps again');

  // Ctrl/Cmd+K does the same
  const palette = async () => {
    await page.keyboard.press('ControlOrMeta+k');
    await page.keyboard.type('Make steps a stair');
    await page.waitForTimeout(200);
    await page.keyboard.press('Enter');
    await ready();
  };
  await selectDeck();
  await palette();
  s = await state();
  assert.equal(s.stairs?.length, 1, 'Ctrl/Cmd+K made the stair');
  assert.equal(s.sel, 'ground.stairs[0]');
  assert.deepEqual(errors, []);
  console.log('Deck stair: Make steps a stair in Properties (one step, the stair selected), the stair dragged and both undone, Ctrl/Cmd+K passed');
} finally {
  await browser.close();
  server.stop(true);
  await rm(folder, { recursive: true });
}
