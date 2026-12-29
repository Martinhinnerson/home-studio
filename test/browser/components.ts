// Components and opening styles in the editor (#547): pick a component for a thing, see which keys it inherits
// ("from <component>") and which it overrides, override and reset a field, make a component from a selection,
// the House tab's definitions with use counts, rename, delete with detach, a door's style from the house's own
// styles, each one undo step. #549: definition keys in typed controls (a size, a checkbox, a choice, a length, kitchen
// units), names and yes/no in the editor's own dialog, Make a component from the command search, a lamp component
// edited over two selected lamps at once, and a deck's railing component. A fictional house. Run with
// bun run test:components. SHOTS=<folder> saves screenshots.
import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor } from './guard.ts';
import { closeSettings, openSection } from './sections.ts';

deadline(120000);
const HOUSE = `house: Components
site:
  ground: lawn
  features:
    - {type: deck, name: Deck, points: [[2, -3], [6, -3], [6, 0], [2, 0]], height: 0.45, railing: true}
components:
  oak_box: {type: box, material: oak, size: [1, 0.5, 0.6]}
  soft: {material: white}
  kit: {type: kitchen, handle: bar, sink: true, plinth: 0.12, units: [0.6, {w: 0.6, kind: drawers}]}
  steel_rail: {type: railing, style: bars, height: 1.0, material: "#2b2f33"}
opening_styles:
  front: {like: flush, handle: false}
floors:
  - id: main
    name: Main
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, openings: [{type: door, offset: 1}, {type: window, offset: 4}]}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
    rooms:
      - {key: living, name: Living, rects: [[0, 0, 8, 6]]}
    furniture:
      - {type: box, name: Crate, at: [1, 2], component: oak_box}
      - {type: sofa, name: Sofa, at: [3, 4], material: grey, size: [2, 0.9, 0.8]}
      - {type: sofa, name: Sofa two, at: [6, 4], material: grey, size: [2, 0.9, 0.8]}
    lamps:
      - {entity: light.one, kind: ceiling, at: [2, 3], watts: 8}
      - {entity: light.two, kind: ceiling, at: [6, 3], watts: 8}
`;
const folder = await mkdtemp(join(tmpdir(), 'components-'));
await Bun.write(join(folder, 'house.yaml'), HOUSE);
const server = serveEditor(() => new Map([['components', folder]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(async (error) => { server.stop(true); await rm(folder, { recursive: true }); throw error; });

try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en' });
  const page = await context.newPage(), errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  let native = 0;                            // the browser's own prompt() or confirm(): none any more (#549)
  page.on('dialog', (d) => { native++; void d.dismiss(); });
  /** Answer the editor's own dialog: type `text` (a name) or just press its OK. */
  const ask = async (text?: string) => {
    const dlg = page.locator('dialog[data-ask-dialog][open]');
    await dlg.waitFor({ timeout: 5000 });
    if (text !== undefined) await dlg.locator('[data-ask-input]').fill(text);
    await shot(text === undefined ? 'confirm' : 'name', 'dialog[data-ask-dialog]');
    await dlg.locator('[data-ask="ok"]').click();
    await dlg.waitFor({ state: 'detached', timeout: 5000 });
  };
  await page.goto(server.url + '?example=components&view=plan&floor=main');
  await page.waitForFunction(() => (window as any).studio?.ed.ready && !(window as any).studio.ed.building);
  const raw = () => page.evaluate(() => (window as any).studio.ed.raw);
  const text = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  const undo = () => page.evaluate(() => (window as any).studio.ed.undo());
  const select = (...i: number[]) => page.evaluate((i) => {
    const { ed } = (window as any).studio;
    const all = i.map((n) => ed.selectionFrom({ uid: ed.house.floors[0].furniture[n].uid }));
    ed.select(all[0], all.slice(1));
  }, i);
  const shot = async (name: string, at = '#panel-body [data-components]') => {
    if (!process.env.SHOTS) return;
    await page.evaluate((q) => { document.querySelector('#toast')?.classList.add('hidden'); document.querySelector(q)?.scrollIntoView({ block: 'center' }); }, at);
    await page.screenshot({ path: join(process.env.SHOTS, `components-${name}.png`) });
  };
  const sec = page.locator('#panel-body [data-components]');
  const field = (key: string) => sec.locator(`[data-component-key="${key}"]`);
  const initial = await text();

  // a thing that follows a component: the picker says which, its keys come from it, and the size field shows them
  await select(0);
  assert.equal(await sec.locator('[data-component-pick]').inputValue(), 'oak_box');
  assert.deepEqual(await sec.locator('[data-component-pick] option').allTextContents(), ['None', 'oak_box', 'soft']);
  assert.equal(await field('material').getAttribute('data-own'), 'false');
  assert.match(await field('material').textContent() ?? '', /from oak_box/);
  assert.equal(await field('material').locator('input').getAttribute('data-copy-value'), 'oak');
  assert.equal(await field('material').locator('[data-control]').getAttribute('data-control'), 'material');
  assert.equal(await field('size').locator('[data-control]').getAttribute('data-control'), 'size');
  assert.equal(await page.locator('#panel-body .sec [data-inherit="size"]').getAttribute('data-component'), 'oak_box');
  assert.equal(await page.locator('#panel-body .sec [data-inherit="size"] input').first().getAttribute('placeholder'), '1.00');
  await shot('inherited');

  // override a field, then give it back: each one undo step
  await field('material').locator('input').fill('#00aa00');
  await field('material').locator('input').press('Enter');
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].furniture[0].material === '#00aa00');
  assert.equal(await field('material').getAttribute('data-own'), 'true');
  assert.match(await field('material').textContent() ?? '', /over oak_box/);
  await shot('override');
  await field('material').locator('.comp-reset').click();
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].furniture[0].material === undefined);
  assert.equal((await raw()).floors[0].furniture[0].component, 'oak_box');
  await undo();
  assert.equal((await raw()).floors[0].furniture[0].material, '#00aa00');
  await undo();
  assert.equal(await text(), initial);

  // pick a component for a sofa: only those that fit are offered; its own material stays as an override
  await select(1);
  assert.deepEqual(await sec.locator('[data-component-pick] option').allTextContents(), ['None', 'soft']);
  await sec.locator('[data-component-pick]').selectOption('soft');
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].furniture[1].component === 'soft');
  assert.equal(await field('material').getAttribute('data-own'), 'true');
  await sec.locator('[data-component-pick]').selectOption('');
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].furniture[1].component === undefined);
  assert.equal((await raw()).floors[0].furniture[1].material, 'grey');
  await undo(); await undo();
  assert.equal(await text(), initial);

  // make a component from both sofas: their shared keys go into it and come off them
  await select(1, 2);
  await sec.locator('[data-act="make-component"]').click();
  await ask('Grey sofa');
  await page.waitForFunction(() => (window as any).studio.ed.raw.components?.grey_sofa);
  let r = await raw();
  assert.deepEqual(r.components.grey_sofa, { type: 'sofa', material: 'grey', size: [2, 0.9, 0.8] });
  assert.deepEqual([r.floors[0].furniture[1], r.floors[0].furniture[2]].map((f: any) => [f.component, f.material, f.size]), [['grey_sofa', undefined, undefined], ['grey_sofa', undefined, undefined]]);
  await shot('made');

  // House settings: definitions with their use counts; rename, then delete with detach
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await openSection(page, 'components');
  const defs = page.locator('#house-settings [data-house-more="components"]');
  const unfold = (id: string) => defs.locator(`[data-component-def="${id}"] > summary`).click();
  const def = (id: string) => defs.locator(`[data-component-def="${id}"]`);
  assert.equal(await def('grey_sofa').locator('[data-uses]').getAttribute('data-uses'), '2');
  assert.equal(await def('soft').locator('[data-uses]').getAttribute('data-uses'), '0');
  assert.equal(await defs.locator('[data-style-def="front"] [data-uses]').getAttribute('data-uses'), '0');
  await shot('definitions', '#house-settings [data-house-more="components"]');
  // a definition's key edited: every thing that uses it follows
  await unfold('grey_sofa');
  await def('grey_sofa').locator('[data-def-key="material"] input').fill('#3355aa');
  await def('grey_sofa').locator('[data-def-key="material"] input').press('Enter');
  await page.waitForFunction(() => (window as any).studio.ed.raw.components.grey_sofa.material === '#3355aa');
  await def('grey_sofa').locator('[data-act="rename-def"]').click();
  await ask('lounge');
  await page.waitForFunction(() => (window as any).studio.ed.raw.components?.lounge);
  r = await raw();
  assert.deepEqual([r.floors[0].furniture[1].component, r.floors[0].furniture[2].component], ['lounge', 'lounge']);
  await def('lounge').locator('[data-act="delete-def"]').click();
  await ask();
  await page.waitForFunction(() => !(window as any).studio.ed.raw.components?.lounge);
  r = await raw();
  assert.deepEqual([r.floors[0].furniture[1].component, r.floors[0].furniture[1].material, r.floors[0].furniture[1].size], [undefined, '#3355aa', [2, 0.9, 0.8]]);
  await undo();
  assert.equal((await raw()).floors[0].furniture[1].component, 'lounge');

  // typed controls for a definition's keys (#549): a size, a choice, a checkbox, a length, a kitchen run's units
  const key = (id: string, k: string) => def(id).locator(`[data-def-key="${k}"]`);
  const control = async (id: string, k: string) => key(id, k).locator('[data-control]').first().getAttribute('data-control');
  assert.deepEqual([await control('oak_box', 'size'), await control('kit', 'handle'), await control('kit', 'sink'), await control('kit', 'plinth'), await control('kit', 'units'), await control('steel_rail', 'style')],
    ['size', 'enum', 'bool', 'length', 'units', 'enum']);
  for (const id of ['oak_box', 'kit']) await unfold(id);
  await shot('typed', '[data-component-def="kit"]');
  const height = key('oak_box', 'size').locator('input').nth(2);
  await height.fill('0.7');
  await height.press('Enter');
  await page.waitForFunction(() => (window as any).studio.ed.raw.components.oak_box.size[2] === 0.7);
  assert.deepEqual((await raw()).components.oak_box.size, [1, 0.5, 0.7]);
  await key('kit', 'handle').locator('select').selectOption('knob');
  await page.waitForFunction(() => (window as any).studio.ed.raw.components.kit.handle === 'knob');
  await key('kit', 'sink').locator('input[type=checkbox]').uncheck();
  await page.waitForFunction(() => (window as any).studio.ed.raw.components.kit.sink === false);
  await key('kit', 'units').locator('[data-unit-kind="0"]').selectOption('tall');
  await page.waitForFunction(() => (window as any).studio.ed.raw.components.kit.units?.[0]?.kind === 'tall');
  assert.deepEqual((await raw()).components.kit.units, [{ w: 0.6, kind: 'tall' }, { w: 0.6, kind: 'drawers' }]);
  for (let i = 0; i < 4; i++) await undo();
  r = await raw();
  assert.deepEqual([r.components.oak_box.size, r.components.kit.handle, r.components.kit.sink, r.components.kit.units], [[1, 0.5, 0.6], 'bar', true, [0.6, { w: 0.6, kind: 'drawers' }]]);

  await closeSettings(page);

  // a door's style: the house's own styles first, then the built-in ones
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.openingSel(ed.selectionFrom({ src: 'main.walls[0]' }).src, 0)); });
  const style = page.locator('#panel-body [data-style-pick]');
  assert.deepEqual(await style.locator('optgroup').evaluateAll((gs) => gs.map((g) => (g as HTMLOptGroupElement).label)), ['This house', 'Built in']);
  await style.selectOption('front');
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls[0].openings[0].style === 'front');
  await shot('style', '#panel-body [data-style-pick]');
  assert.equal(await page.locator('#panel-body [data-style-pick]').inputValue(), 'front');

  // Make a component from the command search (#217): two lamps become a lamp component, in one undo step
  const lamps = () => page.evaluate(() => {
    const { ed } = (window as any).studio;
    const all = ed.house.floors[0].lamps.map((l: any) => ed.selectionFrom({ uid: l.uid }));
    ed.select(all[0], all.slice(1));
    return ed.selected.length;
  });
  assert.equal(await lamps(), 2);
  await page.locator('#viewport canvas, canvas').first().focus();
  await page.keyboard.press('Control+k');
  await page.locator('#find-input').waitFor();
  await page.locator('#find-input').fill('make component');
  const entry = page.locator('#find .cmd-row[data-command="make-component"]').first();
  await entry.waitFor();
  await shot('command-search', '#find');
  await entry.click();
  await ask('Ceiling light');
  await page.waitForFunction(() => (window as any).studio.ed.raw.components?.ceiling_light);
  r = await raw();
  assert.equal(r.components.ceiling_light.type, 'lamp');
  assert.equal(r.components.ceiling_light.watts, 8);
  assert.deepEqual(r.floors[0].lamps.map((l: any) => [l.component, l.watts, l.entity]), [['ceiling_light', undefined, 'light.one'], ['ceiling_light', undefined, 'light.two']]);
  // both lamps selected: a field of their shared component writes to both, one undo step
  assert.equal(await lamps(), 2);
  assert.equal(await sec.locator('[data-component-pick]').inputValue(), 'ceiling_light');
  assert.equal(await field('kind').locator('[data-control]').getAttribute('data-control'), 'enum');
  const watts = field('watts').locator('input');
  await watts.fill('12');
  await watts.press('Enter');
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].lamps.every((l: any) => l.watts === 12));
  await shot('lamps');
  await undo();
  assert.deepEqual((await raw()).floors[0].lamps.map((l: any) => l.watts), [undefined, undefined]);
  await undo();
  assert.equal((await raw()).components?.ceiling_light, undefined);

  // a deck's railing component: pick it, override its height, reset, then none (it keeps its look)
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: ed.house.site.features[0].uid })); });
  const rail = sec.locator('[data-holder="railing"]');
  assert.deepEqual(await rail.locator('[data-railing-pick] option').allTextContents(), ['None', 'steel_rail']);
  await rail.locator('[data-railing-pick]').selectOption('steel_rail');
  await page.waitForFunction(() => (window as any).studio.ed.raw.site.features[0].railing?.component === 'steel_rail');
  const railKey = (k: string) => rail.locator(`[data-component-key="${k}"]`);
  assert.equal(await railKey('style').locator('[data-control]').getAttribute('data-control'), 'enum');
  await railKey('height').locator('input').fill('1.2');
  await railKey('height').locator('input').press('Enter');
  await page.waitForFunction(() => (window as any).studio.ed.raw.site.features[0].railing?.height === 1.2);
  assert.equal(await railKey('height').getAttribute('data-own'), 'true');
  await shot('railing');
  await railKey('height').locator('.comp-reset').click();
  await page.waitForFunction(() => (window as any).studio.ed.raw.site.features[0].railing?.height === undefined);
  await rail.locator('[data-railing-pick]').selectOption('');
  await page.waitForFunction(() => (window as any).studio.ed.raw.site.features[0].railing?.component === undefined);
  assert.deepEqual((await raw()).site.features[0].railing, { style: 'bars', height: 1.0, material: '#2b2f33' });
  assert.equal(native, 0, 'no browser prompt() or confirm()');
  assert.deepEqual(errors, []);
  await context.close();
  console.log('components passed');
} finally {
  await browser.close();
  server.stop(true);
  await rm(folder, { recursive: true });
}
