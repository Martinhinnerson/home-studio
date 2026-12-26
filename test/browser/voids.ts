// #486 and #484: floor openings without a stair in the editor. The Stairs tool's "Floor opening" mode draws a void
// by a drag, a hatch by two clicks and an L by corners; the plan says void/hatch and labels the net area; the Select
// tool selects, drags (only once selected, #483) and nudges, the inspector edits, Delete removes: each one undo step.
// Refusals read in plain words. Last, Swedish on a phone by touch.
// Handles (#494): a selected rectangle and L are resized by their corners and sides, live, one step, Escape and
// refusals; in the Stairs tool too; and in 3D a hatch is picked by clicking its hole.
// Run with bun test/browser/voids.ts (installed Chrome or CHROME_PATH). Screenshots: SHOTS (default a temporary folder).
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';

const shots = process.env.SHOTS ?? process.env.VOIDS_SHOTS ?? await mkdtemp(join(tmpdir(), 'voids-shots-'));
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
  // inside the 0.12 m walls (#712) the room is 7.88 x 5.88 = 46.33 m², less the 2 x 3 void
  assert.match(await roomTag(), /40\.33 m²/, 'the name tag shows the net area');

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
  assert.ok(said.includes(`${net} m²`) && /46\.33 m² inside the walls, less [\d.]+ m² open/.test(said), said.slice(0, 300));
  await page.screenshot({ path: join(shots, '5-room.png') });

  // the first void becomes a hatch (refusals are plain at their source since #484; app-refusals tests the Swedish side)
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 1, 'voids', 0, 'kind'], 'hatch')));

  // --- handles (#494) --------------------------------------------------------------------------
  const L = [[4, 1], [7, 1], [7, 3], [5.5, 3], [5.5, 2], [4, 2]];
  await page.evaluate((points) => {
    const { ed } = (window as any).studio;
    ed.select(null);
    ed.edit((d: any) => d.set(['floors', 1, 'voids'], [{ rect: [1, 1, 3, 4] }, { points }, { kind: 'hatch', rect: [1, 4.5, 2, 5.5] }, { kind: 'hatch', rect: [6, 0.2, 7, 0.8] }]));
  }, L);
  await ready();
  /** Handles are placed with the next frame drawn. */
  const handles = async (n: number) => {
    await page.waitForFunction((n) => [...document.querySelectorAll<HTMLElement>('.void-handle')].filter((e) => !e.hidden).length === n, n, { timeout: 5000 });
    return n;
  };
  const tagText = () => page.evaluate(() => [...document.querySelectorAll('.tool-labels div, .tool-labels span')].map((e) => e.textContent ?? '').join(' | '));
  const rectOf = async (k: number) => (await voids())[k].rect as number[];
  const pointsOf = async (k: number) => (await voids())[k].points as number[][];
  await handles(0);                                  // nothing selected
  await click(2, 2.5);
  assert.equal(await selected(), 'upper.voids[0]');
  await handles(8);                                  // four corners and four sides
  await page.screenshot({ path: join(shots, '10-rect-handles.png') });

  await oneStep('its east side', () => drag([3, 2.5], [3.5, 2.5]));
  assert.deepEqual(await rectOf(0), [1, 1, 3.5, 4]);
  await oneStep('a corner', () => drag([3.5, 4], [3, 3.5]));
  assert.deepEqual(await rectOf(0), [1, 1, 3, 3.5]);
  await page.keyboard.down('Shift');                // a Shift-press is the selection box's: press first, then Shift
  await page.keyboard.up('Shift');
  await oneStep('a corner kept on an axis', async () => {
    await move(3, 3.5);
    await page.mouse.down();
    await page.keyboard.down('Shift');
    await move(4, 3.8);
    await page.mouse.up();
    await page.keyboard.up('Shift');
  });
  assert.deepEqual(await rectOf(0), [1, 1, 4, 3.5]);
  await oneStep('a side without snapping (Alt)', async () => {
    await move(4, 2.25);
    await page.mouse.down();
    await page.keyboard.down('Alt');
    await move(3.013, 2.25);
    await page.mouse.up();
    await page.keyboard.up('Alt');
  });
  assert.ok(Math.abs((await rectOf(0))[2]! - 3.013) < 0.01, `unsnapped: ${(await rectOf(0))[2]}`);
  await page.evaluate(() => (window as any).studio.ed.undo());
  await page.evaluate(() => (window as any).studio.ed.undo());
  await ready();
  assert.deepEqual(await rectOf(0), [1, 1, 3, 3.5]);

  // live while dragged, and Escape puts it back
  let before = await text(), count = await steps();
  const tagBefore = await roomTag();
  await move(3, 2.25);
  await page.mouse.down();
  await move(3.8, 2.25);
  await page.waitForFunction((was) => ![...document.querySelectorAll('.room-tag, .label, [class*=label]')].some((e) => e.textContent === was), tagBefore, { timeout: 5000 });
  assert.equal(await text(), before, 'the house does not change before the release');
  assert.match(await tagText(), /2\.80.*2\.50/, 'the size is said while dragging');
  await page.screenshot({ path: join(shots, '11-rect-dragging.png') });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await ready();
  assert.equal(await text(), before, 'Escape restores');
  assert.equal(await steps(), count);
  await page.waitForFunction((was) => [...document.querySelectorAll('.room-tag, .label, [class*=label]')].some((e) => e.textContent === was), tagBefore, { timeout: 5000 });

  // refused: to nothing
  await move(3, 2.25);
  await page.mouse.down();
  await move(1, 2.25);
  assert.match(await tagText(), /more than 5 cm/, 'why, while dragging');
  await page.screenshot({ path: join(shots, '12-rect-refused.png') });
  await page.mouse.up();
  await ready();
  assert.equal(await text(), before, 'a refused size is not committed');
  assert.equal(await steps(), count);

  // the L
  await click(6.2, 1.5);
  assert.equal(await selected(), 'upper.voids[1]');
  await handles(12);
  await page.screenshot({ path: join(shots, '13-l-handles.png') });
  await oneStep('the notch side', () => drag([5.5, 2.5], [5, 2.5]));
  assert.deepEqual(await pointsOf(1), [[4, 1], [7, 1], [7, 3], [5, 3], [5, 2], [4, 2]]);
  await oneStep('an outer corner', () => drag([7, 3], [7.5, 3.5]));
  assert.deepEqual(await pointsOf(1), [[4, 1], [7.5, 1], [7.5, 3.5], [5, 3.5], [5, 2], [4, 2]]);
  await page.screenshot({ path: join(shots, '14-l-resized.png') });
  before = await text(); count = await steps();
  await move(4.5, 2);
  await page.mouse.down();
  await move(4.5, 0.5);
  assert.match(await tagText(), /crosses itself/);
  await page.screenshot({ path: join(shots, '15-l-refused.png') });
  await page.mouse.up();
  await ready();
  assert.equal(await text(), before, 'a crossing outline is not committed');
  assert.equal(await steps(), count);

  // locked: no handles
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.states.lock(ed.raw, [ed.selection]); ed.select(ed.selection); ed.vp.requestRender(); });
  await page.waitForFunction(() => ![...document.querySelectorAll<HTMLElement>('.void-handle')].some((e) => !e.hidden), null, { timeout: 5000 });
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.states.unlockAll(); ed.select(null); });

  // the Stairs tool's "Floor opening" mode
  await page.keyboard.press('u');
  assert.equal(await page.locator('#stair-cuts button[data-value=void][aria-pressed=true], #stair-cuts button[data-value=void].active').count() > 0, true, 'the mode is remembered');
  await click(2, 2.25);
  assert.equal(await selected(), 'upper.voids[0]');
  await page.waitForFunction(() => [...document.querySelectorAll<HTMLElement>('.void-handle')].filter((e) => !e.hidden).length === 8, null, { timeout: 5000 });
  await oneStep('a side with the Stairs tool', () => drag([2, 3.5], [2, 4]));
  assert.deepEqual(await rectOf(0), [1, 1, 3, 4]);
  assert.equal((await voids()).length, 4, 'nothing new is drawn by the handle');
  await page.screenshot({ path: join(shots, '16-stairs-tool.png') });
  await page.keyboard.press('v');

  // --- 3D ------------------------------------------------------------------------------------
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await page.keyboard.press('3');
  await ready();
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'upper.voids[1]' })); });
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(shots, '6-3d.png') });
  // a click in the hole picks a hatch: it has no mesh
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await click(1.5, 5);
  assert.equal(await selected(), 'upper.voids[2]', 'the hatch, by its hole');
  await page.waitForFunction(() => [...document.querySelectorAll<HTMLElement>('.void-handle')].filter((e) => !e.hidden).length === 8, null, { timeout: 5000 });
  await page.screenshot({ path: join(shots, '17-3d-hatch.png') });
  // behind a nearer wall the wall is picked, and beside a hole the floor's room
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await click(6.5, 0.5);
  assert.notEqual(await selected(), 'upper.voids[3]', 'the wall in front wins');
  assert.match((await selected()) ?? '', /walls/);
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await click(3, 5);
  assert.doesNotMatch((await selected()) ?? '', /voids/);
  // and its handles work there
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await click(1.5, 5);
  await oneStep('a hatch side in 3D', () => drag([2, 5], [2.5, 5]));
  const h3 = await rectOf(2);
  assert.ok(Math.abs(h3[2]! - 2.5) < 0.11 && h3[0] === 1 && h3[1] === 4.5 && h3[3] === 5.5, JSON.stringify(h3));
  await page.screenshot({ path: join(shots, '18-3d-resized.png') });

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
  // a corner by a finger
  await m.goto(url);
  await ready(m);
  await m.evaluate(() => { const { ed } = (window as any).studio; ed.edit((d: any) => d.set(['floors', 1, 'voids'], [{ rect: [2, 2, 5, 4] }])); });
  await ready(m);
  await m.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'upper.voids[0]' })); });
  await m.waitForFunction(() => [...document.querySelectorAll<HTMLElement>('.void-handle')].filter((e) => !e.hidden).length === 8, null, { timeout: 5000 });
  const cdp = await phone.newCDPSession(m);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', q?: { x: number; y: number }) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: q ? [{ x: q.x, y: q.y, id: 1 }] : [] });
  // the offer of the draft from before pushes the view down when it comes; without one there is nothing to wait for
  await m.locator('#draft-offer').waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
  const corner = await at(5, 4, m), goal = await at(6, 5, m);
  await send('touchStart', { x: corner.x + 12, y: corner.y - 8 });       // off the dot, within a finger's reach
  for (let i = 1; i <= 8; i++) await send('touchMove', { x: corner.x + (goal.x - corner.x) * i / 8, y: corner.y + (goal.y - corner.y) * i / 8 });
  await m.screenshot({ path: join(shots, '19-sv-390-dragging.png') });
  await send('touchEnd');
  await ready(m);
  const after = (await voids(m))[0].rect as number[];
  assert.ok(Math.abs(after[2]! - 6) < 0.15 && Math.abs(after[3]! - 5) < 0.15 && after[0] === 2 && after[1] === 2, JSON.stringify(after));
  await m.screenshot({ path: join(shots, '20-sv-390-resized.png') });
  assert.deepEqual(errors, []);
  console.log('Floor openings: draw by drag, two clicks and corners, net area, plan texts, select/drag/nudge/inspect/delete one step each, plain refusals, handles on a rectangle and an L, Stairs tool, 3D hole pick and drag, Swedish phone passed');
} finally { await browser.close(); server.stop(true); await rm(houses, { recursive: true }); }
