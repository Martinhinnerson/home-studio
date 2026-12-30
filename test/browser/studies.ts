// #756: the Studies button and its list. Every study starts from 3D, Plan and the site, goes where it can be seen and
// shows its card; one is on at a time; the numbers are those of the core (and so of the command line); what cannot be
// worked out says what is missing; the list and the cards keep off each other, on a phone too; keyboard and Escape;
// an alternative on show; nothing is written. Run with bun test/browser/studies.ts [part ...]. Pictures: STUDIES_SHOTS.
import { closeShow, openShow } from './show-open.ts';
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { floorCoverage } from '../../src/core/coverage.ts';
import { volText } from '../../src/core/display-units.ts';
import { heatLoss, wText } from '../../src/core/heatloss.ts';
import { loadHouse } from '../../src/core/index.ts';
import { floorLight } from '../../src/core/lighting.ts';
import { shareText, solarMoment, solarSetup, wattText } from '../../src/core/solar-yield.ts';
import { zonedTime } from '../../src/core/solar.ts';
import { radioCoverage } from '../../src/core/radio.ts';
import { sitesCutFill } from '../../src/geom/cut-fill.ts';
import { chromium, deadline, serveEditor, track, type Page } from './guard.ts';

deadline(300000);
const dir = await mkdtemp(join(tmpdir(), 'studies-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.STUDIES_SHOTS;
if (shots) await mkdir(shots, { recursive: true });

const slope = await readFile(join(import.meta.dir, '../fixtures/terrain/runoff.yaml'), 'utf8');
const TEXT = slope.replace('house: Runoff cottage', 'house: Study cottage').replace('  grade: 0\n', '  grade: 0\n  latitude: 59.3\n  longitude: 18.1\n')
  .replace('outer: true, openings: [{type: door, offset: 2.5', 'outer: true, openings: [{type: window, offset: 0.4, width: 1.4}, {type: door, offset: 2.5')
  + `    lamps:
      - {entity: light.living, kind: pendant, at: [8, 8], lumens: 1500}
    motion:
      - {room: living, at: [6.3, 6.3], entity: binary_sensor.living_motion}
    devices:
      - {id: left, type: speaker, kind: speaker, at: [7, 6.5], entity: media_player.left}
      - {id: seat, type: box, kind: listening, at: [8.5, 8.5]}
      - {id: ap, name: Access point, type: box, kind: access_point, at: [11, 7]}
      - {id: hub, name: Hub, type: box, kind: coordinator, at: [7, 9]}
sections:
  - {id: a, name: A, from: [5, 8], to: [13, 8]}
`;
const BARE = `house: Bare
site: {ground: false}
floors:
  - id: main
    name: Ground floor
    z: 0
    walls: [{from: [0, 0], to: [4, 0], outer: true}, {from: [4, 0], to: [4, 4], outer: true}, {from: [4, 4], to: [0, 4], outer: true}, {from: [0, 4], to: [0, 0], outer: true}]
`;
const bareDir = join(dir, 'bare');
await mkdir(bareDir);
await writeFile(join(dir, 'house.yaml'), TEXT);
await writeFile(join(bareDir, 'house.yaml'), BARE);
const solarDir = join(import.meta.dir, '../fixtures/solar'), SOLAR = await readFile(join(solarDir, 'house.yaml'), 'utf8');
const house = loadHouse(TEXT, { lenient: true });
assert.deepEqual(house.problems, []);

const server = serveEditor(() => new Map([['cottage', dir], ['bare', bareDir], ['solar', solarDir]]));
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });

