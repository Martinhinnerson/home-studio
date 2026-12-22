// #224: the Underlay tool. A made-up picture is added to a house opened as a folder (a real directory handle
// from the browser's private file system), written next to it, scaled from two clicked points, straightened,
// moved, locked, hidden and removed; reopening keeps the calibration, a deleted file is reported and comes
// back when restored. On the server example, where nothing can be written, the editor says what to do.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { chromium, serveEditor, type Page } from './guard.ts';

/** A white 400 × 300 "scan": a slightly tilted black rectangle of walls with one inner wall. */
function picture(): Buffer {
  const W = 400, H = 300, raw = Buffer.alloc((W * 3 + 1) * H, 255);
  const dot = (x: number, y: number) => { if (x >= 0 && x < W && y >= 0 && y < H) raw.fill(30, y * (W * 3 + 1) + 1 + x * 3, y * (W * 3 + 1) + 4 + x * 3); };
  const line = (x0: number, y0: number, x1: number, y1: number) => {
    for (let i = 0; i <= 600; i++) for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) dot(Math.round(x0 + (x1 - x0) * i / 600) + dx, Math.round(y0 + (y1 - y0) * i / 600) + dy);
  };
  for (let y = 0; y < H; y++) raw[y * (W * 3 + 1)] = 0;
  line(40, 50, 360, 36); line(360, 36, 372, 250); line(372, 250, 52, 264); line(52, 264, 40, 50); line(210, 43, 222, 257);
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

const tmp = mkdtempSync(join(tmpdir(), 'hs-under-'));
const scan = join(tmp, 'My plan.png');
writeFileSync(scan, picture());
const yaml = '# a comment that must survive\n' + readFileSync(join(import.meta.dir, '../fixtures/editor/house.yaml'), 'utf8');
const house = join(tmp, 'house');
mkdirSync(house);
writeFileSync(join(house, 'house.yaml'), yaml);
const server = serveEditor(() => new Map([['workshop', house]]));
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch(e => { server.stop(true); throw e; });

