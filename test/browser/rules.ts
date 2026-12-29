// Rules that hold while editing (#438): every edit goes through Editor.edit, so a wall dragged, a value typed and a
// direct document change all keep a window centred and two pieces apart, in the same undo step.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAlt } from '../../src/cli/alt.ts';
import { chromium, serveEditor } from './guard.ts';
import { closeSettings, openSection } from './sections.ts';

const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'hs-rules-'));
writeFileSync(join(dir, 'house.yaml'), `house: Rules
floors:
  - id: main
    name: Main
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [6, 0], thickness: 0.12, openings: [{type: window, offset: 1, width: 1}]}
      - {from: [6, 0], to: [6, 4], thickness: 0.12}
    furniture:
      - {id: desk, type: box, name: Desk, at: [1, 2], size: [1, 0.6, 0.7]}
      - {id: shelf, type: box, name: Shelf, at: [2.5, 2], size: [1, 0.6, 0.7]}
constraints:
  - {id: g, kind: gap, a: desk, b: shelf, axis: x, distance: 0.5}
`);
// parallel walls, a stair by a wall with one over it, and a room with a wanted area (#213)
const links = mkdtempSync(join(tmpdir(), 'hs-links-'));
writeFileSync(join(links, 'house.yaml'), `house: Links
floors:
  - id: main
    name: Main
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], thickness: 0.2}
      - {from: [8, 0], to: [8, 6], thickness: 0.2}
      - {from: [8, 6], to: [0, 6], thickness: 0.2}
      - {from: [0, 6], to: [0, 0], thickness: 0.2}
      - {from: [0, 2], to: [8, 2], thickness: 0.1}
      - {from: [0, 3.3], to: [8, 3.3], thickness: 0.1}
    rooms:
      - {key: hall, name: Hall, rects: [[0, 0, 8, 2]]}
      - {key: corridor, name: Corridor, rects: [[0, 2, 8, 3.3]]}
      - {key: bed, name: Bedroom, rects: [[0, 3.3, 8, 6]]}
    stairs:
      - {rect: [0.1, 3.5, 1.1, 5.5]}
  - id: upper
    name: Upper
    z: 2.8
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], thickness: 0.2}
    stairs:
      - {rect: [0.1, 3.5, 1.1, 5.5]}
`);
// the same house with a rule and a design alternative: while the alternative is shown, the rules are not
const designs = mkdtempSync(join(tmpdir(), 'hs-designs-'));
writeFileSync(join(designs, 'house.yaml'), readFileSync(join(links, 'house.yaml'), 'utf8') + 'constraints:\n  - {id: c1, kind: parallel, a: "main.walls[4]", b: "main.walls[5]", distance: 1.2}\n');
await createAlt(join(designs, 'house.yaml'), 'entry', { ops: [{ op: 'room.rename', room: 'hall', name: 'Entry' }] });
const server = serveEditor(() => new Map([['house', dir], ['links', links], ['designs', designs]]), 0, true);
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const errors: string[] = [];
try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 850 } })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${server.url}?example=house&view=plan`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  const state = () => page.evaluate(() => {
    const { ed } = (window as any).studio, f = ed.raw.floors[0];
    return { offset: f.walls[0].openings[0]?.offset, desk: f.furniture.find((i: any) => i.id === 'desk')?.at, shelf: f.furniture.find((i: any) => i.id === 'shelf')?.at, rules: (ed.raw.constraints ?? []).map((c: any) => c.kind) };
  });
  const edit = (path: (string | number)[], value: unknown) => page.evaluate(([p, v]) => (window as any).studio.ed.edit((d: any) => d.set(p, v)), [path, value] as const);
  const undo = () => page.evaluate(() => (window as any).studio.ed.undo());
  const pick = () => page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.openingSel('main.walls[0]', 0)); });
  const start = await state();

  // turning it on centres the window
  await pick();
  await page.check('[name=keep-centred]');
  assert.equal((await state()).offset, 2.5);
  if (shots) await page.screenshot({ path: join(shots, '1-window.png') });
  // a longer wall, changed directly: the window follows, one undo takes both back
  assert.equal(await edit(['floors', 0, 'walls', 0, 'to'], [8, 0]), true);
  assert.equal((await state()).offset, 3.5);
  await undo();
  assert.equal((await state()).offset, 2.5);
  // sliding the window itself is refused, in words that say what to do
  assert.equal(await edit(['floors', 0, 'walls', 0, 'openings', 0, 'offset'], 0.5), false);
  assert.match(await page.evaluate(() => (window as any).studio.ed.refusal), /remove the rule in House settings/);
  assert.equal((await state()).offset, 2.5);

  // two pieces: one moves, the other keeps its distance
  assert.equal(await edit(['floors', 0, 'furniture', 0, 'at'], [1.4, 2]), true);
  assert.deepEqual((await state()).shelf, [2.9, 2]);
  await undo();
  assert.deepEqual((await state()).shelf, start.shelf);

  // deleting a piece takes its rule along
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.remove(['floors', 0, 'furniture', 1])));
  assert.deepEqual((await state()).rules, ['centre']);
  await undo();
  assert.deepEqual((await state()).rules, ['gap', 'centre']);

  // the list in House settings, and removing one there
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await openSection(page, 'kept-rules');
  const list = page.locator('[data-rules]');
  assert.match(await list.innerText(), /Desk and Shelf stay 50 cm apart/);
  await list.scrollIntoViewIfNeeded();
  if (shots) await page.screenshot({ path: join(shots, '2-house.png') });
  await list.locator('button').first().click();
  assert.deepEqual((await state()).rules, ['centre']);
  await closeSettings(page);
  await pick();
  await page.uncheck('[name=keep-centred]');
  assert.deepEqual((await state()).rules, []);
  assert.equal((await state()).offset, 2.5, 'it stays where it is');
  assert.equal(await edit(['floors', 0, 'walls', 0, 'openings', 0, 'offset'], 0.5), true);

  // #441: "Keep this distance" for two selected pieces, one undo step
  const two = (p = page) => p.evaluate(() => {
    const { ed } = (window as any).studio;
    ed.select(ed.selectionFrom({ uid: 'desk' }), [ed.selectionFrom({ uid: 'shelf' })]);
  });
  const frames = () => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  const at = (x: number, y: number) => page.evaluate(([x, y]) => {
    const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
    return [u + r.left, v + r.top] as [number, number];
  }, [x, y]);
  const keep = async () => { await two(); await page.click('#arrange-button'); await page.click('[data-arrange=keep-distance]'); };
  await two();
  await page.click('#arrange-button');
  if (shots) await page.screenshot({ path: join(shots, '3-arrange.png') });
  await page.click('[data-arrange=keep-distance]');
  assert.deepEqual((await state()).rules, ['gap']);
  assert.match(await page.locator('#toast').innerText(), /Desk and Shelf stay 50 cm apart\. Listed in House settings ▸ Rules and limits\./);
  await undo();
  assert.deepEqual((await state()).rules, []);
  await keep();
  await keep();
  assert.deepEqual((await state()).rules, ['gap']);
  assert.match(await page.locator('#toast').innerText(), /already keep a distance/);
  await page.keyboard.press('Escape');

  // while a piece is dragged, its partner is shown where the release puts it
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await page.waitForFunction(() => (window as any).studio.ed.ready);
  const before = await state();
  await page.mouse.click(...await at(1, 2));   // a drag moves what is selected (#483)
  await page.mouse.move(...await at(1, 2));
  await page.mouse.down();
  await page.mouse.move(...await at(1, 1.6), { steps: 4 });
  await page.mouse.move(...await at(1, 1.2), { steps: 4 });
  await frames();
  const followed = await page.evaluate(() => (window as any).studio.tools.select.follows.shown.items.map((i: any) => ({ uid: i.uid, by: i.by })));
  assert.equal(followed.length, 1);
  assert.equal(followed[0].uid, 'shelf');
  assert.deepEqual((await state()).shelf, before.shelf, 'a preview changes nothing');
  if (shots) await page.screenshot({ path: join(shots, '4-drag.png') });
  await page.mouse.up();
  const dropped = await state();
  assert.deepEqual(dropped.shelf, before.shelf.map((v: number, i: number) => Math.round((v + followed[0].by[i]) * 1000) / 1000));
  assert.equal(await page.evaluate(() => (window as any).studio.tools.select.follows.shown), null);
  await undo();
  assert.deepEqual((await state()).shelf, before.shelf, 'one step');

  // a dragged wall end shows the centred window where it will be
  await pick();
  await page.check('[name=keep-centred]');
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'main.walls[0]' })); });
  await page.waitForFunction(() => (window as any).studio.ed.ready);
  await page.mouse.move(...await at(6, 0));
  await page.mouse.down();
  await page.mouse.move(...await at(7, 0), { steps: 5 });
  await page.mouse.move(...await at(8, 0), { steps: 5 });
  await frames();
  const shown = await page.evaluate(() => (window as any).studio.tools.select.handles.drag0.follows.shown.openings.map((o: any) => o.offset));
  if (shots) await page.screenshot({ path: join(shots, '5-wall-drag.png') });
  await page.mouse.up();
  assert.deepEqual(shown, [(await state()).offset]);
  assert.equal((await state()).offset, 3.5);

  // on a phone the same button is in the Arrange panel
  const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })).newPage();
  phone.on('pageerror', (e) => errors.push(e.message));
  await phone.goto(`${server.url}?example=house&view=plan`);
  await phone.waitForFunction(() => (window as any).studio?.ed.ready);
  await phone.evaluate(() => (window as any).studio.ed.edit((d: any) => d.remove(['constraints'])));
  await two(phone);
  await phone.click('#arrange-button');
  if (shots) await phone.screenshot({ path: join(shots, '6-phone-arrange.png') });
  await phone.click('[data-arrange=keep-distance]');
  assert.equal(await phone.evaluate(() => (window as any).studio.ed.raw.constraints.length), 1);
  if (shots) await phone.screenshot({ path: join(shots, '7-phone-kept.png') });
  // #213: parallel walls, stair alignment and a wanted area, with a mouse at 1440 px and by touch at 390 px
  for (const touch of [false, true]) {
    const context = await browser.newContext(touch ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : { viewport: { width: 1440, height: 900 } });
    const p = await context.newPage(), size = touch ? '390' : '1440';
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(`${server.url}?example=links&view=plan`);
    await p.waitForFunction(() => (window as any).studio?.ed.ready);
    const now = () => p.evaluate(() => {
      const { ed } = (window as any).studio, f = ed.raw.floors[0];
      return { low: f.walls[4].from[1] as number, high: f.walls[5].from[1] as number, west: f.walls[3].from[0] as number,
        stair: f.stairs[0].rect[0] as number, above: ed.raw.floors[1].stairs[0].rect[0] as number, rules: (ed.raw.constraints ?? []).map((c: any) => c.kind) as string[] };
    });
    const select = (src: string) => p.evaluate((src) => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src })); }, src);
    const move = (wall: number, by: [number, number]) => p.evaluate(([wall, by]) => (window as any).studio.ed.edit((d: any) => {
      const w = d.raw().floors[0].walls[wall];
      for (const end of ['from', 'to']) d.set(['floors', 0, 'walls', wall, end], [w[end][0] + by[0], w[end][1] + by[1]]);
    }), [wall, by] as const) as Promise<boolean>;
    const undo = () => p.evaluate(() => (window as any).studio.ed.undo());
    const shot = async (name: string) => {
      const part = p.locator('#properties [data-links]').first();
      if (await part.count()) await part.evaluate((e) => e.scrollIntoView({ block: 'nearest' }));
      if (shots) await p.screenshot({ path: join(shots, `${name}-${size}.png`) });
    };
    const panel = async () => {
      if (touch) {   // a phone's properties are a low sheet: raise it, as a person would
        const handle = p.locator('#sheet-handle');
        if (await handle.getAttribute('data-size') === 'small') await handle.tap();
        await p.waitForFunction(() => document.querySelector<HTMLElement>('#sheet-handle')!.dataset.size !== 'small');
      } else if (!(await p.locator('#properties').isVisible())) await p.click('#panel-toggle');
    };
    const pick = async (name: string, value: string | RegExp) => {
      await panel();
      const box = p.locator(`#properties select[name=${name}]`);
      await box.scrollIntoViewIfNeeded();
      const v = typeof value === 'string' ? value : await box.locator('option', { hasText: value }).first().getAttribute('value');
      await box.selectOption(v!);
    };
    const press = async (selector: string) => { const l = p.locator(selector).first(); await l.scrollIntoViewIfNeeded(); if (touch) await l.tap(); else await l.click(); };

    // the corridor keeps its width: chosen in the wall's inspector
    await select('main.walls[4]');
    await panel();
    await pick('keep-parallel', 'main.walls[5]');
    assert.deepEqual((await now()).rules, ['parallel']);
    assert.match(await p.locator('[data-links=wall]').innerText(), /stay 1\.20 m apart/);
    assert.equal(await p.evaluate(() => (window as any).studio.ed.selection?.src), 'main.walls[4]', 'the wall stays selected');
    await shot('10-parallel');
    // its distance is changed where it is shown: the other wall moves, one step of undo
    const distance = p.locator('#properties [data-links=wall] [name=rule-distance]');
    await distance.scrollIntoViewIfNeeded();
    await distance.fill('1.5');
    await distance.press('Enter');
    await p.waitForFunction(() => Math.abs((window as any).studio.ed.raw.floors[0].walls[5].from[1] - 3.6) < 0.002);
    await undo();
    assert.equal((await now()).high, 3.3);
    await select('main.walls[4]');
    assert.equal(await move(4, [0, 0.3]), true);
    assert.deepEqual([(await now()).low, (await now()).high], [2.3, 3.6]);
    await undo();
    assert.deepEqual([(await now()).low, (await now()).high], [2, 3.3], 'one step');
    if (!touch) {   // dragged with the mouse: the other wall is shown on the way, and goes along
      await select('main.walls[4]');
      await p.waitForFunction(() => (window as any).studio.ed.ready);
      const at = (x: number, y: number) => p.evaluate(([x, y]) => {
        const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
        return [u + r.left, v + r.top] as [number, number];
      }, [x, y]);
      await p.mouse.move(...await at(5, 2));
      await p.mouse.down();
      await p.mouse.move(...await at(5, 2.3), { steps: 5 });
      await p.mouse.move(...await at(5, 2.5), { steps: 5 });
      await p.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
      await shot('11-parallel-drag');
      await p.mouse.up();
      const dropped = await now();
      assert.ok(dropped.low > 2.3, 'the wall was dragged');
      assert.ok(Math.abs(dropped.high - dropped.low - 1.3) < 0.002, `still 1.2 m clear: ${dropped.low} ${dropped.high}`);
      await undo();
    }

    // the stair stays by the west wall, and the one upstairs over it
    await select('main.stairs[0]');
    await pick('keep-stair', /west wall/);
    await pick('keep-stair', 'other upper.stairs[0]');
    assert.deepEqual((await now()).rules, ['parallel', 'stair', 'stair']);
    await shot('12-stair');
    assert.equal(await move(3, [-0.5, 0]), true);
    assert.deepEqual([(await now()).stair, (await now()).above], [-0.4, -0.4]);
    await undo();
    // moving the stair off its wall is refused in words that say what to do
    assert.equal(await p.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'stairs', 0, 'rect'], [1, 3.5, 2, 5.5]))), false);
    assert.match(await p.evaluate(() => (window as any).studio.ed.refusal), /holds this stair by the west wall/);
    // a locked partner wall stays, and the edit is refused
    await p.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'main.walls[5]' })); ed.states.lock(ed.raw, ed.selected); });
    assert.equal(await move(4, [0, 0.3]), false);
    assert.match(await p.evaluate(() => (window as any).studio.ed.refusal), /locked.*A rule pulls it: .*stay 1\.20 m apart/);
    await shot('12b-locked');
    assert.equal((await now()).low, 2);
    await p.evaluate(() => (window as any).studio.ed.states.unlockAll());
    // the message goes away by itself, like any other
    await p.waitForFunction(() => document.querySelector('#toast')!.classList.contains('hidden'), undefined, { timeout: 8000 });

    // the bedroom's wanted area: shown with the difference, and reached only when asked
    await p.evaluate(() => (window as any).studio.ed.edit((d: any) => d.remove(['constraints'])));
    await select('main.rooms[2]');
    await panel();
    const wanted = p.locator('#properties [name=wanted-area]');
    await wanted.scrollIntoViewIfNeeded();
    await wanted.fill('24');
    await wanted.press('Enter');
    await p.waitForFunction(() => (window as any).studio.ed.raw.constraints?.length === 1);
    assert.equal((await now()).high, 3.3, 'nothing moves by itself');
    // inside the walls (#712): 8 less two half walls of 0.1 is 7.8 wide, from y = 3.35 to 5.9 deep: 19.89 m²
    assert.match(await p.locator('[data-area-diff]').innerText(), /19\.9 m².*4\.1 m² too small/);
    await pick('reach-wall', 'main.walls[5]');
    assert.equal(await p.locator('#properties select[name=reach-wall] option:checked').innerText(), 'The south wall of Bedroom');
    await shot('13-area');
    await press('[data-act=reach-area]');
    // 24 m² inside is 24 / 7.8 = 3.077 m deep, so the wall goes to 5.9 - 3.077 - 0.05 = 2.773
    await p.waitForFunction(() => Math.abs((window as any).studio.ed.raw.floors[0].walls[5].from[1] - 2.773) < 0.002);
    assert.match(await p.locator('[data-area-diff]').innerText(), /as wanted/);
    await shot('14-area-reached');
    await undo();
    assert.equal((await now()).high, 3.3, 'one step');

    // the rules are listed in House settings, where they are removed
    await p.evaluate(() => (window as any).studio.ed.select(null));
    await openSection(p, 'kept-rules');
    const list = p.locator('[data-rules]');
    await list.scrollIntoViewIfNeeded();
    assert.match(await list.innerText(), /Bedroom should be 24\.0 m²/);
    await shot('15-house-rules');
    await press('[data-rules] button');
    assert.deepEqual((await now()).rules, []);
    await closeSettings(p);
    await context.close();
  }

  // #388: a design alternative on show has no rule controls and nothing drawn of what follows
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const p = await context.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(`${server.url}?example=designs&view=plan`);
    await p.waitForFunction(() => (window as any).studio?.ed.ready);
    const pickWall = () => p.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'main.walls[4]' })); });
    await pickWall();
    await p.locator('#properties [data-links=wall]').waitFor();
    await p.click('#panel-tabs [data-tab=house]');
    await p.click('#alts-heading');
    await p.click('[data-alt="entry"] [data-act="show"]');
    await p.waitForSelector('#alternative-shown');
    await p.waitForFunction(() => { const e = (window as any).studio.ed; return e.lookDrawn.length === 0 && !e.building; });
    await pickWall();
    assert.equal(await p.locator('[data-links], [data-rules]').count(), 0, 'no rule controls over an alternative');
    const before = await p.evaluate(() => (window as any).studio.ed.doc.toString());
    const at = await p.evaluate(() => {
      const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect();
      return [[5, 2], [5, 2.5]].map(([x, y]) => { const [u, v] = vp.toScreen([x, y, vp.floorZ()]); return [u + r.left, v + r.top] as [number, number]; });
    });
    await p.mouse.move(...at[0]!);
    await p.mouse.down();
    await p.mouse.move(...at[1]!, { steps: 6 });
    await p.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
    assert.equal(await p.evaluate(() => (window as any).studio.tools.select.follows.shown), null, 'nothing is drawn as following');
    if (shots) await p.screenshot({ path: join(shots, '16-alternative-1440.png') });
    await p.mouse.up();
    assert.equal(await p.evaluate(() => (window as any).studio.ed.doc.toString()), before);
    await p.click('#alternative-shown [data-act=back]');
    await p.waitForSelector('#alternative-shown', { state: 'detached' });
    await pickWall();
    await p.locator('#properties [data-links=wall]').waitFor();
    await context.close();
  }

  assert.deepEqual(errors, []);
  console.log('Rules hold while editing: passed');
} finally {
  await browser.close();
  server.stop(true);
  rmSync(dir, { recursive: true, force: true });
  rmSync(links, { recursive: true, force: true });
  rmSync(designs, { recursive: true, force: true });
}
