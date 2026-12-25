// #428 and #452: the inspector's Related list, back and forward through what was looked at, "Not linked to Home Assistant",
// listening places and the plan's audio layer. A made-up house with made-up entity ids; Home Assistant is only the
// fake one in test/ha-fake.ts. Run with bun test/browser/related.ts. Screenshots: RELATED_SHOTS.
import { answerAsks } from './ask.ts';
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor, track } from './guard.ts';
import { FAKE_TOKEN, startFakeHa } from '../ha-fake.ts';

const dir = await mkdtemp(join(tmpdir(), 'related-'));
track(() => rm(dir, { recursive: true, force: true }));
// never the owner's settings or instance
delete process.env.HA_URL;
delete process.env.HA_TOKEN;
process.env.HOME_STUDIO_CONFIG = join(dir, 'config');
const shots = process.env.RELATED_SHOTS ?? join(dir, 'shots');
await mkdir(shots, { recursive: true });
const walls = `      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}`;
await writeFile(join(dir, 'house.yaml'), `house: Relating   # keep me
site: {ground: false}
collections:
  - {id: fav, name: Favourites, filter: {ids: [hall_lamp]}, members: [hall_lamp]}
circuits:
  - {id: W1, name: Lights, points: [sw], lamps: [hall_lamp, bed_lamp], switches: {sw: [hall_lamp, bed_lamp]}}
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
${walls}
      - {from: [0, 6], to: [0, 0], outer: true, electrical: [{id: sw, type: switch, offset: 3}]}
      - from: [5, 0]
        to: [5, 6]
        openings: [{type: door, offset: 2, door: {name: Hall door}}]
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0, 0, 5, 6]]}
      - {key: hall, name: Hall, rects: [[5, 0, 8, 6]]}
    lamps:
      - {id: hall_lamp, name: Hall lamp, kind: ceiling, at: [6.5, 3]}
      - {id: sink_lamp, name: Sink lamp, kind: ceiling, at: [3.5, 4], entity: light.example_sink}
    devices:
      - {id: soundbar, name: Sound bar, type: speaker, kind: speaker, at: [1.2, 1.5], facing: n}
    motion:
      - {room: hall, at: [6, 1.5]}   # not bound yet
  - id: upper
    name: Upper floor
    z: 2.8
    height: 2.5
    walls:
${walls}
      - {from: [0, 6], to: [0, 0], outer: true}
    rooms:
      - {key: bed, name: Bedroom, rects: [[0, 0, 8, 6]]}
    lamps:
      - {id: bed_lamp, name: Reading lamp, kind: ceiling, at: [2, 3]}
`);
const fake = track(startFakeHa(FAKE_TOKEN, { full: true }));
const server = serveEditor(() => new Map([['relating', dir]]), 0, true);
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });
const errors: string[] = [];

