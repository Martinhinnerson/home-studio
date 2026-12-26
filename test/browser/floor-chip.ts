// #481: on a phone the floor list is one chip naming the current floor; tapping it opens the list, a pick, Escape
// or a tap outside closes it. It stands in the view's head beside the view buttons (#577). A narrow window with a
// mouse keeps the up and down buttons; the desktop keeps the open list and has no chip.
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { chromium, serveEditor, type Page } from './guard.ts';

const shots = process.env.FLOOR_CHIP_SHOTS ?? join(import.meta.dir, '../../out/floor-chip-shots');
mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const LONG = 'Övervåningen med det stora allrummet och sovrummen';
const extra = `
  - id: attic
    name: ${LONG}
    z: 5.6
    height: 2.4
    walls: []
    rooms: []
`;

async function open(size: { width: number; height: number }, language: string, touch: boolean) {
  const context = await browser.newContext({ viewport: size, hasTouch: touch });
  await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), language);
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url + '?example=workshop&view=plan');
  await ready(page);
  await page.evaluate((more) => {
    const { ed } = (window as any).studio;
    ed.load(ed.doc.toString().replace(/\n*$/, '\n') + more.replace(/^\n/, ''), ed.source);
  }, extra);
  await ready(page);
  await page.waitForFunction(() => (window as any).studio.vp.floors.length === 3);
  return { page, errors, context };
}
const ready = (page: Page) => page.waitForFunction(() => (window as any).studio?.ed.ready);
const level = (page: Page) => page.evaluate(() => { const { vp } = (window as any).studio; return vp.site ? 'site' : vp.roof ? 'roof' : vp.floors[vp.floor].id; });
/** The boxes of the controls on the plan that are shown; none may cover another, and all stay inside it. */
async function apart(page: Page, what: string, ids = ['floor-chip', 'context-bar', 'views', 'display-options', 'nav', 'floors']) {
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  const { area, boxes } = await page.evaluate((ids) => {
    const rect = (e: Element) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, r: r.right, b: r.bottom }; };
    return {
      area: rect(document.querySelector('#viewport')!),
      boxes: ids.map((id) => ({ id, e: document.getElementById(id)! })).filter(({ e }) => e.checkVisibility()).map(({ id, e }) => ({ id, ...rect(e) })),
    };
  }, ids);
  for (const [i, a] of boxes.entries()) {
    assert.ok(a.x >= area.x - 1 && a.r <= area.r + 1 && a.y >= area.y - 1 && a.b <= area.b + 1, `${what}: #${a.id} inside the plan ${JSON.stringify({ a, area })}`);
    for (const b of boxes.slice(i + 1)) assert.ok(a.r <= b.x + 1 || b.r <= a.x + 1 || a.b <= b.y + 1 || b.b <= a.y + 1, `${what}: #${a.id} covers #${b.id} ${JSON.stringify({ a, b })}`);
  }
  return Object.fromEntries(boxes.map((b) => [b.id, b]));
}

