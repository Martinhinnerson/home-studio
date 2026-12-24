// #486 and #484: floor openings without a stair in the editor. The Stairs tool's "Floor opening" mode draws a void
// by a drag, a hatch by two clicks and an L by corners; the plan says void/hatch and labels the net area; the Select
// tool selects, drags (only once selected, #483) and nudges, the inspector edits, Delete removes: each one undo step.
// Refusals read in plain words. Last, Swedish on a phone by touch.
// Run with bun test/browser/voids.ts (installed Chrome or CHROME_PATH). Screenshots: VOIDS_SHOTS (default a temporary folder).
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';

const shots = process.env.VOIDS_SHOTS ?? await mkdtemp(join(tmpdir(), 'voids-shots-'));
await mkdir(shots, { recursive: true });
const houses = await mkdtemp(join(tmpdir(), 'voids-houses-'));
const walls = '[{from: [0, 0], to: [8, 0]}, {from: [8, 0], to: [8, 6]}, {from: [8, 6], to: [0, 6]}, {from: [0, 6], to: [0, 0]}]';
await Bun.write(join(houses, 'house.yaml'), `house: Loft
site: {ground: false}
floors:
  - id: main
    z: 0
    walls: ${walls}
    rooms:
      - {key: hall, name: Hall, rects: [[0, 0, 8, 6]], floor: wood_floor}
  - id: upper
    z: 2.8
    walls: ${walls}
    rooms:
      - {key: gallery, name: Gallery, rects: [[0, 0, 8, 6]], floor: wood_floor} # keep
`);
const server = serveEditor(() => new Map([['loft', houses]]));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });
try {
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  page.on('pageerror', e => errors.push(e.message));
  const url = server.url + '?example=loft&view=plan&floor=upper';
  await page.goto(url);
  const ready = (p = page) => p.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
  await ready();
  const text = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  const voids = (p = page) => p.evaluate(() => ((window as any).studio.ed.raw.floors[1].voids ?? []) as any[]);
  const steps = () => page.evaluate(() => (window as any).studio.ed.history.changes.length as number);
  const selected = () => page.evaluate(() => (window as any).studio.ed.selection?.src as string | undefined);
  const at = (x: number, y: number, p = page) => p.evaluate(([x, y]) => {
    const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
    return { x: u + r.left, y: v + r.top };
  }, [x, y] as const);
  const click = async (x: number, y: number) => { const q = await at(x, y); await page.mouse.click(q.x, q.y); };
  const move = async (x: number, y: number) => { const q = await at(x, y); await page.mouse.move(q.x, q.y, { steps: 4 }); };
  const drag = async (from: [number, number], to: [number, number], shot?: string) => {
    await move(...from);
    await page.mouse.down();
    await move(...to);
    if (shot) await page.screenshot({ path: join(shots, shot) });
    await page.mouse.up();
    await ready();
  };
  const roomTag = () => page.evaluate(() => [...document.querySelectorAll('.room-tag, .label, [class*=label]')].map((e) => e.textContent ?? '').find((s) => /Gallery/.test(s)) ?? '');
  /** Exactly one step, and undo gives the file back as it was; then redo. */
  const oneStep = async (what: string, act: () => Promise<unknown>) => {
    const before = await text(), n = await steps();
    await act();
    await ready();
    const after = await text();
    assert.notEqual(after, before, `${what} changes the house`);
    assert.equal(await steps(), n + 1, `${what} is one step`);
    await page.evaluate(() => (window as any).studio.ed.undo());
    await ready();
    assert.equal(await text(), before, `undo takes back ${what}`);
    await page.evaluate(() => (window as any).studio.ed.redo());
    await ready();
    assert.equal(await text(), after, `redo makes ${what} again`);
  };

  // --- drawing -------------------------------------------------------------------------------
  await page.keyboard.press('u');
  await page.click('#stair-cuts button[data-value=void]');
  assert.equal(await page.locator('#stair-kinds').count(), 0, 'the stair shapes are gone in this mode');
  assert.match((await page.locator('#drawing-guide').textContent())!, /two corners/);
  await page.keyboard.down('Alt');                 // no snapping: the exact points
  await oneStep('a void by a drag', () => drag([1, 1], [3, 4], '2-drawing-rect.png'));
  await page.keyboard.up('Alt');
  assert.deepEqual(await voids(), [{ rect: [1, 1, 3, 4] }]);
  assert.match(await roomTag(), /42\.00 m²/, 'the name tag shows the net area');

  await page.click('#void-kinds button[data-value=hatch]');
  assert.equal(await page.isChecked('#void-guard'), false, 'a hatch has no guard by itself');
  await oneStep('a hatch by two clicks', async () => { await click(6, 4); await click(7, 5); await ready(); assert.equal(await selected(), 'upper.voids[1]', 'what was drawn is selected'); });
  assert.deepEqual((await voids())[1], { kind: 'hatch', rect: [6, 4, 7, 5] });

  await page.click('#void-kinds button[data-value=void]');
  await page.click('#void-draws button[data-value=points]');
  await click(4, 1);
  await click(7, 1);
  await click(7, 3);
  await click(5.5, 3);
  await click(5.5, 2);
  await move(4, 2);
  await page.screenshot({ path: join(shots, '3-drawing-points.png') });
  await click(4, 2);
  await oneStep('an outline by corners', () => page.keyboard.press('Enter'));
  assert.deepEqual((await voids())[2].points, [[4, 1], [7, 1], [7, 3], [5.5, 3], [5.5, 2], [4, 2]]);

  // a refusal in plain words: a sliver
  await page.click('#void-draws button[data-value=rect]');
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await page.keyboard.down('Alt');
  await click(4, 5);
  await click(4.02, 5.5);
  await page.keyboard.up('Alt');
  assert.equal(await page.evaluate(() => document.querySelector('#toast')!.textContent), 'The opening must be more than 5 cm each way');
  assert.equal((await voids()).length, 3);
  await page.keyboard.press('Escape');

  const labels = await page.evaluate(() => [...document.querySelectorAll('.well-label')].map((e) => e.textContent));
  assert.deepEqual(labels.sort(), ['hatch', 'void', 'void'], 'the plan says what each opening is');
  await page.screenshot({ path: join(shots, '1-plan.png') });

  // --- select, move, nudge -------------------------------------------------------------------
  await page.keyboard.press('v');
  await page.evaluate(() => (window as any).studio.ed.select(null));
  const was = await text();
  await drag([2, 1.6], [2.5, 1.6]);                        // not selected: the view moves, not the void
  assert.equal(await text(), was, 'a drag on an unselected void moves the view');
  await click(2, 1.6);
  assert.equal(await selected(), 'upper.voids[0]');
  await oneStep('moving it', () => drag([2, 1.6], [2.5, 1.6]));
  assert.deepEqual((await voids())[0].rect, [1.5, 1, 3.5, 4]);
  await oneStep('nudging it', () => page.keyboard.press('ArrowUp'));
  assert.ok((await voids())[0].rect[1] > 1);
  assert.equal(await selected(), 'upper.voids[0]');

  // --- the inspector -------------------------------------------------------------------------
  const panel = page.locator('#panel-body');
  assert.match((await panel.textContent())!, /Floor void/);
  await page.screenshot({ path: join(shots, '4-selected.png') });
  await oneStep('its width', async () => { await page.fill('#void-width', '1.5'); await page.press('#void-width', 'Enter'); });
  const r = (await voids())[0].rect;
  assert.equal(Math.round((r[2] - r[0]) * 1000) / 1000, 1.5);
  await oneStep('its name', async () => { await page.fill('#void-name', 'Gallery void'); await page.press('#void-name', 'Enter'); });
  await oneStep('its guard', () => panel.getByRole('button', { name: 'Off', exact: true }).click());
  assert.equal((await voids())[0].guard, false);
  await oneStep('its kind', () => panel.getByRole('button', { name: 'Hatch', exact: true }).click());
  assert.equal((await voids())[0].kind, 'hatch');
  await oneStep('deleting it', async () => { await page.locator('#void-width').blur(); await page.locator('#viewport canvas').first().focus().catch(() => {}); await page.keyboard.press('Delete'); });
  assert.equal((await voids()).length, 2);
  assert.equal(await selected(), undefined);
  assert.match(await text(), /# keep/, 'comments stay');

  // the room: the same net area in the inspector, and why
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'upper.rooms[0]' })); });
  const net = /[\d.]+(?= m²)/.exec(await roomTag())![0];
  const said = (await panel.textContent())!;
  assert.ok(said.includes(`${net} m²`) && /48\.00 m² outline, less [\d.]+ m² open/.test(said), said.slice(0, 300));
  await page.screenshot({ path: join(shots, '5-room.png') });

  // a refusal from elsewhere, plain too (#484)
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 1, 'voids', 0, 'kind'], 'hatch')));
  await page.evaluate(() => (window as any).studio.ed.toast('segment 1 [0, 0]-[8, 0] is a duplicate of upper.walls[0]'));
  assert.equal(await page.evaluate(() => document.querySelector('#toast')!.textContent), 'A wall is already there');

  // --- 3D ------------------------------------------------------------------------------------
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await page.keyboard.press('3');
  await ready();
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'upper.voids[1]' })); });
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(shots, '6-3d.png') });

  // --- Swedish on a phone, by touch ----------------------------------------------------------
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  await phone.addInitScript(() => localStorage.setItem('home-studio:language', 'sv'));
  const m = await phone.newPage();
  m.on('pageerror', e => errors.push(e.message));
  await m.goto(url);
  await ready(m);
  await m.evaluate(() => (document.querySelector('#tools [data-tool=stairs]') as HTMLElement).click());
  await m.locator('#stair-cuts button[data-value=void]').tap();
  await m.waitForTimeout(300);
  /** The spot to tap shows the drawing: nothing of the bar, a tag or a toast lies over it. */
  const tap = async (x: number, y: number) => {
    const q = await at(x, y, m);
    const clear = await m.evaluate(([u, v]) => { const e = document.elementFromPoint(u, v); return !!e && (e.tagName === 'CANVAS' || !!e.closest('#viewport') && !e.closest('.tool-labels div, [role=alert], button')); }, [q.x, q.y] as const);
    assert.ok(clear, `the spot ${x}, ${y} is not covered`);
    await m.touchscreen.tap(q.x, q.y);
  };
  await tap(2, 5.5);
  await m.screenshot({ path: join(shots, '7-sv-390-first-corner.png') });
  await tap(5, 4);
  await ready(m);
  assert.equal((await voids(m)).length, 1);
  await m.screenshot({ path: join(shots, '8-sv-390-drawn.png') });
  const properties = m.locator('#panel-tabs [data-tab=properties]');
  if (!(await m.locator('#void-width').isVisible())) {
    const open = m.locator('#panel-toggle, [aria-controls=panel]').first();
    if (await open.isVisible()) await open.tap(); else if (await properties.isVisible()) await properties.tap();
    await m.waitForTimeout(400);
  }
  await m.screenshot({ path: join(shots, '9-sv-390-inspector.png') });
  assert.deepEqual(errors, []);
  console.log('Floor openings: draw by drag, two clicks and corners, net area, plan texts, select/drag/nudge/inspect/delete one step each, plain refusals, 3D, Swedish phone passed');
} finally { await browser.close(); server.stop(true); await rm(houses, { recursive: true }); }
