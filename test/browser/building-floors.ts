// The floor list by building (#598): a house with a basement and a two-floor cottage. The floors stand under
// their building's name, the site below; PageUp/PageDown and the phone's chip stay in the building; the Roof
// entry of a building lists its roofs first; a double click on a building at the Site level opens it (a single
// click does what it did); Render groups the floors too; Swedish.
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { chromium, serveEditor, deadline, stepTimeout } from './guard.ts';
import { pressInShow } from './show-open.ts';

deadline(240000);
stepTimeout(60000);                                                    // software-rendered frames under load
const shots = process.env.BUILDINGS_SHOTS ?? join(import.meta.dir, '../../out/building-floors-shots');
mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/buildings')]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
});
try {
  const errors: string[] = [];
  const open = async (width: number, height: number, language = 'en', hasTouch = width < 500) => {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch });
    await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), language);
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(server.url + '?example=workshop&view=plan');
    await page.waitForFunction(() => (window as any).studio?.ed.ready && (window as any).studio.vp.floors.length === 5);
    return page;
  };
  const page = await open(1440, 900);
  // 'site', 'roof:<building>' or a floor's id
  const at = (want: string) => page.waitForFunction((want) => {
    const { vp } = (window as any).studio;
    return (vp.site ? 'site' : vp.roof ? `roof:${vp.roofBuilding ?? ''}` : vp.floors[vp.floor]?.id) === want;
  }, want);
  const groups = (p: typeof page, list: string) => p.evaluate((list) => [...document.querySelectorAll(`${list} [role=group]`)]
    .map((g) => [g.getAttribute('aria-label'), [...g.querySelectorAll('button')].map((b) => b.textContent)]), list);
  const floor = (name: string) => page.locator('#floors button', { hasText: name });
  const roofOf = (building: string) => page.locator(`#floors [role=group][aria-label="${building}"] [data-roof]`);

  assert.deepEqual(await groups(page, '#floors'), [['Main house', ['Roof', 'Upstairs', 'Main floor', 'Basement']], ['Cottage', ['Roof', 'Cottage 2', 'Cottage 1']]]);
  assert.equal(await page.locator('#floors > button').last().textContent(), 'Whole plot', 'the shared site is below');
  await page.screenshot({ path: join(shots, 'list-1440.png') });

  // another building comes into view; PageUp and PageDown stay in it
  await at('main');
  await floor('Cottage 1').click();
  await at('cottage1');
  const inView = () => page.evaluate(() => {
    const { vp } = (window as any).studio, [x, y] = vp.toScreen([-5.5, -4, vp.floorZ()]);
    return Math.abs(x - vp.el.clientWidth / 2) < 150 && Math.abs(y - vp.el.clientHeight / 2) < 150;
  });
  assert(await inView(), 'the cottage is framed');
  await page.keyboard.press('PageUp'); await at('cottage2');
  await page.keyboard.press('PageUp'); await at('roof:Cottage');
  assert.equal(await roofOf('Cottage').getAttribute('aria-pressed'), 'true');
  assert.equal(await roofOf('Main house').getAttribute('aria-pressed'), 'false');
  assert.deepEqual(await page.locator('.room-list h5').allTextContents(), ['Cottage', 'Main house']);
  await page.keyboard.press('PageDown'); await at('cottage2');
  await page.keyboard.press('PageDown'); await at('cottage1');
  await page.keyboard.press('PageDown'); await at('site');
  await floor('Main floor').click(); await at('main');
  await page.keyboard.press('PageDown'); await at('basement');
  await page.keyboard.press('PageDown'); await at('site');

  // one roof level: from the house, then from the cottage
  await roofOf('Main house').click(); await at('roof:');
  assert.deepEqual(await page.locator('.room-list h5').allTextContents(), ['Main house', 'Cottage']);
  await roofOf('Cottage').click(); await at('roof:Cottage');
  assert(await inView(), "the cottage's roof is framed");

  // the keyboard: the list's button keeps the focus through the redraw
  await floor('Cottage 2').focus();
  await page.keyboard.press('Enter'); await at('cottage2');
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Cottage 2');

  // a floor taken away (and put back by undo) leaves the view in its building
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.edit((d: any) => d.remove(['floors', 0])); });
  await page.waitForFunction(() => (window as any).studio.vp.floors.length === 4);
  await at('cottage2');
  await page.evaluate(() => (window as any).studio.ed.undo());
  await page.waitForFunction(() => (window as any).studio.vp.floors.length === 5);
  await at('cottage2');

  // the site plan: a single click opens nothing, a double click opens the building on its ground floor
  const point = (x: number, y: number, z?: number) => page.evaluate(([x, y, z]) => {
    const { vp } = (window as any).studio, b = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, z ?? vp.floorZ()]);
    return [b.left + u, b.top + v] as [number, number];
  }, [x, y, z] as const);
  await floor('Whole plot').click(); await at('site');
  await page.evaluate(() => (window as any).studio.vp.frame((window as any).studio.vp.modelBox()));
  let p = await point(-4, -3);
  await page.mouse.click(p[0], p[1]); await at('site');
  await page.waitForTimeout(600);                                      // past the double-click time
  await page.mouse.dblclick(p[0], p[1]); await at('cottage1');
  await floor('Whole plot').click(); await at('site');
  await page.evaluate(() => (window as any).studio.vp.frame((window as any).studio.vp.modelBox()));
  p = await point(1, 1);
  await page.mouse.dblclick(p[0], p[1]); await at('main');

  // the 3D site view: the same, by the cottage's roof
  await floor('Whole plot').click(); await at('site');
  await page.click('[data-view=floor]');
  await page.waitForFunction(() => (window as any).studio.vp.mode === 'floor');
  await page.evaluate(() => (window as any).studio.vp.frame((window as any).studio.vp.modelBox()));
  await page.waitForFunction(() => !(window as any).studio.vp.el.classList.contains('gliding'));
  p = await point(-5.5, -4.9, 3.6);
  await page.mouse.dblclick(p[0], p[1]); await at('cottage1');
  await page.screenshot({ path: join(shots, 'cottage-3d-1440.png') });

  // Every roof hangs under the house's roof level: in a floor view each shows exactly when the building it
  // stands on is shown closed round the one looked at (#599), in the view and in the side by side 3D pane.
  const roofs = (split = false) => page.evaluate((split) => {
    const { vp, split: s } = (window as any).studio;
    const all: Record<string, [number, number]> = {};
    (split ? s.view.model : vp.model).traverse((o: any) => {
      const k = /\.roofs\[(\d+)\]/.exec(String(o.userData.src ?? ''))?.[1];
      if (!k || !o.isMesh) return;
      let seen = true;
      for (let p = o; p; p = p.parent) seen &&= p.visible;
      const n = (all[k] ??= [0, 0]);
      n[0] += Number(seen);
      n[1]++;
    });
    return Object.fromEntries(Object.entries(all).map(([k, [seen, n]]) => [k, seen === n ? 'all' : seen ? 'some' : 'none']));
  }, split);
  const ofHouse = { 0: 'all', 1: 'none', 2: 'none' }, ofCottage = { 0: 'none', 1: 'all', 2: 'all' };
  const wide = () => page.evaluate(() => (window as any).studio.vp.frame((window as any).studio.vp.modelBox()));
  for (const [name, id, expected, shot] of [['Cottage 1', 'cottage1', ofHouse, 'fix-cottage-ground'], ['Cottage 2', 'cottage2', ofHouse, 'fix-cottage-upper'],
    ['Main floor', 'main', ofCottage, 'fix-main'], ['Upstairs', 'upper', ofCottage, 'fix-upper'], ['Basement', 'basement', ofCottage, null]] as const) {
    await floor(name).click(); await at(id);
    assert.deepEqual(await roofs(), expected, name);
    await wide();
    await page.waitForFunction(() => !(window as any).studio.vp.el.classList.contains('gliding'));
    if (shot) await page.screenshot({ path: join(shots, `${shot}.png`) });
  }
  await pressInShow(page, '#site');                                           // Surroundings off: no roof at all
  assert.deepEqual(await roofs(), { 0: 'none', 1: 'none', 2: 'none' });
  await pressInShow(page, '#site');
  await floor('Whole plot').click(); await at('site');
  assert.deepEqual(await roofs(), { 0: 'all', 1: 'all', 2: 'all' });

  await floor('Cottage 1').click(); await at('cottage1');
  await page.click('[data-view=plan]');
  await page.waitForFunction(() => {                                     // the plan was last over the house: it shows the cottage now
    const { vp } = (window as any).studio, c = vp.modelBox(true).getCenter(vp.controls.target.clone()), [x, y] = vp.toScreen([c.x, c.y, c.z]);
    return x > 0 && y > 0 && x < vp.el.clientWidth && y < vp.el.clientHeight;
  }, null, { timeout: 5000 });
  await page.click('#split-view');
  await page.waitForFunction(() => (window as any).studio.split.view?.frames > 0);
  assert.deepEqual(await roofs(true), ofHouse, 'the split 3D pane in the cottage');
  await page.screenshot({ path: join(shots, 'fix-split.png') });
  await floor('Main floor').click(); await at('main');
  await page.waitForFunction(() => {
    let cottage = false;
    (window as any).studio.split.view.model.traverseVisible((o: any) => { cottage ||= String(o.userData.src ?? '').endsWith('.roofs[1]'); });
    return cottage;
  });
  assert.deepEqual(await roofs(true), ofCottage, 'the split 3D pane in the house');
  await page.click('#split-view');

  // Render groups the floors too
  await page.click('#render-button');
  await page.waitForFunction(() => !!document.querySelector('.render-floors [role=group]'), null, { timeout: 90000 });
  assert.deepEqual(await groups(page, '.render-floors'), [['Main house', ['Upstairs', 'Main floor', 'Basement']], ['Cottage', ['Cottage 2', 'Cottage 1']]]);
  await page.locator('.render-floors button', { hasText: 'Cottage 2' }).click();
  assert.equal(await page.locator('.render-floors button[aria-pressed=true]').textContent(), 'Cottage 2');
  await page.screenshot({ path: join(shots, 'render-1440.png') });
  await page.context().close();

  // the phone: the chip names building and floor and steps inside the building; Swedish
  const phone = await open(390, 844, 'sv');
  const chip = phone.locator('#floor-current');
  assert.equal(await chip.getAttribute('aria-label'), 'Våning: Huvudhuset · Main floor');
  await chip.click();
  const height = await phone.locator('#floors button', { hasText: 'Cottage 1' }).evaluate((b) => b.getBoundingClientRect().height);
  assert(height >= 40, `a touch target: ${height}`);
  await phone.screenshot({ path: join(shots, 'list-390.png') });
  await phone.locator('#floors button', { hasText: 'Cottage 1' }).click();
  await phone.waitForFunction(() => (window as any).studio.vp.floors[(window as any).studio.vp.floor].id === 'cottage1');
  assert.equal(await chip.getAttribute('aria-label'), 'Våning: Cottage · Cottage 1');
  // a small touch screen has the list alone (#577); it goes to the site and to the cottage's roof too
  assert.equal(await phone.locator('#floor-down').isVisible(), false);
  await chip.click();
  await phone.locator('#floors [data-site]').click();
  await phone.waitForFunction(() => (window as any).studio.vp.site);
  await phone.context().close();

  // a narrow window with a mouse keeps the steps up and down, inside the building
  const narrow = await open(390, 844, 'sv', false);
  await narrow.click('#floor-current');
  await narrow.locator('#floors button', { hasText: 'Cottage 1' }).click();
  await narrow.waitForFunction(() => (window as any).studio.vp.floors[(window as any).studio.vp.floor].id === 'cottage1');
  await narrow.click('#floor-down');
  await narrow.waitForFunction(() => (window as any).studio.vp.site);
  assert(await narrow.locator('#floor-down').isDisabled());
  await narrow.click('#floor-up');
  await narrow.waitForFunction(() => !(window as any).studio.vp.site && (window as any).studio.vp.floors[(window as any).studio.vp.floor].id === 'cottage1');
  await narrow.click('#floor-up');
  await narrow.click('#floor-up');
  await narrow.waitForFunction(() => (window as any).studio.vp.roof && (window as any).studio.vp.roofBuilding === 'Cottage');
  assert(await narrow.locator('#floor-up').isDisabled(), 'the roof is the top');
  await narrow.screenshot({ path: join(shots, 'roof-390.png') });

  assert.deepEqual(errors, []);
  console.log('building-floors: ok');
} finally {
  await browser.close();
  server.stop(true);
}
