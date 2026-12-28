// #323: walk round and link. bun test/browser/walk-link.ts (installed Chrome or CHROME_PATH). A fake Home Assistant and a
// made-up house: on a phone, a lamp worked by hand, several changes at once, no, a timeout, a break in the connection,
// undo and skip; that nothing is linked without a yes and nothing is sent; Swedish and dark; inside Home Assistant's
// panel; without Home Assistant. Screenshots go to KEEP_PNG.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium, serveEditor, track, type Page } from './guard.ts';
import { FAKE_TOKEN, startFakeHa } from '../ha-fake.ts';

delete process.env.HA_URL;
delete process.env.HA_TOKEN;
process.env.HOME_STUDIO_CONFIG = mkdtempSync(join(tmpdir(), 'walk-config-'));
const shots = process.env.KEEP_PNG ?? mkdtempSync(join(tmpdir(), 'walk-shots-'));
mkdirSync(shots, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'walk-house-'));
const HOUSE = `# made up
house: Walk fixture
site: {ground: false}
floors:
  - id: ground
    name: Ground floor
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0]}
      - {from: [8, 0], to: [8, 5]}
      - {from: [8, 5], to: [0, 5], openings: [{id: front, type: door, offset: 5, width: 0.9, door: {name: Front door}}]}
      - {from: [0, 5], to: [0, 0]}
      - {from: [5, 0], to: [5, 5]}
    rooms:
      - {key: living, name: Living room, area: living_room, rects: [[0, 0, 5, 5]], floor: wood_floor}
      - {key: kitchen, name: Kitchen, area: kitchen, rects: [[5, 0, 8, 5]], floor: floor_tiles}
    lamps:
      - {id: ceiling, kind: ceiling, at: [2.5, 2.5], name: Ceiling lamp}   # the big one
      - {id: spots, kind: spots, points: [[6, 1], [7, 1]], name: Kitchen spots}
      - {id: hall, entity: light.hall, kind: ceiling, at: [1, 1], name: Hall lamp}
`;
writeFileSync(join(dir, 'house.yaml'), HOUSE);
const fake = track(startFakeHa(FAKE_TOKEN, { full: true }));
const server = serveEditor(() => new Map([['home', dir]]), 0, true);
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
const errors: string[] = [];
const open = async (o: { width: number; height: number; phone?: boolean; dark?: boolean; sv?: boolean; clock?: boolean }): Promise<Page> => {
  const ctx = await browser.newContext({ viewport: { width: o.width, height: o.height }, colorScheme: o.dark ? 'dark' : 'light', ...(o.phone ? { hasTouch: true, isMobile: true } : {}) });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  if (o.sv) await page.addInitScript(() => localStorage.setItem('home-studio:language', 'sv'));
  await page.goto(`${server.url}?example=home&view=plan`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  return page;
};
const walk = async (page: Page) => { await page.waitForFunction(() => !(document.querySelector('#menu-walk') as HTMLElement).hidden); await page.evaluate(() => (document.querySelector('#menu-walk') as HTMLElement).click()); await page.waitForSelector('#walk-link'); };
const text = (page: Page) => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const phase = (page: Page, p: string) => page.waitForSelector(`.walk-card[data-phase=${p}]`);
const name = (page: Page) => page.locator('.walk-name').innerText();
const act = (page: Page, a: string) => page.locator(`#walk-link [data-act=${a}]`).first().click();
const offers = (page: Page) => page.locator('.walk-offers li').evaluateAll((l) => l.map((e) => (e as HTMLElement).dataset.entity));
const shot = (page: Page, n: string) => page.screenshot({ path: join(shots, `${n}.png`) });

try {
  // nothing set up: the panel says so
  let page = await open({ width: 1280, height: 860 });
  await walk(page);
  await page.waitForSelector('#walk-link [data-act=connect]');
  assert.match(await page.locator('#walk-link').innerText(), /no contact with Home Assistant/);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#walk-link').count(), 0);
  await page.context().close();

  process.env.HA_URL = fake.url;
  process.env.HA_TOKEN = FAKE_TOKEN;
  page = await open({ width: 390, height: 844, phone: true });
  await walk(page);
  await phase(page, 'away');
  // changes on the way there are not listened to
  fake.push('light.kitchen_spots', 'on');
  assert.equal(await name(page), 'Ceiling lamp');
  assert.match(await page.locator('.walk-where').innerText(), /Living room · Ground floor/);
  await page.waitForFunction(() => (window as any).studio.ed.selection?.uid === 'ceiling');
  await shot(page, 'phone-away');
  await act(page, 'here');
  await phase(page, 'listening');
  await shot(page, 'phone-listening');
  assert.deepEqual(await offers(page), []);

  // one lamp: suggested, and linked only by the yes
  fake.push('light.living_room_ceiling', 'off');
  fake.push('sensor.kitchen_temperature', '22');
  await phase(page, 'heard');
  assert.deepEqual(await offers(page), ['light.living_room_ceiling']);
  assert.match(await page.locator('.walk-offers').innerText(), /Living room ceiling[\s\S]*on → off/);
  assert.equal(await text(page), HOUSE, 'nothing is linked by itself');
  await shot(page, 'phone-one');
  const fits = await page.evaluate(() => { const r = document.querySelector('#walk-link')!.getBoundingClientRect(); return [r.left >= 0, r.right <= innerWidth, r.bottom <= innerHeight + 1, r.top > innerHeight * 0.35, [...document.querySelectorAll<HTMLElement>('.walk-card button')].every((b) => b.offsetHeight >= 44), document.documentElement.scrollWidth <= innerWidth]; });
  assert.deepEqual(fits, [true, true, true, true, true, true], 'the sheet fits, the plan stays in sight, the buttons take a thumb');
  await act(page, 'link');
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].lamps[0].entity === 'light.living_room_ceiling');
  const linked = HOUSE.replace('name: Ceiling lamp}', 'name: Ceiling lamp, entity: light.living_room_ceiling}');
  assert.equal(await text(page), linked, 'only that word changes, comments stay');
  // undo from the sheet, then again
  await act(page, 'undo');
  assert.equal(await text(page), HOUSE);

  // the front door is in the same room: no walking, and a motion sensor on the way is not it
  await page.locator('.walk-list summary').click();
  await page.locator('.walk-pick', { hasText: 'Front door' }).click();
  assert.equal(await name(page), 'Front door');
  await phase(page, 'listening');
  fake.push('binary_sensor.hall_motion', 'off');
  await page.waitForTimeout(400);
  await phase(page, 'listening');
  fake.push('binary_sensor.front_door', 'on');
  fake.push('binary_sensor.front_door', 'off');
  await phase(page, 'heard');
  assert.deepEqual(await offers(page), ['binary_sensor.front_door']);
  await act(page, 'link');
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls[2].openings[0].door.entity === 'binary_sensor.front_door');

  // the kitchen: several at once, its own room first; once more keeps the one that changed both times
  await page.locator('.walk-pick', { hasText: 'Kitchen spots' }).click();
  await phase(page, 'away');
  await act(page, 'here');
  await phase(page, 'listening');
  fake.push('switch.kitchen_fan', 'on');
  fake.push('light.living_room_ceiling', 'on');
  fake.push('light.hall', 'on');
  fake.push('light.kitchen_spots', 'off');
  await phase(page, 'heard');
  assert.equal((await offers(page))[0], 'light.kitchen_spots');
  assert.deepEqual([...await offers(page)].sort(), ['light.kitchen_spots', 'light.living_room_ceiling', 'switch.kitchen_fan'], 'what is linked already is not offered');
  await shot(page, 'phone-several');
  const seen = await page.evaluate(() => { const { ed } = (window as any).studio, [x, y] = ed.vp.toScreen([6.5, 1, 0]), v = ed.vp.el.getBoundingClientRect(); return [x + v.left, y + v.top, document.querySelector('#walk-link')!.getBoundingClientRect().top]; });
  assert.ok(seen[0]! > 0 && seen[0]! < 390 && seen[1]! > 100 && seen[1]! < seen[2]!, `the thing is in sight above the sheet: ${seen}`);
  await act(page, 'again');
  await phase(page, 'listening');
  fake.push('light.kitchen_spots', 'on');
  await phase(page, 'heard');
  assert.deepEqual(await offers(page), ['light.kitchen_spots']);
  assert.match(await page.locator('.walk-offers').innerText(), /changed both times/);

  // no: it is not offered again for this one; then a break in the connection, whose changes are no sign
  await act(page, 'reject');
  await phase(page, 'listening');
  fake.push('light.kitchen_spots', 'off');
  await page.waitForTimeout(400);
  await phase(page, 'listening');
  fake.dropClients();
  fake.set('switch.kitchen_fan', 'off');
  await phase(page, 'off');
  await phase(page, 'listening');
  assert.deepEqual(await offers(page), []);
  // only something linked already: said, not offered
  fake.push('light.hall', 'off');
  await page.waitForFunction(() => /Only Hall light changed/.test(document.querySelector('.walk-status')?.textContent ?? ''));
  assert.deepEqual(await offers(page), []);
  await act(page, 'again');

  // nothing in a minute: a timeout, and listening again
  await page.evaluate(() => { const real = Date.now, at = real(); Date.now = () => real() + 61_000 + (real() - at) * 0; });
  await phase(page, 'timeout');
  await shot(page, 'phone-timeout');
  await act(page, 'again');
  await phase(page, 'listening');
  // passed over, and marked as not there
  await act(page, 'skip');
  assert.equal(await name(page), 'Ceiling lamp');
  await act(page, 'mark');
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].lamps[0].ha === 'none');
  await page.waitForSelector('#walk-link [data-act=rest]');
  assert.match(await page.locator('#walk-link').innerText(), /The rest were skipped/);
  await act(page, 'rest');
  assert.equal(await name(page), 'Kitchen spots');
  assert.equal(await page.evaluate(() => (window as any).studio.ed.raw.floors[0].lamps[1].entity ?? null), null);
  await act(page, 'close');
  assert.equal(await page.locator('#walk-link').count(), 0);
  await page.context().close();
  assert.deepEqual(fake.calls, [], 'nothing is sent to Home Assistant');

  // Swedish and dark; the way in from "Not linked to Home Assistant"
  page = await open({ width: 1280, height: 860, dark: true, sv: true });
  await page.click('#panel-tabs [data-tab=house]');
  await page.locator('.missing > summary').click();
  await page.locator('.missing [data-act=walk]').click();
  await phase(page, 'away');
  assert.match(await page.locator('#walk-link').innerText(), /Gå runt och länka[\s\S]*Jag är där/);
  await act(page, 'here');
  await phase(page, 'listening');
  fake.push('light.living_room_ceiling', 'off');
  fake.push('light.kitchen_spots', 'on');
  await phase(page, 'heard');
  await shot(page, 'desktop-sv-dark');
  // a thing chosen on the plan is the next one to work
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'ground.lamps[1]' })); });
  await page.waitForFunction(() => document.querySelector('.walk-name')?.textContent === 'Kitchen spots');
  await page.context().close();
  assert.deepEqual(errors, []);
  console.log('walk-link: ok', shots);
} finally {
  await browser.close();
  server.stop(true);
  fake.stop();
}
