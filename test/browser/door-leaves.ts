// Doors with two leaves and doors that slide (#357) in Chrome:
//   bun test/browser/door-leaves.ts   (installed Chrome or CHROME_PATH; SHOTS=<folder> keeps the screenshots)
// Each style picked by its picture in the inspector, one undo step each, its plan symbol, its leaves in Render shut
// and open from a simulated contact sensor seen from both sides, the Leaves choice, the direction control, the fit
// notes, and the picker at phone width in English and Swedish. Then the "Opens" row, the advice with its buttons and
// the Search command on a door that fills a short wall between two others (#778). The looks put together and the
// Shape row (#883, #884) are in door-looks.ts, run first. Made-up houses.
import { strict as assert } from 'node:assert';
import { mkdirSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { looks, LOOKS_HOUSE } from './door-looks.ts';
import { chromium, deadline, serveEditor, stepTimeout, type Page } from './guard.ts';

deadline(600_000);
stepTimeout(90_000);
const HOUSE = `# A made-up house for doors
house: Doors
floors:
  - id: main
    name: Main
    z: 0
    walls:
      - {from: [0, 0], to: [7, 0], thickness: 0.3, outer: true}
      - {from: [7, 0], to: [7, 6], thickness: 0.3, outer: true}
      - {from: [7, 6], to: [0, 6], thickness: 0.3, outer: true}
      - {from: [0, 6], to: [0, 0], thickness: 0.3, outer: true}
      - {from: [0, 3], to: [7, 3], thickness: 0.15, openings: [{id: d, type: door, offset: 2.8, width: 1.4, door: {name: Hall, hinge: start, opens: s, entity: binary_sensor.hall}}]}
    rooms:
      - {key: south, name: South, rects: [[0.15, 0.15, 6.85, 2.92]], floor: oak}
      - {key: north, name: North, rects: [[0.15, 3.08, 6.85, 5.85]], floor: oak}
`;
// a wide door filling a short wall between two walls that run on past it: no wall to park a leaf on (#778)
const TIGHT = `# A made-up house with a tight door
house: Tight
floors:
  - id: main
    name: Main
    z: 0
    walls:
      - {from: [4, 1], to: [11, 1], thickness: 0.3, outer: true}
      - {from: [11, 1], to: [11, 6], thickness: 0.3, outer: true}
      - {from: [11, 6], to: [4, 6], thickness: 0.3, outer: true}
      - {from: [4, 6], to: [4, 1], thickness: 0.3, outer: true}
      - {from: [6.79, 1], to: [6.79, 6], thickness: 0.15}
      - {from: [8.77, 1], to: [8.77, 6], thickness: 0.15}
      - {from: [8.77, 3.65], to: [6.79, 3.65], thickness: 0.15, openings: [{type: door, offset: 0.06, width: 1.8, head: 1.94}]}
`;
const STYLES = ['double', 'sliding', 'pocket', 'patio', 'bypass'] as const;
const shots = process.env.SHOTS ?? join(import.meta.dir, '../../out/door-leaves-shots');
mkdirSync(shots, { recursive: true });
const folder = await mkdtemp(join(tmpdir(), 'door-leaves-'));
await Bun.write(join(folder, 'house.yaml'), HOUSE);
const tight = await mkdtemp(join(tmpdir(), 'door-tight-'));
await Bun.write(join(tight, 'house.yaml'), TIGHT);
const look = await mkdtemp(join(tmpdir(), 'door-looks-'));
await Bun.write(join(look, 'house.yaml'), LOOKS_HOUSE);
const server = serveEditor(() => new Map([['doors', folder], ['tight', tight], ['looks', look]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
});
const errors: string[] = [];

const open = async (page: Page) => {
  await page.goto(`${server.url}?example=doors&view=plan&floor=main`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready && !(window as any).studio.ed.building);
};
const select = (page: Page) => page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.openingSel('main.walls[4]', 0)); });
const opening = (page: Page) => page.evaluate(() => (window as any).studio.ed.raw.floors[0].walls[4].openings[0]);
const steps = (page: Page) => page.evaluate(() => (window as any).studio.ed.history.undoStack.length as number);
const styleIs = (page: Page, v: unknown) => page.waitForFunction((v) => JSON.stringify((window as any).studio.ed.raw.floors[0].walls[4].openings[0].style ?? null) === v, JSON.stringify(v));
const settled = (page: Page) => page.waitForFunction(() => !(window as any).studio.ed.building);
const frames = (page: Page) => page.evaluate(() => new Promise<void>((res) => { let i = 0; const f = () => (++i > 5 ? res() : requestAnimationFrame(f)); requestAnimationFrame(f); }));

