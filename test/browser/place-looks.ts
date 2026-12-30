// How a device looks in "Place devices" (#459): bun test/browser/place-looks.ts (installed Chrome or CHROME_PATH).
// A fake Home Assistant whose list is replaced by made-up lights and players, a made-up house and the server's
// scripted AI: suggested looks, another look before placing, "More…", linking to what is drawn, a strip, undo,
// "Change look…" in Properties, "Create with AI", and a phone in Swedish. Screenshots go to SHOTS when it is set.
import { answerAsks } from './ask.ts';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const config = mkdtempSync(join(tmpdir(), 'looks-config-'));
process.env.HOME_STUDIO_CONFIG = config;
const { chromium, deadline, serveEditor, track } = await import('./guard.ts');
type Page = import('./guard.ts').Page;
const { FAKE_TOKEN, startFakeHa } = await import('../ha-fake.ts');
deadline(180_000);

const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'looks-house-'));
copyFileSync(join(import.meta.dir, '../fixtures/place-looks/house.yaml'), join(dir, 'house.yaml'));

// never the owner's settings or instance
const fake = track(startFakeHa(FAKE_TOKEN, { full: true }));
process.env.HA_URL = fake.url;
process.env.HA_TOKEN = FAKE_TOKEN;
const server = serveEditor(() => new Map([['looks', dir]]), 0, true, undefined, false, { agent: { fake: true, claude: { bin: join(config, 'none') } } });
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });

/** [entity, name, device class]: all in the living room. */
const THINGS: [string, string, string?][] = [
  ['light.a_golvlampa', 'Golvlampa soffan'], ['light.b_desk', 'Desk light'], ['light.c_ceiling', 'Living room ceiling'], ['light.d_strip', 'LED strip shelf'],
  ['media_player.e_sonos', 'Sonos bookshelf', 'speaker'], ['media_player.f_apple', 'Apple TV', 'tv'], ['media_player.g_tv', 'Big screen', 'tv'],
];

const errors: string[] = [];
async function open(page: Page, query = '') {
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 404/.test(m.text())) errors.push(m.text()); });
  await answerAsks(page);
  await page.route('**/api/ha/snapshot*', async (route) => {
    const snap = await (await route.fetch()).json();
    const base = snap.entities[0];
    snap.devices = [];
    snap.entities = THINGS.map(([entity_id, name, device_class]) => ({ ...base, entity_id, name, domain: entity_id.split('.')[0], device_id: null, area_id: 'living_room', device_class: device_class ?? null,
      platform: 'demo', entity_category: null, hidden: false, disabled: false, has_state: true, unique_id: entity_id }));
    snap.areas = [{ ...snap.areas[0], area_id: 'living_room', name: 'Living room', aliases: [] }];
    snap.states = THINGS.map(([entity_id]) => ({ entity_id, state: 'off', attributes: {} }));
    await route.fulfill({ json: snap });
  });
  await page.goto(`${server.url}?example=looks&view=plan${query}`);
  await ready(page);
  await page.locator('#tools [data-tool=devices]').click();
  await page.locator('.place-guide-open').click();
  await page.locator('.guide-progress').waitFor();
}
const ready = (page: Page) => page.waitForFunction(() => (window as any).studio?.ed.ready);
const floor = (page: Page) => page.evaluate(() => (window as any).studio.ed.raw.floors[0]);
const yaml = (page: Page) => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const at = async (page: Page, x: number, y: number) => page.evaluate(([x, y]) => {
  const { vp } = (window as any).studio;
  const r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x!, y!, vp.floorZ()]);
  return { x: u + r.left, y: v + r.top };
}, [x, y]);
const move = async (page: Page, x: number, y: number) => { const p = await at(page, x, y); await page.mouse.move(p.x, p.y, { steps: 5 }); };
const clickPlan = async (page: Page, x: number, y: number) => { const p = await at(page, x, y); await page.mouse.click(p.x, p.y); await ready(page); };
const hover = async (page: Page, x: number, y: number) => { const p = await at(page, x, y); await page.mouse.move(p.x, p.y); };
const entryRow = (page: Page, name: string) => page.locator('#place-guide .guide-list li', { hasText: name });
const arm = (page: Page, name: string) => entryRow(page, name).locator('button[data-entry]').click();
const lookButton = (page: Page, name: string) => entryRow(page, name).locator('.guide-look');
const choose = async (page: Page, name: string, look: string) => {
  await lookButton(page, name).click();
  await entryRow(page, name).locator(`.look-choice[data-look="${look}"]`).first().click();
};
const undo = async (page: Page) => { await page.keyboard.press('Control+z'); await ready(page); };
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };

