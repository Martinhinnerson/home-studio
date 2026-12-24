// Window coverings (#479) in Chrome, against the fake Home Assistant only:
//   bun test/browser/coverings.ts   (installed Chrome or CHROME_PATH; COVER_SHOTS=<dir> keeps the screenshots)
// Each kind at open, half and closed in Render's Live view; unavailable; taps move a covering only with control
// on, never the garage door, never in a dry run; the Simulated sliders; the plan and the inspector (English and
// Swedish, phone width) with one undo step per change and the file's comments kept.

import { strict as assert } from 'node:assert';
import { copyFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium, deadline, stepTimeout, type Page } from './guard.ts';
import { FAKE_TOKEN, startFakeHa } from '../ha-fake.ts';
import { saveConfig } from '../../src/ha/config.ts';

delete process.env.HA_URL;
delete process.env.HA_TOKEN;
process.env.HOME_STUDIO_CONFIG = mkdtempSync(join(tmpdir(), 'covers-config-'));
const shots = process.env.COVER_SHOTS ?? join(import.meta.dir, '../../out/cover-shots');
mkdirSync(shots, { recursive: true });
deadline(240_000);
stepTimeout(60_000);

const { serveEditor, track } = await import('./guard.ts');
const house = mkdtempSync(join(tmpdir(), 'covers-house-'));
copyFileSync(join(import.meta.dir, '../fixtures/coverings/house.yaml'), join(house, 'house.yaml'));
const TYPES = ['venetian', 'roller', 'curtain', 'shutter', 'pleated'] as const;
const ids = TYPES.map((t) => `cover.test_${t}`);
const fake = track(startFakeHa(FAKE_TOKEN, { live: true }));
for (const id of [...ids, 'cover.test_garage']) fake.push(id, 'open', { friendly_name: id.slice(6).replace('_', ' '), current_position: 100, ...(id.endsWith('garage') ? { device_class: 'garage' } : {}) });
saveConfig({ url: fake.url, token: FAKE_TOKEN });
const server = serveEditor(() => new Map([['coverings', house]]), 0, true, undefined, false);
const url = server.url.toString();

const frames = (page: Page, n: number) => page.evaluate((n) => new Promise<void>((res) => {
  let i = 0; const f = () => (++i >= n ? res() : requestAnimationFrame(f)); requestAnimationFrame(f);
}), n);
const shot = async (page: Page, name: string) => { await frames(page, 4); await page.screenshot({ path: join(shots, name + '.png') }); };

/** Sets every covering in the fake and waits until the viewer has moved them there. */
async function set(page: Page, position: number, tilt = position): Promise<void> {
  for (const id of ids) fake.push(id, position > 0 ? 'open' : 'closed', { current_position: position, current_tilt_position: tilt });
  await page.waitForFunction(([p]) => {
    const k = (window as any).studio.render.viewer.core;
    return k._covers.length === 5 && k._covers.every((c: any) => c.cur.open === p / 100);
  }, [position] as const, { timeout: 60_000 });
}
/** One covering's parts as they stand: heights, scales and slat angles. */
const pose = (page: Page, id: string) => page.evaluate((id) => {
  const c = (window as any).studio.render.viewer.core._covers.find((c: any) => c.entity === id);
  return c.parts.map((p: any) => ({ part: p.part, y: p.node.position.y, sx: p.node.scale.x, sy: p.node.scale.y, tilt: p.node.rotation.x }));
}, id) as Promise<{ part: string; y: number; sx: number; sy: number; tilt: number }[]>;
const camera = async (page: Page, c: Record<string, unknown>) => {
  await page.evaluate((c) => (window as any).studio.render.viewer.setCamera(c), c);
  await frames(page, 10);
};
const inside = { floor: 'main', target: [5, 4, 1.25], distance: 8.2, azimuth: 180, polar: 72 };
const outside = { floor: 'outdoor', target: [7, 4, 1.4], distance: 6, azimuth: 20, polar: 75 };  // the whole walls

/** A real click on a covering's lowest bar or panel. */
async function tap(page: Page, entity: string): Promise<void> {
  const p = await page.evaluate((id) => {
    const k = (window as any).studio.render.viewer.core;
    const c = k._covers.find((c: any) => c.entity === id);
    const part = c.parts.find((p: any) => p.part === 'panel') ?? c.parts.find((p: any) => p.part === 'bar');
    let m: any = null;
    part.node.traverse((o: any) => { if (o.isMesh && !m) m = o; });
    m.updateWorldMatrix(true, false);
    m.geometry.computeBoundingBox();
    const v = m.geometry.boundingBox.getCenter(m.position.clone()).applyMatrix4(m.matrixWorld).project(k._camera);
    const r = k._renderer.domElement.getBoundingClientRect();
    return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
  }, entity);
  await page.mouse.click(p.x, p.y);
}

