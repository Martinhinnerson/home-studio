// #339 and #347: what undo and redo changed is outlined for a moment and what went away left as a ghost, without
// moving the camera or the selection; another floor is named in a toast with Show. Camera back and forward through
// the places the view came to rest. At 1280 px in English and 390 px by touch in Swedish.
// bun test/browser/undo-view.ts   Screenshots: SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, track } from './guard.ts';
import { openShow } from './show-open.ts';
import type { Page } from './guard.ts';

deadline(300000);
const dir = await mkdtemp(join(tmpdir(), 'undo-view-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.SHOTS;
if (shots) await mkdir(shots, { recursive: true });
await writeFile(join(dir, 'house.yaml'), `house: Steps
site:
  ground: false
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, openings: [{type: window, offset: 1.5, width: 1.5}]}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0, 0, 8, 6]]}
    furniture:
      - {id: sofa, type: sofa, name: Blue sofa, at: [2, 2], rot: 0}
      - {id: table, type: table, name: Dining table, at: [5, 4], rot: 0}
  - id: upper
    name: Upper floor
    z: 2.8
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
    furniture:
      - {id: bed, type: bed, name: Guest bed, at: [3, 3], rot: 0}
`);
const server = serveEditor(() => new Map([['steps', dir]]));
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });

async function open(width: number, height: number, opts: { language?: string; touch?: boolean; reduced?: boolean; view?: string } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, ...(opts.touch ? { hasTouch: true, isMobile: true } : {}), ...(opts.reduced ? { reducedMotion: 'reduce' } : {}) });
  await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), opts.language ?? 'en');
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/ha/**', (r) => r.fulfill({ status: 404, body: '{}' }));
  await page.goto(server.url + '?example=steps&view=' + (opts.view ?? 'plan'));
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
  await page.waitForTimeout(600);
  return page;
}
const ready = async (page: Page) => { await page.waitForFunction(() => (window as any).studio.ed.ready); await page.waitForTimeout(60); };
/** The camera came to rest and was noted. */
const rest = async (page: Page) => { await page.waitForTimeout(900); };
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
const camera = (page: Page) => page.evaluate(() => {
  const vp = (window as any).studio.vp, v = (p: any) => p.toArray().map((n: number) => +n.toFixed(2));
  return JSON.stringify([vp.mode, vp.floor, v(vp.controls.target), vp.mode === 'plan' ? +((vp.ortho.top - vp.ortho.bottom) / vp.ortho.zoom).toFixed(2) : v(vp.persp.position)]);
});
const marks = (page: Page) => page.evaluate(() => (window as any).studio.historyFlash.shown as { changed: string[]; ghosts: string[] });
const marked = async (page: Page) => { await page.waitForFunction(() => { const s = (window as any).studio.historyFlash.shown; return s.changed.length + s.ghosts.length > 0; }); return marks(page); };
const gone = (page: Page) => page.waitForFunction(() => { const s = (window as any).studio.historyFlash.shown; return !s.changed.length && !s.ghosts.length; });
const toast = (page: Page) => page.evaluate(() => { const t = document.getElementById('toast')!; return t.classList.contains('hidden') ? '' : t.textContent!; });
type Doc = { set(path: (string | number)[], v: unknown): void; remove(path: (string | number)[]): void };
const edit = async (page: Page, change: string) => {
  assert.ok(await page.evaluate((c) => (window as any).studio.ed.edit(new Function('d', c) as (d: Doc) => void), change));
  await ready(page);
};
const moveSofa = "d.set(['floors', 0, 'furniture', 0, 'at'], [3.5, 2])";
const floorNow = (page: Page) => page.evaluate(() => (window as any).studio.vp.floor as number);
const backHidden = (page: Page) => page.evaluate(() => [(document.getElementById('camera-back') as HTMLButtonElement).hidden, (document.getElementById('camera-forward') as HTMLButtonElement).hidden]);
/** A button the pointer can reach: nothing lies over its middle. */
const reachable = (page: Page, id: string) => page.evaluate((i) => {
  const el = document.getElementById(i)!, r = el.getBoundingClientRect();
  return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
}, id);
const past = (page: Page) => page.evaluate(() => [(window as any).studio.cameraBack.history.back, (window as any).studio.cameraBack.history.forward] as [number, number]);