async function open(size: { width: number; height: number }, language = 'en', touch = false) {
  const context = await browser.newContext({ viewport: size, hasTouch: touch });
  await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), language);
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(server.url + '?example=relating&view=plan');
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
  return page;
}
try {
  const page = await open({ width: 1280, height: 860 });
  const settle = () => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  const ready = async () => { await page.waitForFunction(() => (window as any).studio.ed.ready); await settle(); };
  const selected = () => page.evaluate(() => (window as any).studio.ed.selected.map((s: any) => s.uid ?? s.src));
  const floor = () => page.evaluate(() => { const { vp } = (window as any).studio; return vp.floors[vp.floor].id; });
  const text = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  const pick = async (extras: Record<string, string>) => { await page.evaluate((x) => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom(x)); }, extras); await ready(); };
  const group = (key: string) => page.locator(`.related .rel-group[data-group=${key}]`);
  const names = (key: string) => group(key).locator('.rel-row > span').allInnerTexts();
  const press = async (key: string) => { await page.keyboard.press(key); await ready(); };
  const back = page.locator('#look-back'), forward = page.locator('#look-forward');

  assert.equal(await back.isDisabled(), true);
  assert.equal(await forward.isDisabled(), true);

  // --- Related: a room, one of its lamps, what switches it -----------------------------------------------------------
  await pick({ src: 'ground.rooms[1]' });
  assert.deepEqual(await names('rooms'), ['Kitchen']);
  assert.deepEqual(await names('openings'), ['Hall door']);
  assert.ok((await names('inside')).includes('Hall lamp'));
  await group('inside').locator('.rel-row', { hasText: 'Hall lamp' }).click();
  await ready();
  assert.deepEqual(await selected(), ['hall_lamp']);
  assert.deepEqual(await names('room'), ['Hall']);
  assert.deepEqual(await names('switchedBy'), ['Switch']);
  assert.deepEqual(await names('circuit'), ['Lights']);
  assert.deepEqual(await names('collections'), ['Favourites']);
  await page.screenshot({ path: join(shots, 'desktop-related.png') });
  await group('switchedBy').locator('.rel-row').click();
  await ready();
  assert.deepEqual(await selected(), ['ground.walls[3].electrical[0]']);
  assert.deepEqual(await names('switches'), ['Hall lamp', 'Reading lamp']);
  assert.deepEqual(await names('wall'), ['Outer wall']);
  await group('switches').locator('.rel-row', { hasText: 'Reading lamp' }).click();
  await ready();
  assert.equal(await floor(), 'upper', 'its floor is shown');
  assert.deepEqual(await selected(), ['bed_lamp']);

  // --- back and forward: buttons, keys, not in a field, never the undo history -----------------------------------------
  const before = await text();
  await back.click();
  await ready();
  assert.equal(await floor(), 'ground');
  assert.deepEqual(await selected(), ['ground.walls[3].electrical[0]']);
  await press(',');
  assert.deepEqual(await selected(), ['hall_lamp']);
  await press(',');
  assert.deepEqual(await selected(), ['ground.rooms[1]']);
  assert.equal(await back.isDisabled(), true);
  await press('.');
  assert.deepEqual(await selected(), ['hall_lamp']);
  await forward.click();
  await ready();
  assert.deepEqual(await selected(), ['ground.walls[3].electrical[0]']);
  await press('Escape');
  await press(',');
  assert.deepEqual(await selected(), ['ground.walls[3].electrical[0]'], 'with nothing selected, back shows the last one');
  assert.equal(await text(), before);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.dirty), false);
  await pick({ uid: 'hall_lamp' });
  const field = page.locator('#properties input[type=text]:visible').first();
  await field.focus();
  await page.keyboard.press(',');
  assert.deepEqual(await selected(), ['hall_lamp'], 'a comma typed in a field is text');
  await field.press('Escape');
  await field.blur();
  assert.equal(await text(), before);

  // a deleted thing is skipped
  await pick({ uid: 'sink_lamp' });
  await pick({ uid: 'soundbar' });
  await pick({ src: 'ground.rooms[0]' });
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'soundbar' })); });
  await ready();
  await pick({ src: 'ground.rooms[0]' });
  await pick({ uid: 'sink_lamp' });
  await answerAsks(page);
  await page.locator('#properties .actions .danger').click();
  await ready();
  assert.doesNotMatch(await text(), /sink_lamp/);
  await press(',');
  assert.deepEqual(await selected(), ['ground.rooms[0]']);
  await press('Control+z');
  assert.match(await text(), /sink_lamp/);

  // --- what is missing from the twin, without Home Assistant -----------------------------------------------------------
  await press('Escape');
  await page.locator('#panel-tabs [data-tab=house]').click();
  const missing = page.locator('details.missing');
  assert.match(await missing.locator('summary').innerText(), /Not linked to Home Assistant · 8/);
  await missing.locator('summary').click();
  const cat = (c: string) => page.locator(`.missing-cat[data-category=${c}]`);
  assert.match(await cat('lamps').innerText(), /Lamps\s+1 of 3 linked[\s\S]*Hall lamp\s+Hall · Ground floor[\s\S]*Not instrumented/);
  assert.match(await cat('motion').innerText(), /Motion sensor/);
  assert.match(await cat('rooms').innerText(), /Kitchen/);
  await missing.scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, 'desktop-missing.png') });
  await cat('motion').locator('.missing-mark').click();
  await ready();
  assert.match(await text(), /ha: none[\s\S]*/);
  assert.match(await text(), /# not bound yet/);
  assert.match(await text(), /# keep me/);
  assert.match(await missing.locator('summary').innerText(), /· 7/);
  assert.match(await cat('motion').innerText(), /Marked not instrumented[\s\S]*Count again/);
  await press('Control+z');
  assert.equal(await text(), before, 'one undo step');
  await press('Control+Shift+z');
  await cat('motion').locator('.missing-mark').click();
  await ready();
  assert.doesNotMatch(await text(), /ha: none/);
  await cat('lamps').locator('.missing-row[data-id=bed_lamp] .rel-row').click();
  await ready();
  assert.equal(await floor(), 'upper');
  assert.deepEqual(await selected(), ['bed_lamp']);

  // --- a listening place and the audio layer --------------------------------------------------------------------------
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(null); });
  await press('PageDown');
  assert.equal(await floor(), 'ground');
  await page.locator('#tools [data-tool=devices]').click();
  await page.locator('#tool-options select[aria-label="Device category"]').selectOption('device');
  await page.locator('#tool-options select[aria-label="Placement kind"]').selectOption({ label: 'Listening place' });
  const screen = (x: number, y: number) => page.evaluate(([x, y]) => {
    const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x!, y!, vp.floorZ()]);
    return { x: u + r.left, y: v + r.top };
  }, [x, y]);
  const at = async (x: number, y: number) => { const p = await screen(x, y); await page.mouse.click(p.x, p.y); await ready(); };
  const places = () => page.evaluate(() => ((window as any).studio.ed.raw.floors[0].devices ?? []).filter((d: any) => d.kind === 'listening').map((d: any) => d.at));
  await at(2.5, 3.5);
  assert.deepEqual(await places(), [[2.5, 3.5]]);
  assert.match(await page.locator('#properties .ihead').innerText(), /Listening place/);
  assert.match(await page.locator('#properties .listening-note').innerText(), /not part of the 3D house/);
  // moved by dragging, on the plan
  await page.keyboard.press('v');
  const a = await screen(2.5, 3.5), b = await screen(3, 4);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 5 });
  await page.mouse.up();
  await ready();
  assert.deepEqual(await places(), [[3, 4]]);
  // the audio layer: off until asked for
  assert.equal(await page.locator('#viewport [data-audio]').count(), 0);
  await page.locator('#plan-layers summary').click();
  const audio = page.locator('input[data-audio-layer]');
  assert.equal(await audio.isChecked(), false);
  await audio.check();
  await ready();
  assert.equal(await page.locator('#viewport [data-listening]').count(), 1);
  assert.equal(await page.locator('#viewport [data-speaker]').count(), 1);
  await page.keyboard.press('Escape');
  await press('f');
  await page.screenshot({ path: join(shots, 'desktop-audio.png') });
  await page.locator('#plan-layers summary').click();
  await audio.uncheck();
  await ready();
  assert.equal(await page.locator('#viewport [data-audio]').count(), 0);
  await page.locator('#plan-layers summary').click();
  // deleted like any device
  await at(3, 4);
  await press('Delete');
  assert.deepEqual(await places(), []);

  // --- with the fake Home Assistant: dead bindings and what is not in the house -----------------------------------------
  process.env.HA_URL = fake.url;
  process.env.HA_TOKEN = FAKE_TOKEN;
  const linked = await open({ width: 1280, height: 860 });
  await linked.locator('#panel-tabs [data-tab=house]').click();
  await linked.locator('details.missing summary').click();
  await linked.locator('details.missing', { hasText: 'Compared with Home Assistant' }).waitFor();
  assert.match(await linked.locator('.missing-cat[data-category=lamps]').innerText(), /Sink lamp[\s\S]*its entity is not in Home Assistant[\s\S]*In Home Assistant, not in the house/);
  await linked.locator('details.missing').scrollIntoViewIfNeeded();
  await linked.screenshot({ path: join(shots, 'desktop-missing-ha.png') });
  delete process.env.HA_URL;
  delete process.env.HA_TOKEN;

  // --- phone width, in Swedish ------------------------------------------------------------------------------------------
  const phone = await open({ width: 390, height: 844 }, 'sv', true);
  await phone.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'hall_lamp' })); });
  await phone.locator('#sheet-line').tap();           // the low sheet names the selection; open it (#577)
  await phone.locator('.related').waitFor();
  await phone.locator('.related').scrollIntoViewIfNeeded();
  assert.match(await phone.locator('.related').innerText(), /Hänger ihop med[\s\S]*Tänds av/i);
  await phone.screenshot({ path: join(shots, 'phone-related-sv.png') });
  await phone.locator('.rel-group[data-group=room] .rel-row').tap();
  await phone.locator('#look-back').tap();
  await phone.waitForFunction(() => (window as any).studio.ed.selection?.uid === 'hall_lamp');
  await phone.evaluate(() => (window as any).studio.ed.select(null));
  await phone.locator('#panel-tabs [data-tab=house]').tap();
  await phone.locator('details.missing summary').tap();
  await phone.locator('.missing-cat[data-category=lamps]').scrollIntoViewIfNeeded();
  await phone.screenshot({ path: join(shots, 'phone-missing-sv.png') });
  const wide = await phone.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(wide <= 390, `page is ${wide}px wide`);

  assert.deepEqual(errors, []);
  console.log('related: ok, screenshots in ' + shots);
} finally {
  await browser.close();
  server.stop(true);
  fake.stop();
}
