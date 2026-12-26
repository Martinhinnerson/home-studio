// Units shown and typed (#474): feet and inches in the editor while the house file stays in metres; metres mode as
// before. Run with bun run test:units (installed Chrome or CHROME_PATH). SHOTS=<folder> saves screenshots.
import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';

const HOUSE = `house: Units # kept
site:
  ground: false
  roofs:
    - {name: Roof, floor: main, type: gable, pitch: 30, overhang: 0.5}
floors:
  - id: main
    name: Main
    z: 0
    walls:
      - {from: [0, 0], to: [9.144, 0], outer: true, thickness: 0.3}
      - {from: [9.144, 0], to: [9.144, 6.096], outer: true, electrical: [{id: o1, type: outlet, offset: 3.048}]}
      - {from: [9.144, 6.096], to: [0, 6.096], outer: true}
      - {from: [0, 6.096], to: [0, 0], outer: true}
    rooms:
      - {key: living, name: Living, rects: [[0, 0, 9.144, 6.096]], floor: wood_floor}
    furniture:
      - {id: tv, type: box, name: TV, at: [2, 4], size: [1, 0.4, 0.5]} # preserve
`;
const folder = await mkdtemp(join(tmpdir(), 'units-'));
await Bun.write(join(folder, 'house.yaml'), HOUSE);
const server = serveEditor(() => new Map([['units', folder]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(async (error) => { server.stop(true); await rm(folder, { recursive: true }); throw error; });
const METRIC = /\d ?(m|cm|mm|m²)(?![a-zåäö²])/;

try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 800 }, locale: 'en' });
    const page = await context.newPage(), errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const shot = async (name: string) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `${name}-${width}.png`) }); };
    await page.goto(server.url + '?example=units&view=plan&floor=main');
    const ready = () => page.waitForFunction(() => (window as any).studio?.ed.ready && !(window as any).studio.ed.building);
    await ready();
    const yaml = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
    const raw = () => page.evaluate(() => (window as any).studio.ed.raw.floors[0]);
    const undo = () => page.evaluate(() => (window as any).studio.ed.history.undoStack.length as number);
    const at = (x: number, y: number) => page.evaluate(([x, y]) => {
      const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
      return [u + r.left, v + r.top] as [number, number];
    }, [x!, y!]);
    const select = (src: string) => page.evaluate((src) => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src })); }, src);
    const roomTag = () => page.evaluate(() => document.querySelector('#viewport')!.textContent!);

    // --- metres, as before. Inside the 0.3 m walls (#712): (9.144 - 0.3) x (6.096 - 0.3) = 51.26 m² = 552 ft²
    assert.match(await roomTag(), /51\.26 m²/);
    await select('main.walls[0]');
    const thick = page.getByRole('textbox', { name: 'Thickness' }).first();
    assert.equal(await thick.inputValue(), '0.30');
    const original = await yaml();

    // --- feet and inches: the choice reloads the page and is kept
    const choose = async (u: string) => {
      await page.click('#settings-button');
      await Promise.all([page.waitForEvent('load'), page.selectOption('#units-choice', u)]);
      await ready();
      assert.equal(await page.locator('#units-choice').inputValue(), u);
    };
    await choose('ft-in');
    assert.match(await roomTag(), /552 ft²/);
    await select('main.walls[0]');
    assert.equal(await thick.inputValue(), '11 13/16"');
    await shot('wall');
    // looking and leaving changes nothing, though 11 13/16" is not exactly 0.3 m
    await thick.focus();
    await thick.press('Tab');
    assert.equal(await yaml(), original, 'a shown value is never written back');
    // typed in feet and inches, in metres, and as a bare number
    for (const [text, metres] of [[`6 1/2"`, 0.1651], ['10 cm', 0.1], [`1' 1"`, 0.3302], ['0.5', 0.1524]] as [string, number][]) {
      const u = await undo();
      await thick.fill(text);
      await thick.press('Enter');
      await ready();
      assert.ok(Math.abs((await raw()).walls[0].thickness - metres) < 0.00051, `${text}: ${(await raw()).walls[0].thickness}`);
      assert.equal(await undo(), u + 1);
      assert.match(await yaml(), /# preserve/);
      if (text.includes('"')) { await select('main.walls[0]'); assert.equal(await thick.inputValue(), text, 'the file keeps whole millimetres, and the field shows what was typed'); }
      await page.click('#undo');
      await ready();
      assert.equal(await yaml(), original);
    }
    // what is not a length is refused, and the limit is said in feet and inches
    await thick.fill('abc');
    await thick.press('Enter');
    assert.equal(await thick.getAttribute('aria-invalid'), 'true');
    await thick.press('Escape');
    assert.equal(await yaml(), original);
    // a size cannot be nothing or less, in any units (#544)
    for (const text of ['-1', '0']) {
      await thick.fill(text);
      await thick.press('Enter');
      assert.equal(await thick.getAttribute('aria-invalid'), 'true', text);
      assert.equal(await yaml(), original);
    }
    await select('main.walls[0]');
    assert.doesNotMatch((await page.locator('#properties').innerText()).split('Advanced')[0]!.split('ADVANCED')[0]!, METRIC);
    // an electrical point's height and place along the wall: no "m" beside feet and inches (#729)
    await select('main.walls[1].electrical[0]');
    assert.equal(await page.inputValue('#point-offset'), `10'`);
    assert.equal(await page.getAttribute('#point-height', 'placeholder'), '7 7/8"');
    assert.equal(await page.locator('#point-offset').evaluate((i) => i.parentElement!.textContent), '', 'no unit word after 10\'');
    assert.doesNotMatch((await page.locator('#properties').innerText()).split('Advanced')[0]!.split('ADVANCED')[0]!, METRIC);

    // a roof's lengths are in feet and inches too, shown and typed (#731)
    await select('site.roofs[0]');
    const overhang = page.getByRole('textbox', { name: 'Overhang' }).first();
    assert.equal(await overhang.inputValue(), `1' 7 11/16"`);
    await overhang.fill(`2' 0"`);
    await overhang.press('Enter');
    await ready();
    assert.ok(Math.abs((await page.evaluate(() => (window as any).studio.ed.raw.site.roofs[0].overhang as number)) - 0.61) < 0.00051);
    assert.doesNotMatch((await page.locator('#properties').innerText()).split('Advanced')[0]!.split('ADVANCED')[0]!, METRIC, 'Properties of a roof speak inches');
    await page.click('#undo');
    await ready();
    assert.equal(await yaml(), original);
    await page.click('#tools [data-tool=roof]');
    assert.match(await page.locator('#tool-options').getByLabel('Overhang').inputValue(), /^\d+' ?\d*.*"$|^\d+'$/, 'the Roof bar speaks feet and inches');
    await page.click('#tools [data-tool=select]');

    if (width === 1280) {
      // a wall drawn by typing 12'6" is 3.81 m in the file
      await page.click('#tools [data-tool=walls]');
      const a = await at(2, 2), b = await at(5, 2);
      const bar = await page.locator('#context-bar').innerText();
      assert.doesNotMatch(bar, METRIC, 'the Walls bar speaks inches');
      await page.click('#wall-presets button[data-value="0.12"]');
      assert.equal(await page.inputValue('#wall-t'), '4 3/4"');
      await page.fill('#wall-t', `5"`);
      await page.press('#wall-t', 'Enter');
      await page.mouse.click(...a);
      await page.mouse.move(...b, { steps: 4 });
      await page.keyboard.type(`12'6"`);
      await shot('typing');
      await page.keyboard.press('Enter');
      await ready();
      const wall = (await raw()).walls[4];
      assert.ok(wall, 'a wall was drawn');
      assert.ok(Math.abs(Math.hypot(wall.to[0] - wall.from[0], wall.to[1] - wall.from[1]) - 3.81) < 0.00051, JSON.stringify(wall));
      assert.ok(Math.abs(wall.thickness - 0.127) < 0.00051);
      await page.keyboard.press('Escape');
      await page.click('#undo');
      await ready();
      assert.equal(await yaml(), original);
      // a new electrical point's usual height, in the Devices bar (#729)
      await page.click('#tools [data-tool=devices]');
      await page.selectOption('[aria-label="Device category"]', 'electrical');
      assert.equal(await page.getAttribute('#point-new-height', 'placeholder'), '7 7/8"');
      assert.doesNotMatch(await page.locator('#context-bar').innerText(), METRIC, 'the Devices bar speaks inches');
      await page.click('#tools [data-tool=select]');
      // the snap step is an inch: a dragged thing lands on whole inches
      assert.equal(await page.locator('#grid-step option:checked').textContent(), '1"');
      const p = await at(2, 4), q = await at(3.1, 3.3);
      await page.mouse.click(...p);
      await page.mouse.move(...p); await page.mouse.down(); await page.mouse.move(...q, { steps: 5 });
      assert.doesNotMatch(await roomTag(), METRIC, 'labels while dragging');
      await shot('dragging');
      await page.mouse.up();
      await ready();
      assert.notDeepEqual((await raw()).furniture[0].at, [2, 4]);
      await page.click('#undo');
      await ready();
      // measuring
      await page.click('#tools [data-tool=measure]');
      await page.mouse.click(...await at(0, 3)); await page.mouse.move(...await at(4, 3)); await page.mouse.click(...await at(3.048, 3));
      assert.match(await roomTag(), /\d+' ?/);
      await shot('measure');
      await page.keyboard.press('Escape');
    }
    // --- a bare number in centimetres, and back to metres exactly
    await choose('cm');
    await select('main.walls[0]');
    assert.equal(await thick.inputValue(), '30');
    await thick.fill('12+3');
    await thick.press('Enter');
    await ready();
    assert.equal((await raw()).walls[0].thickness, 0.15);
    await page.click('#undo');
    await ready();
    assert.equal(await yaml(), original);
    await choose('m');
    assert.match(await roomTag(), /51\.26 m²/);
    await select('main.walls[0]');
    assert.equal(await thick.inputValue(), '0.30');
    assert.equal(await yaml(), original);
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('Units passed at 1280px and 390px');
} finally {
  await browser.close();
  server.stop(true);
  await rm(folder, { recursive: true });
}
