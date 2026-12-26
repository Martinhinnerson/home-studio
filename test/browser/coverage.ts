// #392: sensor coverage on the plan. The switch (Studies, #756; it was the Devices tool's) is off by
// default, shows the overlay and per-room percent on a floor in Plan, stays in the browser and never in the house file; the Properties panel
// sets field of view, range and direction of a motion sensor and a camera.
// Run with bun test/browser/coverage.ts. Screenshots: COVERAGE_SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, track } from './guard.ts';

deadline(180000);
const dir = await mkdtemp(join(tmpdir(), 'coverage-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.COVERAGE_SHOTS ?? join(dir, 'shots');
await mkdir(shots, { recursive: true });
await writeFile(join(dir, 'house.yaml'), `house: Coverage   # keep me
site: {ground: false}
defaults: {wall: 0.12, outer_wall: 0.2}
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [9, 0], outer: true}
      - {from: [9, 0], to: [9, 4], outer: true}
      - {from: [9, 4], to: [7, 6], outer: true}   # at an angle
      - {from: [7, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
      - {from: [5, 0], to: [5, 6], openings: [{type: door, offset: 2.4, width: 1}]}
    rooms:
      - {key: living, name: Living room, rects: [[0.1, 0.1, 4.94, 5.9]]}
      - {key: study, name: Study, points: [[5.06, 0.1], [8.9, 0.1], [8.9, 3.96], [6.96, 5.9], [5.06, 5.9]]}
    motion:
      - {room: living, at: [0.3, 0.3], entity: binary_sensor.living_motion}   # in the corner
    devices:
      - {type: box, kind: camera, at: [8.6, 0.4], size: [0.15, 0.15, 0.1], z: 2.2, entity: camera.study}
`);
const server = serveEditor(() => new Map([['coverage', dir]]));
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  const open = async () => {
    await page.goto(server.url + '?example=coverage&view=plan');
    await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
  };
  await open();
  const ready = () => page.waitForFunction(() => (window as any).studio.ed.ready);
  const card = page.locator('.coverage-card');
  const pct = async (room: string) => Number((await card.locator(`tr[data-room="${room}"] td`).innerText()).replace('%', ''));
  const raw = () => page.evaluate(() => (window as any).studio.ed.raw.floors[0]);
  const text = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  const clickAt = async (x: number, y: number) => {
    const p = await page.evaluate(([x, y]) => {
      const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
      return { x: u + r.left, y: v + r.top };
    }, [x, y]);
    await page.mouse.click(p.x, p.y);
  };
  const overlay = () => page.evaluate(() => (window as any).studio.ed.overlay.layers.has('coverage') as boolean);
  /** Something with the Studies list open; it is closed again. */
  const inList = async <T>(act: () => Promise<T>): Promise<T> => {
    if (await page.locator('#studies-list').isHidden()) await page.locator('#studies-button').click();
    const out = await act();
    if (await page.locator('#studies-list').isVisible()) await page.locator('#studies-button').click();
    return out;
  };
  const press = (id: string) => inList(() => page.locator(`#studies-list [data-study=${id}]`).click());
  const isOn = (id: string) => inList(() => page.locator(`#studies-list [data-study=${id}]`).getAttribute('aria-pressed'));
  const before = await text();

  // off by default
  await page.keyboard.press('b');
  await page.locator('#tool-options [aria-label="Device category"]').waitFor();
  assert.equal(await page.locator('#tool-options input[type=checkbox]').count(), 0, 'the Devices tool places; what is shown is in Studies');
  assert.equal(await card.isVisible(), false);
  assert.equal(await overlay(), false);

  assert.equal(await isOn('coverage'), 'false');
  await press('coverage');
  await card.waitFor({ state: 'visible' });
  assert.equal(await isOn('coverage'), 'true');
  await page.waitForFunction(() => (window as any).studio.ed.overlay.layers.has('coverage'));
  assert.equal(await card.getAttribute('data-sensors'), '2');
  const living = await pct('living'), study = await pct('study');
  assert(living > 30 && living < 101, `living ${living}`);
  assert(study > 30 && study < 101, `study ${study}`);
  await card.locator('summary', { hasText: 'What this assumes' }).click();
  assert.match(await card.innerText(), /furniture, ceiling height/);
  await card.locator('summary', { hasText: 'What this assumes' }).click();
  assert.equal(await text(), before, 'the switch writes nothing');
  assert.equal(await page.evaluate(() => (window as any).studio.ed.history.canUndo), false);

  // select the motion sensor: its fields, then narrow its view
  await clickAt(0.3, 0.3);
  await page.locator('#sensor-fov').waitFor();
  assert.equal(await page.locator('#sensor-fov').getAttribute('placeholder'), '90');
  await page.waitForFunction(() => (document.querySelector('.coverage-card') as HTMLElement).dataset.selected === 'main.motion[0]');
  await page.locator('#sensor-fov').fill('400');
  await page.locator('#sensor-fov').press('Tab');
  assert.match(await page.locator('.coverage-fields [role=alert]').first().innerText(), /At most 360/);
  assert.equal(await text(), before);
  await page.locator('#sensor-fov').fill('30');
  await page.locator('#sensor-fov').press('Enter');
  await ready();
  await page.waitForFunction((was) => Number(document.querySelector('.coverage-card tr[data-room=living] td')?.textContent!.replace('%', '')) < was - 10, living);
  await page.locator('#sensor-range').fill('350 cm');
  await page.locator('#sensor-range').press('Enter');
  await ready();
  await page.locator('#sensor-facing').fill('45');
  await page.locator('#sensor-facing').press('Enter');
  await ready();
  await page.locator('#sensor-type').selectOption('mmwave');
  await ready();
  assert.deepEqual((await raw()).motion[0], { room: 'living', at: [0.3, 0.3], entity: 'binary_sensor.living_motion', fov: 30, range: 3.5, facing: 45, kind: 'mmwave' });
  assert((await text()).includes('# in the corner'));

  // with the Select tool, nothing or the camera selected: coverage still shows, and its Properties have the same switch
  await page.keyboard.press('v');
  await page.waitForFunction(() => !document.querySelector('#tool-options [aria-label="Device category"]'));
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await page.waitForFunction(() => (document.querySelector('.coverage-card') as HTMLElement).dataset.selected === '');
  assert.equal(await card.isVisible(), true);
  await clickAt(8.6, 0.4);
  await page.locator('.coverage-fields #sensor-facing').waitFor();
  assert.equal(await page.locator('#sensor-type').count(), 0);
  await page.waitForFunction(() => !!(document.querySelector('.coverage-card') as HTMLElement).dataset.selected);
  const link = page.locator('.coverage-fields [data-coverage-toggle]');
  await link.uncheck();
  await card.waitFor({ state: 'hidden' });
  assert.equal(await isOn('coverage'), 'false');
  await link.check();
  await card.waitFor({ state: 'visible' });
  assert.equal(await isOn('coverage'), 'true');
  await page.locator('#sensor-facing').fill('135');
  await page.locator('#sensor-facing').press('Enter');
  await ready();
  assert.equal((await raw()).devices[0].facing, 135);
  assert.equal((await raw()).devices[0].entity, 'camera.study');
  assert.deepEqual(await page.evaluate(() => (window as any).studio.ed.house.floors[0].devices[0].facing), 135);

  // not in other views, and not in the plan drawing
  await page.keyboard.press('3');
  await card.waitFor({ state: 'hidden' });
  assert.equal(await overlay(), false);
  await page.keyboard.press('2');
  await card.waitFor({ state: 'visible' });
  assert.equal(await page.locator('#plan-paper .coverage-card, #plan-paper [data-coverage]').count(), 0);
  assert(!(await text()).toLowerCase().includes('coverage:'), 'the view setting is not in the file');

  // pictures: light, dark, phone (after the camera has flown back to the plan)
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(shots, 'light.png') });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await page.screenshot({ path: join(shots, 'dark.png') });

  // the choice is remembered in this browser
  await page.evaluate(() => (window as any).studio.ed.drafts.flush());
  await open();
  await card.waitFor({ state: 'visible' });
  assert.equal(await isOn('coverage'), 'true');
  await card.getByRole('button', { name: 'Hide coverage' }).click();
  await card.waitFor({ state: 'hidden' });
  assert.equal(await isOn('coverage'), 'false');
  assert.equal(await overlay(), false);

  await press('coverage');
  await page.setViewportSize({ width: 375, height: 740 });
  await card.waitFor({ state: 'visible' });
  await page.keyboard.press('Home');
  await page.waitForTimeout(500);
  const size = (await card.boundingBox())!;
  assert(size.x >= 0 && size.x + size.width <= 375, 'the card fits the phone');
  await page.screenshot({ path: join(shots, 'phone.png') });
  assert.deepEqual(errors, []);
  console.log('coverage: ok');
} finally {
  await browser.close();
  server.stop(true);
}
