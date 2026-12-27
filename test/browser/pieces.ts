// #797: ready-made pieces. A balcony and a porch roof from the Doors & windows tool (a click on an outer wall), a
// carport from the Building tool on the site (a click on the plot) and from Ctrl/Cmd+K: each is one undo step and is
// selected afterwards, Properties changes its size (one more step), and undo takes both back.
// Run with bun test/browser/pieces.ts (installed Chrome or CHROME_PATH). SHOTS=<folder> saves a picture of each piece.
import { strict as assert } from 'node:assert';
import { mkdirSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';

const HOUSE = `house: Pieces
site:
  plot: [-6, -8, 22, 14]
floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, thickness: 0.25, openings: [{type: door, offset: 5, width: 1}, {type: window, offset: 1.5, width: 1.2}]}
      - {from: [8, 0], to: [8, 6], outer: true, thickness: 0.25}
      - {from: [8, 6], to: [0, 6], outer: true, thickness: 0.25}
      - {from: [0, 6], to: [0, 0], outer: true, thickness: 0.25}
  - id: upper
    z: 2.7
    height: 2.4
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, thickness: 0.25, openings: [{type: window, offset: 1.5, width: 1.2}]}
      - {from: [8, 0], to: [8, 6], outer: true, thickness: 0.25, openings: [{type: door, offset: 2.5, width: 0.9}]}
      - {from: [8, 6], to: [0, 6], outer: true, thickness: 0.25}
      - {from: [0, 6], to: [0, 0], outer: true, thickness: 0.25}
  - id: roof
    kind: roof
    roofs:
      - {name: Roof, type: gable, pitch: 30, overhang: 0.3}
`;
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const folder = await mkdtemp(join(tmpdir(), 'pieces-'));
await Bun.write(join(folder, 'house.yaml'), HOUSE);
const server = serveEditor(() => new Map([['pieces', folder]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(async (error) => { server.stop(true); await rm(folder, { recursive: true }); throw error; });

try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage(), errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url + '?example=pieces&view=plan&floor=upper');
  const ready = () => page.waitForFunction(() => (window as any).studio?.ed.ready);
  await ready();
  const state = () => page.evaluate(() => {
    const { ed } = (window as any).studio;
    const roofs = ed.raw.floors.find((f: any) => f.kind === 'roof').roofs as any[];
    return { yaml: ed.doc.toString() as string, undo: ed.history.undoStack.length as number, balconies: ed.raw.floors[1].balconies as any[] | undefined, roofs, sel: ed.selection?.src as string | undefined };
  });
  const at = (x: number, y: number) => page.evaluate(([x, y]) => {
    const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
    return [u + r.left, v + r.top] as [number, number];
  }, [x, y]);
  const clickAt = async (x: number, y: number) => { const p = await at(x, y); await page.mouse.move(p[0] - 4, p[1] - 4); await page.mouse.move(...p); await page.mouse.click(...p); await ready(); };
  const field = async (id: string, value: string) => { await page.fill(`#properties #${id}`, value); await page.press(`#properties #${id}`, 'Enter'); await ready(); };
  const undo = async () => { await page.keyboard.press('Control+z'); await ready(); };
  const palette = async (words: string) => {
    await page.keyboard.press('ControlOrMeta+k');
    await page.keyboard.type(words);
    await page.waitForTimeout(200);
    await page.keyboard.press('Enter');
    await ready();
  };
  const original = await state();

  // --- a balcony on the upper floor's east wall, over its door: Doors & windows ▸ Balcony
  await page.click('#tools [data-tool=openings]');
  await page.click('#op-kinds [data-value=balcony]');
  assert.equal(await page.locator('#op-presets').count(), 0, 'a piece has no width chips');
  await page.mouse.move(...await at(8, 2.6));
  await clickAt(8, 2.6);
  let s = await state();
  assert.equal(s.undo, original.undo + 1, 'the balcony is one undo step');
  assert.deepEqual(s.balconies, [{ rect: [8.125, 1.45, 9.325, 4.45], against: 'w' }], 'centred on the door, 3 m wide, 1.2 m deep: ' + JSON.stringify(s.balconies));
  assert.equal(s.sel, 'upper.balconies[0]', 'the new balcony is selected');
  await page.click('#panel-tabs [data-tab=properties]');
  await page.waitForSelector('#properties #balcony-width');
  await field('balcony-width', '2');
  if (shots) await page.screenshot({ path: join(shots, 'balcony-properties.png') });
  s = await state();
  assert.deepEqual(s.balconies![0].rect, [8.125, 1.95, 9.325, 3.95], 'Properties: 2 m wide, its middle kept');
  assert.equal(s.undo, original.undo + 2);
  // the railing's style
  await page.locator('#properties .sec', { hasText: 'Railing' }).locator('button', { hasText: 'Bars' }).click();
  await ready();
  assert.deepEqual((await state()).balconies![0].railing, { style: 'bars' });
  await undo(); await undo(); await undo();
  assert.equal((await state()).yaml, original.yaml, 'three undos take the railing, the width and the balcony back');

  // --- a porch roof over the ground floor's front door, from Ctrl/Cmd+K
  await page.click('#floors [data-key="floor ground"]');
  await ready();
  await palette('Add a porch roof');
  assert.equal(await page.locator('#op-kinds [data-value=porch]').getAttribute('aria-pressed'), 'true', 'Ctrl/Cmd+K chose Porch roof in Doors & windows');
  await page.mouse.move(...await at(5.3, 0));
  await clickAt(5.3, 0);
  s = await state();
  assert.equal(s.undo, original.undo + 1, 'the porch roof is one undo step');
  const porch = s.roofs.find((r) => r.name === 'Porch roof');
  assert.deepEqual(porch, { name: 'Porch roof', floor: 'ground', type: 'shed', rect: [4.3, -1.625, 6.7, -0.125], pitch: 12, overhang: 0.15, eave: 2.1, low: 's', against: 'n', material: 'roof_seam', gutters: false, posts: true }, JSON.stringify(porch));
  assert.equal(s.sel, 'roof.roofs[1]', 'the porch roof is selected');
  await page.waitForSelector('#properties [data-canopy-section] #canopy-depth');
  await field('canopy-depth', '2');
  if (shots) await page.screenshot({ path: join(shots, 'porch-roof-properties.png') });
  assert.deepEqual((await state()).roofs[1].rect, [4.3, -2.125, 6.7, -0.125], 'Properties: 2 m deep, still against the wall');
  await undo(); await undo();
  assert.equal((await state()).yaml, original.yaml, 'two undos take the depth and the porch roof back');

  // an inner wall or open ground: nothing is added
  await page.click('#op-kinds [data-value=porch]').catch(() => {});
  await clickAt(4, 3);
  assert.equal((await state()).yaml, original.yaml, 'a click inside the house adds nothing');

  // --- a carport on the site: Building ▸ Carport
  await page.click('#floors [data-site]');
  await page.waitForFunction(() => (window as any).studio.vp.site);
  await ready();
  await page.click('#tools [data-tool=building]');
  await page.click('#building-from [data-value=carport]');
  await page.mouse.move(...await at(14, 3));
  await clickAt(14, 3);
  s = await state();
  assert.equal(s.undo, original.undo + 1, 'the carport is one undo step');
  const carport = s.roofs.find((r) => r.name === 'Carport');
  assert.deepEqual(carport, { name: 'Carport', floor: 'ground', type: 'flat', rect: [12.5, 0.25, 15.5, 5.75], overhang: 0.15, eave: 2.3, material: 'roof_seam', gutters: false, posts: true }, JSON.stringify(carport));
  assert.equal(s.sel, 'roof.roofs[1]', 'the carport is selected');
  assert.equal(await page.evaluate(() => (window as any).studio.tools ? document.querySelector('#tools .on')?.getAttribute('data-tool') : ''), 'select', 'back to Select');
  await page.waitForSelector('#properties [data-canopy-section] #canopy-width');
  await field('canopy-width', '3.5');
  if (shots) await page.screenshot({ path: join(shots, 'carport-properties.png') });
  assert.deepEqual((await state()).roofs[1].rect, [12.25, 0.25, 15.75, 5.75], 'Properties: 3.5 m wide, its middle kept');
  await undo(); await undo();
  assert.equal((await state()).yaml, original.yaml, 'two undos take the width and the carport back');
  assert.deepEqual(errors, []);

  if (shots) {
    // a picture of each, placed as above, from the site level in 3D (the whole house)
    await page.evaluate(() => {
      const { ed } = (window as any).studio;
      ed.select(null);
    });
    await page.click('#floors [data-key="floor upper"]'); await ready();
    await page.click('#tools [data-tool=openings]');
    await page.click('#op-kinds [data-value=balcony]');
    await clickAt(8, 2.6);
    await page.click('#floors [data-key="floor ground"]'); await ready();
    await page.click('#op-kinds [data-value=porch]').catch(() => {});
    await clickAt(5.3, 0);
    await page.click('#floors [data-site]'); await ready();
    await page.click('#tools [data-tool=building]');
    await page.click('#building-from [data-value=carport]');
    await clickAt(14, 3);
    await page.evaluate(() => (window as any).studio.ed.select(null));
    await page.click('#views [data-view=floor]');
    await page.waitForFunction(() => (window as any).studio.vp.mode === 'floor');
    await ready();
    const shot = async (name: string, eye: [number, number, number], look: [number, number, number]) => {
      // three's y is up and its z the plan's -y
      await page.evaluate(([e, l]) => { const { vp } = (window as any).studio; vp.camera.position.set(e[0], e[2], -e[1]); vp.controls.target.set(l[0], l[2], -l[1]); vp.controls.update(); vp.requestRender(); }, [eye, look]);
      await page.waitForTimeout(800);
      await page.screenshot({ path: join(shots, name + '.png') });
    };
    await shot('balcony', [22, -4, 8], [8.5, 3, 3.5]);
    await shot('porch-roof', [9, -13, 4.5], [5.5, -1, 1.6]);
    await shot('carport', [27, -12, 7], [13, 3, 1.2]);
    await shot('all', [30, -24, 16], [8, 2, 1.5]);
  }
  console.log('Pieces: a balcony and a porch roof on outer walls (Doors & windows, Ctrl/Cmd+K), a carport on the site (Building), each one step, selected, resized in Properties and undone, passed');
} finally {
  await browser.close();
  server.stop(true);
  await rm(folder, { recursive: true });
}
