// #225: tracing one floor over another. A made-up two-storey house in a temporary folder, each floor with a
// generated plan picture; the upper one lies turned, moved and at the wrong size. It is lined up by two stair
// corners (with the scale kept, then not), undone in one step, a wall is traced on it and measured, the
// picture is cropped, the two reference pictures are shown and hidden on their own, and the drawing set and
// the file hold no picture. Screenshots go to $REFERENCE_SHOTS when set.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { fromImage, type Pt } from '../../src/core/underlay.ts';
import { chromium, serveEditor, type Page } from './guard.ts';

/** A white 400 × 300 "scan" of an 8 × 6 m floor (50 px per metre, y up) with these lines in metres. */
function picture(lines: number[][]): Buffer {
  const W = 400, H = 300, raw = Buffer.alloc((W * 3 + 1) * H, 255);
  for (let y = 0; y < H; y++) raw[y * (W * 3 + 1)] = 0;
  const dot = (x: number, y: number) => { if (x >= 0 && x < W && y >= 0 && y < H) raw.fill(30, y * (W * 3 + 1) + 1 + x * 3, y * (W * 3 + 1) + 4 + x * 3); };
  for (const [a, b, c, d] of lines) for (let i = 0; i <= 600; i++) for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) {
    dot(Math.round((a + (c - a) * i / 600) * 50) + dx, Math.round((6 - b - (d - b) * i / 600) * 50) + dy);
  }
  const crc = (b: Buffer) => { let c = ~0; for (const v of b) { c ^= v; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (type: string, data: Buffer) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0); out.write(type, 4); data.copy(out, 8);
    out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(W, 0); head.writeUInt32BE(H, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const OUTER = [[0.05, 0.05, 7.95, 0.05], [7.95, 0.05, 7.95, 5.95], [7.95, 5.95, 0.05, 5.95], [0.05, 5.95, 0.05, 0.05]];
const STAIR = [[5, 3, 7, 3], [7, 3, 7, 5], [7, 5, 5, 5], [5, 5, 5, 3], [5, 3.5, 7, 3.5], [5, 4, 7, 4], [5, 4.5, 7, 4.5]];
const OFF = { at: [12, 8] as Pt, width: 6, rot: 20 };
const YAML = `# a made-up house: keep this line
house: Two floors
site: {ground: false}
floors:
  - id: ground
    name: Ground
    z: 0
    underlay: {image: references/ground.png, at: [4, 3], width: 8}
    walls:
      - {from: [0, 0], to: [8, 0]}
      - {from: [8, 0], to: [8, 6]}
      - {from: [8, 6], to: [0, 6]}
      - {from: [0, 6], to: [0, 0]}
      - {from: [5, 3], to: [7, 3]}
      - {from: [7, 3], to: [7, 5]}
    rooms:
      - {key: hall, name: Hall, rects: [[0, 0, 8, 6]], floor: wood_floor}
  - id: upper
    name: Upper
    z: 3
    underlay: {image: references/upper.png, at: [${OFF.at}], width: ${OFF.width}, rot: ${OFF.rot}} # to be lined up
    walls: []
    rooms: []
`;

const house = mkdtempSync(join(tmpdir(), 'hs-refs-'));
mkdirSync(join(house, 'references'));
writeFileSync(join(house, 'house.yaml'), YAML);
writeFileSync(join(house, 'references/ground.png'), picture([...OUTER, ...STAIR]));
writeFileSync(join(house, 'references/upper.png'), picture([...OUTER, ...STAIR, [1, 1, 5, 1]]));
const shots = process.env.REFERENCE_SHOTS ?? mkdtempSync(join(tmpdir(), 'hs-refs-shots-'));
mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map([['two', house]]));
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch(e => { server.stop(true); throw e; });

const underlay = (page: Page) => page.evaluate(() => (window as any).studio.ed.raw.floors[1].underlay);
const text = (page: Page) => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const count = (page: Page, sel: string) => page.evaluate((sel) => document.querySelectorAll('#plan-paper ' + sel).length, sel);
const drawn = (page: Page, sel: string, n = 1) => page.waitForFunction(([sel, n]) => document.querySelectorAll('#plan-paper ' + sel).length === n, [sel, n] as const);
const widthIs = (page: Page, w: number, within = 1e-6) => page.waitForFunction(([w, within]) => Math.abs((window as any).studio.ed.raw.floors[1].underlay.width - w) <= within, [w, within] as const);
const at = (page: Page, p: Pt) => page.evaluate(([x, y]) => {
  const vp = (window as any).studio.vp, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
  return [r.left + u, r.top + v] as [number, number];
}, p);
const clickAt = async (page: Page, p: Pt) => { const [u, v] = await at(page, p); await page.mouse.click(u, v); };
const drag = async (page: Page, from: Pt, to: Pt) => {
  const [a, b] = [await at(page, from), await at(page, to)];
  await page.mouse.move(...a); await page.mouse.down(); await page.mouse.move(...b, { steps: 5 }); await page.mouse.up();
};
const openTool = async (page: Page) => { if (await page.isVisible('#tools-more')) await page.click('#tools-more'); await page.click('[data-tool=underlay]'); };
const open = async (page: Page) => {
  await page.goto(server.url + '?example=two&view=plan');
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  await page.keyboard.press('PageUp');
  await page.waitForFunction(() => (window as any).studio.vp.floor === 1);
  await openTool(page);
  await drawn(page, '.underlay-image');
};
/** Where a place of the plan picture (metres of the drawing) lies now, on the picture as placed. */
const onPicture = (u: { at: Pt; width: number; rot: number }, [x, y]: Pt): Pt => fromImage({ at: u.at, width: u.width, rot: u.rot ?? 0 }, 0.75, [x / 8, 1 - y / 6]);
const C1: Pt = [5, 3], C2: Pt = [7, 5];
const lineUp = async (page: Page, keep: boolean) => {
  const u = await underlay(page);
  await page.click('[data-underlay=lineup]');
  await page.locator('[data-underlay=keep-scale]').setChecked(keep);
  await page.click('#frame');
  await clickAt(page, onPicture(u, C1));
  await clickAt(page, onPicture(u, C2));
  await drawn(page, '.reference-image');
  assert.equal(await count(page, '.underlay-image'), 0, 'this floor steps aside while the other is picked');
  await page.click('#frame');
  // a few pixels off: the ground floor's wall ends pull the points
  for (const c of [C1, C2]) { const [x, y] = await at(page, c); await page.mouse.click(x + 4, y - 3); }
};

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await open(page);
  const start = await underlay(page), startText = await text(page);
  assert.equal(await count(page, '.plan-reference'), 0, 'the other floor is not shown until asked');

  // Keep scale (the default): only the place and the turn change, and the difference in length is said
  assert.ok(await page.evaluate(() => !!document.querySelector('[data-underlay=lineup]')));
  await page.click('[data-underlay=lineup]');
  assert.ok(await page.isChecked('[data-underlay=keep-scale]'));
  await page.click('[data-underlay=lineup]');
  await lineUp(page, true);
  await page.waitForFunction((rot) => (window as any).studio.ed.raw.floors[1].underlay.rot !== rot, OFF.rot);
  let u = await underlay(page);
  assert.equal(u.width, OFF.width);
  assert.ok(Math.abs(u.rot ?? 0) < 1, `rot ${u.rot}`);
  await page.waitForFunction(() => /Scale kept/.test(document.body.textContent ?? ''));
  await page.keyboard.press('ControlOrMeta+z');
  await page.waitForFunction((rot) => (window as any).studio.ed.raw.floors[1].underlay.rot === rot, OFF.rot);
  assert.equal(await text(page), startText, 'one undo step');

  // Keep scale off: position, turn and scale
  await lineUp(page, false);
  await widthIs(page, 8, 0.12);
  u = await underlay(page);
  assert.ok(Math.abs(u.at[0] - 4) < 0.1 && Math.abs(u.at[1] - 3) < 0.1 && Math.abs(u.rot ?? 0) < 1, `lined up ${JSON.stringify(u)}`);
  assert.equal(u.image, start.image);
  assert.ok((await text(page)).includes('# to be lined up') && (await text(page)).startsWith('# a made-up house'));
  await drawn(page, '.reference-image');
  await drawn(page, '.underlay-image');
  await page.click('#frame');
  await page.screenshot({ path: join(shots, 'desktop-lined-up.png') });
  await page.keyboard.press('ControlOrMeta+z');
  await widthIs(page, OFF.width);
  assert.equal(await text(page), startText);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await widthIs(page, 8, 0.12);

  // the two reference pictures, each on its own; nothing of it is written
  const lined = await text(page);
  await page.click('[data-underlay=hidden]');
  await drawn(page, '.underlay-image', 0);
  assert.equal(await count(page, '.reference-image'), 1);
  await page.click('[data-underlay=other]');
  await drawn(page, '.plan-reference', 0);
  await page.click('[data-underlay=hidden]');
  await drawn(page, '.underlay-image');
  assert.equal(await count(page, '.plan-reference'), 0);
  await page.click('[data-underlay=other]');
  await drawn(page, '.reference-walls');
  assert.equal(await count(page, '.reference-image'), 1);
  assert.equal(await page.evaluate(() => document.querySelector('#plan-paper > .plan-reference') === document.querySelector('#plan-paper')!.firstElementChild), true, 'underneath');
  assert.equal(await text(page), lined);

  // trace the 4 m wall drawn on the upper picture
  u = await underlay(page);
  await page.click('[data-tool=walls]');
  assert.equal(await count(page, '.reference-image'), 1, 'the reference stays while drawing');
  await clickAt(page, onPicture(u, [1, 1]));
  await clickAt(page, onPicture(u, [5, 1]));
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[1].walls.length === 1);
  const length = await page.evaluate(() => {
    const w = (window as any).studio.ed.raw.floors[1].walls[0], [a, b] = Array.isArray(w) ? [[w[0], w[1]], [w[2], w[3]]] : [w.from, w.to];
    return Math.hypot(b[0] - a[0], b[1] - a[1]);
  });
  assert.ok(Math.abs(length - 4) < 0.11, `traced ${length} m`);
  await page.keyboard.press('Escape');
  await page.screenshot({ path: join(shots, 'desktop-traced.png') });

  // crop: drag the top left corner in and the right edge in; the place and size stay
  await openTool(page);
  await page.click('#frame');
  u = await underlay(page);
  await page.click('[data-underlay=crop]');
  await page.waitForFunction(() => /Drag an edge or corner/.test(document.querySelector('#drawing-guide')?.textContent ?? ''));
  // zoomed out a little, so no handle lies under the floor list or the options
  const scale = await page.evaluate(() => (window as any).studio.vp.metresPerPixel() as number);
  await page.click('#zoom-out');
  await page.click('#zoom-out');
  await page.waitForFunction((s) => (window as any).studio.vp.metresPerPixel() > s * 1.3, scale);
  const frac = (fx: number, fy: number) => fromImage({ at: u.at, width: u.width, rot: u.rot ?? 0 }, 0.75, [fx, fy]);
  await drag(page, frac(0, 0), frac(0.2, 0.1));
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[1].underlay.crop);
  await drag(page, frac(1, 0.55), frac(0.9, 0.55));
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[1].underlay.crop[2] > 0);
  const cropped = await underlay(page);
  cropped.crop.forEach((v: number, i: number) => assert.ok(Math.abs(v - [0.2, 0.1, 0.1, 0][i]) < 0.02, `crop ${cropped.crop}`));
  assert.deepEqual([cropped.at, cropped.width, cropped.rot], [u.at, u.width, u.rot], 'cropping never moves the calibration');
  assert.equal(await count(page, '.underlay-cut'), 1, 'the cut part shows faintly while cropping');
  await page.screenshot({ path: join(shots, 'desktop-crop.png') });
  await page.keyboard.press('Escape');
  await drawn(page, '.underlay-cut', 0);
  assert.equal(await count(page, '.plan-underlay svg'), 1);
  await page.click('[data-underlay=crop]');
  await page.click('[data-underlay=uncrop]');
  await page.waitForFunction(() => !(window as any).studio.ed.raw.floors[1].underlay.crop);
  await page.keyboard.press('ControlOrMeta+z');
  await page.waitForFunction(() => !!(window as any).studio.ed.raw.floors[1].underlay.crop);
  await page.click('[data-underlay=crop]');

  // locked: no cropping and no lining up
  await page.click('[data-underlay=locked]');
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[1].underlay.locked === true);
  assert.ok(await page.isDisabled('[data-underlay=crop]'));
  assert.ok(await page.isDisabled('[data-underlay=lineup]'));

  // the drawing set holds no picture
  await page.click('[data-tool=select]');
  await page.click('#file-button');
  await page.click('#export-drawing-set');
  await page.waitForSelector('.drawing-set-dialog[open]');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('.drawing-set-dialog [type=submit]')]);
  const pdf = readFileSync((await download.path())!).toString('latin1');
  assert.ok(pdf.startsWith('%PDF'));
  assert.ok(!/\/Subtype\s*\/Image|references\//.test(pdf), 'no reference picture in the drawings');

  // a phone, 390 px wide: the modes' controls are on screen and do not overlap
  const phone = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  const small = await phone.newPage();
  small.on('pageerror', e => errors.push(e.message));
  await open(small);
  const bad = () => small.evaluate(() => {
    const bar = document.querySelector<HTMLElement>('#context-bar')!;
    const boxes = [...document.querySelectorAll('.underlay-options :is(button, label, select), #drawing-guide button')]
      .map((e) => ({ name: e.textContent || e.tagName, r: e.getBoundingClientRect(), e })).filter((b) => b.r.width);
    const out: string[] = [];
    for (const [i, a] of boxes.entries()) {
      // the options scroll sideways on a phone (#219): each control must come fully into view there
      a.e.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const now = a.e.getBoundingClientRect();
      if (now.left < 0 || now.right > 390.5 || now.top < 0 || now.bottom > innerHeight) out.push('off screen: ' + a.name);
      if (a.r.height < 39.5) out.push(`small: ${a.name} ${a.r.height}`);
      for (const b of boxes.slice(i + 1)) if (!a.e.contains(b.e) && !b.e.contains(a.e)
        && a.r.left < b.r.right - 1 && b.r.left < a.r.right - 1 && a.r.top < b.r.bottom - 1 && b.r.top < a.r.bottom - 1) out.push(`overlap: ${a.name} / ${b.name}`);
    }
    document.querySelector('.underlay-options')!.scrollLeft = 0;
    bar.scrollTop = 0;
    if (bar.scrollWidth > bar.clientWidth + 1) out.push('the bar scrolls sideways');
    return out;
  });
  await small.click('[data-underlay=other]');
  await drawn(small, '.reference-image');
  await small.click('#frame');
  assert.deepEqual(await bad(), []);
  await small.screenshot({ path: join(shots, 'phone.png') });
  await small.click('[data-underlay=crop]');
  assert.deepEqual(await bad(), []);
  await small.click('#frame');
  await small.screenshot({ path: join(shots, 'phone-crop.png') });
  await small.click('[data-underlay=crop]');
  await small.click('[data-underlay=lineup]');
  assert.deepEqual(await bad(), []);
  await small.click('#frame');
  const p = await underlay(small);
  await clickAt(small, onPicture(p, C1));
  await clickAt(small, onPicture(p, C2));
  await drawn(small, '.reference-image');
  await small.click('#frame');
  assert.deepEqual(await bad(), []);
  await small.screenshot({ path: join(shots, 'phone-lineup.png') });
  assert.deepEqual(errors, []);
  console.log('references: ok');
} finally {
  await browser.close();
  server.stop(true);
}
