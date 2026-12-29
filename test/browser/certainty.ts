// Confirmed measurements in the editor (#362): Editor.edit refuses any change to a confirmed quantity, however it is
// made (the inspector's fields, a raw doc.set, a Select drag through applyCommands), leaving the file and the undo
// history as they were and saying why (the toast; a drag's note beside the pointer); unmarked values change as before; an edit with `unlock` (and
// `reconfirm`) changes a confirmed one, and undo and redo walk back and forth over it.
// Run with bun run test:certainty (installed Chrome or CHROME_PATH).
import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';
import { stripIdText } from '../stable-id-strip.ts';
import { thisFloor } from './sections.ts';

const HOUSE = `house: Certainty # kept
site: {ground: false}
floors:
  - id: main
    name: Main
    z: 0
    height: 2.5
    confirmed: [height]
    walls:
      - {id: south, from: [0, 0], to: [9, 0], outer: true, confirmed: [length]}  # measured
      - {from: [9, 0], to: [9, 6], outer: true}
      - {from: [9, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
    rooms:
      - {key: living, name: Living, rects: [[0, 0, 9, 6]], floor: wood_floor}
    furniture:
      - {id: chair, type: chair, name: Chair, at: [2, 2]}
      - {id: bench, type: box, name: Bench, at: [6, 4], size: [1.2, 0.4, 0.5], confirmed: [size]}
`;
const folder = await mkdtemp(join(tmpdir(), 'certainty-'));
await Bun.write(join(folder, 'house.yaml'), HOUSE);
const server = serveEditor(() => new Map([['cert', folder]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(async (error) => { server.stop(true); await rm(folder, { recursive: true }); throw error; });

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url + '?example=cert&view=plan&floor=main');
  const ready = () => page.waitForFunction(() => (window as any).studio?.ed.ready);
  await ready();
  const state = () => page.evaluate(() => {
    const { ed } = (window as any).studio;
    return { yaml: ed.doc.toString() as string, undo: ed.history.undoStack.length as number, redo: ed.history.redoStack.length as number };
  });
  const toast = () => page.locator('#toast').innerText();
  const clearToast = () => page.evaluate(() => { const t = document.querySelector('#toast'); if (t) t.textContent = ''; });
  /** Runs `body` as one ed.edit in the page (a raw document change); returns what edit() returned. */
  const edit = (body: string, opts?: { unlock?: string[]; reconfirm?: boolean }) => page.evaluate(([body, opts]) => {
    const { ed } = (window as any).studio;
    return ed.edit(new Function('d', body) as (d: unknown) => void, opts ?? {}) as boolean;
  }, [body, opts] as const);
  const original = await state();
  assert.equal(original.yaml, HOUSE);

  // --- the inspector: the floor's confirmed height is refused, its unmarked z is not
  await page.evaluate(() => (window as any).studio.ed.select(null));
  const panel = page.locator('#properties');
  const field = (name: string) => panel.getByLabel(name, { exact: true });
  const height = panel.locator('#prop-floors-0-height');   // the floor's sizes (#346)
  await thisFloor(page);
  await clearToast();
  await height.fill('2.7');
  await page.keyboard.press('Enter');
  await ready();
  assert.match(await toast(), /Floor main height is confirmed \(2\.50 m\); unlock to change/);
  assert.deepEqual(await state(), original, 'a refused inspector edit changes neither the file nor the history');
  /** A refused field: the old value again, the reason beside it, and nothing changed. */
  const refusedAt = async (input: ReturnType<typeof field>, value: string, message: RegExp) => {
    assert.equal(await input.inputValue(), value, 'the old value is back');
    assert.match((await page.locator(`#${await input.getAttribute('aria-describedby')}`).textContent())!, message);
    assert.equal(await input.getAttribute('aria-invalid'), null, 'what it shows is the file\'s value');
    assert.deepEqual(await state(), original);
  };
  await refusedAt(height, '2.50', /^Floor main height is confirmed \(2\.50 m\); unlock to change$/);
  // the sections of a wall (a raw set) and of an item (item.set)
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'main.walls[0]' })); });
  await field('End x').fill('10');
  await page.keyboard.press('Tab');
  await ready();
  await refusedAt(field('End x'), '9.00', /Wall south length is confirmed \(9\.00 m\); unlock to change$/);
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'bench' })); });
  await field('W × D × H w').fill('150 cm');
  await page.keyboard.press('Tab');
  await ready();
  await refusedAt(field('W × D × H w'), '1.20', /bench size is confirmed.*unlock to change$/);
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await page.click('#panel-tabs [data-tab=house]');
  await thisFloor(page);                                              // the floor's own fields are folded (#572, #868)
  await panel.getByText('Level', { exact: true }).first().click();
  await field('Level').fill('0.1');
  await page.keyboard.press('Enter');
  await ready();
  let s = await state();
  assert.match(s.yaml, /z: 0\.1/);
  assert.equal(s.undo, original.undo + 1);
  await page.click('#undo');
  await ready();
  assert.deepEqual({ ...await state(), redo: 0 }, original);

  // --- a raw doc.set inside ed.edit: refused for the confirmed wall length, fine for an unmarked wall
  const pre = await state();
  await clearToast();
  assert.equal(await edit(`d.set(['floors', 0, 'walls', 0, 'to'], [10, 0])`), false);
  assert.match(await toast(), /Wall south length is confirmed \(9\.00 m\); unlock to change/);
  assert.deepEqual(await state(), pre, 'file, undo and redo as they were');
  assert.match(await page.evaluate(() => (window as any).studio.ed.refusal), /south:length 9\.00 m → 10\.00 m/);
  // taking the mark off by hand is refused too
  assert.equal(await edit(`d.remove(['floors', 0, 'walls', 0, 'confirmed'])`), false);
  assert.deepEqual(await state(), pre);
  assert.equal(await edit(`d.set(['floors', 0, 'walls', 1, 'thickness'], 0.35)`), true);
  s = await state();
  assert.match(s.yaml, /thickness: 0\.35/);
  assert.equal(s.undo, original.undo + 1);
  await page.click('#undo');
  await ready();
  assert.deepEqual({ ...await state(), redo: 0 }, original);

  // --- undo and redo across: confirm the east wall's length, change it with unlock + reconfirm, undo back
  assert.equal(await edit(`d.set(['floors', 0, 'walls', 1, 'confirmed'], ['length'])`), true);
  const confirmed = await state();
  assert.match(confirmed.yaml, /to: \[9, 6\], outer: true, confirmed: \[length\]/);
  assert.equal(await edit(`d.set(['floors', 0, 'walls', 1, 'to'], [9, 6.5])`), false, 'now confirmed: refused');
  assert.deepEqual(await state(), confirmed);
  assert.equal(await edit(`d.set(['floors', 0, 'walls', 1, 'to'], [9, 6.5]); d.set(['floors', 0, 'walls', 2, 'from'], [9, 6.5])`, { unlock: ['main.walls[1]:length'], reconfirm: true }), true);
  const changed = await state();
  assert.match(changed.yaml, /to: \[9, 6\.5\], outer: true, confirmed: \[length\]/, 'reconfirmed with the new value');
  assert.equal(changed.undo, original.undo + 2);
  // without reconfirm the mark goes
  assert.equal(await edit(`d.set(['floors', 0, 'walls', 1, 'to'], [9, 7]); d.set(['floors', 0, 'walls', 2, 'from'], [9, 7])`, { unlock: ['main.walls[1]:length'] }), true);
  assert.match((await state()).yaml, /to: \[9, 7\], outer: true\}/);
  await page.click('#undo'); await ready();
  assert.equal((await state()).yaml, changed.yaml);
  await page.click('#undo'); await ready();
  assert.equal((await state()).yaml, confirmed.yaml);
  await page.click('#undo'); await ready();
  assert.equal((await state()).yaml, original.yaml);
  await page.click('#redo'); await ready();
  assert.equal((await state()).yaml, confirmed.yaml);
  await page.click('#redo'); await ready();
  assert.equal((await state()).yaml, changed.yaml);
  await page.click('#undo'); await ready();
  await page.click('#undo'); await ready();
  assert.equal((await state()).yaml, original.yaml);

  // --- a Select drag of the east wall stretches the confirmed south wall: refused, nothing changes
  const at = (x: number, y: number) => page.evaluate(([x, y]) => {
    const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
    return [u + r.left, v + r.top] as [number, number];
  }, [x, y]);
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await clearToast();
  const before = await state();
  const p = await at(9, 3), q = await at(9.6, 3);
  await page.mouse.click(...p);   // a drag moves what is selected (#483)
  await page.mouse.move(...p);
  await page.mouse.down();
  await page.mouse.move((p[0] + q[0]) / 2, p[1], { steps: 3 });
  await page.mouse.move(...q, { steps: 3 });
  await page.mouse.up();
  await ready();
  // a drag is asked on a copy first, so its refusal shows beside the pointer (the tool's note), not as the toast
  const notes = await page.evaluate(() => Object.values((window as any).studio.tools).map((t: any) => t?.ov?.noteText).filter(Boolean) as string[]);
  assert.ok(notes.some((n) => /Wall south length is confirmed \(9\.00 m\); unlock to change/.test(n)), JSON.stringify(notes));
  const after = await state();
  assert.equal(stripIdText(after.yaml), stripIdText(before.yaml), 'the drag changed nothing');
  assert.equal(after.undo, before.undo);
  // the same drag of the unmarked interior: dragging the chair still works
  const c0 = await at(2, 2), c1 = await at(3, 2);
  await page.mouse.click(...c0);
  await page.mouse.move(...c0); await page.mouse.down(); await page.mouse.move(...c1, { steps: 4 }); await page.mouse.up();
  await ready();
  assert.equal((await state()).undo, before.undo + 1, 'an unmarked thing still drags');

  assert.deepEqual(errors, []);
  console.log('Certainty guard in the editor passed');
} finally {
  await browser.close();
  server.stop(true);
  await rm(folder, { recursive: true });
}