async function open(o: { width?: number; language?: string; units?: string; example?: string; dark?: boolean } = {}): Promise<Page> {
  const width = o.width ?? 1280, phone = width < 700;
  const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 800 }, ...(phone ? { hasTouch: true, isMobile: true } : {}) });
  await context.addInitScript(([l, u]) => { localStorage.setItem('home-studio:language', l!); if (u) localStorage.setItem('home-studio:units', u); }, [o.language ?? 'en', o.units ?? '']);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/ha/**', (r) => r.fulfill({ status: 404, body: '{}' }));   // never a real Home Assistant
  await page.goto(server.url + `?example=${o.example ?? 'cottage'}&view=plan`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
  if (o.dark) await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  return page;
}
const go = (page: Page, level: string, view: string) => page.evaluate(([l, v]) => { const { setSite, setFloor, setView } = (window as any).studio; if (l === 'site') setSite(); else setFloor(0); setView(v); }, [level, view]);
const state = (page: Page) => page.evaluate(() => { const { vp } = (window as any).studio; return `${vp.site ? 'site' : 'floor'} ${vp.mode}`; });
const shot = async (page: Page, name: string) => { if (shots) { await page.waitForTimeout(1200); await page.screenshot({ path: join(shots, name + '.png') }); } };
const list = '#studies-list';
async function openList(page: Page): Promise<void> {
  if (await page.locator(list).isVisible()) return;
  const more = page.locator('#display-toggle');
  if (!await page.locator('#studies-button').isVisible() && await more.isVisible()) await more.click();
  await page.locator('#studies-button').click();
  await page.locator(list).waitFor();
}
const press = async (page: Page, id: string) => { await openList(page); await page.locator(`${list} [data-study=${id}]`).click(); };
/** The cards on screen. */
const cards = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.study-card, .coverage-card, .light-card, .runoff-card')].filter((e) => !e.hidden).map((e) => e.dataset.study ?? e.className.split('-')[0]!));
/** Nothing sticks out, and the list (when it is open) and the card keep off each other. */
const fits = (page: Page) => page.evaluate(() => {
  const seen = (s: string) => [...document.querySelectorAll<HTMLElement>(s)].filter((e) => e.checkVisibility({ visibilityProperty: true }));
  const view = document.querySelector('#viewport')!.getBoundingClientRect(), all = seen('#studies-list, #show-list, .study-card, .coverage-card, .light-card, .runoff-card'), wrong: string[] = [];
  const name = (e: HTMLElement) => e.id || e.dataset.study || e.className;
  for (const e of all) {
    const r = e.getBoundingClientRect();
    if (r.left < view.left - 0.5 || r.right > view.right + 0.5 || r.top < view.top - 0.5 || r.bottom > view.bottom + 0.5) wrong.push(`${name(e)} sticks out`);
    if (e.scrollWidth > e.clientWidth + 1) wrong.push(`${name(e)} is wider than its box by ${e.scrollWidth - e.clientWidth}`);
  }
  all.forEach((a, i) => { for (const b of all.slice(i + 1)) { const p = a.getBoundingClientRect(), q = b.getBoundingClientRect(); if (p.left < q.right && q.left < p.right && p.top < q.bottom && q.top < p.bottom) wrong.push(`${name(a)} over ${name(b)}`); } });
  return wrong;
});

/** Each study, the card it shows, and where it can be seen ('' : anywhere). */
const STUDIES: [id: string, card: string, where: '' | 'floor plan' | 'site plan'][] = [['sun', 'sun', ''], ['solar', 'solar', ''], ['light', 'light', 'floor plan'], ['coverage', 'coverage', 'floor plan'], ['sound', 'sound', 'floor plan'],
  ['runoff', 'runoff', 'site plan'], ['sections', 'sections', 'floor plan'], ['heat', 'heat', ''], ['radio', 'radio', 'floor plan'], ['mesh', 'mesh', 'floor plan'], ['earth', 'earth', 'site plan'], ['checks', 'checks', '']];
const STARTS = [['floor', 'floor'], ['floor', 'plan'], ['site', 'floor']] as const;
const PICTURES: Record<string, string> = { light: 'lighting', coverage: 'coverage', runoff: 'runoff', radio: 'radio', earth: 'earth' };

