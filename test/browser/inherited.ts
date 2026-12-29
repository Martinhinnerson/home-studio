// Inherited and set-here properties (#346): the inherited value shown with its source, the dot and Reset over
// one set, one undo step, floor and house defaults updating fields (also after undo and redo), going to where a
// value is set, several objects, confirmed measurements, comments kept, at 1280 and 390 px, one part in Swedish
// and dark. Run with bun run test:inherited. SHOTS=<folder> saves screenshots.
import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor } from './guard.ts';
import { closeSettings } from './sections.ts';

deadline(200000);
const HOUSE = `house: Inherit # kept
site: {ground: false, roofs: [{name: Roof, type: gable, floor: main}]}
defaults: {wall: 0.15}
floors:
  - id: main
    name: Main
    z: 0
    outer_wall: 0.35   # thick
    walls:
      - {id: s, from: [0, 0], to: [9, 0], outer: true, openings: [{type: window, offset: 1}, {type: window, offset: 3, width: 1.6, sill: 0.5}, {type: door, offset: 6}]} # south
      - {id: e, from: [9, 0], to: [9, 6], outer: true, thickness: 0.35}
      - {id: n, from: [9, 6], to: [0, 6], outer: true}
      - {id: w, from: [0, 6], to: [0, 0], outer: true}
      - {id: a, from: [4, 0], to: [4, 6]}
      - {id: c, from: [6, 0], to: [6, 6], thickness: 0.2, confirmed: [thickness]}
    rooms:
      - {key: living, name: Living, rects: [[0, 0, 4, 6]]}
    furniture:
      # the sofa by the window
      - {id: sofa, type: sofa, at: [2, 4], size: [2.4, 1, 0.8], material: "#336699"}
    lamps:
      - {kind: pendant, at: [2, 2], watts: 8, name: Lamp}
`;
const folder = await mkdtemp(join(tmpdir(), 'inherit-'));
await Bun.write(join(folder, 'house.yaml'), HOUSE);
const server = serveEditor(() => new Map([['inherit', folder]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(async (error) => { server.stop(true); await rm(folder, { recursive: true }); throw error; });

async function open(width: number, height: number, scheme: 'light' | 'dark' = 'light', language = 'en') {
  const context = await browser.newContext({ viewport: { width, height }, locale: 'en', colorScheme: scheme });
  await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), language);
  const page = await context.newPage(), errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url + '?example=inherit&view=plan&floor=main');
  const ready = () => page.waitForFunction(() => (window as any).studio?.ed.ready && !(window as any).studio.ed.building);
  await ready();
  const shot = async (name: string) => {
    if (!process.env.SHOTS) return;
    await page.evaluate(() => {                        // the first marked row in the middle, no toast over it
      document.querySelector('#toast')?.classList.add('hidden');
      document.querySelector('#panel-body [data-inherit]')?.scrollIntoView({ block: 'center' });
    });
    await page.screenshot({ path: join(process.env.SHOTS, `${name}-${width}.png`) });
  };
  const select = async (...srcs: string[]) => {
    await page.evaluate((srcs) => {
      const { ed } = (window as any).studio;
      const all = srcs.map((src) => {                  // furniture and lamps are selected by uid, as a click does
        const m = /^main\.(furniture|lamps)\[(\d+)\]$/.exec(src);
        return ed.selectionFrom(m ? { uid: ed.house.floors[0][m[1]!][Number(m[2])].uid } : { src });
      });
      ed.select(all[0], all.slice(1));
    }, srcs);
    if (width < 800) await page.locator('#properties, #panel').first().scrollIntoViewIfNeeded();
  };
  const text = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  const raw = () => page.evaluate(() => (window as any).studio.ed.raw);
  const undo = () => page.evaluate(() => (window as any).studio.ed.undo());
  const redo = () => page.evaluate(() => (window as any).studio.ed.redo());
  const run = (cmd: Record<string, unknown>) => page.evaluate(async (cmd) => {
    const { ed } = (window as any).studio;
    const path = '/app/commands.ts';
    const { applyCommands } = await import(path);
    ed.edit((d: any) => { applyCommands(d, [cmd]); });
  }, cmd);
  return { context, page, errors, ready, shot, select, text, raw, undo, redo, run };
}