try {
  const page = await open(1280, 860);
  assert.deepEqual(await backHidden(page), [true, true], 'nothing to go back to in a newly opened house');

  // --- undo and redo of a move: outlined, then gone; the camera and the selection stay ------------------------
  await page.evaluate(() => { const s = (window as any).studio; s.ed.select(s.ed.selectionFrom({ uid: 'table' })); });
  await edit(page, moveSofa);
  let before = await camera(page);
  await page.click('#undo');
  let m = await marked(page);
  assert.deepEqual(m, { changed: ['ground.furniture[0]'], ghosts: [] });
  await shot(page, 'undo-move-1280');
  assert.equal(await camera(page), before, 'undo leaves the camera');
  assert.equal(await page.evaluate(() => (window as any).studio.ed.selection?.uid), 'table', 'and the selection');
  await gone(page);
  await page.keyboard.press('Control+Shift+Z');
  assert.deepEqual((await marked(page)).changed, ['ground.furniture[0]'], 'redo too');
  assert.equal(await camera(page), before);
  await page.mouse.click(400, 300);
  assert.deepEqual(await marks(page), { changed: [], ghosts: [] }, 'a press takes the marks away');

  // --- undo of a delete brings it back outlined; undo of an add leaves a ghost ----------------------------------
  await edit(page, "d.remove(['floors', 0, 'furniture', 0])");
  await page.click('#undo');
  assert.deepEqual(await marked(page), { changed: ['ground.furniture[0]'], ghosts: [] }, 'brought back; the table is not marked');
  await page.click('#redo');
  assert.deepEqual(await marked(page), { changed: [], ghosts: ['ground.furniture[0]'] }, 'gone again: a ghost');
  await shot(page, 'ghost-delete-1280');
  await page.click('#undo');
  await marked(page);
  await edit(page, "d.set(['floors', 0, 'furniture', 2], { id: 'chair', type: 'chair', at: [6.5, 1.5] })");
  assert.deepEqual(await marks(page), { changed: [], ghosts: [] }, 'the next edit takes the marks away');
  await page.click('#undo');
  assert.deepEqual(await marked(page), { changed: [], ghosts: ['ground.furniture[2]'] });
  await shot(page, 'ghost-add-1280');
  await gone(page);

  // --- a wall and its window, in 3D ------------------------------------------------------------------------------
  await page.click('#views [data-view=floor]');
  await ready(page);
  await edit(page, "d.set(['floors', 0, 'walls', 0, 'openings', 0, 'offset'], 4.5); d.set(['floors', 0, 'furniture', 0, 'at'], [3, 2]); d.remove(['floors', 0, 'furniture', 1])");
  before = await camera(page);
  await page.click('#undo');
  m = await marked(page);
  assert.deepEqual([...m.changed].sort(), ['ground.furniture[0]', 'ground.furniture[1]', 'ground.walls[0].openings[0]']);
  await shot(page, 'undo-3d-1280');
  await page.click('#redo');
  m = await marked(page);
  assert.deepEqual(m.ghosts, ['ground.furniture[1]']);
  await shot(page, 'ghost-3d-1280');
  assert.equal(await camera(page), before);
  await page.click('#undo');
  await ready(page);

  // --- another floor: a toast with Show, nothing moves --------------------------------------------------------
  await page.click('#views [data-view=plan]');
  await edit(page, "d.set(['floors', 1, 'furniture', 0, 'at'], [5, 3])");
  before = await camera(page);
  await page.click('#undo');
  await ready(page);
  assert.equal(await toast(page), 'Changed on Upper floor: Guest bed Show');
  assert.equal(await floorNow(page), 0);
  assert.equal(await camera(page), before);
  assert.deepEqual(await marks(page), { changed: [], ghosts: [] });
  await shot(page, 'toast-1280');
  await page.click('#toast button');
  assert.deepEqual((await marked(page)).changed, ['upper.furniture[0]']);
  assert.equal(await floorNow(page), 1);
  await shot(page, 'toast-show-1280');

  // --- many at once: only their number --------------------------------------------------------------------------
  await page.keyboard.press('PageDown');
  await edit(page, "for (let i = 0; i < 45; i++) d.set(['floors', 0, 'furniture', 2 + i], { id: 'c' + i, type: 'chair', at: [1 + (i % 9) * 0.6, 1 + Math.floor(i / 9) * 0.6] })");
  await page.click('#undo');
  await ready(page);
  assert.equal(await toast(page), '45 objects changed');
  assert.deepEqual(await marks(page), { changed: [], ghosts: [] });
  console.log('diff and place, ms:', await page.evaluate(() => (window as any).studio.historyFlash.ms.toFixed(1)));
  await page.context().close();

  // --- camera back: after fit selection, an orbit (one entry) and a floor switch ------------------------------
  const cam = await open(1280, 860);
  await rest(cam);
  const fitted = await camera(cam);
  await cam.evaluate(() => { const s = (window as any).studio; s.ed.select(s.ed.selectionFrom({ uid: 'table' })); });
  await cam.keyboard.press('Shift+F');
  await rest(cam);
  const framed = await camera(cam);
  assert.notEqual(framed, fitted);
  assert.deepEqual(await past(cam), [1, 0]);
  assert.deepEqual(await backHidden(cam), [false, true]);
  await shot(cam, 'back-button-1280');
  assert.ok(await reachable(cam, 'camera-back'));
  await cam.click('#camera-back');
  await rest(cam);
  assert.equal(await camera(cam), fitted, 'back after fit selection');
  assert.deepEqual(await past(cam), [0, 1]);
  assert.deepEqual(await backHidden(cam), [true, false]);
  assert.ok(await reachable(cam, 'camera-forward'));
  await cam.click('#camera-forward');
  await rest(cam);
  assert.equal(await camera(cam), framed, 'and forward');
  await cam.keyboard.press('Shift+Comma');
  await rest(cam);
  assert.equal(await camera(cam), fitted, 'by key');
  await cam.keyboard.press('Shift+Period');
  await rest(cam);
  assert.equal(await camera(cam), framed);

  await cam.click('#views [data-view=floor]');
  await ready(cam);
  await rest(cam);
  const [noted] = await past(cam), still = await camera(cam);
  await cam.mouse.move(500, 250);
  await cam.mouse.down();
  for (let i = 1; i <= 4; i++) await cam.mouse.move(500 + i * 30, 250 + i * 5);
  await cam.waitForTimeout(700);                                   // a pause mid-gesture does not split it
  for (let i = 5; i <= 8; i++) await cam.mouse.move(500 + i * 30, 250 + i * 5);
  await cam.mouse.up();
  await rest(cam);
  assert.notEqual(await camera(cam), still, 'the drag orbited');
  assert.deepEqual(await past(cam), [noted + 1, 0], 'one entry for one orbit');
  await cam.click('#camera-back');
  await rest(cam);
  assert.equal(await camera(cam), still, 'back after an orbit');
  assert.deepEqual((await past(cam))[0], noted);

  await cam.keyboard.press('PageUp');
  await rest(cam);
  assert.equal(await floorNow(cam), 1);
  await cam.click('#camera-back');
  await rest(cam);
  assert.equal(await floorNow(cam), 0, 'back after a floor switch');
  assert.equal(await camera(cam), still);
  await cam.click('#camera-back');                                  // the view switch before that
  await rest(cam);
  assert.equal(await cam.evaluate(() => (window as any).studio.vp.mode), 'plan');
  assert.equal(await camera(cam), framed);
  assert.equal(await cam.evaluate(() => (window as any).studio.ed.history.canUndo), false, 'no edit came of any of it');

  // another house: nothing left to go back to
  await cam.evaluate(() => { const s = (window as any).studio; s.open('house: Other\nfloors:\n  - {id: ground, z: 0, walls: [{from: [0, 0], to: [3, 0]}]}\n', { name: 'other.yaml', label: 'other', handle: null, readFile: async () => { throw new Error('none'); } }); });
  await ready(cam);
  await rest(cam);
  assert.deepEqual(await past(cam), [0, 0]);
  assert.deepEqual(await backHidden(cam), [true, true]);
  await cam.context().close();

  // --- reduced motion: the marks do not fade, and back is at once ------------------------------------------------
  const calm = await open(1000, 700, { reduced: true });
  await rest(calm);
  const home = await camera(calm);
  await edit(calm, moveSofa);
  await calm.click('#undo');
  await marked(calm);
  const opacities = () => calm.evaluate(() => {
    const out: number[] = [];
    (window as any).studio.vp.overlay.traverse((o: any) => { if (o.material?.linewidth) out.push(o.material.opacity); });
    return out;
  });
  await calm.waitForTimeout(850);
  const late = await opacities();
  assert.ok(late.length && late.every((o) => o === 1), `no fade with reduced motion: ${late}`);
  await gone(calm);
  await calm.keyboard.press('f');
  await calm.evaluate(() => (window as any).studio.vp.zoomBy(2));
  await rest(calm);
  await calm.click('#camera-back');
  await calm.waitForTimeout(100);
  assert.equal(await camera(calm), home, 'no glide with reduced motion');
  await calm.context().close();

  // --- a phone, in Swedish, by touch -----------------------------------------------------------------------------
  const phone = await open(390, 780, { language: 'sv', touch: true });
  await rest(phone);
  const start = await camera(phone);
  await edit(phone, moveSofa);
  await phone.tap('#undo');
  assert.deepEqual((await marked(phone)).changed, ['ground.furniture[0]']);
  await shot(phone, 'undo-390-sv');
  await gone(phone);
  await edit(phone, "d.remove(['floors', 1, 'furniture', 0])");
  await phone.tap('#redo').catch(() => {});
  await phone.tap('#undo');
  await ready(phone);
  assert.equal(await toast(phone), 'Tillagt på Upper floor: Guest bed Visa');
  await shot(phone, 'toast-390-sv');
  await phone.tap('#toast button');
  assert.deepEqual((await marked(phone)).changed, ['upper.furniture[0]']);
  await rest(phone);
  assert.equal(await floorNow(phone), 1);
  assert.match((await phone.getAttribute('#camera-back', 'title'))!, /^Kameran bakåt: förra vyn \((⇧,|Shift\+,)\)$/);
  await shot(phone, 'back-390-sv');
  await openShow(phone);                     // on a phone the camera's steps are at the foot of Show (#755)
  await phone.locator('#camera-back').scrollIntoViewIfNeeded();
  const box = await phone.locator('#camera-back').boundingBox();
  assert.ok(box && box.x >= 0 && box.x + box.width <= 390, 'the button is on the screen');
  assert.ok(await reachable(phone, 'camera-back'), 'nothing lies over it');
  await phone.tap('#camera-back');
  await rest(phone);
  assert.equal(await floorNow(phone), 0);
  assert.equal(await camera(phone), start);
  await shot(phone, 'back-used-390-sv');

  assert.deepEqual(errors, []);
  console.log('ok undo-view');
} finally {
  await browser.close();
  server.stop(true);
}