/** The card of a study, worked out. */
async function shown(page: Page, card: string): Promise<void> {
  const own = `.study-card[data-study=${card}]`, sel = ['light', 'coverage', 'runoff'].includes(card) ? `.${card}-card` : own;
  await page.waitForFunction((s) => { const e = document.querySelector<HTMLElement>(s); return !!e && !e.hidden && e.getAttribute('aria-busy') !== 'true' && e.childElementCount > 1; }, sel, { timeout: 15000 });
}

async function everyStudy(page: Page, what: string): Promise<void> {
  const before = await page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  for (const [level, view] of STARTS) for (const [id, card, where] of STUDIES) {
    await go(page, level, view);
    const from = await state(page), name = `${what}: ${id} from ${from}`;
    await press(page, id);
    await shown(page, card);
    assert.equal(await state(page), where || from, name);
    assert.deepEqual(await cards(page), [card], `${name}: one at a time`);
    assert.deepEqual(await fits(page), [], name);
    if (PICTURES[id]) await page.waitForFunction((n) => (window as any).studio.ed.overlay.layers.has(n), PICTURES[id]);
    await openList(page);
    const rows = await page.locator(`${list} .row`).evaluateAll((l) => l.map((e) => ({ id: (e as HTMLElement).dataset.study, on: e.getAttribute('aria-pressed'), said: e.querySelector('.state')!.textContent! })));
    assert.deepEqual(rows.filter((r) => r.on === 'true').map((r) => r.id), [id], name);
    assert.ok(rows.find((r) => r.id === id)!.said, `${name}: its row says that it is shown`);
    assert.deepEqual(await fits(page), [], `${name}, the list open`);
    await press(page, id);                                  // once more: off
    assert.deepEqual(await cards(page), [], `${name}: off again`);
    if (PICTURES[id]) assert.equal(await page.evaluate((n) => (window as any).studio.ed.overlay.layers.has(n), PICTURES[id]), false, name);
  }
  assert.equal(await page.evaluate(() => (window as any).studio.ed.doc.toString()), before, 'nothing is written');
  assert.equal(await page.evaluate(() => (window as any).studio.ed.history.canUndo), false);
}

