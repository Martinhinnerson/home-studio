// #404: the tour and the video. Play, pause, stop (the camera comes back), taking the camera ends it, times per
// view, a short recorded clip (a video file, the right size, the view restored), cancel, and a phone.
// bun test/browser/tour.ts (installed Chrome or CHROME_PATH). Screenshots and the clip go to KEEP_PNG when set.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, type Page } from './guard.ts';
import { openShow } from './show-open.ts';

deadline(240000);
const house = mkdtempSync(join(tmpdir(), 'hs-tour-'));
writeFileSync(join(house, 'house.yaml'), '# a comment that must survive\n' + readFileSync(join(import.meta.dir, '../fixtures/editor/house.yaml'), 'utf8'));
const shots = process.env.KEEP_PNG;
if (shots) mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map([['workshop', house]]));
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch(e => { server.stop(true); throw e; });

const state = (page: Page) => page.evaluate(() => {
  const vp = (window as any).studio.vp, p = vp.camera.position, t = vp.controls.target, c = vp.renderer.domElement;
  return { p: [p.x, p.y, p.z].map((v: number) => Math.round(v * 100) / 100), t: [t.x, t.y, t.z].map((v: number) => Math.round(v * 100) / 100),
    mode: vp.mode as string, floor: vp.floor as number, site: vp.site as boolean, whole: vp.wholeWalls as boolean, filming: !!vp.filming, width: c.width as number, height: c.height as number };
});
const shot = async (page: Page, name: string) => { if (shots) { await page.waitForTimeout(300); await page.screenshot({ path: join(shots, name + '.png') }); } };
const orbit = (page: Page, rad: number) => page.evaluate((r) => (window as any).studio.vp.orbitBy(r), rad);
const addView = async (page: Page, name: string) => { await page.click('#views-add'); await page.fill('#views-input', name); await page.keyboard.press('Enter'); };

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, acceptDownloads: true });
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`${server.url}?example=workshop`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready);

  // No views yet: the turntable works, the tour waits.
  await page.click('#views-button');
  assert(await page.isDisabled('#film-play'));
  assert.equal(await page.inputValue('#film-kind'), 'turntable');
  const home = await state(page);
  await page.click('#film-turn');
  await page.waitForTimeout(1200);
  const turning = await state(page);
  assert(turning.filming && turning.site, 'the turntable shows the whole house');
  assert.notDeepEqual(turning.p, home.p);
  await shot(page, 'turntable');
  await page.keyboard.press('Escape');
  assert.deepEqual(await state(page), home, 'Escape puts everything back');
  assert(await page.isVisible('#views-menu'), 'the first Escape only ends the film');

  // Two views, the second with its own times; saved with the view, comments kept.
  await addView(page, 'Front');
  await orbit(page, 1.2);
  await addView(page, 'Side');
  await orbit(page, 1);
  const start = await state(page);
  for (const [id, travel] of [['front', null], ['side', '1']] as const) {
    await page.click(`#vw-more-${id}`);
    if (travel !== null) await page.fill(`#vw-travel-${id}`, travel);
    await page.fill(`#vw-hold-${id}`, '0.25');
    await page.locator(`#vw-hold-${id}`).press('Tab');
  }
  const doc = await page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  assert(doc.startsWith('# a comment that must survive\n') && /travel: 1\b/.test(doc) && /hold: 0\.25/.test(doc), doc.slice(-400));
  assert.match(await page.textContent('.film-note') ?? '', /Tour 0:02/);
  await shot(page, 'panel-light');

  // Play, pause, resume, stop.
  await page.click('#film-play');
  await page.click('#film-pause');
  const held = await state(page);
  await page.waitForTimeout(400);
  assert.deepEqual(await state(page), held, 'paused');
  assert.equal(await page.textContent('#film-pause'), 'Resume');
  await shot(page, 'playing');
  await page.click('#film-pause');
  await page.click('#film-stop');
  assert.deepEqual(await state(page), start, 'Stop puts the camera back');
  // It ends by itself and comes back.
  await page.click('#film-play');
  await page.waitForFunction(() => !(window as any).studio.vp.filming);
  assert.deepEqual(await state(page), start);
  // A camera key takes over and stays.
  await page.click('#film-turn');
  await page.waitForTimeout(500);
  await page.keyboard.press('q');
  const taken = await state(page);
  assert(!taken.filming && taken.site, 'left where the film was');
  assert.equal(await page.evaluate(() => document.querySelector('#floors .on')?.textContent?.trim().toLowerCase()), 'whole plot', 'the floor buttons follow');
  await page.click('#floors button:has-text("main")');
  await page.click('#views-button');

  // Record the short tour: a video file of the chosen size, and the editor as it was.
  const before = await state(page);
  const [download] = await Promise.all([page.waitForEvent('download'), (async () => {
    await page.click('#film-record');
    await page.waitForFunction(() => (window as any).studio.vp.renderer.domElement.width === 1280 && document.querySelector('.film-rec[open]'));
    await shot(page, 'recording');
  })()]);
  assert.match(download.suggestedFilename(), /-tour\.(mp4|webm)$/);
  const clip = join(shots ?? house, download.suggestedFilename());
  await download.saveAs(clip);
  const bytes = readFileSync(clip);
  assert(bytes.length > 5000, `a clip of ${bytes.length} bytes`);
  const video = await page.evaluate(async ([data, type]) => {
    const v = document.createElement('video');
    v.muted = true;
    v.src = URL.createObjectURL(new Blob([Uint8Array.from(atob(data!), (c) => c.charCodeAt(0))], { type }));
    await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = () => no(new Error('not a video')); });
    v.currentTime = 0.6;
    await new Promise((ok) => { v.onseeked = ok; });
    const c = document.createElement('canvas');
    c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext('2d')!.drawImage(v, 0, 0);
    return { width: v.videoWidth, height: v.videoHeight, frame: c.toDataURL('image/png').split(',')[1]! };
  }, [bytes.toString('base64'), clip.endsWith('mp4') ? 'video/mp4' : 'video/webm'] as const);
  assert.deepEqual([video.width, video.height], [1280, 720]);
  if (shots) writeFileSync(join(shots, 'clip-frame.png'), Buffer.from(video.frame, 'base64'));
  await page.waitForFunction(() => !(window as any).studio.vp.filming);
  assert.deepEqual(await state(page), before, 'the view and size come back');
  assert.match(await page.textContent('.film-note') ?? '', /^Saved /);
  assert(await page.isVisible('#views-menu'));

  // Cancel (Escape) a turntable recording at 1080p: no file, all back, the panel stays.
  let extra = 0;
  page.on('download', () => extra++);
  await page.selectOption('#film-kind', 'turntable');
  await page.selectOption('#film-size', '1080');
  await page.click('#film-record');
  await page.waitForFunction(() => (window as any).studio.vp.renderer.domElement.width === 1920);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !(window as any).studio.vp.filming && !document.querySelector('.film-rec'));
  assert.deepEqual(await state(page), before);
  assert.match(await page.textContent('.film-note') ?? '', /cancelled/);
  assert(await page.isVisible('#views-menu'));
  assert.equal(extra, 0);

  // A recorder that fails says so and gives the view back.
  await page.evaluate(() => { const w = window as any; w.Real = w.MediaRecorder; const fail = function () { throw new Error('no encoder'); } as any; fail.isTypeSupported = w.Real.isTypeSupported.bind(w.Real); w.MediaRecorder = fail; });
  await page.click('#film-record');
  await page.waitForFunction(() => !(window as any).studio.vp.filming && /Could not record: no encoder/.test(document.querySelector('.film-note')!.textContent!));
  assert.deepEqual(await state(page), before);
  await page.evaluate(() => { const w = window as any; w.MediaRecorder = w.Real; });

  // From the plan: the film is in 3D, and Stop brings the plan back as it was.
  await page.click('#views [data-view=plan]');
  await page.evaluate(() => (window as any).studio.vp.zoomBy(1.7));
  await page.click('#views-button');
  const flat = () => page.evaluate(() => { const vp = (window as any).studio.vp, o = vp.ortho; return { mode: vp.mode, height: Math.round(((o.top - o.bottom) / o.zoom) * 100), at: [o.position.x, o.position.z].map((v: number) => Math.round(v * 100)) }; });
  const planned = await flat();
  await page.click('#film-turn');
  assert.equal((await state(page)).mode, 'floor');
  await page.click('#film-stop');
  assert.deepEqual(await flat(), planned);

  // Too long to record says so.
  await page.evaluate(() => { const s = (window as any).studio; s.ed.edit((d: any) => { for (const i of [0, 1]) d.set(['views', i, 'hold'], 60); d.set(['views', 1, 'travel'], 60); }); });
  await page.selectOption('#film-kind', 'tour');
  assert(await page.isDisabled('#film-record'));
  assert.match(await page.textContent('.film-note') ?? '', /up to 2:00/);

  // Dark and phone.
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await shot(page, 'panel-dark');
  await page.setViewportSize({ width: 375, height: 740 });
  await openShow(page);                                      // Views is at the foot of Show there (#755)
  await page.locator('#show-foot #views-button').click();
  const box = await page.locator('#views-menu').boundingBox();
  assert(box && box.x >= 0 && box.x + box.width <= 375 && box.y >= 0, JSON.stringify(box));
  await page.locator('#film-record').scrollIntoViewIfNeeded();
  await shot(page, 'phone-dark');
  await page.click('#film-turn');
  await page.waitForTimeout(600);
  await shot(page, 'phone-playing');
  await page.click('#film-stop');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await page.locator('#film-record').scrollIntoViewIfNeeded();
  await shot(page, 'phone-light');

  assert.deepEqual(errors, []);
  console.log('tour: ok');
} finally {
  await browser.close();
  server.stop(true);
}
