// The display stack and its Show list (#755): the same worded buttons in the same place in 3D, Plan, Side by side,
// Site and Roof; every row in the list everywhere, a grey one with its reason and a Switch that goes where it works;
// the list stays open while one orbits and draws, and Escape, the button and another list close it. Keyboard, a wide
// window, a narrow one and a phone both ways up, in English and Swedish. Mechanics only.
// Run with bun run test:show (installed Chrome or CHROME_PATH); SHOTS=<folder> saves screenshots.
import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, stepTimeout, type Page } from './guard.ts';
import { closeShow, openShow } from './show-open.ts';

deadline(420000);
stepTimeout(60000);
const ROWS = ['whole', 'roof', 'auto', 'xray', 'walls-hidden', 'below', 'plot', 'map', 'neighbours', 'distance', 'christmas', 'realistic', 'lens', 'drawing', 'layers', 'grid'];
const walls = (w: number, d: number) => [[0, 0, w, 0], [w, 0, w, d], [w, d, 0, d], [0, d, 0, 0]].map(([a, b, c, e]) => `      - {from: [${a}, ${b}], to: [${c}, ${e}], outer: true}`).join('\n');
const HOUSE = `house: Show
site: {geo: {lat: 59.3, lon: 18.1}, ground: lawn, plot: [-6, -6, 14, 12], roof: {type: gable, pitch: 30, overhang: 0.4}}
floors:
  - id: low
    name: Ground floor
    z: 0
    walls:
${walls(8, 6)}
    rooms:
      - {key: living, name: Living, rects: [[0, 0, 8, 6]], floor: wood_floor}
  - id: up
    name: Upper floor
    z: 2.7
    walls:
${walls(8, 6)}
    rooms:
      - {key: attic, name: Attic, rects: [[0, 0, 8, 6]], floor: wood_floor}
`;
const dir = await mkdtemp(join(tmpdir(), 'show-'));
await Bun.write(join(dir, 'house.yaml'), HOUSE);
const server = serveEditor(() => new Map([['show', dir]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const errors: string[] = [];
const shot = async (page: Page, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, name + '.png') }); };
const settle = (page: Page) => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));

async function open(width: number, height: number, o: { sv?: boolean; dark?: boolean; touch?: boolean; link?: string; when?: string } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', hasTouch: !!o.touch, isMobile: !!o.touch });
  await context.addInitScript(([l, theme]) => { try { localStorage.setItem('home-studio:language', l!); localStorage.setItem('home-studio:theme', theme!); } catch { /* none */ } }, [o.sv ? 'sv' : 'en', o.dark ? 'dark' : 'light']);
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date(o.when ?? '2026-06-10T12:00:00'));       // out of the decorations' season
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/ha/**', (r) => r.fulfill({ status: 404, body: '{}' }));   // never a real Home Assistant
  await page.goto(server.url + `?example=show${o.link ?? ''}`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready && (window as any).studio.ed.lastBuild);
  await settle(page);
  return { page, context };
}
const vp = (page: Page) => page.evaluate(() => { const { vp } = (window as any).studio; return { mode: vp.mode, site: vp.site, roof: vp.roof, floor: vp.floor, whole: vp.wholeWalls }; });
/** Where the buttons are, by their word. */
const stack = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#display-options > button')].filter((b) => b.getClientRects().length)
  .map((b) => { const r = b.getBoundingClientRect(); return `${b.querySelector('.txt')!.textContent} ${Math.round(r.x)},${Math.round(r.y)}`; }));
/** The rows as they read: the grey ones with their reason. */
const rows = (page: Page) => page.evaluate(() => Object.fromEntries([...document.querySelectorAll<HTMLElement>('#show-list [data-show]')].filter((r) => r.getClientRects().length)
  .map((r) => [r.dataset.show!, r.classList.contains('off') ? r.querySelector('.why')!.textContent! : '']))) as Promise<Record<string, string>>;
const ticked = (page: Page, id: string) => page.locator(`#${id}`).getAttribute('aria-pressed');

