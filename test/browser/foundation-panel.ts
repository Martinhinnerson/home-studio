// #379: the House tab's Foundation block on the sloped hillside example (a temporary copy): each type and its
// fields, one change one undo step, a refused value by its field, comments kept, step rows, the 3D foundation,
// Swedish and a 390 px phone. Screenshots: SHOT_DIR.
import { strict as assert } from 'node:assert';
import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, stepTimeout, type Page } from './guard.ts';

deadline(240000);
stepTimeout(60000);
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const temp = mkdtempSync(join(tmpdir(), 'hs-foundation-'));
cpSync(join(import.meta.dir, '../../examples/hillside-house'), join(temp, 'hill'), { recursive: true });
const server = serveEditor(() => new Map([['hill', join(temp, 'hill')]]));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch((e) => { server.stop(true); throw e; });
const errors: string[] = [];

const ready = (page: Page) => page.waitForFunction(() => (window as any).studio?.ed.ready && !(window as any).studio.ed.error);
const text = (page: Page) => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const foundation = (page: Page) => page.evaluate(() => (window as any).studio.ed.raw.foundation);
const undos = (page: Page) => page.evaluate(() => (window as any).studio.ed.history.changes.length as number);
/** The 3D foundation: how many corners and how far down it reaches, or null when there is none. */
const drawn = (page: Page) => page.evaluate(() => {
  let n = 0, size = '';
  (window as any).studio.vp.model?.traverse((o: any) => {
    if (o.userData?.role !== 'foundation') return;
    o.traverse((m: any) => {
      if (!m.isMesh) return;
      m.geometry.computeBoundingBox();
      const b = m.geometry.boundingBox;
      n += m.geometry.attributes.position.count;
      size += [b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z].map((v: number) => v.toFixed(3)).join(' ');
    });
  });
  return n ? `${n} ${size}` : null;
});
const redrawn = async (page: Page, before: string | null) => {
  for (let i = 0; i < 200; i++) { const now = await drawn(page); if (now !== before) return now; await page.waitForTimeout(100); }
  assert.fail(`the 3D foundation stayed ${before}`);
};
const shot = async (page: Page, name: string) => {
  if (!shots) return;
  await page.locator('[data-house-more=foundation]').evaluate((e) => e.scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: join(shots, name + '.png') });
};

