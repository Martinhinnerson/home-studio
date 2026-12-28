// The property inspector's sections (#216): the same five, in the same order and with the same names, for every kind
// of selection; folding remembered; several things with a shared field that says Mixed, writes only that key to all
// of them as one undo step and shows what is set here. At 1280 and 390 px, one part in Swedish.
// Run with bun run test:inspector. SHOTS=<folder> saves screenshots.
import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor } from './guard.ts';

deadline(180000);
const HOUSE = `house: Inspect # kept
site:
  ground: false
  roofs: [{name: Roof, type: gable, floor: main}]
  features: [{type: fence, points: [[-2, -2], [8, -2]]}]
floors:
  - id: main
    name: Main
    z: 0
    walls:
      - {id: s, from: [0, 0], to: [9, 0], outer: true, top: 2.4, thickness: 0.3, openings: [{type: window, offset: 1}, {type: door, offset: 6}]} # south
      - {id: e, from: [9, 0], to: [9, 6], outer: true, top: 2.6} # east
      - {id: n, from: [9, 6], to: [0, 6], outer: true}
      - {id: w, from: [0, 6], to: [0, 0], outer: true}
    rooms:
      - {key: living, name: Living, rects: [[0, 0, 9, 6]]}
    furniture:
      - {id: sofa, type: sofa, at: [2, 4]} # by the window
      - {id: chair, type: sofa, at: [6, 4], size: [1, 1, 1]}
      - {id: run, type: kitchen, at: [3, 5.6], size: [2.4, 0.62], units: 4} # the run
    devices:
      - {id: speaker, type: speaker, at: [1, 1], name: Speaker} # no kind written
    lamps:
      - {id: lamp, kind: pendant, at: [2, 2], name: Lamp}
    stairs:
      - {rect: [7, 1, 8, 4], up: n}
`;
const folder = await mkdtemp(join(tmpdir(), 'inspector-'));
await Bun.write(join(folder, 'house.yaml'), HOUSE);
const server = serveEditor(() => new Map([['inspect', folder]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(async (error) => { server.stop(true); await rm(folder, { recursive: true }); throw error; });

async function open(width: number, height: number, language = 'en') {
  const context = await browser.newContext({ viewport: { width, height }, locale: 'en', colorScheme: 'light' });
  await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), language);
  const page = await context.newPage(), errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url + '?example=inspect&view=plan&floor=main');
  const ready = () => page.waitForFunction(() => (window as any).studio?.ed.ready && !(window as any).studio.ed.building);
  await ready();
  /** By wall or opening src, "uid:<n>" for furniture or lamps. */
  const select = (...refs: string[]) => page.evaluate((refs) => {
    const { ed } = (window as any).studio;
    const all = refs.map((ref) => {
      const m = /^(furniture|lamps)\[(\d+)\]$/.exec(ref);
      return ed.selectionFrom(m ? { uid: ed.house.floors[0][m[1]!][Number(m[2])].uid } : ref.startsWith('feature') ? { uid: ed.house.site.features[0].uid } : { src: ref });
    });
    ed.select(all[0], all.slice(1));
  }, refs);
  const sections = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#properties > details.insp-group, #properties > details.adv')]
    .map((d) => d.querySelector(':scope > summary')!.textContent));
  const shot = async (name: string) => {
    if (!process.env.SHOTS) return;
    if (width < 800) await page.locator('#panel-body .ihead').scrollIntoViewIfNeeded();
    await page.evaluate(() => document.querySelector('#toast')?.classList.add('hidden'));
    await page.screenshot({ path: join(process.env.SHOTS, `${name}-${width}.png`) });
  };
  const raw = () => page.evaluate(() => (window as any).studio.ed.raw);
  const text = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  const steps = () => page.evaluate(() => (window as any).studio.ed.history.undoStack.length as number);
  const undo = () => page.evaluate(() => (window as any).studio.ed.undo());
  return { context, page, errors, select, sections, shot, raw, text, steps, undo };
}

const G = 'Geometry', A = 'Appearance', R = 'Relationships', H = 'Home Assistant', V = 'Advanced';

