// Render a picture (#823): the setup that is only started by its button, a picture from the 3D view, the picture so far (#867), stopping, what the
// panel says where it cannot, search, Swedish and a phone. The renderer is a small stand-in.
import { strict as assert } from 'node:assert';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright-core';
import type { PhotoState } from '../../src/app/photo-api.ts';
import { writePng } from '../../src/photo/image.ts';
import { chromium, serveEditor } from './guard.ts';

const root = mkdtempSync(join(tmpdir(), 'picture-')), seen = join(root, 'seen.json'), slow = join(root, 'slow'), look = join(root, 'look'), fake = join(root, 'fake.ts');
process.env.HOME_STUDIO_PHOTO = join(root, 'photo');       // nothing is set up there, whatever this computer has: the whole download is offered
const house = (geo: string) => `house: Little house
site: {ground: false${geo}}
floors:
  - id: main
    z: 0
    walls: [{from: [0, 0], to: [8, 0]}, {from: [8, 0], to: [8, 4]}, {from: [8, 4], to: [0, 4]}, {from: [0, 4], to: [0, 0]}]
    rooms: [{key: living, name: Living room, rects: [[0, 0, 8, 4]]}]
`;
writeFileSync(join(root, 'house.yaml'), house(', geo: {lat: 59.3, lon: 18}'));
const plain = mkdtempSync(join(tmpdir(), 'picture-'));
writeFileSync(join(plain, 'house.yaml'), house(''));
writeFileSync(join(root, 'p.png'), writePng(60, 40, new Uint8Array(60 * 40 * 3).fill(120)));
writeFileSync(fake, `import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
const dir = process.argv[2], job = JSON.parse(readFileSync(dir + '/job.json', 'utf8'));
writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ job, house: job.setup ? '' : readFileSync(dir + '/house.yaml', 'utf8') }));
console.log(JSON.stringify({ step: job.setup ? 'setup' : 'render' }));
if (existsSync(${JSON.stringify(look)})) { copyFileSync(${JSON.stringify(look)}, dir + '/look.png'); console.log(JSON.stringify({ step: 'render', look: 1 })); }
while (existsSync(${JSON.stringify(slow)})) await new Promise((r) => setTimeout(r, 50));
if (job.setup) writeFileSync(${JSON.stringify(join(root, 'ready'))}, ''); else copyFileSync(${JSON.stringify(join(root, 'p.png'))}, dir + '/photo.png');
console.log(JSON.stringify({ done: true }));`);
let state: PhotoState = 'setup';
process.env.HOME_STUDIO_PHOTO = join(root, 'renderer');        // nothing set up here, whatever this computer has (#829 counts what is missing)
const server = serveEditor(() => new Map([['house', root], ['plain', plain]]), 0, true, undefined, false, { photo: { program: [process.execPath, fake], state: async () => state } });
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const errors: string[] = [], shots = process.env.SHOTS, panel = '#picture-panel';
async function open(example: string, width = 1440, language = 'en', at = String(server.url)): Promise<Page> {
  const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: width < 500, acceptDownloads: true });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript((l) => localStorage.setItem('home-studio:language', l), language);
  await page.goto(`${at}?example=${example}&view=floor`);
  await page.waitForFunction(() => (window as any).studio?.ed.house && (window as any).studio.ed.ready);
  await page.evaluate(() => document.querySelector<HTMLElement>('#picture-button')!.click());       // on a phone only the search has it
  await page.waitForSelector(panel);
  return page;
}
const says = (page: Page, s: string) => page.waitForFunction((s) => document.querySelector('.pic-status')?.textContent?.includes(s), s);
const saw = () => JSON.parse(readFileSync(seen, 'utf8'));
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
const flag = (on: boolean) => (on ? writeFileSync(slow, '') : Bun.spawnSync(['rm', '-f', slow]));