async function open(page: Page, floor = 'Entry level'): Promise<void> {
  await page.goto(server.url + '?example=hill&view=3d');
  await ready(page);
  const chip = page.locator('#floors button', { hasText: floor });
  if ((await chip.getAttribute('aria-pressed')) !== 'true') await chip.click();
  if (!(await page.locator('#panel-tabs [data-tab=house]').isVisible())) await page.click('#panel-toggle');
  await page.click('#panel-tabs [data-tab=house]');
  const block = page.locator('[data-house-more=foundation]');
  await block.waitFor();
  if (!(await block.evaluate((e: HTMLDetailsElement) => e.open))) {
    assert.equal(await page.locator('#fnd-type').count(), 0, 'nothing is built while folded');
    await block.locator('summary').click();
  }
  await page.locator('#fnd-type').waitFor();
}
const set = async (page: Page, id: string, value: string) => {
  await page.fill('#' + id, value);
  await page.press('#' + id, 'Enter');
};
const fields = (page: Page) => page.$$eval('.foundation-body input[id^=fnd-]:not([id^=fnd-step])', (l) => l.map((e) => e.id.slice(4)).join(' '));

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await open(page);
  const first = await text(page);
  const comment = '# the lower floor is a walk-out';
  assert.ok(first.includes(comment));
  assert.equal(await page.inputValue('#fnd-type'), 'walkout');
  assert.equal(await fields(page), 'level sill slab wall');
  assert.equal(await page.getAttribute('#fnd-sill', 'placeholder'), '0.15');
  assert.equal(await page.inputValue('#fnd-sill'), '', 'a default is not written');
  assert.match((await page.textContent('[data-foundation-figures]'))!, /Concrete.*m³.*Ground under the house/);
  await shot(page, '1440-walkout');

  // one change, one step; 3D follows; the comment stays; undo takes it back exactly
  const before = await drawn(page);
  assert.ok(before, 'the foundation is drawn');
  const n = await undos(page);
  await set(page, 'fnd-slab', '40 cm');
  await page.waitForFunction(() => (window as any).studio.ed.raw.foundation.slab === 0.4);
  assert.equal(await undos(page), n + 1);
  await redrawn(page, before);
  assert.ok((await text(page)).includes(comment));
  await page.evaluate(() => (window as any).studio.ed.undo());
  assert.equal(await text(page), first);
  await ready(page);

  // wrong input: the op's message by the field, nothing changed
  await set(page, 'fnd-slab', '3');
  await page.locator('.foundation-body .ctl-error', { hasText: 'slab must be at most 2 m' }).waitFor();
  assert.equal(await text(page), first);
  await set(page, 'fnd-wall', 'abc');
  await page.locator('#fnd-wall[aria-invalid=true]').waitFor();
  assert.equal(await text(page), first);

  // every type: its own fields and line, one undo step each
  for (const [type, want] of [['slab', 'level slab wall'], ['piers', 'level spacing crawl'], ['raised', 'level spacing crawl wall'], ['stepped', 'level slab wall']] as const) {
    const count = await undos(page), was = await drawn(page);
    await page.selectOption('#fnd-type', type);
    await page.waitForFunction((v) => (window as any).studio.ed.raw.foundation.type === v, type);
    await page.waitForFunction((v) => (document.querySelector('#fnd-type') as HTMLSelectElement)?.value === v, type);
    assert.equal(await fields(page), want, type);
    assert.equal(await undos(page), count + 1);
    assert.ok((await text(page)).includes(comment));
    if (type === 'piers') await redrawn(page, was);       // no slab or wall under piers
    await ready(page);
    if (type !== 'stepped') await shot(page, `1440-${type}`);
  }
  assert.ok(await page.locator('[data-foundation-problem]', { hasText: 'No steps yet' }).count());
  await page.selectOption('#fnd-axis', 'y');
  await page.waitForFunction(() => (window as any).studio.ed.raw.foundation.axis === 'y');
  await page.click('[data-add-step]');
  await page.locator('[data-step-row="0"]').waitFor();
  await page.click('[data-add-step]');
  await page.locator('[data-step-row="1"]').waitFor();
  const count = await undos(page);
  await set(page, 'fnd-step-0-level', '-0.8');
  await page.waitForFunction(() => (window as any).studio.ed.raw.foundation.steps[0].level === -0.8);
  assert.equal(await undos(page), count + 1);
  await shot(page, '1440-stepped');
  await page.click('[data-remove-step="0"]');
  await page.waitForFunction(() => (window as any).studio.ed.raw.foundation.steps.length === 1);
  await page.click('[data-remove-step="0"]');
  await page.waitForFunction(() => (window as any).studio.ed.raw.foundation.steps === undefined);
  // emptying a field removes the key
  await set(page, 'fnd-level', '');
  await page.waitForFunction(() => (window as any).studio.ed.raw.foundation.level === undefined);
  assert.ok((await text(page)).includes(comment));

  // the lowest floor shows it too, also when the house sits on a higher one
  await open(page, 'Garden level');

  // Swedish
  await page.evaluate(() => localStorage.setItem('home-studio:language', 'sv'));
  await open(page);
  assert.equal((await page.textContent('[data-house-more=foundation] > summary'))!.trim(), 'Grund');
  assert.match((await page.textContent('.foundation-body'))!, /Souterräng.*lattans tjocklek.*Betong.*Mark under huset/);
  await set(page, 'fnd-slab', '3');
  await page.locator('.foundation-body .ctl-error', { hasText: 'Högst 2 m' }).waitFor();
  await shot(page, '1440-sv');

  // no block in the file yet: a slab by default, nothing written until something is set
  await page.evaluate(() => localStorage.setItem('home-studio:language', 'en'));
  await open(page);
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.edit((d: any) => { d.remove(['foundation']); }); });
  await page.locator('#fnd-type option', { hasText: 'Slab (default)' }).waitFor({ state: 'attached' });
  await ready(page);
  assert.equal(await foundation(page), undefined);
  assert.equal(await drawn(page), null);
  assert.equal(await page.getAttribute('#fnd-level', 'placeholder'), '-2.7');
  await set(page, 'fnd-slab', '0.25');
  await page.waitForFunction(() => (window as any).studio.ed.raw.foundation?.slab === 0.25);
  await redrawn(page, null);
  await context.close();

  // phone
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  const small = await phone.newPage();
  small.on('pageerror', (e) => errors.push(e.message));
  await open(small);
  const over = () => small.$eval('[data-house-more=foundation]', (d) => [...d.querySelectorAll('select, input, button, dt, dd, .sub, .err')]
    .filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.left < -0.5 || r.right > innerWidth + 0.5); }).map((e) => e.outerHTML.slice(0, 80)));
  assert.deepEqual(await over(), []);
  await shot(small, '390-walkout');
  await small.locator('[data-foundation-figures]').evaluate((e) => e.scrollIntoView({ block: 'end' }));
  if (shots) await small.screenshot({ path: join(shots, '390-figures.png') });
  await small.selectOption('#fnd-type', 'stepped');
  await small.locator('[data-add-step]').click();
  await small.locator('[data-step-row="0"]').waitFor();
  assert.deepEqual(await over(), []);
  await shot(small, '390-stepped');
  await phone.close();
  assert.deepEqual(errors, []);
  console.log('foundation-panel: ok');
} finally {
  await browser.close();
  server.stop(true);
  rmSync(temp, { recursive: true, force: true });
}