/** Nothing runs out of the list, the list is inside the view, and the drawing's middle is free. */
async function fits(page: Page, middle = true): Promise<void> {
  const m = await page.evaluate(() => {
    const l = document.querySelector<HTMLElement>('#show-list')!, r = l.getBoundingClientRect(), v = document.querySelector('#viewport')!.getBoundingClientRect(), box = (e: Element) => e.getBoundingClientRect();
    const out = [...l.querySelectorAll<HTMLElement>('button, label, select, .why, summary')].filter((e) => e.getClientRects().length && (box(e).right > r.right + 1 || box(e).left < r.left - 1)).map((e) => e.textContent!.trim());
    const hit = document.elementFromPoint(v.x + v.width / 2, v.y + v.height / 2);
    return { out, wide: l.scrollWidth - l.clientWidth, inside: r.left >= v.left && r.right <= v.right + 1 && r.top >= v.top - 1 && r.bottom <= v.bottom + 1, mid: !!hit?.closest('#show-list'), box: [r.x, r.y, r.width, r.height, v.width, v.height].map(Math.round).join() };
  });
  assert.deepEqual([m.out, m.wide <= 1, m.inside], [[], true, true], 'the list fits: ' + JSON.stringify(m));
  if (middle) assert.equal(m.mid, false, 'the middle of the drawing is free: ' + m.box);
}

async function wide(sv: boolean): Promise<void> {
  const say = (en: string, swe: string) => (sv ? swe : en);
  const { page, context } = await open(1280, 800, { sv, dark: sv });
  // --- a house opens on its roof with whole walls: the ticks say so
  assert.deepEqual(await vp(page), { mode: 'floor', site: false, roof: true, floor: 1, whole: true });
  const at = await stack(page);
  assert.deepEqual(at.map((s) => s.replace(/ [\d,]+$/, '')), sv ? ['Visa', 'Studier', 'Vyer', 'Gå runt'] : ['Show', 'Studies', 'Views', 'Walk']);
  await openShow(page);
  assert.deepEqual([await ticked(page, 'show-roof'), await ticked(page, 'whole')], ['true', 'true']);
  await fits(page);
  await shot(page, `show-roof-1280-${sv ? 'sv-dark' : 'en-light'}`);

  // --- the same buttons in the same place, and every row, in every view and level
  const views: [string, () => Promise<void>, Record<string, string>][] = [
    ['roof', async () => undefined, { whole: say('Always whole here · Switch', 'Alltid hela här · Byt') }],
    ['floor', () => page.locator('#show-roof').click(), { drawing: say('Plan only · Switch', 'Bara på planen · Byt'), whole: '', roof: '', below: '', map: '' }],
    ['plan', () => page.locator('#views [data-view=plan]').click(), { whole: say('3D only · Switch', 'Bara i 3D · Byt'), layers: '', drawing: '', grid: '', map: say('3D or the whole plot · Switch', 'I 3D eller på hela tomten · Byt') }],
    ['site plan', () => page.locator('#floors [data-site]').click(), { roof: say('Always shown here · Switch', 'Visas alltid här · Byt'), map: '', whole: say('On a floor in 3D · Switch', 'På en våning i 3D · Byt') }],
    ['site', () => page.locator('#views [data-view=floor]').click(), { below: say('Always shown here · Switch', 'Visas alltid här · Byt'), xray: '', realistic: '' }],
    ['side by side', async () => { await page.evaluate(() => (window as any).studio.vp.site && (document.querySelector('#floors [data-floor], #floors button:not([data-site], [data-roof])') as HTMLElement).click()); await page.locator('#split-view').click(); }, {}],
  ];
  for (const [name, go, want] of views) {
    await go();
    await settle(page);
    const now = await rows(page);
    assert.deepEqual([name, Object.keys(now)], [name, ROWS], 'every row is there');
    for (const [id, text] of Object.entries(want)) assert.equal(now[id], text, `${name}: ${id}`);
    if (name !== 'side by side') { assert.deepEqual([name, await stack(page)], [name, at], 'the buttons stand still'); await fits(page); }
    else assert.equal((await stack(page)).length, at.length);
    await shot(page, `show-${name.replaceAll(' ', '-')}-1280-${sv ? 'sv-dark' : 'en-light'}`);
  }
  await page.locator('#split-view').click();
  await settle(page);
  assert.equal(await page.locator('#show-head-light').textContent(), say('Light', 'Ljus'));
  assert.equal(await page.locator('#floors [data-site]').textContent(), say('Whole plot', 'Hela tomten'));
  assert.equal((await rows(page)).neighbours, say('None saved for this house · Fetch them', 'Inga sparade för huset · Hämta dem'));
  assert.equal((await rows(page)).christmas, say('From Advent to 13 January', 'Från advent till 13 januari'));
  await context.close();
}

