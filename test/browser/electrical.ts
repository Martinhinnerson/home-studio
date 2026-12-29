// #435: sockets and switches from the Devices tool: the point takes the wall face under the pointer, drags along it,
// is edited in the inspector and deleted, each one undo step; the plan shows them only when wanted; circuits are
// added, filled, linked to lamps, renamed and deleted. Run with bun test/browser/electrical.ts.
// Screenshots: ELECTRICAL_SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { answerAsks } from './ask.ts';
import { chromium, deadline, serveEditor, track } from './guard.ts';
import { toggleLayers } from './show-open.ts';

deadline(180000);
const dir = await mkdtemp(join(tmpdir(), 'electrical-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.ELECTRICAL_SHOTS ?? join(dir, 'shots');
await mkdir(shots, { recursive: true });
await writeFile(join(dir, 'house.yaml'), `house: Electrics   # keep me
site: {ground: false}
defaults: {wall: 0.12, outer_wall: 0.2}
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0], outer: true, out: s, openings: [{type: door, offset: 4, width: 1}]}
      - {from: [6, 0], to: [6, 4], outer: true, out: e}
      - {from: [6, 4], to: [0, 4], outer: true, out: n}
      - {from: [0, 4], to: [0, 0], outer: true, out: w}
    rooms:
      - {key: hall, name: Hall, rects: [[0.1, 0.1, 5.9, 3.9]]}
    lamps:
      - {entity: light.hall, kind: ceiling, at: [3, 2]}
`);
const server = serveEditor(() => new Map([['electrical', dir]]));
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await answerAsks(page);
  await page.goto(server.url + '?example=electrical&view=plan');
  const ready = () => page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
  await ready();
  const screen = (x: number, y: number) => page.evaluate(([x, y]) => {
    const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
    return { x: u + r.left, y: v + r.top };
  }, [x, y]);
  const clickAt = async (x: number, y: number, shift = false) => {
    const p = await screen(x, y);
    if (shift) await page.keyboard.down('Shift');
    await page.mouse.click(p.x, p.y);
    if (shift) await page.keyboard.up('Shift');
    await ready();
  };
  const raw = () => page.evaluate(() => (window as any).studio.ed.raw);
  const points = async () => ((await raw()).floors[0].walls as any[]).flatMap((w, wall) => (w.electrical ?? []).map((p: any) => ({ ...p, wall })));
  const circuits = async () => ((await raw()).circuits ?? []) as any[];
  const drawn = () => page.locator('#plan-paper .plan-electrical [data-point]').count();
  const selected = () => page.evaluate(() => (window as any).studio.ed.selected.map((s: any) => s.src));
  const act = async (fn: () => Promise<unknown>) => { await fn(); await ready(); };
  const undo = () => act(() => page.locator('#undo').click());
  const note = () => page.locator('.tool-note').innerText();

  // nothing electrical until the tool places it
  assert.equal(await page.evaluate(() => (window as any).studio.ed.vp.hiddenLayers.has('electrical')), true);
  await page.keyboard.press('b');
  const category = page.getByLabel('Device category');
  await category.waitFor();
  await act(() => category.selectOption('electrical'));
  assert.equal(await page.evaluate(() => (window as any).studio.ed.vp.hiddenLayers.has('electrical')), false);

  // a socket takes the wall face under the pointer, at its usual height; a switch too
  await clickAt(1, 0.2);
  let all = await points();
  assert.equal(all.length, 1);
  assert.deepEqual([all[0].type, all[0].offset, all[0].side, all[0].wall, all[0].height], ['outlet', 1, 'left', 0, undefined]);
  assert.equal(await drawn(), 1);
  await act(() => page.getByLabel('Placement kind').selectOption('switch'));
  await clickAt(3, 0.2);
  all = await points();
  assert.deepEqual([all[1].type, all[1].offset], ['switch', 3]);
  await page.screenshot({ path: join(shots, 'desktop-placing.png') });

  // refused in plain words: no wall there, and a door there
  await clickAt(2, 2.9);
  assert.match(await note(), /sit on one/);
  await clickAt(4.5, 0.15);
  assert.match(await note(), /door or window/);
  assert.equal((await points()).length, 2);

  // drag along the wall, one undo step
  const from = await screen(1, 0.24), to = await screen(2, 0.24);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await act(() => page.mouse.up());
  assert.equal((await points())[0].offset, 2);
  await undo();
  assert.equal((await points())[0].offset, 1);
  // ... and onto another wall
  const a = await screen(1, 0.24), b = await screen(5.82, 2);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 5 });
  await act(() => page.mouse.up());
  assert.deepEqual((await points()).map(p => [p.type, p.wall]), [['switch', 0], ['outlet', 1]]);
  await undo();
  assert.equal((await points())[0].wall, 0);

  // edited in the inspector
  await clickAt(1, 0.24);
  await act(async () => { await page.locator('#point-height').fill('1.1'); await page.locator('#point-height').press('Tab'); });
  await act(() => page.locator('#point-gang').selectOption('2'));
  await act(() => page.locator('#point-usb').check());
  assert.deepEqual((({ height, gang, usb }) => [height, gang, usb])((await points())[0]), [1.1, 2, true]);
  await page.locator('#point-offset').fill('9');
  await page.locator('#point-offset').press('Tab');
  assert.match(await page.locator('.electrical .ctl-error:not(:empty)').innerText(), /At most 6/);
  assert.equal((await points())[0].offset, 1);
  await page.locator('#point-offset').press('Escape');

  // copy, then delete the copy; undo brings it back
  await page.locator('#viewport').evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await act(() => page.keyboard.press('Control+d'));
  assert.equal((await points()).length, 3);
  await act(() => page.keyboard.press('Delete'));
  assert.equal((await points()).length, 2);
  await undo();
  assert.equal((await points()).length, 3);
  await undo();
  assert.equal((await points()).length, 2);

  // circuits: add, put the two selected points on it, link the switch to the lamp, rename
  await clickAt(1, 0.24);
  await clickAt(3, 0.24, true);
  assert.equal((await selected()).length, 2);
  await act(() => page.locator('#circuit-add').click());
  assert.deepEqual(await circuits(), [{ id: 'W1', fuse: 10 }]);
  await act(() => page.locator('.circuit[data-circuit="W1"] .elec-add').click());
  assert.deepEqual([...(await circuits())[0].points].sort(), ['o-1', 'sw-1']);
  await clickAt(3, 0.24);
  await act(() => page.locator('#point-lamp-0').check());
  assert.deepEqual((await circuits())[0].switches, { 'sw-1': ['light.hall'] });
  assert.equal(await page.locator('#plan-paper .plan-electrical [data-link]').count(), 1);
  await act(async () => { await page.locator('#circuit-name-W1').fill('Hall sockets'); await page.locator('#circuit-name-W1').press('Tab'); });
  assert.equal((await circuits())[0].name, 'Hall sockets');
  assert.match(await page.locator('.circuits').innerText(), /not an approval/);
  assert.match(await page.locator('.circuits').innerText(), /2 points · 1 lamp/);
  await page.locator('.circuits').scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, 'desktop-circuit.png') });
  await act(() => page.locator('.circuit[data-circuit="W1"] .elec-delete').click());
  assert.deepEqual(await circuits(), []);
  await undo();
  assert.equal((await circuits())[0].name, 'Hall sockets');

  // leaving the tool hides the points again: not drawn, not clickable
  await page.keyboard.press('Escape');
  await act(() => page.keyboard.press('v'));
  assert.equal(await drawn(), 0);
  await clickAt(1, 0.24);
  assert.equal((await selected()).some((s: string) => /electrical/.test(s ?? '')), false);
  // the layer list shows them again, in any tool
  await toggleLayers(page);
  await act(() => page.locator('#plan-layers input[data-layer="electrical"]').check());
  assert.equal(await drawn(), 2);
  await toggleLayers(page);
  await clickAt(1, 0.24);
  assert.match((await selected())[0], /electrical/);
  await page.locator('#viewport').evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await act(() => page.keyboard.press('Delete'));
  assert.equal((await points()).length, 1);
  assert.deepEqual((await circuits())[0].points, ['sw-1']);
  await undo();
  // a layer switched on by hand stays when the tool is left
  await act(() => page.keyboard.press('b'));
  await act(() => page.keyboard.press('v'));
  assert.equal(await drawn(), 2);
  assert.match(await page.evaluate(() => (window as any).studio.ed.doc.toString()), /# keep me/);

  // phone width: the same tool and panel
  await page.setViewportSize({ width: 390, height: 780 });
  await act(() => page.keyboard.press('b'));
  // the option box covers the plan's lower left here: pick the point from its circuit
  await page.locator('#panel-tabs [data-tab="tree"]').click();
  assert.match(await page.locator('[data-nav-list=circuits] > summary').innerText(), /Circuits · 1/);
  await page.locator('.circuit button', { hasText: 'sw-1' }).click();
  await ready();
  assert.match((await selected())[0], /electrical/);
  // from the whole plot too: its floor comes up
  await page.evaluate(() => { const { ed, setSite } = (window as any).studio; ed.select(null); setSite(); });
  await page.locator('.circuit button', { hasText: 'sw-1' }).click();
  await ready();
  assert.equal(await page.evaluate(() => (window as any).studio.vp.site), false);
  assert.match((await selected())[0], /electrical/);
  assert.equal(await page.locator('#tool-options input[type=checkbox]:visible').count(), 0, 'on a phone the overlay choices step aside while placing points');
  await page.screenshot({ path: join(shots, 'phone-point.png') });
  await page.locator('.circuits').scrollIntoViewIfNeeded().catch(() => {});
  await page.screenshot({ path: join(shots, 'phone-circuits.png') });

  assert.deepEqual(errors, []);
  console.log('Electrical points and circuits: place, refuse, drag, edit, copy, delete, undo, layer and circuits passed');
} finally { await browser.close(); server.stop(); }