try {
  for (const [width, height] of [[1280, 900], [390, 780]] as const) {
    const { context, page, errors, select, sections, shot, raw, text, steps, undo } = await open(width, height);
    const row = (key: string) => page.locator(`#panel-body [data-inherit="${key}"]`);
    const input = (key: string) => row(key).locator('input[type=text]').first();
    const inSection = (group: string, selector: string) => page.locator(`#panel-body details[data-group="${group}"] ${selector}`);

    for (const [ref, name, want] of [
      ['main.walls[0]', 'wall', [G, A, R, V]],
      ['main.walls[0].openings[0]', 'window', [G, A, R, V]],
      ['main.walls[0].openings[1]', 'door', [G, R, H, V]],
      ['main.rooms[0]', 'room', [G, A, R, H, V]],
      ['furniture[0]', 'furniture', [G, A, R, H, V]],
      ['lamps[0]', 'lamp', [G, A, R, H, V]],
      ['feature', 'feature', [G, A, V]],
      ['main.stairs[0]', 'stair', [V]],
    ] as const) {
      await select(ref);
      const got = await sections();
      const order = [G, A, R, H, V];
      assert.deepEqual(got, order.filter((x) => got.includes(x)), `${name}: ${got}`);
      for (const x of want) assert(got.includes(x), `${name} has no ${x}: ${got}`);
      // nothing empty
      assert.equal(await page.evaluate(() => [...document.querySelectorAll('#properties > details.insp-group')].filter((d) => d.children.length < 2).length), 0, name);
      await shot(name);
    }

    // the fields stand where they belong
    await select('furniture[0]');
    assert.equal(await inSection('ha', 'input[data-ha=entity]').count(), 1);
    assert.equal(await inSection('appearance', '[data-inherit="material"]').count(), 1);
    assert.equal(await inSection('geometry', '[data-inherit="size"]').count(), 1);

    // folding is remembered, over another selection and a reload
    await page.locator('#panel-body details[data-group="geometry"] > summary').click();
    await select('main.walls[0]');
    assert.equal(await page.locator('#panel-body details[data-group="geometry"]').getAttribute('open'), null);
    await page.reload();
    await page.waitForFunction(() => (window as any).studio?.ed.ready && !(window as any).studio.ed.building);
    await select('main.walls[0]');
    assert.equal(await page.locator('#panel-body details[data-group="geometry"]').getAttribute('open'), null);
    await page.locator('#panel-body details[data-group="geometry"] > summary').click();

    // two walls of different heights: Mixed, one key to both, one undo step, all else kept
    const initial = await text();
    await select('main.walls[0]', 'main.walls[1]');
    assert.deepEqual(await sections(), [G, A, R]);
    const top = input('top');
    assert.equal(await top.getAttribute('placeholder'), 'Mixed');
    assert.equal(await top.inputValue(), '');
    assert.equal(await input('thickness').inputValue(), '0.30');       // the same, though only one writes it
    assert.equal(await row('thickness').locator('.inh-note').textContent(), 'Some set here');
    assert.equal(await page.locator('#properties .ihead h3').textContent(), 'Selected · 2');
    await shot('two-walls-mixed');
    const before = await steps();
    await top.fill('2.5');
    await top.press('Enter');
    await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls[1].top === 2.5);
    const walls = (await raw()).floors[0].walls;
    assert.deepEqual([walls[0].top, walls[1].top, walls[2].top], [2.5, 2.5, undefined]);
    assert.deepEqual([walls[0].thickness, walls[1].thickness, walls[0].openings.length], [0.3, undefined, 2]);
    assert.equal(await steps(), before + 1);
    assert.match(await text(), /# south/);
    assert.match(await text(), /# east/);
    assert.equal(await input('top').inputValue(), '2.50');
    await shot('two-walls-written');
    await undo();
    assert.equal(await text(), initial);

    // reset takes the key out of those that write it
    await select('main.walls[0]', 'main.walls[2]');
    assert.equal(await row('top').locator('.inh-note').textContent(), 'Some set here');
    await row('top').locator('.inh-reset').click();
    await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls[0].top === undefined);
    assert.equal(await input('top').getAttribute('placeholder'), 'next floor');
    await undo();
    assert.equal(await text(), initial);

    // the height of two pieces of furniture, one with its size from the catalogue: each keeps its width and depth
    await select('furniture[0]', 'furniture[1]');
    const size = row('size').locator('input[type=text]');
    assert.equal(await size.nth(2).getAttribute('placeholder'), 'Mixed');
    const count = await steps();
    await size.nth(2).fill('0.9');
    await size.nth(2).press('Enter');
    await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].furniture[1].size?.[2] === 0.9);
    const items = (await raw()).floors[0].furniture;
    assert.deepEqual([items[0].size, items[1].size], [[2.2, 0.9, 0.9], [1, 1, 0.9]]);
    assert.equal(await steps(), count + 1);
    assert.match(await text(), /# by the window/);
    await shot('two-sofas');
    await undo();
    assert.equal(await text(), initial);

    // a wall and a sofa share only what both have
    await select('main.walls[0]', 'furniture[0]');
    assert.equal(await row('thickness').count(), 0);
    assert.equal(await row('material').count(), 1);
    assert.equal(await page.locator('#panel-body details.adv').count(), 0);
    await shot('mixed-kinds');

    assert.deepEqual(errors, []);
    await context.close();
  }
  for (const [width, height] of [[1280, 900], [390, 780]] as const) {
    // #860: tile bands by height, a kitchen's units and a device's look are in Properties, not only under Advanced
    const { context, page, errors, select, shot, raw, text } = await open(width, height);
    const body = page.locator('#panel-body');
    const floor = async () => (await raw()).floors[0];
    await select('main.walls[0]');
    const north = 'details[data-group="appearance"] [data-bands] [data-band-add]';
    const side = await body.locator(north).first().getAttribute('data-band-add');
    await body.locator(north).first().click();
    await page.waitForFunction((k) => (window as any).studio.ed.raw.floors[0].walls[0].finish?.[k!], side);
    const to = body.locator(`#band-${side}-0-to`);
    await to.fill('2.1');
    await to.press('Enter');
    await page.waitForFunction((k) => (window as any).studio.ed.raw.floors[0].walls[0].finish[k!].at(-1).z[1] === 2.1, side);
    assert.match(await text(), /# south/);
    await shot('wall-bands');
    await body.locator(`[data-band-remove="${side}-0"]`).click();
    await page.waitForFunction(() => !(window as any).studio.ed.raw.floors[0].walls[0].finish);

    await select('furniture[2]');
    await body.locator('[data-act="units-list"]').click();
    await page.waitForFunction(() => Array.isArray((window as any).studio.ed.raw.floors[0].furniture[2].units));
    await body.locator('[data-unit-kind="0"]').selectOption('drawers');
    await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].furniture[2].units[0].kind === 'drawers');
    assert.equal((await floor()).furniture[2].units.length, 4);
    await body.locator('[data-act="add-unit"]').click();           // a full run: the widest is split
    await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].furniture[2].units.length === 5);
    assert.equal((await floor()).furniture[2].units[0].kind, 'drawers');
    await shot('kitchen-units');

    await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: ed.house.floors[0].devices[0].uid })); });
    assert.equal(await body.locator('.look-section').count(), 1, 'one Look section for a device');
    await body.locator('.look-change').click();
    await body.locator('.look-section .look-choice[data-look="device:speaker-shelf"]').first().click();
    await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].devices[0].model === 'speakerSmall');
    assert.match(await text(), /# no kind written/);
    await shot('device-look');
    assert.deepEqual(errors, []);
    await context.close();
  }
  {
    const { context, page, errors, select, sections, shot } = await open(1280, 900, 'sv');
    await select('main.rooms[0]');
    assert.deepEqual(await sections(), ['Geometri', 'Utseende', 'Kopplingar', 'Home Assistant', 'Avancerat']);
    await shot('room-sv');
    await select('main.walls[0]', 'main.walls[1]');
    assert.equal(await page.locator('#panel-body [data-inherit="top"] input').getAttribute('placeholder'), 'Blandat');
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('inspector: ok');
} finally {
  await browser.close();
  server.stop(true);
  await rm(folder, { recursive: true });
}