const underlay = (page: Page) => page.evaluate(() => (window as any).studio.ed.raw.floors[0].underlay ?? null);
const text = (page: Page) => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const ready = (page: Page) => page.waitForFunction(() => (window as any).studio?.ed.ready);
/** Client coordinates of a house point in the plan. */
const at = (page: Page, x: number, y: number) => page.evaluate(([x, y]) => {
  const vp = (window as any).studio.vp, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
  return [r.left + u, r.top + v] as [number, number];
}, [x, y]);
const clickAt = async (page: Page, x: number, y: number) => { const [u, v] = await at(page, x, y); await page.mouse.click(u, v); };
const button = (page: Page, id: string) => page.click(`[data-underlay=${id}]`);
const openTool = async (page: Page) => { if (await page.isVisible('#tools-more')) await page.click('#tools-more'); await page.click('[data-tool=underlay]'); };
const imageShown = (page: Page) => page.waitForFunction(() => !!document.querySelector('#plan-paper .underlay-image'));
const addImage = async (page: Page) => {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-underlay=add]')]);
  await chooser.setFiles(scan);
  await imageShown(page);
  await ready(page);
};
const onDisk = (page: Page, path: string) => page.evaluate(async (path) => {
  let d = await (await navigator.storage.getDirectory()).getDirectoryHandle('house');
  const parts = path.split('/');
  try {
    for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p);
    return (await (await d.getFileHandle(parts.at(-1)!)).getFile()).size;
  } catch { return -1; }
}, path);
const openFolder = async (page: Page) => {
  await page.click('#file-button');
  await page.click('#open-folder');
  await page.waitForFunction(() => /house\/house\.yaml/.test((window as any).studio.ed.source?.label ?? ''));
  await ready(page);
  await page.click('#views [data-view=plan]');
};

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.addInitScript(() => { (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('house', { create: true }); });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.accept());
  await page.goto(String(server.url));
  await page.evaluate(async (yaml) => {
    const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('house', { create: true });
    const w = await (await d.getFileHandle('house.yaml', { create: true })).createWritable();
    await w.write(yaml); await w.close();
  }, yaml);
  await openFolder(page);
  await openTool(page);
  await addImage(page);

  // added: written next to the house, a short entry in the YAML, no data in it
  let u = await underlay(page);
  assert.equal(u.image, 'references/my-plan.png');
  assert.equal(await onDisk(page, u.image), picture().length);
  assert.ok((await text(page)).startsWith('# a comment that must survive'));
  assert.ok(!(await text(page)).includes('data:'));
  const added = u.width;

  // set the scale: two points 4 m apart on screen are said to be 6 m
  await button(page, 'scale');
  await clickAt(page, 1, 1);
  await clickAt(page, 5, 1);
  await page.fill('[data-underlay=distance]', '6 m');
  await button(page, 'apply');
  await page.waitForFunction((w) => (window as any).studio.ed.raw.floors[0].underlay.width !== w, added);
  u = await underlay(page);
  assert.ok(Math.abs(u.width / added - 1.5) < 0.02, `scaled by 1.5, got ${u.width / added}`);

  // a tilted line becomes horizontal: rotate by its angle
  await button(page, 'horizontal');
  await clickAt(page, 1, 1);
  await clickAt(page, 5, 1.4);
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].underlay.rot);
  u = await underlay(page);
  assert.ok(Math.abs(u.rot + Math.atan2(0.4, 4) * 180 / Math.PI) < 0.5, `rot ${u.rot}`);

  // move by dragging: the image follows, the camera does not
  await button(page, 'move');
  const before = u.at;
  const [ax, ay] = await at(page, 2, 2), [bx, by] = await at(page, 3, 2.5);
  await page.mouse.move(ax, ay); await page.mouse.down(); await page.mouse.move(bx, by, { steps: 4 }); await page.mouse.up();
  await page.waitForFunction((x) => (window as any).studio.ed.raw.floors[0].underlay.at[0] !== x, before[0]);
  u = await underlay(page);
  assert.ok(Math.abs(u.at[0] - before[0] - 1) < 0.05 && Math.abs(u.at[1] - before[1] - 0.5) < 0.05, `moved ${u.at} from ${before}`);
  assert.deepEqual(await at(page, 2, 2), [ax, ay], 'the view did not pan');
  await button(page, 'move');

  // fade
  await page.locator('[data-underlay=opacity]').fill('0.8');
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].underlay.opacity === 0.8);
  assert.equal(await page.getAttribute('#plan-paper .underlay-image', 'opacity'), '0.8');
  await page.screenshot({ path: process.env.UNDERLAY_SHOT ?? join(tmp, 'underlay.png') });

  // locked: the calibration buttons are off, a drag moves nothing
  await page.click('[data-underlay=locked]');
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].underlay.locked === true);
  assert.ok(await page.isDisabled('[data-underlay=scale]'));
  assert.ok(await page.isDisabled('[data-underlay=move]'));
  const locked = await text(page);
  const [cx, cy] = await at(page, 3, 3);
  await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx + 60, cy + 40, { steps: 4 }); await page.mouse.up();
  assert.equal(await text(page), locked);
  // and it never takes a click meant for the plan: Select still picks what is under the pointer
  await page.click('[data-tool=select]');
  await clickAt(page, 3, 2);
  assert.match(await page.evaluate(() => JSON.stringify((window as any).studio.ed.selection)), /cabinet/);
  assert.equal(await page.evaluate(() => document.querySelector('#plan-paper .plan-underlay')!.getAttribute('pointer-events')), 'none');

  // save and reopen: scale and place intact, the picture read from the folder
  const calibrated = await underlay(page);
  await page.click('#save');
  await page.waitForFunction(() => !(window as any).studio.ed.dirty);
  await page.reload();
  await openFolder(page);
  await imageShown(page);
  assert.deepEqual(await underlay(page), calibrated);

  // the file gone: a clear message, the calibration kept; put back: shown again
  await page.evaluate(async () => {
    const d = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('house')).getDirectoryHandle('references');
    await d.removeEntry('my-plan.png');
  });
  await page.reload();
  await openFolder(page);
  await page.waitForFunction(() => /Image missing: references\/my-plan\.png/.test(document.querySelector('#plan-paper')!.textContent ?? ''));
  assert.deepEqual(await underlay(page), calibrated);
  await openTool(page);
  await page.waitForFunction(() => /calibration is kept/.test(document.querySelector('.underlay-note')?.textContent ?? ''));
  await page.evaluate(async (bytes) => {
    const d = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('house')).getDirectoryHandle('references');
    const w = await (await d.getFileHandle('my-plan.png', { create: true })).createWritable();
    await w.write(new Uint8Array(bytes)); await w.close();
  }, [...picture()]);
  await page.click('[data-tool=select]');
  await openTool(page);
  await imageShown(page);

  // hide, then remove
  await page.click('[data-underlay=hidden]');
  await page.waitForFunction(() => !document.querySelector('#plan-paper .plan-underlay'));
  await page.click('[data-underlay=hidden]');
  await imageShown(page);
  await button(page, 'remove');
  await page.waitForFunction(() => !(window as any).studio.ed.raw.floors[0].underlay);
  assert.equal(await page.$('#plan-paper .plan-underlay'), null);
  assert.equal(await onDisk(page, 'references/my-plan.png'), picture().length, 'the file itself stays');

  // the server's example cannot be written to: shown from memory, with what to do
  await page.goto(server.url + '?example=workshop&view=plan');
  await ready(page);
  await openTool(page);
  await addImage(page);
  const note = await page.textContent('.underlay-note');
  assert.match(note!, /could not be saved next to the house.*references\/my-plan\.png/);
  assert.ok(!(await text(page)).includes('data:'));
  assert.equal((await underlay(page)).image, 'references/my-plan.png');
  assert.deepEqual(errors, []);
  console.log('underlay: ok');
} finally {
  await browser.close();
  server.stop(true);
}
