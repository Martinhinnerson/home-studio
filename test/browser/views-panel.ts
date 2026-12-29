// #387: the Views control. Save the camera under a name (keyboard), show it again (not an edit), rename, reorder,
// update, delete and undo; a plan view; the last camera coming back after a reload, and bad stored data ignored;
// reduced motion and an animated recall; the panel at phone width and in the dark theme.
// bun test/browser/views-panel.ts (installed Chrome or CHROME_PATH). Screenshots go to KEEP_PNG when set.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { answerAsks } from './ask.ts';
import { chromium, serveEditor, type Page } from './guard.ts';
import { openShow, pressInShow } from './show-open.ts';

const house = mkdtempSync(join(tmpdir(), 'hs-views-'));
writeFileSync(join(house, 'house.yaml'), '# a comment that must survive\n' + readFileSync(join(import.meta.dir, '../fixtures/editor/house.yaml'), 'utf8'));
const shots = process.env.KEEP_PNG;
if (shots) mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map([['workshop', house]]));
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch(e => { server.stop(true); throw e; });

const ready = (page: Page) => page.waitForFunction(() => (window as any).studio?.ed.ready);
const views = (page: Page) => page.evaluate(() => (window as any).studio.ed.raw.views ?? []) as Promise<any[]>;
const names = async (page: Page) => (await views(page)).map((v) => v.name);
const steps = (page: Page) => page.evaluate(() => (window as any).studio.ed.history.changes.length as number);
const camera = (page: Page) => page.evaluate(() => {
  const vp = (window as any).studio.vp, p = vp.camera.position, t = vp.controls.target;
  return { mode: vp.mode, p: [p.x, p.y, p.z], t: [t.x, t.y, t.z], floor: vp.floor, whole: vp.wholeWalls, height: (vp.ortho.top - vp.ortho.bottom) / vp.ortho.zoom };
});
const near = (a: number[], b: number[], why: string) => a.forEach((v, i) => assert(Math.abs(v - b[i]!) < 0.02, `${why}: ${a} vs ${b}`));
const same = async (page: Page, want: Awaited<ReturnType<typeof camera>>, why: string) => {
  // the camera may still be on its way on a busy machine: wait until it stands there, then say what differs if it never does
  const off = (a: number[], b: number[]) => a.some((v, i) => Math.abs(v - b[i]!) >= 0.02);
  let got = await camera(page);
  for (const end = Date.now() + 5000; Date.now() < end && (got.mode !== want.mode || off(got.t, want.t) || (want.mode === 'floor' ? off(got.p, want.p) : off([got.height], [want.height]))); got = await camera(page)) await page.waitForTimeout(50);
  assert.equal(got.mode, want.mode, why);
  near(got.t, want.t, why + ' target');
  if (want.mode === 'floor') near(got.p, want.p, why + ' position');
  else assert(Math.abs(got.height - want.height) < 0.02, `${why}: height ${got.height} vs ${want.height}`);
};
const orbit = (page: Page, rad: number, zoom = 1) => page.evaluate(([rad, zoom]) => { const vp = (window as any).studio.vp; vp.orbitBy(rad); vp.zoomBy(zoom); }, [rad, zoom]);
const openPanel = async (page: Page) => { if (!await page.isVisible('#views-menu')) await page.click('#views-button'); };
const shot = async (page: Page, name: string) => { if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: join(shots, name + '.png') }); } };

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await answerAsks(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${server.url}?example=workshop`);
  await ready(page);
  // A house opens with whole walls (#744): the first view is taken without them, so the second can turn them on.
  if (await page.evaluate(() => (window as any).studio.vp.wholeWalls)) await pressInShow(page, '#whole');

  // Save from the keyboard, with the default name.
  await page.focus('#views-button');
  await page.keyboard.press('Enter');
  assert.equal(await page.getAttribute('#views-button', 'aria-expanded'), 'true');
  await page.keyboard.press('Enter');                       // "Save current view" has the focus
  assert.equal(await page.inputValue('#views-input'), 'View 1');
  const first = await camera(page);
  await page.keyboard.press('Enter');
  assert.deepEqual(await names(page), ['View 1']);
  assert.equal(await steps(page), 1, 'saving is one undo step');
  assert.equal((await views(page))[0].floor, 'main');
  assert((await page.evaluate(() => (window as any).studio.ed.doc.toString())).startsWith('# a comment that must survive\n'));

  // Escape leaves the form, then the panel, and gives the focus back.
  await page.click('#views-add');
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('#views-input'), false);
  assert.equal(await page.isVisible('#views-menu'), true);
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('#views-menu'), false);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'views-button');

  // A second view, on the upper floor with whole walls.
  await page.click('#floors button:has-text("upper")');
  await pressInShow(page, '#whole');
  await orbit(page, 1, 1.5);
  const second = await camera(page);
  await openPanel(page);
  await page.click('#views-add');
  await page.fill('#views-input', 'Upstairs');
  await page.keyboard.press('Enter');
  assert.deepEqual(await names(page), ['View 1', 'Upstairs']);
  assert.equal((await views(page))[1].cutaway, false);

  // Showing a view moves the camera, floor and walls, and edits nothing.
  const before = await steps(page);
  await page.click('#vw-show-view-1');
  await same(page, first, 'recall view 1');
  assert.deepEqual([(await camera(page)).floor, (await camera(page)).whole], [0, false]);
  await page.click('#vw-show-upstairs');
  await same(page, second, 'recall upstairs');
  assert.deepEqual([(await camera(page)).floor, (await camera(page)).whole], [1, true]);
  assert.equal(await steps(page), before);

  // A view keeps the lens it was saved with (#832), and showing it leaves the person's own lens as it is.
  const lens = () => page.evaluate(() => ({ now: Math.round((window as any).studio.vp.persp.fov), own: JSON.parse(localStorage.getItem('home-studio:lens') ?? '{}').orbit }));
  const setLens = async (deg: number) => { await openShow(page); await page.locator('#lens').evaluate((el: HTMLInputElement, v) => { el.value = String(v); el.dispatchEvent(new Event('input', { bubbles: true })); }, deg); };
  await setLens(50);
  assert.deepEqual(await lens(), { now: 50, own: 50 });
  await openPanel(page);
  await page.click('#vw-show-view-1');
  await same(page, first, 'recall view 1 from another lens');
  assert.deepEqual(await lens(), { now: 25, own: 50 }, "the view's lens, not kept");
  await page.click('#frame');
  assert.deepEqual(await lens(), { now: 50, own: 50 }, 'Fit goes back to the own lens');
  await setLens(25);
  await openPanel(page);
  await page.click('#vw-show-upstairs');

  // Rename, reorder, update, delete, undo.
  await page.click('#vw-more-view-1');
  await page.click('#vw-rename-view-1');
  await page.fill('#views-input', 'Workbench');
  await page.keyboard.press('Enter');
  assert.deepEqual(await names(page), ['Workbench', 'Upstairs']);
  assert.equal((await views(page))[0].id, 'view-1', 'renaming keeps the id');
  await page.click('#vw-down-view-1');
  assert.deepEqual(await names(page), ['Upstairs', 'Workbench']);
  await page.click('#vw-up-view-1');
  assert.deepEqual(await names(page), ['Workbench', 'Upstairs']);
  await orbit(page, -0.6);
  const moved = await camera(page);
  const kept = await steps(page);
  await page.click('#vw-update-view-1');
  assert.equal(await steps(page), kept + 1);
  await orbit(page, 1.5);
  await page.click('#vw-show-view-1');
  await same(page, moved, 'the updated view');
  await shot(page, 'desktop-light');
  if (!await page.isVisible('#vw-delete-view-1')) await page.click('#vw-more-view-1');
  await page.click('#vw-delete-view-1');
  assert.deepEqual(await names(page), ['Upstairs']);
  await page.keyboard.press('Control+z');
  assert.deepEqual(await names(page), ['Workbench', 'Upstairs']);
  assert.equal(await page.locator('#views-menu li').count(), 2, 'undo refreshes the list');

  // A plan view stores the height shown and comes back from the 3D view.
  await page.click('#views [data-view=plan]');
  await page.evaluate(() => (window as any).studio.vp.zoomBy(2));
  const plan = await camera(page);
  await openPanel(page);
  await page.click('#views-add');
  await page.fill('#views-input', 'Plan close');
  await page.keyboard.press('Enter');
  assert((await views(page))[2].camera.ortho > 0);
  await page.click('#vw-show-upstairs');
  await same(page, second, 'from the plan back to 3D');
  await page.click('#vw-show-plan-close');
  await same(page, plan, 'the plan view');

  // With motion allowed the camera eases there and ends on the view.
  await page.click('#vw-show-upstairs');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await orbit(page, 2);
  const away = await camera(page);
  await page.click('#vw-show-upstairs');
  const early = await camera(page);
  assert(Math.hypot(...early.p.map((v, i) => v - second.p[i]!)) > 0.1, `still on the way, from ${away.p}`);
  await page.waitForTimeout(900);
  await same(page, second, 'after the move');
  await page.emulateMedia({ reducedMotion: 'reduce' });

  // The camera comes back after a reload; it is not written to the file.
  await page.keyboard.press('Escape');
  await orbit(page, 0.7, 1.3);
  const last = await camera(page);
  await page.reload();
  await ready(page);
  await page.waitForFunction((x) => Math.abs((window as any).studio.vp.camera.position.x - x) < 0.02, last.p[0]!);
  await same(page, last, 'after reload');
  assert.equal((await camera(page)).floor, 1);
  assert.ok((await views(page)).length, 'the unsaved views are back too (#821)');
  await page.goto(page.url());      // a new visit reads the file
  await ready(page);
  assert.deepEqual(await views(page), [], 'the unsaved views were not kept in the file');
  assert(!readFileSync(join(house, 'house.yaml'), 'utf8').includes('views'));

  // Bad stored data is ignored.
  await page.evaluate(() => {
    for (const k of Object.keys(localStorage)) if (k.startsWith('home-studio:camera:')) localStorage.setItem(k, '{broken');
    Storage.prototype.setItem = () => { throw new Error('full'); };
  });
  await page.reload();
  await ready(page);
  assert.equal((await camera(page)).floor, 0);

  // Phone width, then the dark theme.
  await openPanel(page);
  for (const name of ['Front door and the workbench by the window', 'Upstairs']) {
    await page.click('#views-add');
    await page.fill('#views-input', name);
    await page.keyboard.press('Enter');
  }
  await page.locator('#views-menu .views-more').first().click();
  await page.setViewportSize({ width: 375, height: 700 });
  await page.locator('#views-menu').waitFor({ state: 'hidden' });       // the buttons move into Show: it closes, and opens from there
  await openShow(page);
  await page.locator('#show-foot #views-button').click();
  const box = await page.locator('#views-menu').boundingBox();
  assert(box && box.x >= 0 && box.x + box.width <= 375 && box.y >= 0, `panel inside the phone screen: ${JSON.stringify(box)}`);
  assert(await page.isVisible('#show-button'));       // Views itself is at the foot of the Show list (#755)
  await shot(page, 'phone');
  const hit = await page.evaluate(() => { const r = document.querySelector('#show-button')!.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('button')?.id; });
  assert.equal(hit, 'show-button', 'nothing covers the button on a phone');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await shot(page, 'phone-dark');
  await page.setViewportSize({ width: 1280, height: 820 });
  await shot(page, 'desktop-dark');

  // #845: a view of the whole plot has whole walls, and showing one leaves what was chosen for the floors alone
  await page.evaluate(() => (window as any).studio.setFloor(0));
  const chosen = async (whole: boolean) => { if ((await camera(page)).whole !== whole) await pressInShow(page, '#whole'); assert.equal((await camera(page)).whole, whole); };
  await chosen(false);
  await page.evaluate(() => (window as any).studio.setSite());
  await openPanel(page);
  await page.click('#views-add');
  await page.fill('#views-input', 'Outside');
  await page.keyboard.press('Enter');
  const outside = (await views(page)).find((v) => v.name === 'Outside')!;
  assert.deepEqual([outside.floor, outside.cutaway], ['all', false]);
  await page.evaluate(() => (window as any).studio.setFloor(0));
  await openPanel(page);
  await page.click(`#vw-show-${outside.id}`);
  assert.ok(await page.evaluate(() => (window as any).studio.vp.site));
  assert.equal((await camera(page)).whole, false, 'half walls are still the choice for a floor');

  assert.deepEqual(errors, []);
  console.log('views-panel: ok');
} finally {
  await browser.close();
  server.stop(true);
}
