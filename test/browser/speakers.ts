// #325: speakers and listening places in the editor. Place a pair and a seat with the Devices tool, pair them, read
// the estimates and the lines on the plan, move a speaker behind a cupboard, turn the seat, undo and delete. Then
// what Home Assistant reports about the players (the fake one, never a real instance) and the listening place's symbol.
// Run with bun test/browser/speakers.ts. Screenshots: SPEAKERS_SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, track } from './guard.ts';
import { FAKE_TOKEN, startFakeHa } from '../ha-fake.ts';

deadline(240000);
const dir = await mkdtemp(join(tmpdir(), 'speakers-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.SPEAKERS_SHOTS ?? join(dir, 'shots');
await mkdir(shots, { recursive: true });
// never the owner's settings or instance: nothing is configured until the fake one is, further down
delete process.env.HA_URL;
delete process.env.HA_TOKEN;
process.env.HOME_STUDIO_CONFIG = join(dir, 'config');
const fake = track(startFakeHa());
await writeFile(join(dir, 'house.yaml'), `house: Speakers   # keep me
site: {ground: false}
defaults: {wall: 0.12, outer_wall: 0.2}
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0], outer: true}
      - {from: [6, 0], to: [6, 6], outer: true}
      - {from: [6, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
    rooms:
      - {key: living, name: Living room, rects: [[0.1, 0.1, 5.9, 5.9]]}
    furniture:
      - {type: wardrobe, name: Cupboard, at: [1.2, 3.45], size: [0.8, 0.4, 2]}
`);
const server = serveEditor(() => new Map([['speakers', dir]]), 0, true, undefined, false);
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(server.url + '?example=speakers&view=plan');
  await page.waitForFunction(() => (window as any).studio?.ed.house, null, { timeout: 60000 });
  const devices = () => page.evaluate(() => ((window as any).studio.ed.raw.floors[0].devices ?? []) as any[]);
  const text = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  const screen = (x: number, y: number) => page.evaluate(([x, y]) => {
    const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x!, y!, vp.floorZ()]);
    return { x: u + r.left, y: v + r.top };
  }, [x, y]);
  const count = (n: number) => page.waitForFunction(n => ((window as any).studio.ed.raw.floors[0].devices ?? []).length === n, n);
  const clickAt = async (x: number, y: number) => { const p = await screen(x, y); await page.mouse.click(p.x, p.y); };
  const place = async (kind: string, x: number, y: number, n: number) => {
    await page.locator('#tool-options select[aria-label="Placement kind"]').selectOption(kind);
    await clickAt(x, y);
    await count(n);
  };
  const lines = () => page.evaluate(() => {
    const group = (window as any).studio.ed.overlay.layers.get('audio');
    return group ? group.children.filter((c: any) => c.userData.order === 7.5).map((c: any) => c.userData.blocked as boolean) : [];
  });
  const panel = page.locator('#properties');
  const row = (i: number) => panel.locator('.audio-row').nth(i);
  const even = (value: string) => page.waitForFunction(v => (document.querySelector('#properties .audio-pair') as HTMLElement | null)?.dataset.even === v, value);
  // a click picks from the built house: wait until it holds the change
  const built = (check: string) => page.waitForFunction(`(d => ${check})((window).studio.ed.house?.floors[0].devices ?? [])`);
  await page.keyboard.press('b');
  await page.locator('#tool-options select[aria-label="Device category"]').selectOption('device');
  await place('speaker', 2, 4, 1);
  await place('speaker', 4, 4, 2);
  await place('listening', 3, 2.25, 3);
  assert.deepEqual((await devices()).map(d => [d.kind, d.at]), [['speaker', [2, 4]], ['speaker', [4, 4]], ['listening', [3, 2.25]]]);

  // the seat is selected: both speakers, the same figures, lines on the plan
  await panel.locator('.audio-row').nth(1).waitFor();
  assert.match(await panel.innerText(), /Estimates from the plan, not measurements/);
  assert.match(await row(0).innerText(), /2\.02 m away, 30° to the left/);
  assert.match(await row(1).innerText(), /2\.02 m away, 30° to the right/);
  assert.match(await row(0).innerText(), /Clear path/);
  await page.waitForFunction(() => (window as any).studio.ed.overlay.layers.has('audio'));
  assert.deepEqual(await lines(), [false, false]);
  assert.equal(await page.locator('.label.audio-angle').count(), 2);

  // pair them from the first speaker: one undo step for both
  await page.keyboard.press('Escape');
  await page.keyboard.press('v');
  await clickAt(2, 4);
  await panel.locator('#audio-pair').selectOption({ label: 'Speaker 2' });
  await even('true');
  const paired = await devices();
  assert.ok(paired[0].pair && paired[0].pair === paired[1].pair);
  await panel.locator('#audio-role').selectOption('left');
  await built(`d[0].role === 'left'`);
  await clickAt(3, 2.25);
  await even('true');
  assert.match(await panel.locator('.audio-pair').innerText(), /60° between them[\s\S]*differ by 0\.00 m: 0\.0 ms, 0\.0 dB/);
  await page.screenshot({ path: join(shots, 'desktop-seat.png') });

  // drag the left speaker behind the cupboard: figures change, the line is dashed and the cupboard is named
  const before = await text();
  await page.keyboard.press('b');
  const a = await screen(2, 4), b = await screen(0.4, 4);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 6 });
  await page.mouse.up();
  await built(`d[0].at[0] < 1`);
  await page.keyboard.press('v');
  await panel.locator('.audio-row .audio-blocked button', { hasText: 'Cupboard' }).waitFor();
  assert.match(await panel.innerText(), /3\.1\d m away/);
  assert.deepEqual((await lines()).sort(), [false, true], 'the moved speaker is selected: its seat and both speakers');
  await page.screenshot({ path: join(shots, 'desktop-blocked.png') });
  await clickAt(3, 2.25);
  await even('false');
  assert.deepEqual((await lines()).sort(), [false, true]);
  await page.keyboard.press('ControlOrMeta+z');
  await even('true');
  await built(`d[0].at[0] === 2`);
  assert.equal(await text(), before, 'one undo step for the move');

  // turn the seat with R, set a height by typing, undo both
  await page.keyboard.press('r');
  await built(`typeof d[2].facing === 'number'`);
  await even('false');
  await page.keyboard.press('ControlOrMeta+z');
  await even('true');
  await panel.locator('#audio-height').fill('1.6');
  await panel.locator('#audio-height').press('Enter');
  await built(`d[2].height === 1.6`);
  await page.keyboard.press('ControlOrMeta+z');
  await built(`d[2].height === undefined`);

  // the Layers menu's drawing takes over from the selection lines
  await page.locator('#plan-layers summary').click();
  await page.locator('input[data-audio-layer]').check();
  await page.locator('#viewport [data-audio-line]').first().waitFor({ state: 'attached' });
  await page.waitForFunction(() => !(window as any).studio.ed.overlay.layers.has('audio'));
  // drawn where the speakers are: the first line runs from the seat up to the left speaker
  const box = (await page.locator('#viewport [data-audio-line]').first().boundingBox())!;
  const seat = await screen(3, 2.25), left = await screen(2, 4);
  assert.ok(Math.abs(box.x - left.x) < 3 && Math.abs(box.y - left.y) < 3 && Math.abs(box.x + box.width - seat.x) < 3 && Math.abs(box.y + box.height - seat.y) < 3, JSON.stringify([box, seat, left]));
  await page.screenshot({ path: join(shots, 'desktop-layer.png') });
  await page.locator('input[data-audio-layer]').uncheck();
  await page.locator('#plan-layers summary').click();

  // delete the seat: the lines go, one undo step
  await clickAt(3, 2.25);
  await panel.locator('.audio-row').nth(1).waitFor();
  await page.keyboard.press('Delete');
  await count(2);
  await page.waitForFunction(() => !(window as any).studio.ed.overlay.layers.has('audio'));
  assert.equal(await page.locator('.label.audio-angle').count(), 0);
  await page.keyboard.press('ControlOrMeta+z');
  await count(3);
  await built(`d.length === 3`);
  assert.match(await text(), /# keep me/);

  // the listening place is its symbol only, with its facing; the Select tool drags it
  const seatUid = await page.evaluate(() => (window as any).studio.ed.house.floors[0].devices[2].uid as string);
  const symbol = page.locator(`#viewport [data-uid="${seatUid}"]`);
  assert.equal(await symbol.count(), 1, 'no box beside the symbol');
  assert.equal(await symbol.locator('[data-facing]').getAttribute('data-facing'), '90');
  await page.keyboard.press('v');
  // the delete and its undo may still be building, and a click picks from the built house
  await page.waitForFunction(() => { const { ed } = (window as any).studio; return ed.lastBuild?.revision === ed.revision; });
  await clickAt(3, 2.25);      // a drag moves what is selected (#483)
  await panel.locator('.audio-row').nth(1).waitFor();
  const from = await screen(3, 2.25), to = await screen(3, 1.5);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
  await built(`Math.abs(d[2].at[1] - 1.5) < 0.11`);
  await page.keyboard.press('ControlOrMeta+z');
  await built(`d[2].at[1] === 2.25`);

  // Home Assistant: nothing bound, no block; bound but not set up, one plain line
  await page.keyboard.press('Escape');
  await clickAt(2, 4);
  await panel.locator('#audio-pair').waitFor();
  assert.equal(await panel.locator('.audio-reported').count(), 0);
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => {
    d.set(['floors', 0, 'devices', 0, 'entity'], 'media_player.left');
    d.set(['floors', 0, 'devices', 1, 'entity'], 'media_player.right');
  }));
  await built(`d[1].entity === 'media_player.right'`);
  const block = panel.locator('.audio-reported');
  const reading = () => page.waitForFunction(() => document.querySelector('#properties .audio-reported .audio-reading')?.textContent === 'Not connected to Home Assistant');
  await reading();
  assert.equal(await block.locator('dd').count(), 0);

  // the fake one: what it reports, by name, without what is playing; then a change is picked up
  const secrets = { media_title: 'SECRET TITLE', media_artist: 'SECRET ARTIST', app_name: 'SECRET APP', entity_picture: '/SECRET.jpg' };
  fake.push('media_player.left', 'playing', { volume_level: 0.35, is_volume_muted: false, source: 'TV', group_members: ['media_player.left', 'media_player.right', 'media_player.elsewhere'], ...secrets });
  fake.push('media_player.right', 'paused', { volume_level: 0.2, is_volume_muted: true, ...secrets });
  process.env.HA_URL = fake.url;
  process.env.HA_TOKEN = FAKE_TOKEN;
  const fact = (key: string) => block.locator(`dd[data-fact="${key}"]`);
  await fact('state').filter({ hasText: 'Playing' }).waitFor();
  assert.deepEqual(await block.locator('dd').allInnerTexts(), ['Playing', '35 %', 'No', 'TV', 'Speaker 2, 1 player not on the plan']);
  assert.match(await block.innerText(), /From Home Assistant\s+Read (just now|\d+ s ago)/i);
  assert.equal(await block.locator('button, input, select, a').count(), 0, 'read only');
  assert.doesNotMatch(await block.innerText(), /media_player/);
  await block.scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, 'desktop-ha-speaker.png') });
  await clickAt(3, 2.25);
  await panel.locator('.audio-row .audio-live').filter({ hasText: 'Home Assistant: Paused, volume 20 %, muted' }).waitFor();
  await panel.locator('.audio-row .audio-live').filter({ hasText: 'Home Assistant: Playing, volume 35 %' }).waitFor();
  await panel.locator('.audio-reading').filter({ hasText: /From Home Assistant: Read/ }).waitFor();
  await panel.locator('.audio-row').first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, 'desktop-ha-seat.png') });
  fake.push('media_player.left', 'unavailable', {});
  await panel.locator('.audio-row .audio-live').filter({ hasText: 'Home Assistant: Unavailable' }).waitFor();
  const kept = await page.evaluate(() => [document.body.innerHTML, JSON.stringify({ ...localStorage }), JSON.stringify({ ...sessionStorage }), (window as any).studio.ed.doc.toString()]);
  assert.ok(kept.every(x => !x.includes('SECRET')), 'what is playing never reaches the page');
  assert.ok(!/Unavailable|volume_level|group_members/.test(kept.slice(1).join()), 'states are not stored or written');
  assert.ok(fake.calls.length === 0 && fake.received.every((m) => m.type !== 'call_service'), 'read only');

  // Swedish, dark drawing area, phone (on the house as it now stands)
  await writeFile(join(dir, 'house.yaml'), await text());
  await page.evaluate(() => { localStorage.setItem('home-studio:language', 'sv'); localStorage.setItem('home-studio:dark-canvas', '1'); localStorage.setItem('home-studio:theme', 'dark'); });
  await page.reload();
  await page.waitForFunction(() => (window as any).studio?.ed.house, null, { timeout: 60000 });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => {
    const { ed, vp } = (window as any).studio;
    vp.frame(vp.modelBox());
    ed.doc && ed.select(ed.selectionFrom({ uid: ed.house.floors[0].devices[0].uid }));
  });
  await page.locator('#audio-pair').waitFor({ state: 'attached' });
  await page.screenshot({ path: join(shots, 'phone-sv.png') });
  await page.locator('#properties .audio-estimates').scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, 'phone-sv-estimates.png') });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({ path: join(shots, 'desktop-sv-dark.png') });

  // a finger 18 px off the middle still takes the listening place (44 px across)
  await writeFile(join(dir, 'house.yaml'), await text());
  const touch = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const phone = await touch.newPage();
  phone.on('pageerror', e => errors.push(e.message));
  await phone.goto(server.url + '?example=speakers&view=plan');
  await phone.waitForFunction(() => (window as any).studio?.ed.house?.floors[0].devices.length === 3, null, { timeout: 60000 });
  const tap = await phone.evaluate(() => {
    const { vp } = (window as any).studio;
    vp.frame(vp.modelBox());
    const r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([3, 2.25, vp.floorZ()]);
    return { x: u + r.left + 18, y: v + r.top };
  });
  await phone.touchscreen.tap(tap.x, tap.y);
  await phone.waitForFunction(() => (window as any).studio.ed.selection && (window as any).studio.ed.doc.get((window as any).studio.ed.selection.path).kind === 'listening');
  await phone.locator('#properties .audio-live').first().filter({ hasText: 'Home Assistant:' }).waitFor({ state: 'attached' });
  await phone.screenshot({ path: join(shots, 'phone-touch-plan.png') });
  await phone.locator('#sheet-line').tap();      // the low sheet names the selection: open it
  await phone.locator('#properties .audio-row').first().scrollIntoViewIfNeeded();
  await phone.screenshot({ path: join(shots, 'phone-ha-seat.png') });
  await phone.evaluate(() => (window as any).studio.ed.select((window as any).studio.ed.selectionFrom({ uid: (window as any).studio.ed.house.floors[0].devices[0].uid })));
  await phone.locator('#properties .audio-reported dd').first().waitFor({ state: 'attached' });
  await phone.locator('#properties .audio-reported').scrollIntoViewIfNeeded();
  await phone.screenshot({ path: join(shots, 'phone-ha-speaker.png') });
  assert.deepEqual(errors, []);
  console.log('speakers: ok');
} finally {
  await browser.close();
}
process.exit(0);
