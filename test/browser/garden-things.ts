// #853: bun test/browser/garden-things.ts (installed Chrome or CHROME_PATH). Single garden things from the Furniture
// tab: at the whole plot of small-villa a pine and a bush are placed, moved, turned, copied and undone, with a mouse
// at 1440 px and with a finger at 390 px; on a floor they are not offered; on the hillside they stand on the ground.
// Screenshots go to KEEP_PNG or a temporary folder.
import { strict as assert } from 'node:assert';
import { cpSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, type Page } from './guard.ts';
import { groundAt, solveTerrain } from '../../src/geom/terrain.ts';

deadline(300000);
const root = join(import.meta.dir, '../..');
const shots = process.env.KEEP_PNG ?? mkdtempSync(join(tmpdir(), 'garden-things-'));
mkdirSync(shots, { recursive: true });
const copy = (example: string) => {
  const dir = mkdtempSync(join(tmpdir(), `garden-things-${example}-`));
  cpSync(join(root, 'examples', example), dir, { recursive: true });
  return dir;
};
const houses = new Map([['villa', copy('small-villa')], ['hill', copy('hillside-house')]]);
const server = serveEditor(() => houses);
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const errors: string[] = [];

type Pt = { x: number; y: number };
async function open(width: number, height: number, touch: boolean, example = 'villa') {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch });
  await context.addInitScript(() => localStorage.setItem('home-studio:language', 'en'));
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  const cdp = await context.newCDPSession(page);
  await page.goto(`${server.url}?example=${example}&view=plan`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  const tap = async (selector: string) => { const l = page.locator(selector).first(); if (touch) await l.tap(); else await l.click(); };
  /** Client coordinates of a place on the plot, at the garden's level, once the view stands still. */
  const at = async (x: number, y: number): Promise<Pt> => {
    const now = () => page.evaluate(([x, y]) => {
      const { vp, ed } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, ed.house.site.grade]);
      return { x: r.left + u, y: r.top + v };
    }, [x, y]);
    let p = await now();
    for (let i = 0, still = 0; i < 100 && still < 3; i++) {
      await page.waitForTimeout(80);
      const q = await now();
      still = Math.abs(q.x - p.x) + Math.abs(q.y - p.y) < 0.5 ? still + 1 : 0;
      p = q;
    }
    return p;
  };
  const point = async (p: Pt) => {
    // nothing floating over the drawing may be what is pressed
    const over = await page.evaluate((p) => { const e = document.elementFromPoint(p.x, p.y)!; return (window as any).studio.vp.el.contains(e) ? '' : e.id || e.className; }, p);
    assert.equal(over, '', `${width}px: the drawing is under ${p.x}, ${p.y}`);
    if (touch) await page.touchscreen.tap(p.x, p.y); else await page.mouse.click(p.x, p.y);
  };
  const drag = async (from: Pt, to: Pt) => {
    const step = (i: number) => ({ x: from.x + (to.x - from.x) * i / 6, y: from.y + (to.y - from.y) * i / 6 });
    if (touch) {
      const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: Pt[]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((p) => ({ ...p, id: 0 })) });
      await send('touchStart', [from]);
      for (let i = 1; i <= 6; i++) await send('touchMove', [step(i)]);
      await send('touchEnd', []);
    } else {
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 6 });
      await page.mouse.up();
    }
  };
  const file = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  const outdoor = () => page.evaluate(() => (window as any).studio.ed.raw.site.outdoor as any[]);
  const named = async (name: string) => (await outdoor()).find((i) => i.name === name);
  const shot = (name: string) => page.screenshot({ path: join(shots, `${width}-${name}.png`) });
  const library = async () => {
    await tap('#panel-tabs [data-tab=furniture]');
    // the phone's lowest sheet shows only the tabs
    if (touch && await page.locator('#sheet-handle').getAttribute('data-size') === 'small') await tap('#sheet-handle');
    await page.locator('#panel-body .catalogue').waitFor();
  };
  const place = async (card: string, x: number, y: number, name: string) => {
    await library();
    await tap(`#panel-body [data-place=${card}]`);
    await page.waitForFunction(() => (window as any).studio.vp.el && document.querySelector('#tool-options strong'));
    await point(await at(x, y));
    await page.waitForFunction((name) => (window as any).studio.ed.raw.site.outdoor.some((i: any) => i.name === name), name);
  };
  const undo = async (back: string) => {
    await tap('#undo');
    await page.waitForFunction((back) => (window as any).studio.ed.doc.toString() === back, back);
  };
  return { context, page, tap, at, point, drag, file, outdoor, named, shot, library, place, undo };
}