/** The plan's door symbol, enlarged. */
async function planShot(page: Page, name: string): Promise<void> {
  await settled(page);
  const box = await page.evaluate(() => {
    const g = [...document.querySelectorAll('.plan-door')].map((e) => e.getBoundingClientRect());
    const x = Math.min(...g.map((r) => r.left)), y = Math.min(...g.map((r) => r.top));
    return { x, y, width: Math.max(...g.map((r) => r.right)) - x, height: Math.max(...g.map((r) => r.bottom)) - y };
  });
  await page.screenshot({ path: join(shots, `${name}-plan.png`), clip: { x: Math.max(0, box.x - 70), y: Math.max(0, box.y - 60), width: box.width + 140, height: box.height + 120 } });
}

/** The door's moving and turning nodes in Render: where each stands. */
const doorPose = (page: Page) => page.evaluate(() => (window as any).studio.render.viewer.core._doors.map((d: any) => ({
  kind: d.kind, entity: d.entity, cur: d.cur, to: d.to, x: d.node.position.x, z: d.node.position.z, q: d.node.quaternion.toArray().map((n: number) => Math.round(n * 1000) / 1000) })));
const toggle = async (page: Page, on: boolean) => {
  await page.evaluate((on) => (window as any).studio.render.sim.toggle('binary_sensor.hall', on), on);
  await page.waitForFunction((on) => (window as any).studio.render.viewer.core._doors.every((d: any) => Math.abs(d.cur - (on ? 1 : 0)) < 0.002), on, { timeout: 60_000 });
};
async function render(page: Page): Promise<void> {
  await page.click('#render-button');
  await page.waitForFunction(() => { const r = (window as any).studio.render; return r.active && r.shown && r.shown === r.draftId() && r.viewer?.core?._doors?.length; }, null, { timeout: 90_000 });
  await page.evaluate(() => (window as any).studio.render.viewer.core._setFullWalls(true));
}
/** From the south (the side the door's `opens` names) and from the north. */
async function sides(page: Page, name: string, target: number[] = [3.5, 3, 1.1], polar = 62): Promise<void> {
  for (const [side, azimuth] of [['south', 205], ['north', 25]] as const) {
    await page.evaluate((at) => (window as any).studio.render.viewer.setCamera({ floor: 'main', distance: 4.6, ...at }), { target, azimuth, polar });
    await frames(page);
    await page.screenshot({ path: join(shots, `${name}-${side}.png`) });
  }
}

