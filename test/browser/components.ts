// Components and opening styles in the editor (#547): pick a component for a thing, see which keys it inherits
// ("from <component>") and which it overrides, override and reset a field, make a component from a selection,
// the House tab's definitions with use counts, rename, delete with detach, a door's style from the house's own
// styles, each one undo step. A fictional house. Run with bun run test:components. SHOTS=<folder> saves screenshots.
import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor } from './guard.ts';

deadline(120000);
const HOUSE = `house: Components
components:
  oak_box: {type: box, material: oak, size: [1, 0.5, 0.6]}
  soft: {material: white}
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
  const answers: string[] = [];              // what the next prompt is answered; a confirm is accepted
  page.on('dialog', (d) => void (d.type() === 'prompt' ? d.accept(answers.shift() ?? '') : d.accept()));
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
  assert.equal(await field('material').locator('input').inputValue(), 'oak');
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
  answers.push('Grey sofa');
  await sec.locator('[data-act="make-component"]').click();
  await page.waitForFunction(() => (window as any).studio.ed.raw.components?.grey_sofa);
  let r = await raw();
  assert.deepEqual(r.components.grey_sofa, { type: 'sofa', material: 'grey', size: [2, 0.9, 0.8] });
  assert.deepEqual([r.floors[0].furniture[1], r.floors[0].furniture[2]].map((f: any) => [f.component, f.material, f.size]), [['grey_sofa', undefined, undefined], ['grey_sofa', undefined, undefined]]);
  await shot('made');

  // the House tab: definitions with their use counts; rename, then delete with detach
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await page.locator('#panel-tabs [data-tab="house"]').click();
  const defs = page.locator('#panel-body details[data-house-more="components"]');
  if (!(await defs.evaluate((d) => (d as HTMLDetailsElement).open))) await defs.locator('summary').click();
  const def = (id: string) => defs.locator(`[data-component-def="${id}"]`);
  assert.equal(await def('grey_sofa').locator('[data-uses]').getAttribute('data-uses'), '2');
  assert.equal(await def('soft').locator('[data-uses]').getAttribute('data-uses'), '0');
  assert.equal(await defs.locator('[data-style-def="front"] [data-uses]').getAttribute('data-uses'), '0');
  await shot('definitions', '#panel-body details[data-house-more="components"]');
  // a definition's key edited: every thing that uses it follows
  await def('grey_sofa').locator('[data-def-key="material"] input').fill('#3355aa');
  await def('grey_sofa').locator('[data-def-key="material"] input').press('Enter');
  await page.waitForFunction(() => (window as any).studio.ed.raw.components.grey_sofa.material === '#3355aa');
  answers.push('lounge');
  await def('grey_sofa').locator('[data-act="rename-def"]').click();
  await page.waitForFunction(() => (window as any).studio.ed.raw.components?.lounge);
  r = await raw();
  assert.deepEqual([r.floors[0].furniture[1].component, r.floors[0].furniture[2].component], ['lounge', 'lounge']);
  await def('lounge').locator('[data-act="delete-def"]').click();
  await page.waitForFunction(() => !(window as any).studio.ed.raw.components?.lounge);
  r = await raw();
  assert.deepEqual([r.floors[0].furniture[1].component, r.floors[0].furniture[1].material, r.floors[0].furniture[1].size], [undefined, '#3355aa', [2, 0.9, 0.8]]);
  await undo();
  assert.equal((await raw()).floors[0].furniture[1].component, 'lounge');

  // a door's style: the house's own styles first, then the built-in ones
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.openingSel(ed.selectionFrom({ src: 'main.walls[0]' }).src, 0)); });
  const style = page.locator('#panel-body [data-style-pick]');
  assert.deepEqual(await style.locator('optgroup').evaluateAll((gs) => gs.map((g) => (g as HTMLOptGroupElement).label)), ['This house', 'Built in']);
  await style.selectOption('front');
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls[0].openings[0].style === 'front');
  await shot('style', '#panel-body [data-style-pick]');
  assert.equal(await page.locator('#panel-body [data-style-pick]').inputValue(), 'front');
  assert.deepEqual(errors, []);
  await context.close();
  console.log('components passed');
} finally {
  await browser.close();
  server.stop(true);
  await rm(folder, { recursive: true });
}