async function atThePlot(width: number, height: number, touch: boolean): Promise<void> {
  const v = await open(width, height, touch);
  const { page, tap, at, point, drag, file, named, shot, library, place, undo } = v;

  // on a floor there is no garden thing under Outdoors, and a search for a tree says where trees are
  await library();
  assert.equal(await page.locator('#panel-body [data-place=pine]').count(), 0);
  await page.locator('#panel-body .catalogue input').fill('tree');
  await page.locator('#panel-body .garden-elsewhere').waitFor();
  await page.locator('#panel-body .catalogue input').fill('');

  // on a phone the raised sheet covers the floor button: lowered first
  if (touch) { while (await page.locator('#sheet-handle').getAttribute('data-size') !== 'small') await tap('#sheet-handle'); await tap('#floor-current'); }
  await tap('#floors [data-site]');
  await page.waitForFunction(() => (window as any).studio.vp.site);
  const before = await file();
  // the rail's Furniture button is there on the plot too, whole, and opens the tab
  const rail = page.locator('#tools [data-tool=furniture]');
  assert.ok(await rail.isVisible(), `${width}px: Furniture in the rail on the plot`);
  assert.deepEqual(await rail.evaluate((b) => {
    const t = b.querySelector<HTMLElement>('.txt')!, r = t.getBoundingClientRect(), box = b.getBoundingClientRect();
    return [t.scrollWidth > t.clientWidth + 1, r.left < box.left - 0.5 || r.right > box.right + 0.5];
  }), [false, false], `${width}px: its name is whole`);
  await tap('#tools [data-tool=furniture]');
  await page.locator('#panel-body [data-place=pine]').waitFor();
  assert.ok(await page.evaluate(() => (window as any).studio.vp.site), 'the plot stays');
  if (touch) assert.notEqual(await page.locator('#sheet-handle').getAttribute('data-size'), 'small', 'the sheet rises to the library');
  await shot('rail-furniture');
  await page.locator('#panel-body [data-place=pine]').waitFor();
  assert.equal(await page.locator('#panel-body .lib-h h4').filter({ hasText: /^Outdoors/ }).count(), 1);
  for (const not of ['paving', 'hedge', 'fence', 'water', 'flowerbed', 'shed']) assert.equal(await page.locator(`#panel-body [data-place=${not}]`).count(), 0, not);
  await shot('garden-group');
  await page.locator('#panel-body .catalogue input').fill('tall');
  assert.deepEqual(await page.locator('#panel-body .grid [data-place]').evaluateAll((l) => l.map((e) => (e as HTMLElement).dataset.place)), ['pine', 'kitchen_unit:larder', 'kitchen_unit:fridge', 'kitchen_unit:tall-oven'], 'the garden\'s own first');
  await page.locator('#panel-body .catalogue input').fill('');

  await place('pine', -6, 5, 'Pine 1');
  const withPine = await file();
  await place('bush', -6, -6, 'Bush 1');
  const both = await file();
  const pine = await named('Pine 1'), bush = await named('Bush 1');
  assert.deepEqual([pine.type, pine.shape, pine.at, bush.type, bush.at], ['tree', 'pine', [-6, 5], 'bush', [-6, -6]]);
  assert.equal(both.split('\n').length, before.split('\n').length + 2);
  assert.equal(both.split('\n').filter((l) => !/name: (Pine|Bush) 1\b/.test(l)).join('\n'), before, 'two entries more, all else unchanged');
  await shot('placed');

  // move the pine: chosen first (a finger never drags what is not selected), then dragged
  await point(await at(-6, 5));
  await page.waitForFunction(() => (window as any).studio.ed.selection?.kind === 'item');
  const from = await at(-6, 5);
  await drag(from, await at(-8, 8));
  await page.waitForFunction(() => (window as any).studio.ed.raw.site.outdoor.find((i: any) => i.name === 'Pine 1').at[1] > 6.5);
  const moved = (await named('Pine 1')).at;
  assert.ok(Math.abs(moved[0] + 8) < 0.6 && Math.abs(moved[1] - 8) < 0.6, `moved to ${moved}`);
  await shot('moved');

  // undo twice: the move and the bush; once more: the file as it was, byte for byte
  await undo(both);
  await undo(withPine);
  await undo(before);

  // turned and copied like furniture
  await place('planter', -6, -6, 'Planter 1');
  const planted = await file();
  await page.waitForFunction(() => (window as any).studio.ed.selection?.kind === 'item');
  if (!touch) {
    await page.keyboard.press('r');
    await page.waitForFunction(() => (window as any).studio.ed.raw.site.outdoor.find((i: any) => i.name === 'Planter 1').rot === 90);
    await undo(planted);
    await point(await at(-6, -6));
    await page.waitForFunction(() => (window as any).studio.ed.selection?.kind === 'item');
    const count = (await v.outdoor()).length;
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+d' : 'Control+d');
    await page.waitForFunction((n) => (window as any).studio.ed.raw.site.outdoor.length === n + 1, count);
    await undo(planted);
  }
  await undo(before);

  // the chosen tree's kind stays changeable
  await place('pine', -6, 5, 'Pine 1');
  if (touch && await page.locator('#sheet-handle').getAttribute('data-size') === 'small') await tap('#sheet-handle');
  await tap('#panel-tabs [data-tab=properties]');
  await tap('#panel-body .tree-kind [data-kind=birch]');
  await page.waitForFunction(() => (window as any).studio.ed.raw.site.outdoor.find((i: any) => i.name === 'Pine 1').shape === 'birch');

  await page.evaluate(() => (window as any).studio.ed.select(null));
  await tap('#views [data-view="floor"]');
  await page.waitForFunction(() => (window as any).studio.vp.mode !== 'plan' && (window as any).studio.ed.ready);
  await page.waitForTimeout(800);
  await shot('3d');
  await v.context.close();
}