try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 850 } })).newPage();
  await open(page);
  const before = await yaml(page);

  // the suggested looks
  for (const [name, look] of [['Golvlampa soffan', 'Floor lamp'], ['Desk light', 'Table lamp'], ['Living room ceiling', 'Ceiling lamp'], ['LED strip shelf', 'LED strip'],
    ['Sonos bookshelf', 'Small speaker'], ['Apple TV', 'Media box'], ['Big screen', 'TV on the wall']] as const) assert.equal((await lookButton(page, name).innerText()).trim(), look, name);
  await shot(page, 'desktop-list');

  // another look before placing: Escape keeps it, a pick changes it, the keyboard stays with the button
  await lookButton(page, 'Living room ceiling').click();
  await page.locator('.look-chooser').waitFor();
  await shot(page, 'desktop-chooser');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.look-chooser').count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement?.className), 'guide-look');
  await choose(page, 'Living room ceiling', 'lamp:pendant');
  assert.equal((await lookButton(page, 'Living room ceiling').innerText()).trim(), 'Pendant lamp');
  assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.looks), 'entity:light.c_ceiling');
  assert.equal(await yaml(page), before, 'choosing changes nothing');
  await arm(page, 'Living room ceiling');
  await hover(page, 2, 2);
  await page.getByText('Pendant lamp', { exact: true }).last().waitFor();
  await shot(page, 'desktop-ghost');
  await clickPlan(page, 2, 2);
  assert.deepEqual((await floor(page)).lamps.at(-1), { entity: 'light.c_ceiling', kind: 'pendant', at: [2, 2], name: 'Living room ceiling' });
  await undo(page);
  assert.equal(await yaml(page), before, 'one undo step');

  // a speaker is a small speaker on a table, not a television
  await arm(page, 'Sonos bookshelf');
  await clickPlan(page, 4, 3);
  assert.deepEqual((await floor(page)).devices.at(-1), { type: 'speaker', kind: 'speaker', entity: 'media_player.e_sonos', name: 'Sonos bookshelf', at: [4, 3], z: 0.75 });
  await undo(page);
  // a TV near a wall hangs on it
  await arm(page, 'Big screen');
  await clickPlan(page, 5.6, 2.5);
  const tv = (await floor(page)).devices.at(-1);
  assert.deepEqual([tv.type, tv.rot, tv.z], ['tv', 90, 1]);
  await undo(page);

  // More…: the whole catalogue, searched; a lamp model is the fitting with a light in it, in one step
  await lookButton(page, 'Living room ceiling').click();
  await page.locator('.look-more').click();
  await page.locator('.look-search').fill('star');
  await shot(page, 'desktop-more');
  await page.locator('.look-all .look-choice[data-look="lib:lamp-star"]').click();
  await arm(page, 'Living room ceiling');
  await clickPlan(page, 3, 4);
  let f = await floor(page);
  assert.equal(f.furniture.at(-1).model, 'lib:lamp-star');
  assert.equal(f.lamps.at(-1).mesh, false);
  await undo(page);
  assert.equal(await yaml(page), before);

  // a strip takes two clicks
  await arm(page, 'LED strip shelf');
  await clickPlan(page, 1, 1);
  assert.equal(await yaml(page), before);
  assert.match(await page.locator('.guide-status').innerText(), /other end/);
  await hover(page, 3, 1);
  await clickPlan(page, 3, 1);
  assert.deepEqual((await floor(page)).lamps.at(-1).points, [[1, 1], [3, 1]]);
  await undo(page);

  // what is drawn already can be the device
  await entryRow(page, 'Golvlampa soffan').locator('.guide-link').click();
  assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.k), 'link-target');
  await shot(page, 'desktop-link');
  await page.getByRole('button', { name: 'Link to it' }).click();
  await ready(page);
  f = await floor(page);
  assert.equal(f.lamps.length, 1);
  assert.equal(f.lamps[0].entity, 'light.a_golvlampa');
  await undo(page);
  assert.equal(await yaml(page), before);

  // after placing, Properties changes the look where it stands
  await arm(page, 'Desk light');
  await clickPlan(page, 2, 3);
  await page.locator('#place-guide .guide-close').click();
  await page.locator('.look-change').click();
  await shot(page, 'desktop-inspector');
  await page.locator('.look-section .look-more').click();
  await page.locator('.look-section .look-all .look-choice[data-look="lamp:mushroom"]').click();
  await ready(page);
  const changed = (await floor(page)).lamps.at(-1);
  assert.deepEqual([changed.kind, changed.at, changed.entity], ['mushroom', [2, 3], 'light.b_desk']);
  assert.match(await page.locator('.look-now').innerText(), /Mushroom lamp/);
  assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.k), 'look-change');
  await undo(page);
  assert.equal((await floor(page)).lamps.at(-1).kind, 'table');

  // a library model instead of a kind, and back (#493); the light goes along with its model
  await page.locator('.look-change').click();
  await page.locator('.look-section .look-more').click();
  await page.locator('.look-section .look-all .look-choice[data-look="lib:lamp-globe"]').first().click();
  await ready(page);
  let now = await floor(page);
  assert.match(now.furniture.at(-1).model, /^lib:lamp-globe/);
  assert.deepEqual([now.lamps.at(-1).mesh, now.lamps.at(-1).entity], [false, 'light.b_desk']);
  assert.equal(await page.locator('.look-section').count(), 1, 'the model says what it looks like');
  await shot(page, 'desktop-lamp-model');
  await page.locator('#tools [data-tool=select]').click();
  await page.locator('.look-light').click();
  assert.equal(await page.evaluate(() => (window as any).studio.ed.selection.path[2]), 'lamps');
  await clickPlan(page, 2, 3);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.selection.path[2]), 'furniture', 'a click takes the lamp, not the light in it');
  await move(page, 2, 3);
  await page.mouse.down();
  await move(page, 2.6, 2.6);
  await move(page, 3, 2.5);
  await page.mouse.up();
  await ready(page);
  now = await floor(page);
  assert.notDeepEqual(now.furniture.at(-1).at, [2, 3]);
  assert.deepEqual(now.lamps.at(-1).points[0].slice(0, 2), now.furniture.at(-1).at, 'the light is where its model is');
  await page.locator('.look-change').click();
  await page.locator('.look-section .look-more').click();
  await page.locator('.look-section .look-all .look-choice[data-look="lamp:pendant"]').click();
  await ready(page);
  now = await floor(page);
  assert.equal(now.lamps.at(-1).kind, 'pendant');
  assert.ok(!now.furniture.some((x: any) => /^lib:lamp-globe/.test(x.model ?? '')));
  await undo(page);
  // deleted: its light goes too
  await clickPlan(page, 3, 2.5);
  const lamps = (await floor(page)).lamps.length;
  await page.keyboard.press('Delete');
  await page.getByText(/press Delete again/).waitFor({ timeout: 5000 });          // it is linked to Home Assistant
  await page.keyboard.press('Delete');
  await page.waitForFunction((n) => { const { ed } = (window as any).studio; return ed.raw.floors[ed.floorIndex].lamps.length === n - 1; }, lamps);
  await ready(page);
  assert.ok(!(await floor(page)).furniture.some((x: any) => /^lib:lamp-globe/.test(x.model ?? '')));
  for (let i = 0; i < 3; i++) await undo(page);
  assert.equal((await floor(page)).lamps.at(-1).kind, 'table');

  await page.locator('#tools [data-tool=devices]').click();

  // Create with AI: the words are the kind of thing, seen and editable; the piece becomes the look
  await page.locator('.place-guide-open').click();
  await page.locator('.guide-progress').waitFor();
  await lookButton(page, 'Golvlampa soffan').click();
  await page.locator('.look-ai').click();
  const dialog = page.locator('.ai-dialog');
  assert.equal(await dialog.locator('#ai-text').inputValue(), 'Floor lamp');
  const asked = page.waitForRequest((r) => r.url().endsWith('/api/agent/task'));
  await dialog.locator('button[type=submit]').click();
  const body = JSON.stringify((await asked).postDataJSON());
  assert.ok(!/golvlampa|soffan|light\./i.test(body), body);
  await dialog.locator('.ai-stage canvas').waitFor();
  await dialog.getByRole('button', { name: 'Add to my furniture' }).click();
  await dialog.waitFor({ state: 'detached' });
  const piece = (await lookButton(page, 'Golvlampa soffan').innerText()).trim();
  assert.notEqual(piece, 'Floor lamp');
  await shot(page, 'desktop-ai-look');
  const placedBefore = await yaml(page);
  await arm(page, 'Golvlampa soffan');
  await clickPlan(page, 4, 4);
  f = await floor(page);
  assert.match(f.furniture.at(-1).model, /^house:/);
  assert.equal(f.furniture.at(-1).lamp, 'light.a_golvlampa');
  await undo(page);
  assert.equal(await yaml(page), placedBefore, 'the description, the piece and its light in one step');
  // #981: linking a Tech piece says what it is, and Properties has its fields; each change is one undo step
  await page.locator('#tools [data-tool=select]').click();
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'furniture'],
    [...(d.raw().floors[0].furniture ?? []), { type: 'box', model: 'lib:home-battery', size: [0.75, 0.15, 1.1], at: [1, 4] }])));
  await ready(page);
  await clickPlan(page, 1, 4);
  const piece981 = async () => (await floor(page)).furniture.at(-1);
  const entity = async (field: string, id: string) => { const box = page.getByLabel(field, { exact: true }); await box.fill(id); await box.press('Tab'); await ready(page); };
  assert.equal(await page.getByLabel('Charge', { exact: true }).count(), 0, 'no fields before it is linked');
  const unlinked = await yaml(page);
  await entity('Entity', 'sensor.a_charge');
  assert.deepEqual([(await piece981()).entity, (await piece981()).kind], ['sensor.a_charge', 'battery']);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());      // Tab went to the next field, where Ctrl+Z is the field's own
  await undo(page);
  assert.equal(await yaml(page), unlinked, 'the entity and the kind are one step');
  await clickPlan(page, 1, 4);
  await entity('Entity', 'sensor.a_charge');
  await entity('Charge', 'sensor.a_charge');
  await entity('Power', 'sensor.a_power');
  assert.deepEqual([(await piece981()).soc, (await piece981()).power], ['sensor.a_charge', 'sensor.a_power']);
  await page.locator('[data-reading="0"] input').first().fill('Temp');
  await page.locator('[data-reading="0"] input').last().fill('sensor.a_temp');
  await page.locator('[data-reading="0"] input').last().press('Tab');
  await ready(page);
  assert.deepEqual((await piece981()).tags, [{ entity: 'sensor.a_temp', label: 'Temp' }]);
  await page.locator('[data-reading="1"]').waitFor();
  await shot(page, 'desktop-tech-fields');
  await page.getByRole('button', { name: 'Remove reading 1' }).click();
  await ready(page);
  assert.equal((await piece981()).tags, undefined);
  await undo(page);
  assert.equal((await piece981()).tags.length, 1, 'removing a reading is one step');
  await page.close();

  // a phone, in Swedish
  const context = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true });
  await context.addInitScript(() => localStorage.setItem('home-studio:language', 'sv'));
  const phone = await context.newPage();
  await open(phone);
  assert.equal((await lookButton(phone, 'Golvlampa soffan').innerText()).trim(), 'Golvlampa');
  assert.equal((await lookButton(phone, 'Sonos bookshelf').innerText()).trim(), 'Liten högtalare');
  await shot(phone, 'phone-sv-list');
  const narrow = () => phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('#panel-body')].every((e) => e.scrollWidth <= e.clientWidth));
  await lookButton(phone, 'Living room ceiling').tap();
  await phone.locator('.look-chooser').scrollIntoViewIfNeeded();
  assert(await narrow(), 'no sideways scroll with the chooser');
  await shot(phone, 'phone-sv-chooser');
  await phone.locator('.look-more').tap();
  assert(await narrow(), 'no sideways scroll with the whole list');
  await shot(phone, 'phone-sv-more');
  await phone.locator('.look-all .look-choice[data-look="lamp:chandelier"]').tap();
  assert.equal((await lookButton(phone, 'Living room ceiling').innerText()).trim(), 'Ljuskrona');
  await arm(phone, 'Living room ceiling');
  const spot = await at(phone, 3, 2.5);
  await phone.touchscreen.tap(spot.x, spot.y);
  await ready(phone);
  assert.equal((await floor(phone)).lamps.at(-1).kind, 'chandelier');
  await shot(phone, 'phone-sv-placed');

  assert.deepEqual(errors, []);
  assert(fake.calls.length === 0 && !fake.received.some((m) => m.type === 'call_service'), 'nothing was written to Home Assistant');
  console.log('Place devices looks passed');
} finally {
  await browser.close();
  server.stop(true);
  fake.stop();
  rmSync(config, { recursive: true, force: true });
  rmSync(dir, { recursive: true, force: true });
}
process.exit(0);