try {
  await looks(browser, String(server.url), shots, errors);
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'en' });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of (401|404|503)/.test(m.text())) errors.push(m.text()); });
  await open(page);

  for (const style of STYLES) {
    await select(page);
    const tile = page.locator(`#panel-body [data-style-picture="${style}"]`);
    await tile.waitFor();
    assert.ok(await tile.locator('svg rect').count() >= 2, `${style} has a picture`);
    const before = await steps(page), had = (await opening(page)).style ?? null;
    await tile.click();
    await styleIs(page, style);
    await settled(page);
    assert.equal(await steps(page), before + 1, 'one step');
    assert.equal(await page.locator(`#panel-body [data-style-picture="${style}"]`).getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#panel-body [data-style-pick]').inputValue(), style);
    await page.evaluate(() => (window as any).studio.ed.undo());
    await styleIs(page, had);
    await page.evaluate(() => (window as any).studio.ed.redo());
    await styleIs(page, style);
    await select(page);
    await settled(page);
    if (style === 'double') assert.equal(await page.locator('#panel-body [data-flip="hinge"]').count(), 0);
    if (style === 'pocket') assert.equal(await page.locator('#panel-body [data-flip="swing"]').count(), 0);
    await page.screenshot({ path: join(shots, `${style}-inspector.png`) });
    await planShot(page, style);
    assert.equal(await page.locator('.plan-door-slide').count() > 0, style !== 'double');

    await render(page);
    const shut = await doorPose(page);
    assert.deepEqual(shut.map((d: any) => [d.kind, d.entity]), style === 'double' ? [['door', 'binary_sensor.hall'], ['door', 'binary_sensor.hall']] : [['slide', 'binary_sensor.hall']]);
    await sides(page, `${style}-shut`);
    await toggle(page, true);
    const opened = await doorPose(page);
    for (const [i, d] of opened.entries()) {
      if (d.kind === 'slide') assert.ok(Math.abs(d.x - shut[i]!.x) > 0.5 && Math.abs(d.z - shut[i]!.z) < 1e-6, `${style} slides along the wall`);
      else assert.notDeepEqual(d.q, shut[i]!.q, `${style} leaf ${i} turns`);
    }
    await sides(page, `${style}-open`);
    await toggle(page, false);
    // a tap (the card's way) moves both leaves together
    await page.evaluate(() => { const k = (window as any).studio.render.viewer.core; k._toggleDoor(k._doors[0]); });
    assert.ok((await doorPose(page)).every((d: any) => d.to === 1), `${style} opens together`);
    await page.click('.render-back');
    await page.waitForFunction(() => !(window as any).studio.render.active);
  }

  // another kind takes the style off in the same step: a door's style is no window's
  await select(page);
  const styled = (await opening(page)).style, count = await steps(page);
  await page.locator('#panel-body .seg button', { hasText: /^Window$/ }).first().click();
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls[4].openings[0].type === 'window');
  assert.deepEqual([(await opening(page)).style, await steps(page)], [undefined, count + 1], 'a plain window, one step');
  await page.evaluate(() => (window as any).studio.ed.undo());
  await styleIs(page, styled);

  // the Leaves choice of a double door, one step
  await select(page);
  await page.locator('#panel-body [data-style-picture="double"]').click();
  await styleIs(page, 'double');
  await select(page);
  const before = await steps(page);
  await page.locator('#panel-body [data-leaf-pick]').selectOption('half-glass');
  await styleIs(page, { like: 'half-glass', leaves: 2 });
  assert.equal(await steps(page), before + 1);
  await select(page);
  assert.equal(await page.locator('#panel-body [data-leaf-pick]').inputValue(), 'half-glass');
  await planShot(page, 'french');
  await render(page);
  await sides(page, 'french-shut');
  await toggle(page, true);
  await sides(page, 'french-open');
  await toggle(page, false);
  // the floor view's cut walls
  await page.evaluate(() => { const k = (window as any).studio.render.viewer.core; k._setFullWalls(false); });
  await frames(page);
  await page.screenshot({ path: join(shots, 'french-cut.png') });
  await page.click('.render-back');

  // the direction control, one step; a narrow double door and a pocket door without room get a note, not a refusal
  await select(page);
  await page.locator('#panel-body [data-style-picture="pocket"]').click();
  await styleIs(page, 'pocket');
  await select(page);
  assert.equal(await page.locator('#panel-body [data-door-note]').count(), 0);
  await page.locator('#panel-body [data-flip="hinge"]').click();
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls[4].openings[0].door.hinge === 'end');
  await planShot(page, 'pocket-other-way');
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => { d.set(['floors', 0, 'walls', 4, 'openings', 0, 'offset'], 0.4); d.set(['floors', 0, 'walls', 4, 'openings', 0, 'door', 'hinge'], 'start'); }));
  await select(page);
  await page.locator('#panel-body [data-door-note="pocket-room"]').waitFor();
  await page.screenshot({ path: join(shots, 'pocket-note.png') });
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'walls', 4, 'openings', 0, 'width'], 0.8)));
  await select(page);
  await page.locator('#panel-body [data-style-picture="double"]').click();
  await styleIs(page, 'double');
  await select(page);
  await page.locator('#panel-body [data-door-note="double-narrow"]').waitFor();
  assert.equal((await opening(page)).width, 0.8);
  assert.match(await page.evaluate(() => (window as any).studio.ed.doc.toString()) as string, /^# A made-up house/);

  // a leaf that only fits the other way is turned there by itself, in the same step (#778)
  await page.locator('#panel-body [data-way="hinged"]').click();
  await styleIs(page, null);
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'walls', 4, 'openings', 0, 'offset'], 0.4)));
  await select(page);
  const turned = await steps(page);
  await page.locator('#panel-body [data-way="sliding"]').click();
  await styleIs(page, 'sliding');
  assert.deepEqual([(await opening(page)).door.hinge, (await opening(page)).door.name, await steps(page)], ['end', 'Hall', turned + 1]);
  await select(page);
  assert.equal(await page.locator('#panel-body [data-door-note]').count(), 0);

  // a phone, in both languages: every picture inside the screen
  for (const lang of ['en', 'sv']) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate((l) => localStorage.setItem('home-studio:language', l), lang);
    await open(page);
    await select(page);
    const tile = page.locator('#panel-body [data-style-picture="patio"]');
    await tile.waitFor({ state: 'attached' });
    await tile.evaluate((e) => { for (let p: any = e; p; p = p.parentElement) if (p.hidden) p.hidden = false; e.closest('.style-pictures')!.scrollIntoView({ block: 'center' }); });
    const wide = await page.locator('#panel-body .style-pictures button').evaluateAll((bs) => bs.map((b) => b.getBoundingClientRect()).filter((r) => r.width > 0 && (r.left < 0 || r.right > 390)).length);
    assert.equal(wide, 0, 'no picture outside the screen');
    await page.screenshot({ path: join(shots, `phone-${lang}.png`) });
    await tile.click();
    await styleIs(page, 'patio');
    await page.evaluate(() => (window as any).studio.ed.undo());
  }
  // #778: every way can be chosen for a door filling its wall, and the advice offers what fits
  for (const [lang, width, height] of [['en', 1440, 900], ['sv', 390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await page.evaluate((l) => localStorage.setItem('home-studio:language', l), lang);
    await page.goto(`${server.url}?example=tight&view=plan&floor=main`);
    await page.waitForFunction(() => (window as any).studio?.ed.ready && !(window as any).studio.ed.building);
    const pick = () => page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.openingSel('main.walls[6]', 0)); });
    const door = () => page.evaluate(() => (window as any).studio.ed.raw.floors[0].walls[6].openings[0]);
    const becomes = (style: unknown) => page.waitForFunction((v) => JSON.stringify((window as any).studio.ed.raw.floors[0].walls[6].openings[0].style ?? null) === v, JSON.stringify(style));
    const press = async (selector: string) => {
      const b = page.locator(`#panel-body ${selector}`);
      await b.waitFor({ state: 'attached' });
      // a phone's sheet starts closed
      await b.evaluate((e) => { for (let p: any = e; p; p = p.parentElement) { if (p.hidden) p.hidden = false; if (p.tagName === 'DETAILS') p.open = true; } e.scrollIntoView({ block: 'center' }); });
      await b.click();
    };
    await pick();
    for (const [way, style] of [['pocket', 'pocket'], ['double', 'double'], ['bypass', 'bypass'], ['sliding', 'sliding']] as const) {
      const before = await steps(page);
      await press(`[data-way="${way}"]`);
      await becomes(style);
      await pick();
      assert.equal(await steps(page), before + 1, `${way}: one step`);
      assert.equal(await page.locator(`#panel-body [data-way="${way}"]`).getAttribute('aria-pressed'), 'true');
      const d = await door();
      assert.deepEqual([d.width, d.offset, d.head], [1.8, 0.06, 1.94], 'its size is as it was');
    }
    await page.locator('#panel-body [data-door-note="slide-room"]').waitFor({ state: 'attached' });
    assert.equal(await page.locator('#panel-body [data-door-fix]').count(), 1);
    await page.locator('#panel-body [data-door-fix="bypass"]').evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await page.screenshot({ path: join(shots, `tight-advice-${width}.png`) });
    await planShot(page, `tight-sliding-${width}`);
    if (lang === 'en') {
      await render(page);
      await sides(page, 'tight-sliding-shut', [7.8, 3.65, 1], 32);
      await page.click('.render-back');
      await page.waitForFunction(() => !(window as any).studio.render.active);
      await pick();
    }
    await press('[data-door-fix="bypass"]');
    await becomes('bypass');
    await pick();
    await settled(page);
    assert.equal(await page.locator('#panel-body [data-door-note]').count(), 0);
    assert.ok(await page.locator('.plan-door-slide').count() > 0, 'a sliding symbol');
    await planShot(page, `tight-bypass-${width}`);
    await page.screenshot({ path: join(shots, `tight-bypass-${width}.png`) });
    if (lang === 'en') {
      await render(page);
      await sides(page, 'tight-bypass-shut', [7.8, 3.65, 1], 32);
      await page.evaluate(() => { const k = (window as any).studio.render.viewer.core; k._toggleDoor(k._doors[0]); });
      await page.waitForFunction(() => (window as any).studio.render.viewer.core._doors.every((d: any) => Math.abs(d.cur - 1) < 0.002), null, { timeout: 60_000 });
      await sides(page, 'tight-bypass-open', [7.8, 3.65, 1], 32);
      await page.click('.render-back');
      await page.waitForFunction(() => !(window as any).studio.render.active);
      // a narrower preset works on a door that already stands tight (the centre stays)
      await pick();
      await press('.op-presets [data-preset="Double door"]');
      await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls[6].openings[0].width === 1.6);
      assert.equal((await door()).offset, 0.16);
      await page.evaluate(() => (window as any).studio.ed.undo());
      // Search leads to the row
      await pick();
      await page.keyboard.press('ControlOrMeta+k');
      await page.keyboard.type('sliding door');
      await page.getByText('How the door opens', { exact: false }).first().click();
      await page.waitForFunction(() => document.activeElement?.closest('.door-opens') !== null && document.activeElement !== document.body);
    }
  }
  assert.deepEqual(errors, []);
  console.log(`door-leaves: passed; screenshots in ${shots}`);
} finally {
  await browser.close();
  server.stop(true);
}