try {
  for (const [width, language] of [[360, 'en'], [390, 'sv'], [430, 'sv']] as const) {
    const { page, errors, context } = await open({ width, height: 844 }, language, true);
    const chip = page.locator('#floor-current'), list = page.locator('#floors'), up = page.locator('#floor-up'), down = page.locator('#floor-down');
    const pick = async (name: string) => { await chip.tap(); await list.locator('button', { hasText: name }).tap(); };
    const expanded = () => chip.getAttribute('aria-expanded');
    assert.ok(await chip.isVisible() && await list.isHidden(), 'the chip stands for the list');
    assert.equal(await chip.getAttribute('aria-controls'), 'floors');
    assert.equal(await expanded(), 'false');
    assert.equal((await chip.textContent())!.trim(), 'Main');
    assert.equal(await chip.getAttribute('aria-label'), language === 'sv' ? 'Våning: Main' : 'Floor: Main');
    const at = await apart(page, `${width} closed`);
    const share = (b: { x: number; r: number; y: number; b: number }, v = page.viewportSize()!) => (b.r - b.x) * (b.b - b.y) / (v.width * v.height);
    assert.ok(share(at['floor-chip']!) < 0.05, 'the chip is small');
    const phone = width <= 520;
    if (phone) assert.ok(at['floor-chip']!.y < at.views!.b && at['floor-chip']!.x >= at.views!.r, 'in the head, beside the view buttons');
    if (phone) assert.ok(await up.isHidden() && await down.isHidden(), 'one compact button');
    await page.screenshot({ path: join(shots, `phone-${width}-${language}.png`) });

    // tap: opens; a pick changes the floor, closes it and returns the focus to the chip
    await chip.tap();
    assert.equal(await expanded(), 'true');
    assert.ok(await list.isVisible());
    await apart(page, `${width} open`, ['floor-chip', 'floors']);
    await page.screenshot({ path: join(shots, `phone-${width}-${language}-open.png`) });
    await list.locator('button', { hasText: LONG }).tap();
    assert.equal(await level(page), 'attic');
    assert.ok(await list.isHidden());
    assert.equal(await expanded(), 'false');
    assert.ok(await chip.evaluate((e) => e === document.activeElement), 'focus back on the chip');
    assert.ok(await page.locator('#floor-current .name').evaluate((e) => e.scrollWidth > e.clientWidth), 'a long name ends in an ellipsis');
    await apart(page, `${width} long name`);
    await page.screenshot({ path: join(shots, `phone-${width}-${language}-long.png`) });

    // every level from the list
    await pick('upper');
    assert.equal(await level(page), 'upper');
    await pick('Main');
    assert.equal(await level(page), 'main');
    await pick(language === 'sv' ? 'Hela tomten' : 'Whole plot');
    assert.equal(await level(page), 'site');
    await pick('Main');
    assert.equal(await level(page), 'main');

    // keyboard: Enter opens on the current floor, arrows move, Escape closes, Enter picks
    const focused = () => page.evaluate(() => document.activeElement?.textContent?.trim());
    await chip.focus();
    await page.keyboard.press('Enter');
    assert.equal(await focused(), 'Main');
    await page.keyboard.press('Home');
    assert.equal(await focused(), LONG);
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Escape');
    assert.ok(await list.isHidden() && await chip.evaluate((e) => e === document.activeElement), 'Escape closes and returns the focus');
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    assert.equal(await level(page), 'upper');
    assert.ok(await list.isHidden() && await chip.evaluate((e) => e === document.activeElement));

    // a tap outside closes it
    await chip.tap();
    const plan = (await page.locator('#viewport').boundingBox())!;
    await page.touchscreen.tap(plan.x + plan.width - 80, plan.y + 130);
    assert.ok(await list.isHidden() && await expanded() === 'false', 'a tap outside closes the list');
    assert.equal(await level(page), 'upper');

    // with a selection the tool's card is at the bottom, away from the chip
    await pick('Main');
    await page.evaluate(() => { const { ed } = (window as any).studio; ed.select({ path: ['floors', 0, 'walls', 0], kind: 'wall' }); });
    await page.locator('#context-bar').waitFor({ state: 'visible' });
    const sel = await apart(page, `${width} selected`);
    assert.ok(sel['context-bar']!.y > sel['floor-chip']!.b, 'the card is below the chip');
    await page.screenshot({ path: join(shots, `phone-${width}-${language}-selected.png`) });
    await chip.tap();
    await apart(page, `${width} selected, open`, ['floor-chip', 'floors']);

    assert.deepEqual(errors, []);
    await context.close();
  }

  { // a narrow window with a mouse: the arrows step one level, disabled at the ends
    const { page, errors, context } = await open({ width: 500, height: 844 }, 'en', false);
    const up = page.locator('#floor-up'), down = page.locator('#floor-down');
    await page.locator('#floor-current').click();
    await page.locator('#floors button', { hasText: LONG }).click();
    assert.ok(await up.isDisabled(), 'nothing above the top floor');
    await down.click();
    assert.equal(await level(page), 'upper');
    await down.click();
    await down.click();
    assert.equal(await level(page), 'site');
    assert.ok(await down.isDisabled() && await up.isEnabled(), 'nothing below the site');
    await up.click();
    assert.equal(await level(page), 'main');
    assert.deepEqual(errors, []);
    await context.close();
  }

  const { page, errors, context } = await open({ width: 1280, height: 800 }, 'en', false);
  assert.ok(await page.locator('#floor-chip').isHidden(), 'no chip on the desktop');
  assert.ok(await page.locator('#floors').isVisible(), 'the list stays open on the desktop');
  await page.locator('#floors button', { hasText: LONG }).click();
  assert.equal(await level(page), 'attic');
  assert.ok(await page.locator('#floors').isVisible());
  await page.screenshot({ path: join(shots, 'desktop.png') });
  assert.deepEqual(errors, []);
  await context.close();
  console.log('floor-chip: ok');
} finally {
  await browser.close();
  server.stop(true);
}
