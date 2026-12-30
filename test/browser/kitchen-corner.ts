// A kitchen run round a corner of the room (#944), in the editor: + Corner puts a corner cabinet into the room's corner,
// the next cabinet goes along the next wall, the worktop is one thing (a click on it takes the cabinet under it), the
// fronts and the end are changed, the corner is taken away, each one undo step. Pictures of an L and a U in plan and 3D
// and of a phone: KITCHEN_CORNER_SHOTS (default a temporary folder).
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor } from './guard.ts';

deadline(150_000);
const shots = process.env.KITCHEN_CORNER_SHOTS ?? await mkdtemp(join(tmpdir(), 'kitchen-corner-shots-'));
await mkdir(shots, { recursive: true });
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });
try {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(server.url + '?example=workshop&view=plan');
  const ready = () => page.waitForFunction(() => (window as any).studio?.ed.ready);
  await ready();
  const select = (id: string) => page.evaluate((id) => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: id })); }, id);
  const selected = () => page.evaluate(() => (window as any).studio.ed.selection?.uid as string);
  const properties = () => page.click('#panel-tabs [data-tab=properties]').catch(() => {});
  const press = async (act: string) => { await properties(); await page.click(`[data-kitchen="${act}"]`); await ready(); };
  const row = () => page.evaluate(() => ((window as any).studio.ed.raw.floors[0].furniture as any[]).filter((f) => f.run === 'k').map((f) => `${f.id} ${f.unit} ${f.rot ?? 0}`));

  // a row on the back wall, a little short of the room's corner
  await page.evaluate(() => {
    const { ed } = (window as any).studio;
    const add = (id: string, unit: string, x: number, w: number, more: object = {}) => ({ id, type: 'kitchen_unit', unit, run: 'k', at: [x, 0.36], size: [w, 0.62, 0.91], handle: 'bar', ...more });
    const list = [add('k-1', 'base_drawers', 3.2, 0.6), add('k-2', 'base_door', 2.5, 0.8, { sink: true }), { ...add('k-3', 'wall_door', 3.1, 0.8), at: [3.1, 0.245], z: 1.48, size: [0.8, 0.39, 0.8] }];
    if (!ed.edit((d: any) => { for (const it of list) d.insert(['floors', 0, 'furniture'], d.raw().floors[0].furniture.length, it); })) throw new Error(ed.refusal);
  });
  await ready();
  await select('k-2');
  await press('corner-at-right');
  assert.deepEqual(await row(), ['k-1 base_drawers 0', 'k-2 base_door 0', 'k-3 wall_door 0', 'k-4 base_corner 0', 'k-5 wall_corner 0']);
  assert.equal(await selected(), 'k-4', 'the corner cabinet is selected');
  await press('add-right');
  assert.equal(await selected(), 'k-6');
  assert.ok((await row()).includes('k-6 base_door 270'), 'the next one goes along the next wall');
  await page.selectOption('#kitchen-run-kind', 'base_oven');
  await ready();
  assert.match((await page.locator('#kitchen-run-place').textContent())!, /4 of 4, floor row · wall 2 of 2/);
  assert.match((await page.locator('#kitchen-run-worktop').textContent())!, /one piece/);
  assert.equal(await page.locator('#kitchen-parts li[data-unit=base_corner]').textContent(), '1 × Base corner cabinet · 88 × 88 cm');
  assert.equal(await page.locator('#kitchen-parts li[data-cut=sink]').count(), 1);
  // the hob on the oven, then a wall cabinet on the other wall
  await page.evaluate(() => { const { ed } = (window as any).studio; const i = ed.raw.floors[0].furniture.findIndex((f: any) => f.id === 'k-6'); ed.edit((d: any) => d.set(['floors', 0, 'furniture', i, 'hob'], true)); });
  await ready();
  await select('k-5');
  await press('add-right');
  assert.ok((await row()).includes('k-7 wall_door 270'));

  // the worktop in 3D is one thing over four cabinets; a click on it takes the one under the pointer
  const slabs = () => page.evaluate(() => (window as any).studio.vp.objectsWhere((x: any) => Array.isArray(x.over)).map((o: any) => o.userData.over));
  assert.deepEqual(await slabs(), [['k-1', 'k-2', 'k-4', 'k-6']]);
  const under = await page.evaluate(() => {
    const { ed, vp } = (window as any).studio, x = vp.objectsWhere((o: any) => Array.isArray(o.over))[0].userData;
    const at = (id: string) => ed.raw.floors[0].furniture.find((f: any) => f.id === id).at;
    return ['k-1', 'k-4', 'k-6'].map((id) => ed.selectionFrom(x, [...at(id), 0.91]).uid);
  });
  assert.deepEqual(under, ['k-1', 'k-4', 'k-6']);

  const look = async (name: string, eye: number[], at: number[]) => {
    await page.evaluate(() => (window as any).studio.setView('floor'));
    await page.evaluate(([eye, at]) => {
      const { vp } = (window as any).studio;
      vp.camera.position.set(eye![0]!, eye![2]!, -eye![1]!);
      vp.controls.target.set(at![0]!, at![2]!, -at![1]!);
      vp.controls.update();
      vp.requestRender();
    }, [eye, at]);
    await page.waitForTimeout(700);
    await page.screenshot({ path: join(shots, name) });
  };
  const plan = async (name: string) => {
    await page.evaluate(() => (window as any).studio.setView('plan'));
    await page.waitForTimeout(600);
    await page.screenshot({ path: join(shots, name) });
  };
  await select('k-4');
  await properties();
  await plan('plan-L.png');
  assert.equal(await page.locator('[data-worktop=k]').count() > 0, true, 'one outline round the worktop');
  await look('3d-L.png', [3.6, 3.2, 2.5], [1, 0.8, 0.8]);
  await look('3d-L-near.png', [1.9, 1.9, 1.6], [0.5, 0.5, 0.85]);

  // the whole run dragged in the plan and in 3D: the worktop goes along before the pointer is let go, and one cabinet leaves it
  const whole = ['k-1', 'k-2', 'k-4', 'k-6', 'k-3', 'k-5', 'k-7'];
  const at = (id: string) => page.evaluate((id) => (window as any).studio.ed.raw.floors[0].furniture.find((f: any) => f.id === id).at as number[], id);
  const screen = (p: number[]) => page.evaluate((p) => { const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen(p); return { x: u + r.left, y: v + r.top }; }, p);
  const slabBox = () => page.evaluate(() => { const r = document.querySelector('[data-worktop=k]')!.getBoundingClientRect(); return [r.x, r.y]; });
  const slabAt = () => page.evaluate(() => { const o = (window as any).studio.vp.objectsWhere((x: any) => Array.isArray(x.over))[0]; return [o.position.x, o.position.y]; });
  for (const view of ['plan', 'floor']) for (const ids of [whole, ['k-1']]) {
    if (view === 'plan') await page.evaluate(() => (window as any).studio.setView('plan')); else await look('3d-L-front.png', [2.6, 3.6, 2.8], [1.6, 0.4, 0.8]);
    await page.evaluate((ids) => { const { ed } = (window as any).studio; const [a, ...more] = ids.map((uid: string) => ed.selectionFrom({ uid })); ed.select(a, more); }, ids);
    await page.waitForTimeout(500);
    const [x, y] = await at('k-1'), from = await screen([x! + 0.1, y! + 0.1, view === 'plan' ? 0 : 0.91]), was = view === 'plan' ? await slabBox() : await slabAt();
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 30, from.y - 10, { steps: 4 });
    await page.mouse.move(from.x + 90, from.y - 40, { steps: 4 });
    const now = view === 'plan' ? await slabBox() : await slabAt(), went = Math.hypot(now[0]! - was[0]!, now[1]! - was[1]!);
    if (ids.length > 1) await page.screenshot({ path: join(shots, `drag-${view}.png`) });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await ready();
    assert.equal(went > (view === 'plan' ? 20 : 0.1), ids.length > 1, `${view}, ${ids.length} dragged: the worktop went ${went}`);
    assert.deepEqual((await at('k-1')).map((v) => Math.round(v * 1000)), [x, y].map((v) => Math.round(v! * 1000)), 'Escape puts it back');
  }
  // one cabinet hidden: a worktop on each side of it
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.states.hide(ed.raw, [ed.selectionFrom({ uid: 'k-4' })]); ed.rebuild(); });
  await page.waitForFunction(() => !(window as any).studio.vp.objectsWhere((x: any) => x.uid === 'k-4').length);
  await ready();
  assert.deepEqual(await slabs(), [['k-1', 'k-2']]);
  await look('3d-hidden.png', [3.6, 3.2, 2.5], [1, 0.8, 0.8]);
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.states.showAll(); ed.rebuild(); });
  await page.waitForFunction(() => (window as any).studio.vp.objectsWhere((x: any) => x.uid === 'k-4').length > 0);
  await ready();
  assert.equal((await slabs())[0].length, 4);

  // its fronts, and its end of the run
  for (const kind of ['diagonal', 'blind']) {
    await select('k-4');
    await press(`corner-${kind}`);
    await look(`3d-L-${kind}.png`, [2.6, 2.5, 1.9], [0.5, 0.5, 0.7]);
    await plan(`plan-L-${kind}.png`);
  }
  await select('k-4');
  await press('corner-square');
  await press('side-left');
  assert.ok((await row()).includes('k-4 base_corner 90'), 'at the other end');
  assert.ok((await row()).includes('k-6 base_oven 90') && (await row()).includes('k-1 base_drawers 0'));
  await plan('plan-L-left.png');
  await page.click('#undo'); await ready();
  assert.ok((await row()).includes('k-4 base_corner 0'), 'undone in one step');

  // a U: the second corner at the other end
  await select('k-1');
  await press('corner-at-left');
  await press('add-left');
  assert.equal((await slabs()).length, 1, 'still one worktop');
  assert.equal(await page.locator('[data-kitchen^=corner-at]').count(), 0, 'it turns at both ends');
  await plan('plan-U.png');
  await look('3d-U.png', [3.4, 3.7, 2.6], [1.8, 0.8, 0.7]);
  await page.click('#undo'); await ready(); await page.click('#undo'); await ready();
  await select('k-4');
  await press('remove');
  assert.deepEqual((await row()).filter((x) => /corner/.test(x)), [], 'both corner cabinets are gone');
  assert.ok((await row()).every((x) => x.endsWith(' 0')), 'one straight row');
  await page.click('#undo'); await ready();

  await select('k-4');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(500);
  for (let k = 0; k < 3 && !(await page.locator('#kitchen-run-kind').isVisible()); k++) { await page.locator('#sheet-handle').click().catch(() => {}); await page.waitForTimeout(400); }
  await page.locator('#kitchen-run-kind').evaluate((e) => e.closest('.sec')!.scrollIntoView({ block: 'start' }));
  await page.waitForTimeout(300);
  for (const act of ['corner-blind', 'size-90', 'side-right', 'add-right', 'corner-at-left']) {
    const box = (await page.locator(`[data-kitchen="${act}"]`).boundingBox())!;
    assert.ok(box && box.x >= 0 && box.x + box.width <= 390, `${act} fits 390 px: ${JSON.stringify(box)}`);
  }
  await page.screenshot({ path: join(shots, 'phone.png') });
  await page.locator('#kitchen-parts').evaluate((e) => e.closest('.sec')!.scrollIntoView({ block: 'start' }));
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(shots, 'phone-parts.png') });
  assert.deepEqual(errors, []);
  console.log(`kitchen round a corner: corner at both ends, next wall, one worktop, fronts, side, remove and undo passed; shots in ${shots}`);
} finally { await browser.close(); server.stop(true); }