const PARTS: Record<string, () => Promise<void>> = {
  async desk() { const page = await open(); await everyStudy(page, '1280'); await page.context().close(); },
  async phone() { const page = await open({ width: 390, language: 'sv' }); await everyStudy(page, '390 sv'); await page.context().close(); },

  /** The same numbers as the core gives for the file. */
  async numbers() {
    const page = await open(), floor = house.house.floors[0]!, cell = (s: string) => page.locator(s).first().innerText();
    await press(page, 'light'); await shown(page, 'light');
    assert.equal((await cell('.light-card tr[data-room=living] td.avg')).split('\n')[0], String(Math.round(floorLight(floor, { plane: 0.8, step: 0.2 }).rooms[0]!.lux!.avg)));
    await press(page, 'coverage'); await shown(page, 'coverage');
    assert.equal(await cell('.coverage-card tr[data-room=living] td'), `${Math.round(floorCoverage(floor, { threshold: 0, full: true, cell: 0.1 }).rooms[0]!.pct)} %`);
    await press(page, 'heat'); await shown(page, 'heat');
    const heat = heatLoss(house.house);
    assert.equal(await cell('.study-card tr[data-room="main/living"] td'), wText(heat.rooms[0]!.watts));
    assert.equal(await cell('.study-card tr[data-total] td'), wText(heat.total.watts));
    await press(page, 'radio'); await shown(page, 'radio');
    const radio = radioCoverage(house.house, { floor: 'main' }), pick = page.locator('.study-card[data-study=radio] select');
    assert.deepEqual(await pick.locator('option').evaluateAll((l) => l.map((o) => (o as HTMLOptionElement).value)), radio.techs.map((x) => x.tech));
    for (const x of radio.techs) {
      await pick.selectOption(x.tech);
      assert.deepEqual(await page.locator('.study-card tr[data-room=living] td').allInnerTexts(), [x.floors[0]!.rooms[0]!.mean.toFixed(1), x.floors[0]!.rooms[0]!.worst.toFixed(1), `${Math.round(x.floors[0]!.rooms[0]!.weakPct)} %`], x.tech);
    }
    await press(page, 'earth'); await shown(page, 'earth');
    const { site } = house.house, plain = { ...site, terrain: { ...site.terrain!, lines: site.terrain!.lines.filter((l) => !l.flat) } }, earth = sitesCutFill(plain, site, { zones: true });
    assert.equal(await page.locator('.study-card[data-study=earth] select').inputValue(), 'pads', 'as saved, so what the flat areas took');
    assert.equal(await cell('.study-card tr[data-volume=cut] td'), volText(earth.cut, 2));
    assert.equal(await cell('.study-card tr[data-volume=fill] td'), volText(earth.fill, 2));
    await page.locator('.study-card[data-study=earth] select').selectOption('saved');
    await page.waitForFunction(() => /are the same/.test(document.querySelector('.study-card[data-study=earth]')!.textContent!));
    // an edit of the ground: against the saved house, and worked out again
    await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['site', 'terrain', 'lines', 1, 'h'], -1)));
    await page.locator('.study-card tr[data-volume=cut] td').waitFor();
    const lower = loadHouse(TEXT.replace('flat: true, h: 0}', 'flat: true, h: -1}'), { lenient: true }).house.site;
    assert.equal(await cell('.study-card tr[data-volume=cut] td'), volText(sitesCutFill(site, lower).cut, 2));
    await page.evaluate(() => (window as any).studio.ed.undo());
    await page.context().close();
    // feet and inches: nothing left in metres
    const feet = await open({ units: 'ft-in' });
    for (const [id, card] of STUDIES) {
      await press(feet, id); await shown(feet, card);
      const about = feet.locator(':is(.study-card, .coverage-card, .light-card, .runoff-card):not([hidden]) details', { hasText: 'What this assumes' });
      if (await about.count()) await about.evaluate((e) => { (e as HTMLDetailsElement).open = true; });
      const said = await feet.locator(':is(.study-card, .coverage-card, .light-card, .runoff-card):not([hidden])').innerText();
      assert.equal(/\d (m|cm|m²|m³)(?![\w/²³])/.exec(said)?.[0], undefined, `${id} in feet: ${said}`);
    }
    await feet.context().close();
  },

  /** Solar panels (#962): the core's numbers, a time shared with Realistic, and shaded panels darker in 3D only. */
  async solar() {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone, s = solarSetup(loadHouse(SOLAR).house, { latitude: 59, longitude: 18, north: 0, tz }), g = s.groups[0]!;
    const card = '.study-card[data-study=solar]', layer = (page: Page) => page.evaluate(() => (window as any).studio.ed.overlay.layers.get('solar-shade')?.children.length ?? 0);
    const setTime = (page: Page, m: number) => page.locator(`${card} [data-solar=time]`).evaluate((e, v) => { (e as HTMLInputElement).value = String(v); e.dispatchEvent(new Event('input')); }, m);
    // a time when the tree shades some of them, whatever this machine's time zone is
    const date = '2026-12-21', at = (m: number) => solarMoment(s, g, zonedTime(date, m, tz)), dark = Array.from({ length: 288 }, (_, i) => i * 5).find((m) => { const { lit } = at(m); return lit !== null && lit > 0.1 && lit < 0.6; })!;
    for (const o of [{ width: 1440 }, { width: 1440, dark: true }, { width: 390, language: 'sv' }]) {
      const page = await open({ ...o, example: 'solar' }), name = `solar-${o.width}${o.dark ? '-dark' : ''}`;
      await go(page, 'site', 'floor');
      await press(page, 'solar'); await shown(page, 'solar');
      await page.locator(`${card} [data-solar=date]`).fill(date);
      await page.waitForFunction((c) => document.querySelector(c)?.getAttribute('aria-busy') !== 'true' && /10 %|15 %|20 %/.test(document.querySelector(`${c} [data-solar=months]`)?.textContent ?? ''), card);
      await setTime(page, dark);
      const now = at(dark);
      await page.waitForFunction(([c, w]) => document.querySelector(`${c} .solar-now [data-group] td:last-child`)?.textContent === w, [card, wattText(now.w)] as const);
      assert.deepEqual(await page.locator(`${card} .solar-now [data-group] td`).allInnerTexts(), [shareText(now.lit!), wattText(now.w)]);
      assert.equal(await layer(page), new Set(now.shade.filter((x) => x > 0)).size, 'a sheet for each share in shade');
      assert.deepEqual(await fits(page), [], name);
      if (await page.locator(list).isVisible()) await page.locator('#studies-button').click();
      await page.evaluate(() => { const { vp } = (window as any).studio.ed; vp.controls.target.set(5, 4, -3); vp.persp.position.set(12, 11, 9); vp.controls.update(); vp.requestRender(); });   // the slope, past the tree
      await shot(page, name);
      await page.locator(card).evaluate((e) => { e.scrollTop = 330; });
      await shot(page, `${name}-year`);
      if (o.dark || o.width < 700) { await page.context().close(); continue; }
      // the whole year is there to read, in squares and in a table; pointing at a square says its share
      assert.equal(await page.locator(`${card} .solar-year tbody tr`).count(), 12);
      await page.locator(`${card} .solar-year tbody tr`).last().locator('.lit').first().hover();
      assert.match(await page.locator(`${card} .solar-said`).innerText(), /^Dec, .* in the sun$/);
      await page.locator(`${card} [data-solar=months] summary`).click();
      assert.equal(await page.locator(`${card} [data-solar=months] tbody tr`).count(), 12);
      // drawn on the panels in 3D only, and only where the roof is
      await go(page, 'site', 'plan');
      await page.waitForFunction(() => !(window as any).studio.ed.overlay.layers.has('solar-shade'));
      await go(page, 'floor', 'floor');
      assert.equal(await layer(page), 0, 'the roof is off');
      await go(page, 'site', 'floor');
      await page.waitForFunction(() => (window as any).studio.ed.overlay.layers.has('solar-shade'));
      // one time with the Realistic view, both ways
      await openShow(page);
      await page.locator('#realistic').click();
      const real = page.locator('#realistic-bar [data-real=time]');
      await real.waitFor();
      assert.equal(await real.inputValue(), String(dark));
      await real.evaluate((e) => { (e as HTMLInputElement).value = '300'; e.dispatchEvent(new Event('input')); });
      await page.waitForFunction((c) => document.querySelector<HTMLInputElement>(`${c} [data-solar=time]`)!.value === '300', card);
      await page.waitForFunction(() => !(window as any).studio.ed.overlay.layers.has('solar-shade'), null, { timeout: 10000 });
      await closeShow(page);
      await press(page, 'solar');
      assert.deepEqual(await cards(page), []);
      assert.equal(await page.evaluate(() => (window as any).studio.ed.history.canUndo), false);
      await page.context().close();
    }
  },

  /** What cannot be worked out says what is missing. */
  async missing() {
    const page = await open({ example: 'bare' });
    const WANT: Record<string, [row: RegExp, card: RegExp]> = { sun: [/no place on the map/, /latitude and longitude/], solar: [/no solar panels/, /Roof tool/], light: [/no lamps/, /No lamps on this floor/], coverage: [/no sensors/, /No motion sensors/],
      sound: [/no speakers/, /No speakers or listening places/], runoff: [/no heights/, /Terrain tool/], heat: [/no rooms/, /Draw the walls and the rooms/], radio: [/no radios/, /Access point/], earth: [/no heights/, /Terrain tool/], mesh: [/no map yet/, /never starts a scan/] };
    for (const [id, card] of STUDIES) {
      const want = WANT[id];
      await openList(page);
      if (want) assert.match(await page.locator(`${list} [data-study=${id}] .state`).innerText(), want[0]);
      await press(page, id);
      await shown(page, card);
      if (want) assert.match(await page.locator(':is(.study-card, .coverage-card, .light-card, .runoff-card):not([hidden])').innerText(), want[1], id);
      assert.deepEqual(await fits(page), [], id);
      await press(page, id);
    }
    await press(page, 'sun');
    await page.locator('.study-card[data-study=sun] button', { hasText: 'Place on map' }).click();
    await page.waitForFunction(() => document.activeElement?.id === 'hs-site-latitude');
    await page.context().close();
  },

  async keyboard() {
    const page = await open();
    const at = () => page.evaluate(() => (document.activeElement as HTMLElement).dataset.study ?? document.activeElement!.id);
    await page.locator('#studies-button').focus();
    await page.keyboard.press('Enter');
    assert.equal(await at(), 'checks', 'the keyboard is on the first row');
    for (const id of ['quantities', 'areas', 'renovation', 'garden-year', 'sun', 'solar', 'light']) { await page.keyboard.press('ArrowDown'); assert.equal(await at(), id); }
    await page.keyboard.press('Enter');
    await shown(page, 'light');
    assert.equal(await page.locator(list).isVisible(), true, 'on a desk the list stays');
    await page.keyboard.press('End');
    assert.equal(await at(), 'earth');
    await page.keyboard.press('ArrowDown');
    assert.equal(await at(), 'checks');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator(list).isVisible(), false);
    assert.equal(await at(), 'studies-button');
    assert.deepEqual(await cards(page), ['light'], 'the study stays');
    // the card's own close, and the switch in Layers and Properties: one at a time whichever is used
    await page.locator('.light-card header button').click();
    assert.deepEqual(await cards(page), []);
    await press(page, 'heat'); await shown(page, 'heat');
    await openShow(page, true);
    await page.locator(list).waitFor({ state: 'hidden' });      // one list at a time
    await page.locator('#plan-layers [data-audio-layer]').check();
    await shown(page, 'sound');
    assert.deepEqual(await cards(page), ['sound']);
    await press(page, 'coverage'); await shown(page, 'coverage');
    assert.equal(await page.locator('#plan-layers [data-audio-layer]').isChecked(), false);
    // the Show list (#755) opening closes this one, and this one says when it opens
    await page.evaluate(() => { (window as any).heard = []; document.addEventListener('display-list-open', (e) => (window as any).heard.push((e as CustomEvent).detail)); });
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('display-list-open', { detail: 'show' })));
    assert.equal(await page.locator(list).isVisible(), false);
    await openList(page);
    assert.deepEqual(await page.evaluate(() => (window as any).heard), ['show', 'studies']);
    // the check is a card like the others, and a command runs it again instead of closing it
    await page.locator(`${list} [data-study=checks]`).click();
    await shown(page, 'checks');
    assert.deepEqual(await cards(page), ['checks']);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+k');
    await page.locator('#find-input').fill('check the house');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !!document.activeElement?.closest('.house-check'));
    assert.deepEqual(await cards(page), ['checks']);
    await page.locator('.study-card[data-study=checks] header button').click();
    assert.deepEqual(await cards(page), []);
    // while a wall is drawn a study elsewhere waits, and Escape is the drawing's
    await page.locator('#tools [data-tool=walls]').click();
    await openList(page);
    const c = (await page.locator('#viewport > canvas').boundingBox())!;
    await page.mouse.click(c.x + 120, c.y + 300);
    await page.locator(`${list} [data-study=runoff]`).click();
    assert.equal(await state(page), 'floor plan');
    assert.match(await page.locator('#toast').innerText(), /Finish or cancel/);
    await page.keyboard.press('Escape');
    // the light's choices are in Show, which opens beside the card of the study that is on
    await go(page, 'floor', 'floor');
    await openShow(page);
    await page.locator('#realistic').click();
    await page.locator('#realistic-bar').waitFor();
    for (const id of ['sun', 'heat']) {
      await press(page, id); await shown(page, id);
      assert.deepEqual(await fits(page), [], `${id}, its list open`);
      await openShow(page);
      assert.equal(await page.locator(list).isVisible(), false, 'Show closes Studies');
      assert.deepEqual(await fits(page), [], `${id} beside Show`);
      await closeShow(page);
      assert.deepEqual(await fits(page), [], `${id} alone`);
    }
    // the two have one date
    await press(page, 'sun'); await shown(page, 'sun');
    await page.locator('.study-card[data-study=sun] input[type=date]').fill('2026-06-21');
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>('#realistic-bar [data-real=date]')!.value === '2026-06-21');
    assert.equal(await page.evaluate(() => document.querySelectorAll('.study-card[data-study=sun] .sun-windows li').length), 1);
    await page.context().close();
  },

  /** While an alternative is shown a study is about it; what opens from the file stays shut. */
  async alternative() {
    const page = await open();
    await press(page, 'heat'); await shown(page, 'heat');
    const total = () => page.locator('.study-card tr[data-total] td').first().innerText();
    const own = await total();
    const other = TEXT.replace('points: [[6, 6], [12, 6], [12, 8], [10, 10], [6, 10]]}', 'points: [[6, 6], [9, 6], [9, 10], [6, 10]]}');
    assert.notEqual(other, TEXT);
    await page.evaluate((text) => (window as any).studio.ed.showAlternative('Smaller', text), other);
    await page.waitForFunction(() => (window as any).studio.ed.alternative === 'Smaller');
    const want = wText(heatLoss(loadHouse(other, { lenient: true }).house).total.watts);
    assert.notEqual(want, own);
    await page.waitForFunction((w) => document.querySelector('.study-card tr[data-total] td')?.textContent === w, want);
    await openList(page);
    for (const id of ['sections', 'checks']) assert.match(await page.locator(`${list} [data-study=${id}] .state`).innerText(), /not for an alternative/);
    await press(page, 'sections');
    assert.equal(await page.locator('.study-card[data-study=sections]').isVisible(), false);
    await press(page, 'earth'); await shown(page, 'earth');
    assert.deepEqual(await page.locator('.study-card[data-study=earth] option').evaluateAll((l) => l.map((o) => (o as HTMLOptionElement).value)), ['house', 'pads']);
    await page.evaluate(() => (window as any).studio.ed.leaveAlternative());
    await press(page, 'heat'); await shown(page, 'heat');
    await page.waitForFunction((w) => document.querySelector('.study-card tr[data-total] td')?.textContent === w, own);
    await page.context().close();
  },

  async pictures() {
    if (!shots) return;
    for (const [width, language, dark] of [[1280, 'en', false], [1280, 'sv', true], [390, 'en', false], [390, 'sv', true]] as const) {
      const page = await open({ width, language, dark }), tag = `${width}-${language}-${dark ? 'dark' : 'light'}`;
      await openList(page);
      await shot(page, `${tag}-list`);
      for (const [id, card] of STUDIES) {
        await press(page, id); await shown(page, card);
        if (width > 700 && id !== 'heat') await page.keyboard.press('Escape');
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());      // Escape leaves the button's own tip open
        await shot(page, `${tag}-${id}`);
      }
      await page.context().close();
    }
  },
};

try {
  const asked = process.argv.slice(2);
  for (const [name, part] of Object.entries(PARTS)) if (!asked.length || asked.includes(name)) { const t0 = Date.now(); await part(); console.log(`studies: ${name} ok (${((Date.now() - t0) / 1000).toFixed(1)} s)`); }
  assert.deepEqual(errors, []);
  console.log('studies: ok');
} finally {
  await browser.close();
  server.stop(true);
}
