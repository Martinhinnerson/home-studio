// #386: light levels on the plan and the lamp's Light fields. The switch is off by default and stays in the
// browser; walls block light until a door is drawn open; the fields write through lamp.set and keep comments and
// bindings; the Devices tool places a strip with two clicks. Run with bun test/browser/lighting.ts.
// Screenshots: LIGHTING_SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, track } from './guard.ts';

deadline(180000);
const dir = await mkdtemp(join(tmpdir(), 'lighting-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.LIGHTING_SHOTS ?? join(dir, 'shots');
await mkdir(shots, { recursive: true });
await writeFile(join(dir, 'house.yaml'), `house: Lighting   # keep me
site: {ground: false}
defaults: {wall: 0.12, outer_wall: 0.2}
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [9, 0], outer: true}
      - {from: [9, 0], to: [9, 5], outer: true}
      - {from: [9, 5], to: [0, 5], outer: true}
      - {from: [0, 5], to: [0, 0], outer: true}
      - {from: [5, 0], to: [5, 5], openings: [{type: door, offset: 2, width: 1}]}
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0.1, 0.1, 4.94, 4.9]]}
      - {key: hall, name: Hall, rects: [[5.06, 0.1, 8.9, 4.9]]}
    lamps:
      - {entity: light.kitchen, kind: spots, points: [[1.3, 1.3], [3.6, 1.3], [1.3, 3.7], [3.6, 3.7]], lumens: 800}   # over the worktop
      - {entity: light.table, kind: pendant, at: [2.5, 2.5]}
`);
const server = serveEditor(() => new Map([['lighting', dir]]));
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  const open = async () => {
    await page.goto(server.url + '?example=lighting&view=plan');
    await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
  };
  await open();
  const ready = () => page.waitForFunction(() => (window as any).studio.ed.ready);
  const card = page.locator('.light-card');
  const cell = async (room: string, cls: string) => (await card.locator(`tr[data-room="${room}"] td.${cls}`).innerText()).split('\n')[0];
  const lamps = () => page.evaluate(() => (window as any).studio.ed.raw.floors[0].lamps);
  const text = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  const clickAt = async (x: number, y: number) => {
    const p = await page.evaluate(([x, y]) => {
      const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
      return { x: u + r.left, y: v + r.top };
    }, [x, y]);
    await page.mouse.click(p.x, p.y);
  };
  const overlay = () => page.evaluate(() => (window as any).studio.ed.overlay.layers.has('lighting') as boolean);
  const avgAbove = (room: string, over: number) => page.waitForFunction(([room, over]) =>
    Number(document.querySelector(`.light-card tr[data-room=${room}] td.avg`)?.firstChild?.textContent) > (over as number), [room, over] as const);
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

  assert.equal(await isOn('light'), 'false');
  await press('light');
  await card.waitFor({ state: 'visible' });
  await page.waitForFunction(() => (window as any).studio.ed.overlay.layers.has('lighting'));
  assert.equal(await card.getAttribute('data-lamps'), '1');
  assert.match(await card.innerText(), /1 of 2 lamps have no output/);
  const kitchen = Number(await cell('kitchen', 'avg'));
  assert(kitchen > 50 && kitchen < 500, `kitchen ${kitchen}`);
  assert.equal(await cell('hall', 'avg'), '–', 'a closed door keeps the hall dark');
  assert.equal(await cell('kitchen', 'target'), '300–500');
  await card.locator('summary', { hasText: 'What this assumes' }).click();
  assert.match(await card.innerText(), /no daylight/);
  await card.locator('summary', { hasText: 'What this assumes' }).click();
  assert.equal(await text(), before, 'the switch writes nothing');
  assert.equal(await page.evaluate(() => (window as any).studio.ed.history.canUndo), false);

  // the coverage overlay and this one do not show together
  await press('coverage');
  await card.waitFor({ state: 'hidden' });
  assert.deepEqual([await isOn('light'), await isOn('coverage')], ['false', 'true']);
  await press('light');
  assert.deepEqual([await isOn('light'), await isOn('coverage')], ['true', 'false']);
  await card.waitFor({ state: 'visible' });

  // a lamp's fields
  await clickAt(2.5, 2.5);
  await page.locator('#lamp-lumens').waitFor();
  await page.locator('#lamp-kelvin').fill('400');
  await page.locator('#lamp-kelvin').press('Tab');
  assert.match(await page.locator('.lamp-light [role=alert]:not(:empty)').innerText(), /At least 1000/);
  assert.equal(await text(), before);
  await page.locator('#lamp-kelvin').fill('2700');
  await page.locator('#lamp-kelvin').press('Enter');
  await ready();
  await page.locator('#lamp-lumens').fill('1500');
  await page.locator('#lamp-lumens').press('Enter');
  await ready();
  await avgAbove('kitchen', kitchen + 2);
  await page.locator('#lamp-beam').fill('120');
  await page.locator('#lamp-beam').press('Enter');
  await ready();
  await page.locator('#lamp-profile').selectOption('downlight-60');
  await ready();
  assert.deepEqual((await lamps())[1], { entity: 'light.table', kind: 'pendant', at: [2.5, 2.5], kelvin: 2700, lumens: 1500, beam: 120, profile: 'downlight-60' });
  assert((await text()).includes('# over the worktop'));
  assert.equal(await card.getAttribute('data-lamps'), '2');

  // an open door lets the kitchen's light into the hall
  await page.evaluate(() => {
    const ed = (window as any).studio.ed;
    ed.edit((d: any) => d.set(['floors', 0, 'walls', 4, 'openings', 0, 'door'], { open: 90 }));
  });
  await ready();
  await page.waitForFunction(() => document.querySelector('.light-card tr[data-room=hall] td.avg')?.firstChild?.textContent !== '–');
  await page.evaluate(() => (window as any).studio.ed.undo());
  await ready();
  await page.waitForFunction(() => document.querySelector('.light-card tr[data-room=hall] td.avg')?.firstChild?.textContent === '–');

  // place a strip with two clicks, then give it its output
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await page.keyboard.press('v');
  await page.keyboard.press('b');
  await page.locator('#tool-options [aria-label="Placement kind"]').selectOption('strip');
  await clickAt(6, 1);
  await clickAt(8, 1);
  await page.locator('#lamp-lm_m').waitFor();
  await ready();
  assert.equal((await lamps())[2].kind, 'strip');
  assert.equal((await lamps())[2].points.length, 2);
  assert.equal(await cell('hall', 'avg'), '–');
  await page.locator('#lamp-lm_m').fill('600');
  await page.locator('#lamp-lm_m').press('Enter');
  await ready();
  await avgAbove('hall', 1);
  await page.locator('#lamp-dir').selectOption('out');
  await ready();
  await page.locator('#lamp-out').selectOption('n');
  await ready();
  assert.deepEqual([(await lamps())[2].dir, (await lamps())[2].out, (await lamps())[2].lm_m], ['out', 'n', 600]);
  // the lights of its parts (#966): written in order, taken away when emptied
  await page.locator('#lamp-segments').fill('light.part_a, light.part_b');
  await page.locator('#lamp-segments').press('Enter');
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors.some((f: any) => f.lamps?.some((l: any) => l.segments?.join() === 'light.part_a,light.part_b')));
  await page.locator('#lamp-segments').fill('');
  await page.locator('#lamp-segments').press('Enter');
  await page.waitForFunction(() => !(window as any).studio.ed.raw.floors.some((f: any) => f.lamps?.some((l: any) => l.segments)));
  await page.locator('#lamp-dir').selectOption('down');
  await ready();
  assert.equal((await lamps())[2].dir, undefined);
  assert.equal((await lamps())[2].out, undefined);

  // not in other views
  await page.keyboard.press('3');
  await card.waitFor({ state: 'hidden' });
  assert.equal(await overlay(), false);
  await page.keyboard.press('2');
  await card.waitFor({ state: 'visible' });
  assert(!(await text()).includes('light-levels'), 'the view setting is not in the file');

  // pictures: light, dark, phone (after the camera has flown back to the plan)
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(shots, 'light.png') });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await page.screenshot({ path: join(shots, 'dark.png') });

  // the choice is remembered in this browser
  await page.evaluate(() => (window as any).studio.ed.drafts.flush());
  await open();
  await card.waitFor({ state: 'visible' });
  assert.equal(await isOn('light'), 'true');
  await card.getByRole('button', { name: 'Hide light levels' }).click();
  await card.waitFor({ state: 'hidden' });
  assert.equal(await isOn('light'), 'false');
  assert.equal(await overlay(), false);

  await press('light');
  await page.setViewportSize({ width: 375, height: 740 });
  await card.waitFor({ state: 'visible' });
  await page.keyboard.press('Home');
  await page.waitForTimeout(500);
  const size = (await card.boundingBox())!;
  assert(size.x >= 0 && size.x + size.width <= 375, 'the card fits the phone');
  await page.screenshot({ path: join(shots, 'phone.png') });
  assert.deepEqual(errors, []);
  console.log('lighting: ok');
} finally {
  await browser.close();
  server.stop(true);
}
