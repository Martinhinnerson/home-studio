// #50: patterns draw in the 3D view and the plan, and the Materials library arms Paint and adds materials.
import { strict as assert } from 'node:assert';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, stepTimeout } from './guard.ts';
import { serveEditor } from './guard.ts';
import modelIndex from '../../library/models/index.json';

deadline(280000);
stepTimeout(90000);                                                    // the walk at the end: software-rendered frames
// two flat ceilings and one under a roof with roof windows (#892)
const lids = mkdtempSync(join(tmpdir(), 'ceilings-'));
writeFileSync(join(lids, 'house.yaml'), readFileSync(join(import.meta.dir, '../fixtures/model/roof-windows.yaml'), 'utf8')
  .replace('{key: hall,', '{key: hall, ceiling: boards,').replace('{key: loft,', '{key: loft, ceiling: panel_white,'));
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')], ['lids', lids]]));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });
try {
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(server.url + '?example=workshop&view=floor');
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  const studio = () => page.evaluate(() => (window as any).studio.ed.raw);
  // A room’s herringbone texture survives in 3D while Drawing gives it a plain fill.
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'rooms', 0, 'floor'], 'herringbone')));
  await page.waitForFunction(() => (window as any).studio.ed.ready);
  await page.waitForFunction(() => { let n = 0; (window as any).studio.vp.model.traverse((o: any) => { for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) if (m.map && m.userData.pattern === 'herringbone') n++; }); return n > 0; });
  const textured = await page.evaluate(() => {
    const out: string[] = [];
    (window as any).studio.vp.model.traverse((o: any) => {
      for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) if (m.map && m.userData.pattern) out.push(m.userData.pattern);
    });
    return out;
  });
  assert(textured.includes('herringbone'), 'herringbone texture in 3D: ' + textured);
  await page.click('#view-plan, [data-view=plan]').catch(() => {});
  await page.goto(server.url + '?example=workshop&view=plan');
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'rooms', 0, 'floor'], 'herringbone')));
  await page.waitForFunction(() => (window as any).studio.ed.ready);
  const fill = await page.locator('#plan-paper [data-room-index]').first().getAttribute('fill');
  assert.match(fill ?? '', /^#[0-9a-f]{6}$/i, 'Drawing uses a plain room fill');
  // the library: categories, search, hover, arming Paint
  await page.click('#panel-tabs [data-tab=materials]');
  assert((await page.locator('.materials .card').count()) > 20);
  await page.fill('.materials input[type=search]', 'herring');
  assert.deepEqual(await page.locator('.materials .card').evaluateAll(c => c.map(x => (x as HTMLElement).dataset.material)), ['herringbone']);
  await page.hover('[data-material=herringbone]');
  await page.waitForSelector('.lib-preview');
  assert.match(await page.locator('.lib-preview').innerText(), /Herringbone[\s\S]*#c8955e/);
  await page.click('[data-material=herringbone]');
  assert.equal(await page.evaluate(() => (window as any).studio.tools.paint.material), 'herringbone');
  assert.equal(await page.evaluate(() => (window as any).studio.tools.paint.name), 'paint');
  // New material…
  await page.fill('.materials input[type=search]', '');
  await page.click('.new-material');
  await page.fill('#new-material [name=name]', 'Red brick');
  await page.selectOption('#new-material [name=pattern]', 'brick');
  await page.fill('#new-material [name=color]', '#b0634c');
  await page.fill('#new-material [name=scale]', '2');
  await page.click('#new-material [type=submit]');
  assert.deepEqual((await studio()).materials.red_brick, { name: 'Red brick', color: '#b0634c', pattern: 'brick', scale: 2 });
  assert.equal(await page.locator('.materials .lib-h h4').first().innerText().then(t => t.toLowerCase()), 'this house · 1');
  assert.equal(await page.locator('.materials [data-material=red_brick]').count(), 1);
  // Furniture: This house
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'furniture', 0, 'model'], 'lib:sofa-jattebo')));
  await page.click('#panel-tabs [data-tab=furniture]');
  assert.equal(await page.locator('.lib-results .grid').first().locator('[data-model="lib:sofa-jattebo"]').count(), 1);
  // Furniture: the Library category lists the measured models and places one as a box with model and size.
  await page.click('.library .chips button:has-text("Library")');
  assert.deepEqual(await page.locator('.library [data-model^="lib:"]').evaluateAll(c => c.map(x => (x as HTMLElement).dataset.model).sort()), modelIndex.models.map(m => m.model).sort());
  assert(modelIndex.models.some(m => m.id === 'dehumidifier'), 'the dehumidifier is in the library');
  if (process.env.SHOT_DIR) await page.screenshot({ path: join(process.env.SHOT_DIR, 'furniture-library.png') });
  const count = await page.evaluate(() => (window as any).studio.ed.raw.floors[0].furniture.length);
  await page.click('.library [data-model="lib:cabinet-blue"]');
  assert.equal(await page.evaluate(() => (window as any).studio.ed.raw.floors[0].furniture.length), count, 'click arms placement, nothing yet');
  const point = await page.evaluate(() => {
    const { vp } = (window as any).studio;
    const rect = vp.el.getBoundingClientRect();
    const [x, y] = vp.toScreen([1.5, 2, vp.floorZ()]);
    return { x: x + rect.left, y: y + rect.top };
  });
  await page.mouse.click(point.x, point.y);
  await page.waitForFunction(() => { const { ed } = (window as any).studio; return ed.ready || ed.error; });
  assert.equal(await page.evaluate(() => (window as any).studio.ed.error), null);
  const items = (await studio()).floors[0].furniture;
  assert.equal(items.length, count + 1);
  const { type, model, size } = items.at(-1);
  assert.deepEqual({ type, model, size }, {
    type: 'box', model: 'lib:cabinet-blue', size: modelIndex.models.find(m => m.id === 'cabinet-blue')!.size,
  });

  await page.goto(server.url + '?example=workshop&view=plan&tool=paint');
  await page.waitForFunction(() => (window as any).studio.ed.ready);
  const originalYaml = await page.evaluate(() => (window as any).studio.ed.doc.toString());
  const sample = page.getByRole('button', { name: 'Pick up' });
  await sample.click();
  assert.equal(await sample.getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('Escape');
  assert.equal(await sample.getAttribute('aria-pressed'), 'false');
  await sample.click();
  const floor = await page.evaluate(() => {
    const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect();
    const [x, y] = vp.toScreen([1, 1, vp.floorZ()]);
    return { x: x + r.left, y: y + r.top };
  });
  await page.mouse.click(floor.x, floor.y);
  assert.equal(await sample.getAttribute('aria-pressed'), 'false');
  assert.equal(await page.locator('#paint-mat').inputValue(), 'Wood floor');
  assert.equal(await page.evaluate(() => (window as any).studio.ed.doc.toString()), originalYaml);
  const hex = page.locator('#paint-mat');
  await hex.fill('#nope');
  await hex.press('Enter');
  assert.equal(await hex.getAttribute('aria-invalid'), 'true');
  await hex.fill('#3EaB40');
  await hex.press('Enter');
  assert.equal(await hex.inputValue(), '#3eab40');
  await page.reload();
  const recent = page.getByRole('group', { name: 'Recent' }).getByRole('button', { name: '#3eab40' });
  await recent.click();
  assert.equal(await hex.inputValue(), '#3eab40');
  assert.equal(await recent.getAttribute('aria-pressed'), 'true');

  // A room's ceiling (#892): Paint takes it instead of the floor when that is chosen, and Properties shows it.
  await page.click('[data-fold=ways] summary');
  await page.click('#paint-ceiling');
  await page.mouse.click(floor.x, floor.y);
  await page.waitForFunction(() => { const { ed } = (window as any).studio; return ed.ready && ed.raw.floors[0].rooms[0].ceiling; });
  const room = () => page.evaluate(() => (window as any).studio.ed.raw.floors[0].rooms[0]);
  const { floor: under } = await room();
  assert.equal((await room()).ceiling, '#3eab40');
  assert.notEqual(under, '#3eab40', 'the floor is left alone');
  const shot = async (page: any, name: string) => { if (process.env.SHOT_DIR) await page.screenshot({ path: join(process.env.SHOT_DIR, name + '.png') }); };
  await shot(page, 'ceiling-paint');
  await page.click('#tools [data-tool=select]');
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select({ kind: 'room', path: ['floors', 0, 'rooms', 0], src: 'ground.rooms[0]' }); });
  const row = page.locator('#properties [data-inherit=ceiling]');
  await row.scrollIntoViewIfNeeded();
  assert.match(await row.innerText(), /Ceiling/);
  assert.equal(await row.locator('input').first().inputValue(), '#3eab40');
  await shot(page, 'ceiling-properties');
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => { const { ed } = (window as any).studio; return ed.ready && !ed.raw.floors[0].rooms[0].ceiling; });

  // In Walk it is over one's head, flat and under the roof; no other view has it.
  const looks: { width: number; height: number; dark?: boolean; floors: number[] }[] = [{ width: 1400, height: 900, floors: [0, 1] }];
  if (process.env.SHOT_DIR) looks.push({ width: 1400, height: 900, dark: true, floors: [1] }, { width: 390, height: 844, floors: [0, 1] });
  for (const { width, height, dark, floors } of looks) for (const at of floors) {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 500, isMobile: width < 500, colorScheme: dark ? 'dark' : 'light' }), walk = await context.newPage();
    walk.on('pageerror', e => errors.push(e.message));
    await walk.goto(server.url + `?example=lids&view=floor&floor=${at ? 'attic' : 'ground'}`);
    await walk.waitForFunction(() => (window as any).studio?.ed.ready);
    const seen = await walk.evaluate(() => { let n = 0; (window as any).studio.vp.model.traverse((o: any) => { if (o.userData.finish && o.userData.role === 'ceiling') { let up = o, on = true; while (up) { on &&= up.visible; up = up.parent; } if (on) n++; } }); return n; });
    assert.equal(seen, 0, 'no ceiling in the 3D view from above');
    await walk.locator('#walk').evaluate((b: HTMLElement) => b.click());
    await walk.waitForFunction(() => { const r = (window as any).studio.render; return r.active && r.walking.active && r.viewer?.core._game?.cam === 'first' && r.viewer.core._game.figY != null; });
    const over = await walk.evaluate(() => {
      const c = (window as any).studio.render.viewer.core, g = c._game;
      g.pitch = 0.45; g.face = 0.9; c._invalidate();
      const out: string[] = [];
      c._scene.traverse((o: any) => { if (o.isMesh && o.parent) { let up = o, lid = false, on = true; while (up) { lid ||= up.userData.finish && up.userData.role === 'ceiling'; on &&= up.visible; up = up.parent; } if (lid && on) out.push(o.material.side); } });
      return { sides: out, floor: g.floor };
    });
    assert.equal(over.floor, at ? 'attic' : 'ground');
    // the plain ceiling's daylight, and 1 cm under it
    const light = await walk.evaluate(() => {
      const c = (window as any).studio.render.viewer.core, k = c._game.floor, plain = c._ceil[k]?.mesh, own = c._ownCeil.find((x: any) => x.floor === k).node, m: any[] = [];
      own.traverse((o: any) => { if (o.isMesh) m.push(o); });
      m[0].geometry.computeBoundingBox(); m[0].updateWorldMatrix(true, false);
      return { glow: m.map((o) => o.material.emissiveIntensity), want: c._ceilGlow(), map: m.every((o) => !!o.material.map && o.material.emissiveMap === o.material.map),
        under: plain ? plain.position.y - m[0].geometry.boundingBox.clone().applyMatrix4(m[0].matrixWorld).max.y : null };
    });
    assert(light.want > 0 && light.glow.every((v) => v === light.want), `daylight on the ceiling: ${JSON.stringify(light)}`);
    assert(light.map, 'in its own pattern');
    if (at) assert.equal(light.under, null, 'under the roof there is no plain flat one');
    else assert(Math.abs(light.under! - 0.01) < 1e-4, `just under the plain ceiling: ${light.under}`);
    assert(over.sides.length > 0, `the ceiling is there on foot, floor ${at}`);
    assert(over.sides.every((v) => Number(v) === 0), 'drawn from below only: ' + over.sides);
    await walk.evaluate(() => new Promise<void>((res) => { let i = 0; const f = () => (++i >= 6 ? res() : requestAnimationFrame(f)); requestAnimationFrame(f); }));
    await shot(walk, `ceiling-walk-${at ? 'slope' : 'flat'}-${width}${dark ? '-dark' : ''}`);
    await context.close();
  }
  assert.deepEqual(errors, []);
  console.log('Materials library passed');
} finally { await browser.close(); server.stop(true); }
