// Doors with two leaves and doors that slide (#357) in Chrome:
//   bun test/browser/door-leaves.ts   (installed Chrome or CHROME_PATH; SHOTS=<folder> keeps the screenshots)
// Each style picked by its picture in the inspector, one undo step each, its plan symbol, its leaves in Render shut
// and open from a simulated contact sensor seen from both sides, the Leaves choice, the direction control, the fit
// notes, and the picker at phone width in English and Swedish. A made-up house.
import { strict as assert } from 'node:assert';
import { mkdirSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, stepTimeout, type Page } from './guard.ts';

deadline(420_000);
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
const STYLES = ['double', 'sliding', 'pocket', 'patio', 'bypass'] as const;
const shots = process.env.SHOTS ?? join(import.meta.dir, '../../out/door-leaves-shots');
mkdirSync(shots, { recursive: true });
const folder = await mkdtemp(join(tmpdir(), 'door-leaves-'));
await Bun.write(join(folder, 'house.yaml'), HOUSE);
const server = serveEditor(() => new Map([['doors', folder]]));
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
async function sides(page: Page, name: string): Promise<void> {
  for (const [side, azimuth] of [['south', 205], ['north', 25]] as const) {
    await page.evaluate((azimuth) => (window as any).studio.render.viewer.setCamera({ floor: 'main', target: [3.5, 3, 1.1], distance: 4.6, azimuth, polar: 62 }), azimuth);
    await frames(page);
    await page.screenshot({ path: join(shots, `${name}-${side}.png`) });
  }
}

try {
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
  assert.deepEqual(errors, []);
  console.log(`door-leaves: passed; screenshots in ${shots}`);
} finally {
  await browser.close();
  server.stop(true);
}
