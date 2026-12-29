// #934: a saved view's reference photo in the editor. Added from the row's menu and kept in views/, one undo step; the
// photo over the model from the view's camera, wiped with the slider, the keys or a drag, and closed with Escape; from
// Search; a missing photo said plainly; nothing of it in a chat turn, nor in a picture of the drawing; Swedish at phone
// width. Then `preview --compare` and `--blend`, by the colours of the files they write.
// bun test/browser/view-photo.ts (installed Chrome or CHROME_PATH). Screenshots go to KEEP_PNG when set.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runPreview } from '../../src/cli/preview.ts';
import { createProposal } from '../../src/app/proposals.ts';
import { revisionOf } from '../../src/core/sha256.ts';
import { encodeJpeg } from '../../src/io/jpeg-encode.ts';
import { answerAsks } from './ask.ts';
import { chromium, serveEditor, type Page } from './guard.ts';

const dir = mkdtempSync(join(tmpdir(), 'hs-view-photo-')), house = join(dir, 'house');
mkdirSync(join(house, 'views'), { recursive: true });
/** A picture of one colour, w × h. */
const flat = (w: number, h: number, rgb: number[]) => { const p = new Uint8Array(w * h * 4); for (let i = 0; i < w * h; i++) p.set([...rgb, 255], i * 4); return Buffer.from(encodeJpeg(p, w, h)); };
const red = flat(300, 200, [220, 30, 30]), tall = flat(200, 300, [30, 30, 220]);
writeFileSync(join(house, 'views/zzfront.jpg'), red);
const text = readFileSync(join(import.meta.dir, '../fixtures/editor/house.yaml'), 'utf8') + `views:   # kept
  - {id: front, name: From the front, camera: {position: [3, -8, 1.2], target: [3, 2, 3], fov: 40}, floor: all, photo: views/zzfront.jpg}
  - {id: side, name: From the side, camera: {position: [-8, 2, 2], target: [3, 2, 1]}, floor: all}
  - {id: top, name: Plan, camera: {position: [3, 2, 20], target: [3, 2, 0], ortho: 8}}
`;
writeFileSync(join(house, 'house.yaml'), text);
const shots = process.env.KEEP_PNG;
if (shots) mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map([['workshop', house]]));
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch((e) => { server.stop(true); throw e; });
const views = (page: Page) => page.evaluate(() => (window as any).studio.ed.raw.views) as Promise<any[]>;
const steps = (page: Page) => page.evaluate(() => (window as any).studio.ed.history.changes.length as number);
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
const more = async (page: Page, id: string) => { if (!await page.isVisible('#views-menu')) await page.click('#views-button'); if (!await page.isVisible(`#vw-rename-${id}`)) await page.click(`#vw-more-${id}`); };
const load = async (width: number, height: number, swedish = false) => {
  const page = await browser.newPage({ viewport: { width, height } });
  page.on('pageerror', (e) => errors.push(String(e)));
  if (swedish) await page.addInitScript(() => localStorage.setItem('home-studio:language', 'sv'));
  await answerAsks(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${server.url}?example=workshop`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  return page;
};
const open = '#view-compare .compare-box';

try {
  const page = await load(1280, 820);
  // the photo over the model: the view's own camera, also looking up, and the photo's height is what the view shows
  await more(page, 'front');
  await page.click('#vw-compare-front');
  await page.waitForSelector(open);
  assert.equal(await page.isVisible('#views-menu'), false, 'the panel is out of the way');
  const at = await page.evaluate(() => {
    const vp = (window as any).studio.vp, box = document.querySelector('.compare-box')!.getBoundingClientRect(), el = vp.el.getBoundingClientRect(), q = vp.persp.position.clone().set(0, 0, -1).applyQuaternion(vp.persp.quaternion);
    return { p: vp.persp.position.toArray(), up: q.y, ratio: box.width / box.height, seen: Math.atan(Math.tan(vp.persp.fov * Math.PI / 360) * box.height / el.height) * 360 / Math.PI, inside: box.width <= el.width + 1 && box.height <= el.height + 1 };
  });
  at.p.forEach((v: number, i: number) => assert(Math.abs(v - [3, 1.2, 8][i]!) < 0.001, `stands where the view says: ${at.p}`));
  assert(Math.abs(at.up - 1.8 / Math.hypot(10, 1.8)) < 0.001, 'and looks up as the view does');
  assert(Math.abs(at.ratio - 1.5) < 0.01 && Math.abs(at.seen - 40) < 0.1 && at.inside, JSON.stringify(at));
  const share = () => page.evaluate(() => [(document.activeElement as HTMLInputElement).value, document.querySelector<HTMLElement>('.compare-box')!.style.getPropertyValue('--photo')]);
  assert.deepEqual(await share(), ['50', '50%'], 'the slider has the focus');
  await page.keyboard.press('ArrowRight');
  assert.deepEqual(await share(), ['51', '51%']);
  const box = (await page.locator(open).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 80); await page.mouse.down(); await page.mouse.move(box.x + box.width / 4, box.y + 80); await page.mouse.up();
  assert.deepEqual(await share(), ['25', '25%'], 'a drag on the picture moves the edge');
  assert.equal(await page.evaluate(() => (window as any).studio.vp.renderer.domElement.parentElement.querySelector('canvas img')), null);
  await shot(page, 'suite-compare');
  const before = await steps(page);
  await page.keyboard.press('Delete');      // a key of the editor's own does nothing meanwhile
  await page.keyboard.press('Escape');
  await page.waitForSelector(open, { state: 'detached' });
  assert.equal(await steps(page), before, 'looking edits nothing');
  assert.equal(await page.evaluate(() => Math.round((window as any).studio.vp.persp.fov)), 40, "the view's own lens again");

  // from Search: the only view with a photo at once
  const search = async () => { await page.keyboard.press('Control+k'); await page.fill('#find-input', 'compare with a photo'); await page.locator('#find .cmd-row[data-command=compare-photo]').first().click(); };
  await search();
  await page.waitForSelector(open);
  await page.click('#view-compare button');
  await page.waitForSelector(open, { state: 'detached' });

  // a photo is added in the row's menu: kept in views/, one undo step, comments kept; a plan view has no such choice
  await more(page, 'top');
  assert.equal(await page.locator('#vw-photo-top').count(), 0);
  await more(page, 'side');
  const n = await steps(page);
  const [choose] = await Promise.all([page.waitForEvent('filechooser'), page.click('#vw-photo-side')]);
  await choose.setFiles({ name: 'my side.jpg', mimeType: 'image/jpeg', buffer: tall });
  await page.waitForFunction(() => (window as any).studio.ed.raw.views[1].photo);
  assert.match((await views(page))[1].photo, /^views\/[^/]+\.jpg$/);
  assert.equal(await steps(page), n + 1);
  assert.match(await page.evaluate(() => (window as any).studio.ed.doc.toString()), /views: +# kept/);
  await more(page, 'side');
  await page.click('#vw-compare-side');
  await page.waitForSelector(open);
  assert(Math.abs(await page.evaluate(() => { const b = document.querySelector('.compare-box')!.getBoundingClientRect(); return b.width / b.height; }) - 2 / 3) < 0.01);
  await page.keyboard.press('Control+z');      // undo closes the comparison
  await page.waitForSelector(open, { state: 'detached' });

  // what is not a picture is refused, and changes nothing
  await page.waitForFunction(() => !(window as any).studio.ed.raw.views[1].photo);
  await more(page, 'side');
  const [again] = await Promise.all([page.waitForEvent('filechooser'), page.click('#vw-photo-side')]);
  await again.setFiles({ name: 'x.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not a picture') });
  await page.waitForFunction(() => document.body.innerText.includes('Choose a JPEG, PNG or WebP picture.'));
  assert.equal((await views(page))[1].photo, undefined);

  // a missing photo: said plainly, the view is shown, the house works on
  rmSync(join(house, 'views/zzfront.jpg'));
  await more(page, 'front');
  await page.click('#vw-compare-front');
  await page.waitForFunction(() => document.body.innerText.includes('views/zzfront.jpg is missing'));
  assert.equal(await page.locator(open).count(), 0);
  writeFileSync(join(house, 'views/zzfront.jpg'), red);
  await more(page, 'front');
  await page.click('#vw-photo-off-front');
  assert.equal((await views(page))[0].photo, undefined);
  await page.keyboard.press('Control+z');
  assert.equal((await views(page))[0].photo, 'views/zzfront.jpg');
  await page.close();

  // a chat turn carries neither the photo nor its name, and a proposal made on that text can still be taken
  const chat = await browser.newPage({ viewport: { width: 1280, height: 820 } });
  chat.on('pageerror', (e) => errors.push(String(e)));
  await chat.exposeFunction('__propose', (body: string) => {
    const got = JSON.parse(body).draft.text as string;
    return createProposal(got, revisionOf(got), { title: 'Move the cabinet', reason: 'More room', groups: [{ id: 'a', title: 'Move the cabinet', ops: [{ op: 'move', id: 'cabinet', at: [3, 2.5] }] }] } as Parameters<typeof createProposal>[2], { id: 'p1', house: 'workshop', created: '2026-01-01T00:00:00Z' });
  });
  await chat.addInitScript(() => {
    const real = window.fetch.bind(window);
    (window as any).__sent = [];
    window.fetch = (async (input: any, init?: RequestInit) => {
      const url = String(input);
      if (url === 'api/features') return Response.json({ agent: true });
      if (url === 'api/agent') return Response.json({ providers: [{ id: 'fake', label: 'Test agent', available: true, destination: 'this computer only', version: '1.0' }] });
      if (!url.startsWith('api/agent')) return real(input, init);
      if (init?.body) (window as any).__sent.push(String(init.body));
      const proposal = await (window as any).__propose(String(init?.body));
      return new Response([{ type: 'text', delta: 'Hello.' }, { type: 'proposal', proposal }].map((x) => JSON.stringify(x) + '\n').join(''), { headers: { 'content-type': 'application/x-ndjson' } });
    }) as typeof fetch;
  });
  await chat.goto(`${server.url}?example=workshop`);
  await chat.waitForFunction(() => (window as any).studio?.ed.ready);
  await chat.click('#chat-button');
  if (await chat.locator('.chat-go').isVisible()) await chat.click('.chat-go');
  await chat.fill('.chat-input', 'What is this?');
  await chat.press('.chat-input', 'Enter');
  await chat.waitForFunction(() => (window as any).__sent.length > 0);
  const sent = await chat.evaluate(() => (window as any).__sent.join('\n') as string);
  assert.match(sent, /From the front/, 'the views are sent');
  assert(!sent.includes('zzfront') && !sent.includes('photo:'), 'their photos are not');
  await chat.locator('.proposal-card button', { hasText: /^Accept/ }).last().click();
  await chat.waitForFunction(() => /id: cabinet.*at: \[3, 2\.5\]/.test((window as any).studio.ed.doc.toString()));
  assert.deepEqual((await views(chat)).map((v) => v.photo), ['views/zzfront.jpg', undefined, undefined], 'the photo is still with its view');
  await chat.close();

  // Swedish on a phone: all of it is in view, and the buttons can be pressed
  const phone = await load(390, 844, true);
  await phone.evaluate(() => document.dispatchEvent(new CustomEvent('saved-view-compare', { detail: 'front' })));
  await phone.waitForSelector(open);
  assert.match(await phone.locator('.compare-bar').innerText(), /Foto[\s\S]*Modell/);
  const bar = (await phone.locator('.compare-bar').boundingBox())!;
  assert(bar.x >= 0 && bar.x + bar.width <= 390 && bar.y + bar.height <= 844, JSON.stringify(bar));
  const hit = await phone.evaluate(() => { const b = document.querySelector('#view-compare button')!.getBoundingClientRect(); return !!document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)?.closest('#view-compare button'); });
  assert(hit, 'nothing lies over the close button');
  await shot(phone, 'suite-phone');
  await phone.close();
  assert.deepEqual(errors, []);

  // the command line: photo left, model right, the same height; a blend is one picture
  const said: string[] = [], log = console.log;
  const preview = async (...args: string[]) => { console.log = (s: string) => { said.push(s); }; try { await runPreview([join(house, 'house.yaml'), ...args]); } finally { console.log = log; } return JSON.parse(said.at(-1)!); };
  const look = await browser.newPage({ viewport: { width: 200, height: 200 } });
  const pixel = (file: string, x: number, y: number) => look.evaluate(async ([src, x, y]) => {
    const img = new Image(); img.src = src as string; await img.decode();
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const g = c.getContext('2d')!; g.drawImage(img, 0, 0);
    return { w: c.width, h: c.height, rgb: [...g.getImageData((x as number) * c.width, (y as number) * c.height, 1, 1).data].slice(0, 3) };
  }, [`data:image/png;base64,${readFileSync(file).toString('base64')}`, x, y] as const);
  const isRed = (c: number[]) => c[0]! > 190 && c[1]! < 60 && c[2]! < 60;
  const a = await preview('--compare', 'front', '--width', '450', '--out', join(dir, 'a.png'));
  assert.deepEqual([a.view, a.savedView, a.photo, a.each, a.warnings], ['compare', 'front', 'views/zzfront.jpg', [450, 300], []]);
  const left = await pixel(join(dir, 'a.png'), 0.25, 0.5), right = await pixel(join(dir, 'a.png'), 0.75, 0.1);
  assert.deepEqual([left.w, left.h], [908, 300]);
  assert(isRed(left.rgb) && !isRed(right.rgb), `${left.rgb} | ${right.rgb}`);
  const b = await preview('--compare', 'front', '--blend', '--width', '450', '--out', join(dir, 'b.png'));
  const mid = await pixel(join(dir, 'b.png'), 0.5, 0.1);
  assert.deepEqual([b.width, b.height, mid.w], [450, 300, 450]);
  assert(mid.rgb[0]! > 120 && !isRed(mid.rgb), `half of each: ${mid.rgb}`);
  await look.close();
  console.log('view photo ok');
} finally {
  await browser.close();
  server.stop(true);
  rmSync(dir, { recursive: true, force: true });
}