/** The command box finds them by their words and lands on the plot's Outdoors group. */
async function byCommand(): Promise<void> {
  const v = await open(1440, 900, false);
  const { page } = v;
  await page.keyboard.press('Control+k');
  await page.locator('#find-input').fill('gran');
  await page.locator('#find .cmd-row[data-command="garden-things"]').click();
  await page.waitForFunction(() => (window as any).studio.vp.site);
  await page.locator('#panel-body [data-place=spruce]').waitFor();
  await v.context.close();
}

/** On sloped ground a tree stands on the ground, not at the garden's level. */
async function onTheHill(): Promise<void> {
  const v = await open(1440, 900, false, 'hill');
  const { page, tap } = v;
  await tap('#floors [data-site]');
  await page.waitForFunction(() => (window as any).studio.vp.site);
  const site = await page.evaluate(() => (window as any).studio.ed.house.site);
  const grid = solveTerrain(site)!;
  const [x0, y0, x1, y1] = site.plot as number[];
  // a spot near a corner of the plot where the ground is well away from the garden's level
  const spot = [[x0! + 3, y1! - 3], [x1! - 3, y1! - 3], [x0! + 3, y0! + 3], [x1! - 3, y0! + 3]]
    .map(([x, y]) => [Math.round(x!), Math.round(y!)] as const).find(([x, y]) => Math.abs(groundAt(grid, x, y) - site.grade) > 0.5);
  assert.ok(spot, 'the hillside has sloped ground near a corner');
  await v.place('pine', spot[0], spot[1], 'Pine 1');
  await tap('#views [data-view="floor"]');
  await page.waitForFunction(() => (window as any).studio.vp.mode !== 'plan' && (window as any).studio.ed.ready);
  const id = await page.evaluate(() => (window as any).studio.ed.selection.uid as string);
  // the drawn tree's lowest point (three.js: y is up)
  const foot = () => page.evaluate((id) => {
    const boxes = (window as any).studio.vp.objectsWhere((x: any) => x.uid === id).flatMap((o: any) => {
      const found: number[] = [];
      o.updateWorldMatrix(true, true);
      o.traverse((m: any) => { if (m.geometry) { m.geometry.computeBoundingBox(); found.push(m.geometry.boundingBox.clone().applyMatrix4(m.matrixWorld).min.y); } });
      return found;
    });
    return boxes.length ? Math.min(...boxes) : null;
  }, id);
  await page.waitForFunction((id) => (window as any).studio.vp.objectsWhere((x: any) => x.uid === id).length > 0, id);
  const low = (await foot())!, ground = groundAt(grid, ...spot);
  assert.ok(Math.abs(low - ground) < 0.3, `the pine stands at ${low}, the ground is ${ground}`);
  await v.shot('hill-3d');
  await v.context.close();
}

try {
  await atThePlot(1440, 900, false);
  await atThePlot(390, 844, true);
  await byCommand();
  await onTheHill();
  assert.deepEqual(errors, []);
  console.log(`garden things: placed, moved, undone at 1440 and 390 px; screenshots in ${shots}`);
} finally {
  await browser.close();
  server.stop(true);
}
