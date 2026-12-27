// #482: the canvas from the keyboard. Tab reaches the drawing and steps through rooms, walls, openings and things,
// leaves it at both ends, Escape deselects, Enter goes to the properties and Escape comes back, arrows nudge after
// stepping, a thing off screen is brought in, and each change of the selection is said once. bun test/browser/canvas-keys.ts
// Screenshots: CANVAS_SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor, track } from './guard.ts';

const dir = await mkdtemp(join(tmpdir(), 'canvas-keys-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.CANVAS_SHOTS ?? join(dir, 'shots');
await mkdir(shots, { recursive: true });
await writeFile(join(dir, 'house.yaml'), `house: Keys
site:
  ground: false
  outdoor:
    - {id: bench, type: sofa, name: Garden bench, at: [10, 2], rot: 0}
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
      - {from: [5, 0], to: [5, 6], openings: [{type: door, offset: 2}]}
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0, 0, 5, 6]]}
      - {key: hall, name: Hall, rects: [[5, 0, 8, 6]]}
    furniture:
      - {id: sofa, type: sofa, name: Blue sofa, at: [2, 2], rot: 0}
    lamps:
      - {id: hall_lamp, kind: ceiling, at: [6.5, 3], entity: light.private_hall}
  - id: upper
    name: Upper floor
    z: 2.8
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
`);
const server = serveEditor(() => new Map([['keys', dir]]));
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch(e => { server.stop(true); throw e; });

async function open(language = 'en') {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), language);
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/ha/**', (r) => r.fulfill({ status: 404, body: '{}' }));
  await page.goto(server.url + '?example=keys&view=plan');
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
  // every text the live region gets, in order
  await page.evaluate(() => {
    const w = window as any, live = document.getElementById('canvas-announce')!;
    w.heard = [];
    new MutationObserver(() => { if (live.textContent) w.heard.push(live.textContent); }).observe(live, { childList: true, characterData: true, subtree: true });
  });
  return page;
}
try {
  const page = await open();
  const ev = <T>(f: () => T) => page.evaluate(f);
  const settle = async () => {
    await page.waitForFunction(() => (window as any).studio.ed.ready);
    await page.waitForTimeout(250);        // past the announcer's short wait
  };
  const selected = () => ev(() => (window as any).studio.ed.selected.map((s: any) => s.uid ?? (s.kind === 'opening' ? `${s.wall}.openings[${s.index}]` : s.src)));
  const onCanvas = () => ev(() => document.activeElement === (window as any).studio.vp.renderer.domElement);
  const heard = () => ev(() => (window as any).heard.splice(0) as string[]);
  const yaml = () => ev(() => (window as any).studio.ed.doc.toString() as string);
  const key = async (k: string) => { await page.keyboard.press(k); await settle(); };

  // --- the keyboard reaches the drawing: Tab from the view's controls -------------------------------------------
  const canvas = page.locator('#viewport canvas');
  assert.equal(await canvas.getAttribute('tabindex'), '0');
  assert.equal(await canvas.getAttribute('aria-label'), 'House drawing: Ground floor, Plan. Tab steps through the things in it.');
  await page.locator('#zoom-in').focus();
  for (let i = 0; i < 40 && !(await onCanvas()); i++) await page.keyboard.press('Tab');
  assert.ok(await onCanvas(), 'Tab reaches the drawing');
  const ring = () => ev(() => getComputedStyle(document.getElementById('viewport')!, '::after').borderTopWidth);
  assert.equal(await ring(), '3px', 'a focus ring from the keyboard');
  assert.deepEqual(await selected(), [], 'coming there selects nothing');

  // --- stepping: rooms, walls, openings, things by room; each said once -----------------------------------------
  const seen: string[] = [], said: string[] = [];
  for (let i = 0; i < 10; i++) {
    await key('Tab');
    assert.ok(await onCanvas(), `still on the drawing after step ${i + 1}`);
    seen.push(...await selected());
    const now = await heard();
    assert.equal(now.length, 1, `one announcement per step, got ${JSON.stringify(now)}`);
    said.push(now[0]!);
  }
  assert.deepEqual(seen, ['ground.rooms[0]', 'ground.rooms[1]', 'ground.walls[2]', 'ground.walls[3]', 'ground.walls[4]', 'ground.walls[1]', 'ground.walls[0]',
    'ground.walls[4].openings[0]', 'sofa', 'hall_lamp']);
  assert.equal(said[0], 'Kitchen, Room, Ground floor');
  assert.equal(said[4], 'Inner wall, 6.00 m, 1 opening, Ground floor');
  assert.equal(said[7], 'Door, in inner wall, Ground floor');
  assert.equal(said[8], 'Blue sofa, Furniture, Kitchen, Ground floor');
  assert.equal(said[9], 'Lamp, Hall, Ground floor');
  assert.ok(!said.join(' ').includes('light.private'), 'no entity ids');
  await page.screenshot({ path: join(shots, 'stepped-lamp.png') });

  // --- past the last thing Tab leaves; Shift+Tab comes back and steps back --------------------------------------
  await key('Tab');
  assert.ok(!(await onCanvas()), 'Tab leaves after the last thing');
  await key('Shift+Tab');
  assert.ok(await onCanvas());
  await key('Shift+Tab');
  assert.deepEqual(await selected(), ['sofa']);
  assert.deepEqual(await heard(), ['Blue sofa, Furniture, Kitchen, Ground floor']);

  // --- Escape deselects and stays; before the first, Shift+Tab leaves backwards ---------------------------------
  await key('Escape');
  assert.deepEqual(await selected(), []);
  assert.ok(await onCanvas());
  assert.deepEqual(await heard(), ['Selection cleared']);
  await key('Shift+Tab');
  assert.ok(!(await onCanvas()), 'Shift+Tab leaves backwards');
  await key('Tab');
  assert.ok(await onCanvas());
  await key('Tab'); await key('Shift+Tab');
  assert.ok(!(await onCanvas()), 'and before the first thing');
  await key('Tab');

  // --- the kitchen wall: arrows nudge right after stepping, undo, Enter to the properties and back --------------
  for (let i = 0; i < 4; i++) await key('Tab');          // the room selected above, then on to the inner wall
  assert.deepEqual(await selected(), ['ground.walls[4]']);
  await heard();
  const before = await yaml();
  await key('ArrowRight'); await key('ArrowRight');
  assert.notEqual(await yaml(), before, 'the wall moved');
  assert.match(await yaml(), /from: \[ ?5\.1, 0 ?\]/);
  assert.ok(await onCanvas());
  assert.deepEqual(await heard(), [], 'a nudge does not change the selection: nothing said');
  await key('Control+z'); await key('Control+z');
  assert.equal(await yaml(), before);
  // undoing the first move of a wall lets go of it (the editor's own rule): said, and Tab finds it again
  assert.deepEqual(await selected(), []);
  assert.deepEqual(await heard(), ['Selection cleared']);
  assert.ok(await onCanvas());
  for (let i = 0; i < 5; i++) await key('Tab');
  assert.deepEqual(await selected(), ['ground.walls[4]']);
  await heard();
  await page.screenshot({ path: join(shots, 'wall.png') });
  await key('Enter');
  assert.ok(await ev(() => !!document.activeElement?.closest('#properties')), 'Enter goes to the properties');
  await page.screenshot({ path: join(shots, 'properties.png') });
  await key('Escape');
  assert.ok(await onCanvas(), 'Escape comes back');
  assert.deepEqual(await selected(), ['ground.walls[4]'], 'and keeps the selection');
  assert.deepEqual(await heard(), []);

  // --- off screen: brought in, at the same zoom ------------------------------------------------------------------
  await key('Escape'); await heard();
  const view = () => ev(() => { const { vp } = (window as any).studio; return { mpp: vp.metresPerPixel(), x: vp.controls.target.x, z: vp.controls.target.z }; });
  await ev(() => { const { vp } = (window as any).studio; vp.panBy(40, 25); });
  const off = await view();
  await key('Tab');
  const back = await view();
  assert.ok(Math.abs(back.mpp - off.mpp) < 1e-9, 'the zoom is kept when it fits');
  assert.ok(Math.hypot(back.x - off.x, back.z - off.z) > 10, 'the view moved to it');
  const inside = await ev(() => { const { vp } = (window as any).studio; return [[0, 0], [5, 6]].every(([x, y]) => { const [sx, sy] = vp.toScreen([x, y, vp.floorZ()]); return sx >= 0 && sy >= 0 && sx <= vp.el.clientWidth && sy <= vp.el.clientHeight; }); });
  assert.ok(inside, 'the whole room is on screen');
  await key('Tab');
  const still = await view();
  assert.ok(Math.hypot(still.x - back.x, still.z - back.z) < 1e-6, 'a thing already on screen leaves the view');

  // --- the pointer: said once too; a drag says nothing more; several ----------------------------------------------
  await ev(() => { const { vp } = (window as any).studio; vp.frame(); });
  await key('Escape'); await heard();
  const at = (x: number, y: number) => page.evaluate(([x, y]) => { const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [sx, sy] = vp.toScreen([x, y, vp.floorZ()]); return [r.left + sx, r.top + sy]; }, [x, y]);
  let [x, y] = await at(2, 2);
  const pull = async () => {
    await page.mouse.move(x!, y!); await page.mouse.down();
    for (let i = 1; i <= 12; i++) { await page.mouse.move(x! + i * 6, y!); await page.waitForTimeout(30); }
    assert.deepEqual(await heard(), [], 'nothing while dragging');
    await page.mouse.up(); await settle();
  };
  // not selected: the drag moves the view, selects nothing and says nothing (#483)
  await pull();
  assert.deepEqual(await heard(), []);
  await ev(() => (window as any).studio.vp.frame());
  [x, y] = await at(2, 2);
  await page.mouse.click(x!, y!); await settle();
  assert.deepEqual(await heard(), ['Blue sofa, Furniture, Kitchen, Ground floor']);
  await pull();
  assert.deepEqual(await heard(), [], 'moving the selected thing is not a new selection');
  assert.equal(await ring(), '0px', 'no ring after the pointer');
  await key('Control+z'); await heard();
  await key('Enter');
  assert.ok(await page.locator('#move-input').isVisible(), 'after a click Enter still types a distance (#360)');
  await key('Escape'); await heard();
  [x, y] = await at(6.5, 3);
  await page.keyboard.down('Shift'); await page.mouse.click(x!, y!); await page.keyboard.up('Shift'); await settle();
  assert.deepEqual(await heard(), ['2 things selected']);
  await ev(() => (window as any).studio.ed.emit('selection'));
  await settle();
  assert.deepEqual(await heard(), [], 'a redraw says nothing');

  // the pointer takes the drawing's focus too, without a ring
  await page.locator('#zoom-in').focus();
  [x, y] = await at(2, 2);
  await page.mouse.click(x!, y!); await settle(); await heard();
  assert.ok(await onCanvas(), 'a click focuses the drawing');
  assert.equal(await ring(), '0px');

  // --- another floor, another tool -------------------------------------------------------------------------------
  await key('PageUp');
  assert.equal(await canvas.getAttribute('aria-label'), 'House drawing: Upper floor, Plan. Tab steps through the things in it.');
  await canvas.focus();
  await key('Tab');
  assert.deepEqual(await selected(), ['upper.walls[0]']);
  await key('Escape');
  await key('l');                    // Walls keeps Tab for itself or the browser: no stepping
  await canvas.focus();
  await key('Tab');
  assert.deepEqual(await selected(), []);

  // --- in 3D too, and the site -------------------------------------------------------------------------------------
  await key('v'); await key('PageDown');
  await key('3');
  await ev(() => (window as any).studio.vp.panBy(30, 30));
  await canvas.focus();
  await key('Tab');
  assert.deepEqual(await selected(), ['ground.rooms[0]']);
  const centre = await ev(() => { const { vp } = (window as any).studio, [x, y] = vp.toScreen([2.5, 3, vp.floorZ()]); return x > 0 && y > 0 && x < vp.el.clientWidth && y < vp.el.clientHeight; });
  assert.ok(centre, 'brought into view in 3D');
  await page.screenshot({ path: join(shots, '3d.png') });
  await key('1');
  assert.match((await canvas.getAttribute('aria-label'))!, /^House drawing: Whole plot, /);
  await canvas.focus(); await heard();
  await key('Tab');
  assert.deepEqual(await selected(), ['bench']);
  assert.deepEqual(await heard(), ['Garden bench, Outdoor item, Whole plot']);
  await key('2');

  // --- the keys are in the list ------------------------------------------------------------------------------------
  await page.locator('#help-button').click();
  assert.match(await page.locator('#help').innerText(), /On the drawing: next · previous thing[\s\S]*Its properties \(after Tab\) · back/);
  await page.locator('#help').screenshot({ path: join(shots, 'help.png') });

  // --- Swedish ------------------------------------------------------------------------------------------------------
  const sv = await open('sv');
  await sv.locator('#viewport canvas').focus();
  await sv.keyboard.press('Tab');
  await sv.waitForFunction(() => (window as any).heard.length);
  assert.deepEqual(await sv.evaluate(() => (window as any).heard), ['Kitchen, Rum, Ground floor']);
  assert.match((await sv.locator('#viewport canvas').getAttribute('aria-label'))!, /^Husritningen: Ground floor/);
  await sv.screenshot({ path: join(shots, 'sv.png') });

  assert.deepEqual(errors, []);
  console.log('canvas-keys: ok, screenshots in ' + shots);
} finally {
  await browser.close();
  server.stop(true);
}