const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
});
try {
  const context = await browser.newContext({ viewport: { width: 1400, height: 850 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of (401|404|503)/.test(m.text())) errors.push(m.text()); });
  await page.goto(`${url}?example=coverings&view=floor`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60_000 });
  await page.click('#render-button');
  await page.waitForFunction(() => { const r = (window as any).studio.render; return r.active && r.shown && r.shown === r.draftId(); }, null, { timeout: 60_000 });

  // Simulated: a slider per covering
  await page.locator('[data-sim="cover:cover.test_roller"]').evaluate((el: HTMLInputElement) => { el.value = '0'; el.dispatchEvent(new Event('input')); });
  await page.waitForFunction(() => (window as any).studio.render.viewer.core._covers.find((c: any) => c.entity === 'cover.test_roller').cur.open === 0);
  await camera(page, inside);
  await shot(page, 'render-simulated-roller-closed');

  await page.click('[data-source=live]');
  await page.waitForSelector('[data-live=status][data-status="live"]');
  await camera(page, inside);

  for (const [name, position] of [['open', 100], ['half', 50], ['closed', 0]] as const) {
    await set(page, position);
    await camera(page, inside);
    await shot(page, `3d-${name}`);
    await camera(page, outside);
    await shot(page, `3d-${name}-outside`);
    // one close-up per kind
    for (const [i, type] of TYPES.entries()) {
      const x = [1.1, 3, 5, 7, 8.9][i]!;
      await camera(page, type === 'shutter' ? { ...outside, distance: 4, azimuth: 12 } : { floor: 'main', target: [x, 4, 1.35], distance: 3, azimuth: 165, polar: 78 });
      await shot(page, `3d-${type}-${name}`);
    }
    const rail = (await pose(page, 'cover.test_roller')).find((p) => p.part === 'panel')!;
    assert(Math.abs(rail.sy - Math.max(1 - position / 100, 0.02)) < 0.01, `the roller's fabric at ${position} %`);
    const curtain = (await pose(page, 'cover.test_curtain')).find((p) => p.part === 'left')!;
    assert(Math.abs(curtain.sx - (0.2 + 0.8 * (1 - position / 100))) < 0.01, `the curtain at ${position} %`);
    const up = (await pose(page, 'cover.test_shutter')).filter((p) => p.part === 'slat' && p.sx > 0.5).length;
    assert(position === 100 ? up === 0 : position === 0 ? up > 15 : up > 5 && up < 15, `shutter slats out at ${position} %: ${up}`);
  }

  // tilt: half open slats, lowered
  await set(page, 0, 50);
  await page.waitForFunction(() => (window as any).studio.render.viewer.core._covers[0].cur.tilt === 0.5, null, { timeout: 30_000 });
  assert((await pose(page, 'cover.test_venetian'))[0]!.tilt > 0.5, 'slats tilted');
  await camera(page, { floor: 'main', target: [1.1, 4, 1.35], distance: 2.4, azimuth: 160, polar: 78 });
  await shot(page, '3d-venetian-tilt-50');

  // unavailable: the resting pose, greyed; never the last value
  for (const id of ids) fake.push(id, 'unavailable', { current_position: 0 });
  await page.waitForFunction(() => (window as any).studio.render.viewer.core._covers.every((c: any) => c.cur.open === (c.size.type === 'curtain' ? 1 : 0.85)), null, { timeout: 30_000 });
  await camera(page, inside);
  await shot(page, '3d-unavailable');

  // taps: nothing while observing
  await set(page, 100);
  await set(page, 50);
  await camera(page, inside);
  await tap(page, 'cover.test_roller');
  await page.waitForSelector('[data-live=inspect]:not([hidden]) [data-live=inspect-entity]:has-text("cover.test_roller")');
  assert.equal(fake.calls.length, 0, 'observing sends nothing');
  await shot(page, 'live-inspect-observe');

  await page.click('[data-live=enable]');
  await page.waitForSelector('dialog[data-live=dialog][open]');
  assert.match(await page.textContent('dialog[data-live=dialog]') ?? '', /Bound window coverings \(5\)[\s\S]*Garage doors and gates are never moved/);
  assert.doesNotMatch(await page.textContent('dialog[data-live=dialog]') ?? '', /cover\.test_garage/);
  await shot(page, 'live-enable-dialog');
  await page.fill('[data-live=confirm]', fake.url);
  await page.click('[data-live=confirm-enable]');
  await page.waitForSelector('[data-live=badge]:not([hidden])');

  await tap(page, 'cover.test_roller');
  await page.waitForSelector('[data-live=outcome][data-outcome=done]');
  assert.deepEqual(fake.calls.map((c) => `${c.domain}.${c.service} ${c.data.entity_id}`), ['cover.close_cover cover.test_roller']);
  await page.waitForFunction(() => (window as any).studio.render.viewer.core._covers[1].cur.open === 0, null, { timeout: 30_000 });
  await page.click('[data-live=inspect-open_cover]');
  await page.waitForFunction(() => (window as any).studio.render.viewer.core._covers[1].cur.open === 1, null, { timeout: 30_000 });
  await shot(page, 'live-control');

  // the garage door is never moved, by a tap or anything else
  const before = fake.calls.length;
  await page.evaluate(() => (window as any).studio.render.viewer.core._activate('cover.test_garage'));
  await page.waitForTimeout(800);
  assert.equal(fake.calls.length, before, 'the garage door is not controlled');
  // and a dry run sends nothing
  await page.click('[data-live=dry-run]');
  await page.waitForSelector('[data-live=badge]:has-text("Dry run")');
  await tap(page, 'cover.test_roller');
  await page.waitForFunction(() => (window as any).studio.render.live.log.some((x: any) => x.outcome === 'dry-run'));
  assert.equal(fake.calls.length, before, 'dry run');
  // a garage door on a cover follows its position
  for (const [name, position] of [['closed', 0], ['open', 100]] as const) {
    fake.push('cover.test_garage', position ? 'open' : 'closed', { current_position: position });
    await page.waitForFunction((p) => (window as any).studio.render.viewer.core._doors.some((d: any) => d.entity === 'cover.test_garage' && d.cur === p), position / 100, { timeout: 30_000 });
    await camera(page, { floor: 'main', target: [9.75, 2, 1.7], distance: 8, azimuth: 270, polar: 78 });
    await shot(page, `3d-garage-${name}`);
  }
  await page.click('.render-back');

  // the inspector, and one undo step per change
  const select = () => page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.openingSel('main.walls[0]', 1)); });
  const covering = () => page.evaluate(() => (window as any).studio.ed.raw.floors[0].walls[0].openings[1].covering ?? null);
  const undoSteps = () => page.evaluate(() => (window as any).studio.ed.history.undoStack.length) as Promise<number>;
  await select();
  const type = page.locator('[data-covering=type]');
  await type.waitFor();
  const steps = await undoSteps();
  await type.selectOption('pleated');
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls[0].openings[1].covering.type === 'pleated');
  assert.equal(await undoSteps(), steps + 1, 'one step');
  await type.selectOption('');
  assert.equal(await covering(), null);
  assert.equal(await undoSteps(), steps + 2);
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.undo(); ed.undo(); });
  assert.deepEqual(await covering(), { type: 'roller', material: '#b9553f', entity: 'cover.test_roller' });
  assert.match(await page.evaluate(() => (window as any).studio.ed.doc.toString()) as string, /^# A made-up room/);

  // the plan, then the phone's inspector in both languages
  await page.goto(`${url}?example=coverings&view=plan`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60_000 });
  await select();
  await page.locator('[data-covering=type]').waitFor();
  await page.locator('[data-covering=type]').scrollIntoViewIfNeeded();
  await shot(page, 'plan-and-inspector');
  for (const lang of ['en', 'sv']) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate((l) => localStorage.setItem('home-studio:language', l), lang);
    await page.goto(`${url}?example=coverings&view=plan`);
    await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60_000 });
    await select();
    const el = page.locator('[data-covering=type]');
    await el.waitFor({ state: 'attached' });
    await el.evaluate((e) => { for (let p: any = e; p; p = p.parentElement) if (p.hidden) p.hidden = false; e.closest('.sec')!.scrollIntoView({ block: 'start' }); });
    await shot(page, `inspector-phone-${lang}`);
  }
  assert.deepEqual(errors, []);
  console.log(`coverings: passed; screenshots in ${shots}`);
} finally {
  await browser.close();
  server.stop(true);
  fake.stop();
}