try {
  // --- the setup: only by its button, which says how much ----------------------------------------------------------
  const page = await open('house');
  const setup = page.locator(`${panel} [data-act=setup]`);
  await setup.waitFor();
  assert.match(await setup.innerText(), /^Download \d{3} MB and set up$/);
  assert.equal(await page.locator(`${panel} [data-act=render]`).isVisible(), false);
  assert.equal(await Bun.file(seen).exists(), false);
  await shot(page, 'setup');
  flag(true);
  await setup.click();
  await says(page, 'Downloading and setting up');
  state = 'ready'; flag(false);
  await says(page, 'Ready. Press Render');

  // --- a picture as the 3D view looks, shown and saved -------------------------------------------------------------
  const render = page.locator(`${panel} [data-act=render]`);
  await render.click();
  await says(page, 'Rendered in');
  const { job, house: text } = saw(), size = await page.evaluate(() => { const vp = (window as any).studio.vp; return { aspect: vp.el.clientWidth / vp.el.clientHeight, fov: vp.persp.fov, z: vp.persp.position.y }; });
  assert.ok(Math.abs(job.wish.width / job.wish.height - size.aspect) < 0.02);
  assert.ok(Math.abs(job.wish.camera.fov - size.fov) < 0.01 && Math.abs(job.wish.camera.position[2] - size.z) < 0.01);
  assert.match(text, /Little house/);
  assert.equal(await page.locator('.pic-result:not(.pic-look) img').evaluate((i: HTMLImageElement) => i.decode().then(() => i.naturalWidth)), 60);
  const [file] = await Promise.all([page.waitForEvent('download'), page.click(`${panel} [data-act=save]`)]);
  assert.equal(file.suggestedFilename(), 'little-house.png');

  // --- as the 3D view shows it (#835): the walls folded towards the camera, walls cut, and the whole plot ------------
  type Vp = { wholeWalls: boolean; cutaway: { boxes: unknown[] }; site: boolean };
  const vp = <T>(f: (v: Vp) => T) => page.evaluate(`(${f})(window.studio.vp)`) as Promise<T>;
  const sent = async (click: string | null) => {
    if (click) await page.evaluate((c) => document.querySelector<HTMLElement>(c)!.click(), click);
    rmSync(seen);
    await render.click();
    await says(page, 'Rendered in');
    while (!existsSync(seen)) await Bun.sleep(20);
    return saw().job.wish;
  };
  if (!await vp((v) => v.wholeWalls)) await page.evaluate(() => document.querySelector<HTMLElement>('#whole')!.click());
  await page.waitForFunction(() => (window as any).studio.vp.cutaway.boxes.length > 0 && (window as any).studio.vp.cutaway.boxes.every((b: any) => b.y0 < 1.3));
  const folded = (await sent(null)).shown;
  assert.deepEqual([folded.floor, folded.outside, folded.whole, folded.alone], ['main', false, true, false]);
  assert.equal(folded.lowered.length, await vp((v) => v.cutaway.boxes.length));
  assert.ok(folded.lowered.every((b: number[]) => Math.abs(b[4]! - 1.25) < 0.1));
  await page.evaluate(() => document.querySelector<HTMLElement>('#whole')!.click());
  await page.waitForFunction(() => !(window as any).studio.vp.wholeWalls);
  const half = (await sent(null)).shown;
  assert.deepEqual([half.whole, half.lowered, half.doors], [false, [], []]);
  assert.equal((await sent('#site')).shown.alone, true);                      // the floor alone, without its surroundings
  await page.evaluate(() => { const vp = (window as any).studio.vp; vp.setSite(true); });
  const plot = await sent(null);
  assert.equal(plot.shown, undefined);
  assert.ok(plot.camera);
  await page.selectOption(`${panel} [data-pick=view]`, 'best');
  const best = await sent(null);
  assert.deepEqual([best.shown, best.camera], [undefined, undefined]);
  await page.selectOption(`${panel} [data-pick=view]`, 'this');

  // --- the picture so far, while it is being rendered (#867): shown with Stop, there again when the panel is opened ------
  const soFar = page.locator(`${panel} .pic-look`), wideOf = (p: Page) => p.locator('.pic-look img').evaluate((i: HTMLImageElement) => i.decode().then(() => i.naturalWidth));
  writeFileSync(look, writePng(30, 20, new Uint8Array(30 * 20 * 3).fill(200)));
  flag(true);
  await render.click();
  await soFar.waitFor();
  assert.equal(await wideOf(page), 30);
  assert.match(await soFar.innerText(), /rough first look/);
  assert.equal(await page.locator('.pic-result:not(.pic-look)').isVisible(), false);
  await shot(page, 'look');
  await page.click(`${panel} [data-act=close]`);
  await page.click('#picture-button');
  await soFar.waitFor();
  await page.click(`${panel} [data-act=stop]`);
  await says(page, 'Stopped.');
  assert.equal(await soFar.isVisible(), false);
  await render.click();
  await soFar.waitFor();
  flag(false);
  await says(page, 'Rendered in');
  assert.equal(await soFar.isVisible(), false);
  assert.equal(await page.locator('.pic-result:not(.pic-look) img').evaluate((i: HTMLImageElement) => i.decode().then(() => i.naturalWidth)), 60);
  rmSync(look);

  // --- stopping, closing meanwhile, the sun at a time, full size, an alternative -------------------------------------
  flag(true);
  await render.click();
  await says(page, 'Rendering');
  await shot(page, 'busy');
  await page.click(`${panel} [data-act=stop]`);
  await says(page, 'Stopped.');
  await page.selectOption(`${panel} [data-pick=light]`, 'date');
  await page.fill(`${panel} input[type=date]`, '2026-05-02'); await page.fill(`${panel} input[type=time]`, '09:30');
  await page.selectOption(`${panel} [data-pick=size]`, 'own');
  await page.fill(`${panel} .pic-own input >> nth=0`, '20');
  assert.equal(await render.isDisabled(), true);
  await page.fill(`${panel} .pic-own input >> nth=0`, '1200'); await page.fill(`${panel} .pic-own input >> nth=1`, '1600');
  await page.selectOption(`${panel} [data-pick=quality]`, 'high');
  assert.match(await page.locator('.pic-guess').innerText(), /^1200 × 1600 pixels, about \d+ (s|min) on this Mac\.$/);
  await shot(page, 'options');
  await page.evaluate(() => { const ed = (window as any).studio.ed; return ed.showAlternative('Bigger', ed.doc.toString().replace('Living room', 'Great hall')); });
  await render.click();
  await says(page, 'Rendering');
  await page.click(`${panel} [data-act=close]`);
  flag(false);
  await page.click('#picture-button');
  await says(page, 'Rendered in');
  assert.deepEqual(saw().job.wish.sun, { date: '2026-05-02', minutes: 570 });
  const tall = saw().job.wish;
  assert.deepEqual([tall.width, tall.height, tall.samples], [1200, 1600, 96]);
  assert.ok(tall.camera.fov > size.fov + 5);                    // as wide as the 3D view, so more up and down
  // remembered for this house, and not for another
  await page.waitForFunction(() => { const k = Object.keys(localStorage).filter((k) => k.startsWith('home-studio:picture:')); return k.length === 1 && JSON.parse(localStorage.getItem(k[0]!)!).pace !== 1; });
  assert.deepEqual(await page.$$eval('#picture-panel [data-pick=size], #picture-panel [data-pick=quality]', (s) => s.map((e) => (e as HTMLSelectElement).value)), ['own', 'high']);
  assert.match(saw().house, /Great hall/);
  await page.evaluate(() => (window as any).studio.ed.leaveAlternative());

  // --- the plan has no view of its own; Esc closes; the command box finds it ------------------------------------------
  await page.click('#views [data-view=plan]');
  await page.waitForFunction(() => (document.querySelector('#picture-panel [data-pick=view]') as HTMLSelectElement).value === 'best');
  await page.locator(`${panel} [data-act=close]`).focus();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator(panel).count(), 0);
  await page.goto(`${String(server.url)}?example=plain&view=floor`);
  await page.waitForFunction(() => (window as any).studio?.ed.house && (window as any).studio.ed.ready);
  await page.click('#picture-button');
  const picks = () => page.$$eval('#picture-panel [data-pick=size], #picture-panel [data-pick=quality]', (s) => s.map((e) => (e as HTMLSelectElement).value));
  await page.waitForSelector(panel);
  assert.deepEqual(await picks(), ['view', 'normal']);
  await page.goto(`${String(server.url)}?example=house&view=floor`);
  await page.waitForFunction(() => (window as any).studio?.ed.house && (window as any).studio.ed.ready);
  await page.click('#picture-button');
  await page.waitForSelector(panel);
  assert.deepEqual(await picks(), ['own', 'high']);
  await page.close();

  // --- a house without a place, on a phone, in Swedish ------------------------------------------------------------
  const phone = await open('plain', 390, 'sv');
  await phone.locator(`${panel} [data-act=render]`).waitFor();
  assert.equal(await phone.locator(`${panel} h2`).innerText(), 'Rendera en bild');
  assert.equal(await phone.locator(`${panel} [data-pick=light] option`).nth(1).isDisabled(), true);
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await shot(phone, 'phone');
  writeFileSync(look, writePng(30, 20, new Uint8Array(30 * 20 * 3).fill(200)));
  flag(true);
  await phone.click(`${panel} [data-act=render]`);
  await phone.locator(`${panel} .pic-look`).waitFor();
  await phone.waitForFunction(() => { const b = document.querySelector('.pic-look img')!.getBoundingClientRect(); return b.top < innerHeight && b.bottom > 0 && b.right <= innerWidth; });       // scrolled to
  assert.match(await phone.locator('.pic-look').innerText(), /En första grov bild/);
  await shot(phone, 'phone-look');
  flag(false);
  await says(phone, 'Renderad på');
  rmSync(look);
  await phone.close();

  // --- where it cannot be done --------------------------------------------------------------------------------------
  state = 'no';
  const none = await open('plain');
  await says(none, 'This computer cannot do it');
  assert.equal(await none.locator(`${panel} [data-act=render]`).isVisible(), false);
  await none.close();
  const published = serveEditor(() => new Map([['plain', plain]]), 0, false), far = await open('plain', 1440, 'en', String(published.url));
  await says(far, 'on your own Mac');
  await far.close();
  await published.stop(true);
  assert.deepEqual(errors, []);
  console.log('picture ok');
} finally {
  await browser.close();
  await server.stop(true);
}
