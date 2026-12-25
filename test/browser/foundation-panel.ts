// #379: the House tab's Foundation block on the sloped hillside example (a temporary copy): each type and its
// fields, one change one undo step, a refused value by its field, comments kept, step rows, the 3D foundation,
// Swedish and a 390 px phone. Screenshots: SHOT_DIR.
import { strict as assert } from 'node:assert';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stageCommands, type EditCommand } from '../../src/app/commands.ts';
import { chromium, deadline, serveEditor, stepTimeout, type Page } from './guard.ts';

deadline(240000);
stepTimeout(60000);
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const temp = mkdtempSync(join(tmpdir(), 'hs-foundation-'));
cpSync(join(import.meta.dir, '../../examples/hillside-house'), join(temp, 'hill'), { recursive: true });
// the same house with a garage turned 30° down the slope (#640)
cpSync(join(temp, 'hill'), join(temp, 'garage'), { recursive: true });
const garageFile = join(temp, 'garage', 'house.yaml');
writeFileSync(garageFile, stageCommands(readFileSync(garageFile, 'utf8'), [
  { op: 'building.add', building: 'Garage', rect: [13, -11, 20, -5], z: -2 },
  { op: 'building.turn', building: 'Garage', deg: 30, keep_z: true },
] as EditCommand[]).document.toString());
const server = serveEditor(() => new Map([['hill', join(temp, 'hill')], ['garage', join(temp, 'garage')]]));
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

async function open(page: Page, floor = 'Entry level', example = 'hill'): Promise<void> {
  await page.goto(server.url + `?example=${example}&view=3d`);
  await ready(page);
  const chip = page.locator('#floors button', { hasText: floor });
  if ((await chip.getAttribute('aria-pressed')) !== 'true') {
    if (await page.locator('#floor-chip').isVisible()) await page.click('#floor-current');   // a phone's floor list is a popover (#481)
    await chip.click();
  }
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

  // a detached building (#640): its own block, at its place and angle, one change one step, the house untouched
  for (const width of [1440, 390]) {
    const narrow = width < 500;
    const c = await browser.newContext({ viewport: { width, height: narrow ? 844 : 900 }, hasTouch: narrow, isMobile: narrow, reducedMotion: 'reduce' });
    const p = await c.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await open(p, 'Garage', 'garage');
    const block = p.locator('[data-house-more=foundation]');
    assert.equal((await block.locator('summary').textContent())!.trim(), 'Foundation of Garage');
    assert.match((await p.textContent('[data-foundation-whose]'))!, /For Garage only/);
    assert.equal(await p.inputValue('#fnd-type'), 'slab');
    assert.equal(await p.getAttribute('#fnd-level', 'placeholder'), '-2');
    const house = await foundation(p), was = await drawn(p), plain = await text(p), count = await undos(p);
    await set(p, 'fnd-slab', '0.25');
    await p.waitForFunction(() => (window as any).studio.ed.raw.buildings.find((b: any) => b.name === 'Garage').foundation?.slab === 0.25);
    assert.equal(await undos(p), count + 1);
    assert.deepEqual(await foundation(p), house);
    assert.notEqual(await redrawn(p, was), was);
    await ready(p);
    await p.locator('[data-foundation-figures]').waitFor();
    assert.match((await p.textContent('[data-foundation-figures]'))!, /Concrete.*Floor level \(Garage\)/);
    await shot(p, `${width}-garage`);
    await p.locator('[data-foundation-figures]').evaluate((e) => e.scrollIntoView({ block: 'end' }));
    if (shots) await p.screenshot({ path: join(shots, `${width}-garage-figures.png`) });
    assert.deepEqual(await p.$eval('[data-house-more=foundation]', (d) => [...d.querySelectorAll('select, input, button, dt, dd, .sub, .err, summary')]
      .filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.left < -0.5 || r.right > innerWidth + 0.5); }).map((e) => e.outerHTML.slice(0, 80))), []);
    if (!narrow) {
      await p.selectOption('#fnd-type', 'stepped');
      await p.locator('#fnd-axis option', { hasText: 'Along its own x' }).waitFor({ state: 'attached' });
      await p.locator('#fnd-type').selectOption('slab');
      await p.waitForFunction(() => (window as any).studio.ed.raw.buildings[0].foundation.type === 'slab');
      await p.evaluate(() => (window as any).studio.ed.undo(3));
      for (let i = 0; i < 3 && (await text(p)) !== plain; i++) await p.evaluate(() => (window as any).studio.ed.undo());
      assert.equal(await text(p), plain);
      await ready(p);
      // the house's block says whose it is, and that the garage has its own
      await open(p, 'Entry level', 'garage');
      assert.equal((await block.locator('summary').textContent())!.trim(), 'Foundation of the house');
      assert.match((await p.textContent('[data-foundation-whose]'))!, /For the house only/);
      const own = await drawn(p);
      await p.evaluate(() => (window as any).studio.ed.edit((d: any) => { d.set(['buildings', 0, 'foundation'], { type: 'slab' }); }));
      await redrawn(p, own);
      await ready(p);
      // on the house's floor the garage is shown where it stands: its foundation is turned with it, 7 by 6 m at 30° takes 9.06 by 8.70 m
      const span = await p.evaluate(() => {
        let out: number[] = [];
        (window as any).studio.vp.model.updateMatrixWorld(true);
        (window as any).studio.vp.model.traverse((o: any) => {
          if (o.userData?.role !== 'foundation' || !o.name.includes('Garage')) return;
          o.traverse((m: any) => {
            if (!m.isMesh) return;
            m.geometry.computeBoundingBox();
            const b = m.geometry.boundingBox.clone().applyMatrix4(m.matrixWorld);
            out = out.length ? [Math.min(out[0]!, b.min.x), Math.min(out[1]!, b.min.z), Math.max(out[2]!, b.max.x), Math.max(out[3]!, b.max.z)] : [b.min.x, b.min.z, b.max.x, b.max.z];
          });
        });
        return out;
      });
      assert.ok(Math.abs(span[2]! - span[0]! - 9.06) < 0.1 && Math.abs(span[3]! - span[1]! - 8.7) < 0.1, `turned with the garage: ${span}`);
      assert.ok(Math.abs((span[0]! + span[2]!) / 2 - 16.5) < 0.1 && Math.abs((span[1]! + span[3]!) / 2 - 8) < 0.1, `where the garage stands: ${span}`);
    }
    await c.close();
  }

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