try {
  for (const [width, height] of [[1280, 900], [390, 780]] as const) {
    const { context, page, errors, shot, select, text, raw, undo, redo } = await open(width, height);
    const row = (key: string) => page.locator(`#panel-body .sec [data-inherit="${key}"]`);
    const input = (key: string) => row(key).locator('input[type=text]').first();
    const reset = (key: string) => row(key).locator('.inh-reset');
    const initial = await text();

    // a wall that writes no thickness: the floor's, muted, with its source; no dot, no reset
    await select('main.walls[0]');
    assert.equal(await input('thickness').inputValue(), '');
    assert.equal(await input('thickness').getAttribute('placeholder'), '0.35');
    assert.equal(await input('thickness').getAttribute('title'), 'From the floor: 0.35 m');
    assert.equal(await input('thickness').getAttribute('aria-description'), 'From the floor: 0.35 m');
    assert.equal(await reset('thickness').count(), 0);
    assert.equal(await input('material').getAttribute('placeholder'), 'Wall');
    await shot('wall-inherited');
    const box = await input('thickness').boundingBox();
    await input('thickness').fill('0.35');           // equal to the inherited value: still set here
    await input('thickness').press('Enter');
    await reset('thickness').waitFor();
    assert.equal((await raw()).floors[0].walls[0].thickness, 0.35);
    assert.equal(await reset('thickness').getAttribute('title'), "Back to the floor's 0.35 m");
    const after = await input('thickness').boundingBox();
    assert.deepEqual([after!.x, after!.width], [box!.x, box!.width], 'the marker moves nothing');
    await shot('wall-set');
    await reset('thickness').focus();
    await page.keyboard.press('Enter');              // by keyboard, one step
    await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls[0].thickness === undefined);
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'prop-floors-0-walls-0-thickness');
    await undo();
    assert.equal((await raw()).floors[0].walls[0].thickness, 0.35);
    await undo();
    assert.equal(await text(), initial);

    // the floor's default changes: the field follows, also after undo and redo
    const context0 = await input('thickness').getAttribute('placeholder');
    assert.equal(context0, '0.35');
    await page.evaluate(() => { const { ed } = (window as any).studio; ed.edit((d: any) => d.set(['floors', 0, 'outer_wall'], 0.4)); });
    assert.equal(await input('thickness').getAttribute('placeholder'), '0.40');
    await undo();
    assert.equal(await input('thickness').getAttribute('placeholder'), '0.35');
    await redo();
    assert.equal(await input('thickness').getAttribute('placeholder'), '0.40');
    await undo();

    // to where it is set: the floor's sizes in the House tab, the field focused
    await row('thickness').locator('.inh-go').click();
    await page.waitForFunction(() => document.activeElement?.id === 'prop-floors-0-outer_wall');
    await shot('floor-sizes');
    const floorRow = (key: string) => page.locator(`[data-house-more="floor-sizes"] [data-inherit="${key}"]`);
    assert.equal(await floorRow('outer_wall').locator('.inh-reset').getAttribute('title'), 'Back to the built-in 0.30 m');
    assert.equal(await floorRow('wall').locator('input').getAttribute('title'), 'From the house: 0.15 m');
    await floorRow('wall').locator('.inh-go').click();
    await page.waitForFunction(() => document.activeElement?.id === 'hs-default-wall');
    const house = page.locator('#house-settings [data-house-more="defaults"] [data-inherit="wall"]');
    await house.locator('.inh-reset').click();
    await page.waitForFunction(() => (window as any).studio.ed.raw.defaults.wall === undefined);
    assert.equal(await house.locator('input').getAttribute('placeholder'), '0.12');
    await shot('house-sizes');
    await closeSettings(page);
    await undo();
    assert.equal(await text(), initial);

    // openings: width and sill set on the second window, a door's leaf height
    await select('main.walls[0].openings[1]');
    assert.equal(await reset('width').getAttribute('title'), 'Back to the built-in 1.20 m');
    assert.equal(await reset('sill').getAttribute('title'), 'Back to the built-in 0.90 m');
    assert.equal(await input('head').getAttribute('title'), 'Built in: 2.10 m');
    await reset('width').click();
    await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls[0].openings[1].width === undefined);
    assert.equal((await raw()).floors[0].walls[0].openings[1].offset, 3, 'the offset stays');
    await undo();
    await select('main.walls[0].openings[2]');
    assert.equal(await input('door.height').getAttribute('title'), 'Built in: 2.05 m');
    await input('door.height').fill('2');
    await input('door.height').press('Enter');
    await reset('door.height').waitFor();
    assert.equal((await raw()).floors[0].walls[0].openings[2].door.height, 2);
    await shot('door');
    await undo();

    // two windows: some set here, mixed values, one step for reset and for typing
    await select('main.walls[0].openings[0]', 'main.walls[0].openings[1]');
    assert.equal(await input('width').getAttribute('placeholder'), 'Mixed');
    assert.equal(await row('width').locator('.inh-note').textContent(), 'Some set here');
    await shot('two-windows');
    await reset('width').click();
    await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls[0].openings[1].width === undefined);
    assert.equal(await input('width').getAttribute('placeholder'), '1.20');
    await input('width').fill('1.1');
    await input('width').press('Enter');
    await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls[0].openings[0].width === 1.1);
    assert.equal((await raw()).floors[0].walls[0].openings[1].width, 1.1);
    await undo();
    await undo();
    assert.equal(await text(), initial);

    // a confirmed measurement is not reset
    await select('main.walls[5]');
    await reset('thickness').click();
    await row('thickness').locator('[role=alert]', { hasText: /confirmed/ }).waitFor();
    assert.equal((await raw()).floors[0].walls[5].thickness, 0.2);
    assert.equal(await text(), initial);
    await shot('confirmed');

    // room floor, furniture size and material, lamp: comments stay
    await select('main.rooms[0]');
    assert.equal(await input('floor').getAttribute('placeholder'), 'Wood floor');
    assert.match((await input('floor').getAttribute('title'))!, /^Built in: /);
    await select('main.furniture[0]');
    assert.equal(await reset('size').getAttribute('title'), "Back to the catalogue's 2.20 × 0.90 × 0.80 m");
    await shot('sofa-set');
    await reset('size').click();
    await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].furniture[0].size === undefined);
    assert.equal(await input('size').getAttribute('placeholder'), '2.20');
    await reset('material').click();
    await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].furniture[0].material === undefined);
    assert.match(await text(), /# the sofa by the window/);
    assert.match(await text(), /# south/);
    await shot('sofa-inherited');
    await row('size').locator('input').nth(1).fill('1.1');     // one number of an inherited size
    await row('size').locator('input').nth(1).press('Enter');
    await page.waitForFunction(() => JSON.stringify((window as any).studio.ed.raw.floors[0].furniture[0].size) === '[2.2,1.1,0.8]');
    await undo(); await undo(); await undo();
    assert.equal(await text(), initial);

    await select('main.lamps[0]');
    assert.equal(await input('lumens').getAttribute('title'), 'From its watts: 720 lm');
    assert.equal(await input('z').getAttribute('placeholder'), '1.65');
    await input('lumens').fill('500');
    await input('lumens').press('Enter');
    await reset('lumens').waitFor();
    await shot('lamp');
    await reset('lumens').click();
    await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].lamps[0].lumens === undefined);
    await undo(); await undo();

    // the roof's pitch and overhang are built in until written
    await select('site.roofs[0]');
    assert.equal(await page.locator('#panel-body [data-inherit="overhang"] input').getAttribute('title'), 'Built in: 0.40 m');
    await page.locator('#panel-body [data-inherit="overhang"] input').fill('0.6');
    await page.locator('#panel-body [data-inherit="overhang"] input').press('Enter');
    await page.locator('#panel-body [data-inherit="overhang"] .inh-reset').click();
    await page.waitForFunction(() => (window as any).studio.ed.raw.site.roofs[0].overhang === undefined);
    await shot('roof');

    assert.deepEqual(await page.evaluate(() => [document.documentElement.scrollWidth <= innerWidth,
      (() => { const p = document.querySelector('#panel-body')!; return p.scrollWidth <= p.clientWidth; })()]), [true, true], 'nothing sticks out sideways');
    assert.deepEqual(errors, []);
    await context.close();

    // Swedish, dark
    const sv = await open(width, height, 'dark', 'sv');
    await sv.select('main.walls[0]');
    const thick = sv.page.locator('#panel-body [data-inherit="thickness"] input');
    assert.equal(await thick.getAttribute('title'), 'Från våningen: 0.35 m');
    await sv.shot('sv-wall');
    await sv.select('main.walls[4]', 'main.walls[5]');
    assert.equal(await sv.page.locator('#panel-body [data-inherit="thickness"] .inh-note').textContent(), 'Vissa inställda här');
    await sv.shot('sv-mixed');
    await sv.select('main.furniture[0]');
    assert.equal(await sv.page.locator('#panel-body [data-inherit="size"] .inh-reset').getAttribute('title'), 'Tillbaka till katalogens 2.20 × 0.90 × 0.80 m');
    await sv.shot('sv-sofa');
    assert.deepEqual(sv.errors, []);
    await sv.context.close();
    console.log(`inherited at ${width}px passed`);
  }
} finally {
  await browser.close();
  server.stop(true);
  await rm(folder, { recursive: true });
}
