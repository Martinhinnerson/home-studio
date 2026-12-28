// Run with bun test/browser/repeat-row.ts (installed Chrome or CHROME_PATH). HS_SHOTS=<folder> saves pictures.
// Repeat (#75, #854): one piece of furniture from the tool bar, then a deck, a bush and a lamp from Properties and
// Search, filling to a clicked point, and by touch on a phone.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from './guard.ts';
import { houseFolders } from '../../src/app/server.ts';
import { serveEditor } from './guard.ts';

const example = houseFolders().get('small-villa');
assert(example, 'small-villa example is required');
const original = await Bun.file(join(example, 'house.yaml')).text();
const chair = '{type: chair, at: [7.05, 0.62], name: Dining chair 1}';
assert(original.includes(chair));
const folder = await mkdtemp(join(tmpdir(), 'repeat-row-'));
await Bun.write(join(folder, 'house.yaml'), original.replace(chair,
  '{id: repeat_source, type: chair, at: [7.05, 0.62], name: Dining chair 1, rot: 37, z: 0.15, entity: switch.test_chair, sensor: sensor.test_chair}'));
const yard = await mkdtemp(join(tmpdir(), 'repeat-yard-'));
await Bun.write(join(yard, 'house.yaml'), `house: Repeat yard
site:
  features:
    - {type: deck, name: Deck, z: 0.1, material: '#a9825a', points: [[0, -4], [0.3, -4], [0.3, -2], [0, -2]]}
  outdoor:
    - {id: bush, type: bush, name: Bush, at: [1, -6], entity: sensor.soil}
floors:
  - id: ground
    z: 0
    walls: [[0, 0, 8, 0], [8, 0, 8, 5], [8, 5, 0, 5], [0, 5, 0, 0]]
    rooms: [{key: room, rects: [[0, 0, 8, 5]]}]
    lamps:
      - {id: hall, kind: ceiling, name: Hall, at: [1, 4], z: 2.3, entity: light.hall}
`);
const shots = process.env.HS_SHOTS;
if (shots) await mkdir(shots, { recursive: true });
const shot = async (page: any, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
const server = serveEditor(() => new Map([['small-villa', folder], ['yard', yard]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(async (error) => { server.stop(true); await rm(folder, { recursive: true }); throw error; });

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url + '?example=small-villa&view=plan&floor=ground');
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  const position = await page.evaluate(() => {
    const { vp } = (window as any).studio;
    const rect = vp.el.getBoundingClientRect();
    const [x, y] = vp.toScreen([7.05, 0.62, vp.floorZ()]);
    return { x: x + rect.left, y: y + rect.top };
  });
  await page.mouse.click(position.x, position.y);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.selection?.uid), 'repeat_source');
  const snapshot = () => page.evaluate(() => {
    const { ed } = (window as any).studio;
    return { yaml: ed.doc.toString(), items: ed.raw.floors[0].furniture, undo: ed.history.undoStack.length };
  });
  const centers = () => page.evaluate(() => {
    const { ov } = (window as any).studio.tools.select;
    return ov.names().filter((name: string) => name.startsWith('repeat-row-')).map((name: string) => {
      const corners = ov.parts.get(name).geometry.getAttribute('position');
      return [0, 1].map((axis) => Math.round(Array.from({ length: 4 }, (_, i) =>
        corners.array[i * 3 + axis]).reduce((total, x) => total + x, 0) * 250) / 1000);
    });
  });
  const before = await snapshot();
  const repeat = page.locator('#tool-options').getByRole('button', { name: 'Repeat' });
  await repeat.click();
  const dialog = page.getByRole('dialog', { name: 'Repeat' });
  const submit = dialog.getByRole('button', { name: 'Create copies' });
  assert.deepEqual(await centers(), [[7.65, 0.62], [8.25, 0.62], [8.85, 0.62]]);
  await dialog.getByLabel('Axis').selectOption('-90');
  await dialog.getByLabel('Centre spacing').fill('40 cm');
  await dialog.getByLabel('Additional copies').fill('2');
  assert.deepEqual(await centers(), [[7.05, 0.22], [7.05, -0.18]]);
  await dialog.getByLabel('Centre spacing').fill('0');
  assert(await submit.isDisabled());
  assert.deepEqual(await centers(), []);
  await dialog.getByLabel('Centre spacing').fill('40 cm');
  assert.deepEqual(await centers(), [[7.05, 0.22], [7.05, -0.18]]);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual(await centers(), []);

  await repeat.click();
  await submit.click();
  const after = await snapshot();
  assert.equal(after.undo, before.undo + 1);
  assert.deepEqual(after.items.slice(0, before.items.length), before.items);
  const copies = after.items.slice(before.items.length);
  assert.deepEqual(copies.map((item: any) => item.at), [[7.65, 0.62], [8.25, 0.62], [8.85, 0.62]]);
  const ids = new Set(['repeat_source']);
  for (const copy of copies) {
    assert(copy.id && !ids.has(copy.id));
    ids.add(copy.id);
    assert.equal(copy.rot, 37);
    assert.equal(copy.z, 0.15);
    assert.equal(copy.entity, undefined);
    assert.equal(copy.sensor, undefined);
  }
  assert.deepEqual(await centers(), []);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  assert.deepEqual(await snapshot(), before);
  assert.equal(errors.join(), '');
  console.log('Chrome passed furniture repeat preview, validation, Escape, copy identity and bindings, and one-step undo.');

  // --- a deck, a bush and a lamp (#854) -----------------------------------------------------------
  const open = async (p: typeof page) => {
    await p.goto(server.url + '?example=yard&view=plan&floor=ground');
    await p.waitForFunction(() => (window as any).studio?.ed.ready);
  };
  const level = async (p: typeof page, site: boolean) => {
    await p.evaluate((site) => { const s = (window as any).studio; if (site) s.setSite(); else s.setFloor(0); s.setView('plan'); }, site);
    await p.waitForFunction((site) => !!(window as any).studio.vp.site === site, site);
  };
  const screen = (p: typeof page, x: number, y: number) => p.evaluate(([x, y]) => {
    const { vp } = (window as any).studio, rect = vp.el.getBoundingClientRect(), [sx, sy] = vp.toScreen([x, y, vp.floorZ()]);
    return { x: sx + rect.left, y: sy + rect.top };
  }, [x!, y!]);
  const state = (p: typeof page) => p.evaluate(() => {
    const { ed } = (window as any).studio, raw = ed.raw;
    return { yaml: ed.doc.toString(), undo: ed.history.undoStack.length, features: raw.site.features, outdoor: raw.site.outdoor, lamps: raw.floors[0].lamps, components: raw.components };
  });
  const previews = (p: typeof page) => p.evaluate(() => (window as any).studio.tools.select.ov.names().filter((n: string) => n.startsWith('repeat-row-')).length);
  const pick = async (p: typeof page, x: number, y: number) => {
    await p.waitForFunction(() => (window as any).studio.ed.ready);      // right after Undo the plan is still the one before
    const at = await screen(p, x, y);
    await p.mouse.click(at.x, at.y);
    await p.waitForFunction(() => !!(window as any).studio.ed.selection);
  };
  const properties = page.locator('#properties [data-act=repeat]');

  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await level(page, true);

  // the deck: ten at a typed spacing, one undo step
  await pick(page, 0.15, -3);
  let start = await state(page);
  await properties.click();
  await dialog.getByLabel('Centre spacing').fill('50 cm');
  await dialog.getByLabel('Additional copies').fill('10');
  assert.equal(await previews(page), 10);
  await shot(page, 'deck-1440');
  await submit.click();
  await dialog.waitFor({ state: 'detached' });
  let now = await state(page);
  assert.equal(now.features.length, 11);
  assert.equal(now.undo, start.undo + 1);
  assert.deepEqual(now.features[10].points, [[5, -4], [5.3, -4], [5.3, -2], [5, -2]]);
  assert.equal(now.features[10].name, 'Deck 11');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  assert.equal((await state(page)).yaml, start.yaml);

  // the bush: fill to a clicked point, kept alike; Escape first leaves nothing
  await pick(page, 1, -6);
  start = await state(page);
  await properties.click();
  await dialog.getByLabel('How').selectOption('fill');
  const end = await screen(page, 5, -6);
  await page.mouse.click(end.x, end.y);
  assert.equal(await previews(page), 3);
  await dialog.getByLabel('Set by').selectOption('spacing');
  await dialog.getByLabel('Centre spacing').fill('40 cm');
  assert.equal(await previews(page), 10);
  await shot(page, 'bush-fill-1440');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert.equal(await previews(page), 0);
  assert.equal((await state(page)).yaml, start.yaml);
  await properties.click();
  await dialog.getByLabel('How').selectOption('fill');
  await page.mouse.click(end.x, end.y);
  await dialog.getByLabel('Set by').selectOption('count');
  await dialog.getByLabel('Additional copies').fill('10');
  await dialog.getByLabel('Keep them alike').check();
  await submit.click();
  await dialog.waitFor({ state: 'detached' });
  now = await state(page);
  assert.equal(now.outdoor.length, 11);
  assert.equal(now.undo, start.undo + 1);
  assert.deepEqual(now.outdoor[10].at, [5, -6]);
  assert(now.outdoor.slice(1).every((x: any) => !x.entity));
  assert.equal(Object.keys(now.components).length, 1);
  assert.equal(new Set(now.outdoor.map((x: any) => x.component)).size, 1);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  assert.equal((await state(page)).yaml, start.yaml);

  // the lamp: found by Search in Swedish words, the row turned by dragging
  await level(page, false);
  await pick(page, 1, 4);
  start = await state(page);
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('upprepa');
  await page.keyboard.press('Enter');
  await dialog.waitFor();
  const from = await screen(page, 2, 4), to = await screen(page, 1, 1);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
  assert.equal(await dialog.getByLabel('Direction in degrees').inputValue(), '-90');
  await dialog.getByLabel('Centre spacing').fill('30 cm');
  await dialog.getByLabel('Additional copies').fill('10');
  await shot(page, 'lamp-turned-1440');
  await submit.click();
  await dialog.waitFor({ state: 'detached' });
  now = await state(page);
  assert.equal(now.lamps.length, 11);
  assert.equal(now.undo, start.undo + 1);
  assert.deepEqual(now.lamps[10].at, [1, 1]);
  assert(now.lamps.slice(1).every((x: any) => !x.entity));
  assert.equal(errors.join(), '');

  // --- by touch on a phone --------------------------------------------------------------------------
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const phone = await context.newPage();
  phone.on('pageerror', (e) => errors.push(e.message));
  await open(phone);
  await level(phone, true);
  const bush = await screen(phone, 1, -6);
  await phone.touchscreen.tap(bush.x, bush.y);
  await phone.waitForFunction(() => !!(window as any).studio.ed.selection);
  start = await state(phone);
  await phone.locator('#tool-options').getByRole('button', { name: 'Repeat' }).tap();
  const sheet = phone.getByRole('dialog', { name: 'Repeat' });
  await sheet.getByLabel('How').selectOption('fill');
  await phone.waitForFunction(() => (window as any).studio.tools.select.ov.names().includes('repeat-end'));
  const there = await screen(phone, 3, -6);
  await shot(phone, 'bush-start-390');
  await phone.touchscreen.tap(there.x, there.y);
  assert.equal(await previews(phone), 3);
  const box = await sheet.boundingBox();
  assert(box && box.x >= 0 && box.x + box.width <= 390 && box.y >= 0 && box.y + box.height <= 844, 'the panel fits the phone');
  assert(there.y < box.y, 'the end point is above the panel');
  await shot(phone, 'bush-fill-390');
  await sheet.getByRole('button', { name: 'Create copies' }).tap();
  await sheet.waitFor({ state: 'detached' });
  now = await state(phone);
  assert.equal(now.outdoor.length, 4);
  assert.equal(now.undo, start.undo + 1);
  assert.deepEqual(now.outdoor[3].at, [3, -6]);
  assert.equal(errors.join(), '');
  console.log('Chrome passed repeat for a deck, a bush and a lamp, filling to a point, and by touch.');
} finally {
  await browser.close();
  server.stop(true);
  await rm(folder, { recursive: true });
  await rm(yard, { recursive: true });
}