async function works(): Promise<void> {
  const { page, context } = await open(1280, 800);
  await openShow(page);
  // --- Roof takes the roof off, and on; its key and Whole walls
  await page.locator('#show-roof').click();
  assert.deepEqual([(await vp(page)).roof, await ticked(page, 'show-roof'), (await vp(page)).floor], [false, 'false', 1]);
  await page.locator('#show-roof').click();
  assert.equal((await vp(page)).roof, true);
  // --- Switch: Whole walls from the roof goes to the floor and changes nothing else; the row has the focus
  await page.locator('[data-show=whole] .why button').click();
  assert.deepEqual([await vp(page), await page.evaluate(() => document.activeElement?.id)], [{ mode: 'floor', site: false, roof: false, floor: 1, whole: true }, 'whole']);
  await page.keyboard.press('h');
  assert.equal(await ticked(page, 'whole'), 'false');
  assert.equal((await rows(page)).auto, 'Turn on Whole walls first');
  await page.keyboard.press('h');
  // --- #864: at the roof level and the whole plot the walls are not lowered; the row says why and can still be switched
  await page.locator('#show-roof').click();
  await page.locator('#auto-half-walls').click();
  assert.equal(await ticked(page, 'auto-half-walls'), 'false');
  await page.locator('#auto-half-walls').click();
  assert.equal(await ticked(page, 'auto-half-walls'), 'true');
  await page.locator('[data-show=whole] .why button').click();
  // --- Switch to the plan and back
  await page.locator('[data-show=drawing] .why button').click();
  assert.deepEqual([(await vp(page)).mode, await page.locator('#drawing').isEnabled()], ['plan', true]);
  await page.locator('[data-show=xray] .why button').click();
  assert.equal((await vp(page)).mode, 'floor');
  // --- X-ray: a short press switches, and the box follows
  await page.locator('#xray').click();
  assert.equal(await page.evaluate(() => (window as any).studio.vp.xray.on), true);
  await page.locator('#xray').click();
  assert.equal(await page.evaluate(() => (window as any).studio.vp.xray.on), false);

  // --- it stays open while the drawing is worked in: orbit, then a wall drawn beside it
  const camera = () => page.evaluate(() => (window as any).studio.vp.persp.position.toArray().map((n: number) => +n.toFixed(2)).join());
  const box = (await page.locator('#viewport').boundingBox())!, before = await camera();
  await page.mouse.move(box.x + 250, box.y + 300);
  await page.mouse.down();
  await page.mouse.move(box.x + 330, box.y + 340, { steps: 5 });
  await page.mouse.up();
  await settle(page);
  assert.notEqual(await camera(), before, 'the view turned');
  assert.ok(await page.locator('#show-list').isVisible(), 'open after orbiting');
  assert.ok(await page.locator('#camera-back').isVisible(), 'camera back is there');
  await page.locator('#views [data-view=plan]').click();
  await page.keyboard.press('l');
  await page.mouse.click(box.x + 200, box.y + 300);
  await page.mouse.move(box.x + 300, box.y + 300);
  await page.waitForFunction(() => (window as any).studio.ed && document.querySelector('#context-bar')?.getClientRects().length);
  assert.ok(await page.locator('#show-list').isVisible(), 'open while drawing');
  await page.keyboard.press('Escape');                                  // the wall's: nothing drawn, the list stays
  assert.ok(await page.locator('#show-list').isVisible(), 'the first Escape ends the wall');
  await page.keyboard.press('v');
  await page.keyboard.press('Escape');
  assert.ok(await page.locator('#show-list').isHidden(), 'the next closes the list');

  // --- keyboard: opened with Enter the first row that works has the focus; arrows, Space, Escape back to the button
  await page.locator('#views [data-view=floor]').click();
  await page.locator('#show-button').focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'whole');
  const whole = (await vp(page)).whole;
  await page.keyboard.press('Space');
  assert.equal((await vp(page)).whole, !whole);
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'show-roof');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Escape');
  assert.deepEqual([await page.locator('#show-list').isHidden(), await page.evaluate(() => document.activeElement?.id)], [true, 'show-button']);

  // --- one list at a time
  await openShow(page);
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('display-list-open', { detail: 'studies' })));
  assert.ok(await page.locator('#show-list').isHidden(), 'Studies closes Show');
  await openShow(page);
  await page.locator('#views-button').click();
  assert.deepEqual([await page.locator('#show-list').isHidden(), await page.locator('.views-menu').first().isVisible()], [true, true]);
  await openShow(page);
  assert.equal(await page.locator('.views-menu').first().isVisible(), false);

  // --- the lens (#832): by the keys, the same size of what is looked at, camera back takes no step for it
  const lens = () => page.evaluate(() => { const { vp } = (window as any).studio; return { fov: Math.round(vp.persp.fov), size: vp.persp.position.distanceTo(vp.controls.target) * Math.tan((vp.persp.fov * Math.PI) / 360) }; });
  const normal = await lens();
  assert.equal(normal.fov, 25);
  await page.locator('#lens').focus();
  await page.keyboard.press('End');
  const wideLens = await lens();
  assert.equal(wideLens.fov, 75);
  assert.ok(Math.abs(wideLens.size / normal.size - 1) < 0.02, `the same size: ${normal.size}, ${wideLens.size}`);
  assert.equal(await page.locator('#lens-says').textContent(), 'Wide · 75°');
  await settle(page);
  await shot(page, 'show-lens-1280');
  await page.keyboard.press('f');
  assert.equal((await lens()).fov, 75, 'Fit keeps the lens');
  await page.locator('#lens-normal').click();
  assert.deepEqual([(await lens()).fov, await page.evaluate(() => document.activeElement?.id)], [25, 'lens']);
  // --- light: its choices are under the row while it is on
  await page.locator('#realistic').click();
  await page.locator('#show-light #realistic-bar').waitFor();
  await fits(page);
  await shot(page, 'show-light-1280');
  await page.locator('#views [data-view=plan]').click();
  assert.ok(await page.locator('#realistic-bar').isHidden(), 'no light in the plan');
  // --- the layers unfold in place; grid
  await page.locator('#plan-layers > summary').click();
  assert.ok(await page.locator('#show-labels').isVisible());
  await fits(page);
  await page.locator('#grid-visible').click();
  await shot(page, 'show-layers-1280');
  // --- Search opens the list at what it names
  await closeShow(page);
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('plan layers');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.activeElement?.closest('#plan-layers'));
  assert.ok(await page.locator('#show-list').isVisible());
  assert.equal(await page.evaluate(() => (window as any).studio.ed.dirty ?? false), false, 'nothing written to the house');
  await context.close();
}

async function phone(sv: boolean, width: number, height: number): Promise<void> {
  const { page, context } = await open(width, height, { sv, dark: sv, touch: true, link: '&view=floor' });
  const at = await stack(page), name = `${width}-${sv ? 'sv-dark' : 'en-light'}`;
  assert.deepEqual(at.map((s) => s.replace(/ [\d,]+$/, '')), sv ? ['Visa', 'Studier'] : ['Show', 'Studies'], 'Show and Studies; the others are at the foot of the list');
  await shot(page, `phone-${name}`);
  await openShow(page);
  await settle(page);
  await fits(page, false);
  assert.deepEqual(Object.keys(await page.evaluate(() => Object.fromEntries([...document.querySelectorAll<HTMLElement>('#show-list [data-show]:not([data-show=building])')].map((r) => [r.dataset.show!, 1])))), ROWS);
  const share = await page.evaluate(() => document.querySelector('#show-list')!.getBoundingClientRect().height / document.querySelector('#viewport')!.getBoundingClientRect().height);
  if (height > width) assert.ok(share < 0.62, `the drawing keeps its share: ${share}`);
  const small = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#show-list :is(.row > button, .row > label, .why button, #show-foot button)')].filter((e) => e.getClientRects().length && e.getBoundingClientRect().height < 43).map((e) => e.textContent));
  assert.deepEqual(small, [], 'a finger can hit every row');
  await shot(page, `phone-show-${name}`);
  // Views and Walk at the foot of the list
  await page.locator('#show-foot #walk').scrollIntoViewIfNeeded();
  assert.ok(await page.locator('#show-foot #walk').isEnabled());
  await shot(page, `phone-foot-${name}`);
  await page.locator('#show-foot #views-button').tap();
  assert.deepEqual([await page.locator('.views-menu').first().isVisible(), await page.locator('#show-list').isHidden()], [true, true]);
  await page.keyboard.press('Escape');
  await page.locator('#views [data-view=plan]').tap();
  assert.deepEqual(await stack(page), at, 'the button stands still');
  await openShow(page);
  assert.match((await rows(page)).whole!, sv ? /Byt/ : /Switch/);
  await page.locator('[data-show=whole] .why button').tap();
  assert.equal((await vp(page)).mode, 'floor');
  await context.close();
}

try {
  const only = process.argv[2];
  for (const [name, run] of [['en', () => wide(false)], ['sv', () => wide(true)], ['works', works],
    ['phone', async () => { await phone(false, 390, 844); await phone(true, 390, 844); }], ['sideways', () => phone(false, 844, 390)]] as [string, () => Promise<void>][]) {
    if (only && only !== name) continue;
    await run();
    console.log(`show ${name}: ok`);
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  server.stop();
  await rm(dir, { recursive: true, force: true });
}
