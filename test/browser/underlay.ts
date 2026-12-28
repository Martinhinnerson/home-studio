// #224: the Underlay tool. A made-up picture is added to a house opened as a folder (a real directory handle
// from the browser's private file system), written next to it, scaled from two clicked points, straightened,
// moved, locked, hidden and removed; reopening keeps the calibration, a deleted file is reported and comes
// back when restored. On the server example, where nothing can be written, the picture is kept with the browser's
// draft, comes back with it and goes into a project archive (#709).
// #377: Fit frames a shown image, Save As to another folder copies it (or says so), and the options fit a phone:
// a third of the view at most, scrolling sideways (#219).
// Screenshots go to $UNDERLAY_SHOTS when set.
import { answerAsks } from './ask.ts';
import { unpackArchive } from '../../src/io/archive.ts';
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { exportFor } from './export.ts';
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
const shots = process.env.UNDERLAY_SHOTS ?? tmp;
mkdirSync(shots, { recursive: true });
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
/** Whether every corner of the (unturned enough) image lies inside the plan view. */
const imageInView = async (page: Page) => {
  const u = await underlay(page), h = u.width * 0.75 / 2, w = u.width / 2, a = u.rot * Math.PI / 180;
  const box = (await page.locator('#viewport').boundingBox())!;
  for (const [x, y] of [[-w, -h], [w, -h], [w, h], [-w, h]]) {
    const [cx, cy] = await at(page, u.at[0] + x * Math.cos(a) - y * Math.sin(a), u.at[1] + x * Math.sin(a) + y * Math.cos(a));
    if (cx < box.x || cx > box.x + box.width || cy < box.y || cy > box.y + box.height) return false;
  }
  return true;
};
const place = (page: Page, where: [number, number]) => page.evaluate((where) => {
  const ed = (window as any).studio.ed;
  ed.edit((d: any) => d.set(['floors', 0, 'underlay', 'at'], where));
}, where);
const onDisk = (page: Page, path: string, folder = 'house') => page.evaluate(async ([path, folder]) => {
  let d = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder);
  const parts = path.split('/');
  try {
    for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p);
    return (await (await d.getFileHandle(parts.at(-1)!)).getFile()).size;
  } catch { return -1; }
}, [path, folder]);
const openFolder = async (page: Page) => {
  await page.evaluate(() => { (window as any).pickFolder = 'house'; });
  await page.click('#file-button');
  await page.click('#open-folder');
  await page.waitForFunction(() => /house\/house\.yaml/.test((window as any).studio.ed.source?.label ?? ''));
  await ready(page);
  await page.click('#views [data-view=plan]');
};

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.addInitScript(() => { (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle((window as any).pickFolder ?? 'house', { create: true }); });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await answerAsks(page);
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
  await page.screenshot({ path: join(shots, 'desktop.png') });

  // Fit frames the image too while it is shown, and only then
  const home = u.at;
  await place(page, [30, 20]);
  await ready(page);
  assert.ok(!await imageInView(page));
  await page.click('#frame');
  assert.ok(await imageInView(page), 'Fit shows the whole image');
  await page.click('[data-underlay=hidden]');
  await page.click('#frame');
  assert.ok(!await imageInView(page), 'a hidden image is not framed');
  await page.click('[data-underlay=hidden]');
  await place(page, home);
  await ready(page);
  await page.click('#frame');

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
  await page.goto(page.url().split('?')[0]!);
  await openFolder(page);
  await imageShown(page);
  assert.deepEqual(await underlay(page), calibrated);

  // the file gone: a clear message, the calibration kept; put back: shown again
  await page.evaluate(async () => {
    const d = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('house')).getDirectoryHandle('references');
    await d.removeEntry('my-plan.png');
  });
  await page.goto(page.url().split('?')[0]!);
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

  // Save As into another folder (#377): the editor offers to copy the image there
  const saveAs = async (folder: string) => {
    await page.evaluate((folder) => {
      (window as any).showSaveFilePicker = async () =>
        (await (await navigator.storage.getDirectory()).getDirectoryHandle(folder, { create: true })).getFileHandle('copy.yaml', { create: true });
    }, folder);
    await page.click('#file-button');
    await page.click('#save-as');
  };
  const dialogSays = (re: RegExp) => page.waitForFunction((s) => new RegExp(s).test(document.querySelector('dialog.underlay-save p')?.textContent ?? ''), re.source);
  const choose = async (folder: string) => {
    await page.evaluate((folder) => { (window as any).pickFolder = folder; }, folder);
    await page.click('dialog.underlay-save button:has-text("Choose folder")');
  };
  const closeDialog = () => page.click('dialog.underlay-save button:last-child');
  // declined: told plainly what is missing
  await saveAs('declined');
  await dialogSays(/references\/my-plan\.png/);
  await closeDialog();
  await dialogSays(/Not copied\. copy\.yaml needs references\/my-plan\.png/);
  await closeDialog();
  assert.equal(await onDisk(page, 'references/my-plan.png', 'declined'), -1);
  // the wrong folder is refused, the right one gets the image
  await openFolder(page);
  await saveAs('other');
  await choose('house');
  await dialogSays(/is not the folder copy\.yaml was saved in/);
  await page.screenshot({ path: join(shots, 'desktop-save-as.png') });
  await choose('other');
  await dialogSays(/Copied references\/my-plan\.png/);
  assert.equal(await onDisk(page, 'references/my-plan.png', 'other'), picture().length);
  await closeDialog();
  // a different file of that name there is kept, and said
  await openFolder(page);
  await page.evaluate(async () => {
    const d = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('taken', { create: true })).getDirectoryHandle('references', { create: true });
    const w = await (await d.getFileHandle('my-plan.png', { create: true })).createWritable();
    await w.write('mine'); await w.close();
  });
  await saveAs('taken');
  await choose('taken');
  await dialogSays(/a different file of that name is already there/);
  await closeDialog();
  assert.equal(await onDisk(page, 'references/my-plan.png', 'taken'), 4);
  // saving again in the house's own folder asks nothing
  await openFolder(page);
  await saveAs('house');
  await page.waitForFunction(() => /copy\.yaml/.test((window as any).studio.ed.source.label));
  assert.equal(await page.$('dialog.underlay-save'), null);
  await openFolder(page);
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
  const notFound: string[] = [];      // an example has no such files: none is asked for
  page.on('response', (r) => { if (r.status() === 404 && /\/(references|models)\//.test(r.url())) notFound.push(r.url()); });
  await page.goto(server.url + '?example=workshop&view=plan');
  await ready(page);
  await openTool(page);
  await addImage(page);
  const note = await page.textContent('.underlay-note');
  assert.match(note!, /in the File menu\.$/);
  await page.waitForFunction(() => /^The picture is kept in this browser for now\. /.test(document.querySelector('.underlay-note')?.textContent ?? ''));
  assert.ok(!(await text(page)).includes('data:'));
  assert.equal((await underlay(page)).image, 'references/my-plan.png');

  // and it is true (#709): the draft has the picture, a new page restores it, and a project archive takes it along
  await page.waitForFunction(() => new Promise((done) => {
    const open = indexedDB.open('home-studio');
    open.onsuccess = () => {
      const all = open.result.transaction('autosave').objectStore('autosave').getAll();
      all.onsuccess = () => { open.result.close(); done(all.result.some((d: any) => d.files?.['references/my-plan.png'])); };
    };
  }));
  await page.goto(server.url + '?example=workshop&view=plan');       // the example again, and its draft over it
  await ready(page);
  await page.click('#draft-offer button.primary');
  await page.waitForFunction(() => !!(window as any).studio.ed.raw?.floors?.[0]?.underlay);
  await openTool(page);
  await imageShown(page);
  await page.waitForFunction(() => /kept in this browser/.test(document.querySelector('.underlay-note')?.textContent ?? ''));
  const download = await exportFor(page, 'others', async () => { await page.click('#file-button'); await page.click('#export-archive'); });
  const archive = await unpackArchive(new Uint8Array(readFileSync((await download.path())!)));
  assert.equal(archive.files.get('references/my-plan.png')?.length, picture().length);
  assert.deepEqual(notFound, []);

  // nothing is claimed where the browser cannot keep it (#709): no storage at all, and no room for the picture
  for (const broken of [
    () => { indexedDB.open = () => { throw new DOMException('blocked', 'SecurityError'); }; },
    () => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (value: any, key?: IDBValidKey) {
        if (value?.files) throw new DOMException('full', 'QuotaExceededError');
        return put.call(this, value, key);
      };
    },
  ]) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await context.addInitScript(broken);
    const other = await context.newPage();
    other.on('pageerror', e => errors.push(e.message));
    await other.goto(server.url + '?example=workshop&view=plan');
    await ready(other);
    await openTool(other);
    await addImage(other);
    await other.waitForFunction(() => /^The picture is lost when this page is closed, unless the house is saved as a project\./.test(document.querySelector('.underlay-note')?.textContent ?? ''));
    assert.ok(!/kept in this browser/.test((await other.textContent('.underlay-note'))!));
    await context.close();
  }

  // a phone (#377): every control on screen, finger sized, none over another
  const phone = await browser.newContext({ viewport: { width: 375, height: 740 }, hasTouch: true, isMobile: true });
  const small = await phone.newPage();
  small.on('pageerror', e => errors.push(e.message));
  await small.goto(server.url + '?example=workshop&view=plan');
  await ready(small);
  await openTool(small);
  await addImage(small);
  const layout = () => small.evaluate(() => {
    const bar = document.querySelector<HTMLElement>('#context-bar')!;
    const boxes = [...document.querySelectorAll('.underlay-options :is(button, label, input[type=text]), #drawing-guide button')]
      .map((e) => ({ name: e.textContent || e.tagName, r: e.getBoundingClientRect(), e })).filter((b) => b.r.width);
    const bad: string[] = [];
    const row = document.querySelector('.underlay-options')!;
    for (const [i, a] of boxes.entries()) {
      // the options scroll sideways (#219): each control must come fully into view there
      a.e.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const now = a.e.getBoundingClientRect();
      if (now.left < 0 || now.right > 375.5 || now.top < 0 || now.bottom > innerHeight) bad.push('off screen: ' + a.name);
      if (a.r.height < 39.5) bad.push(`small: ${a.name} ${a.r.height}`);
      for (const b of boxes.slice(i + 1)) if (!a.e.contains(b.e) && !b.e.contains(a.e)
        && a.r.left < b.r.right - 1 && b.r.left < a.r.right - 1 && a.r.top < b.r.bottom - 1 && b.r.top < a.r.bottom - 1) bad.push(`overlap: ${a.name} / ${b.name}`);
    }
    row.scrollLeft = 0;
    bar.scrollTop = 0;
    if (bar.scrollWidth > bar.clientWidth + 1) bad.push('the bar scrolls sideways');
    const view = document.querySelector<HTMLElement>('#viewport')!.offsetHeight;
    if (bar.getBoundingClientRect().height > view / 3 + 1) bad.push(`options over a third of the view: ${bar.offsetHeight} of ${view}`);
    return { bad, count: boxes.length };
  });
  // where the picture is kept is in view without scrolling the options (#709)
  await small.waitForFunction(() => {
    const note = document.querySelector('.underlay-note.held'), r = note?.getBoundingClientRect(), bar = document.querySelector('#context-bar')!.getBoundingClientRect();
    return !!r && r.width > 0 && r.left >= 0 && r.right <= innerWidth && r.top >= bar.top - 1 && r.bottom <= bar.bottom + 1 && /kept in this browser/.test(note!.textContent!);
  });
  await small.waitForFunction(() => document.querySelector('#panel')!.getBoundingClientRect().height === 0);
  let l = await layout();
  assert.deepEqual(l.bad, []);
  assert.ok(l.count >= 9, `controls ${l.count}`);
  await small.screenshot({ path: join(shots, 'phone.png') });
  await small.click('#frame');
  assert.ok(await imageInView(small), 'Fit on a phone shows the whole image');
  await small.screenshot({ path: join(shots, 'phone-fit.png') });
  await small.click('[data-underlay=scale]');
  // the options got lower: the zoom buttons above them follow a moment later, off the points clicked next
  await small.waitForFunction(() => [[1, 2], [5, 2]].every(([x, y]) => {
    const vp = (window as any).studio.vp, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
    return document.elementFromPoint(r.left + u, r.top + v)?.tagName === 'CANVAS';
  }));
  await clickAt(small, 1, 2);
  await clickAt(small, 5, 2);
  await small.waitForSelector('[data-underlay=distance]');
  l = await layout();
  assert.deepEqual(l.bad, []);
  assert.ok(!await small.isVisible('[data-underlay=move]'), 'only the running mode shows');
  await small.screenshot({ path: join(shots, 'phone-scale.png') });
  await small.click('[data-tool=select]');
  await small.waitForFunction(() => document.querySelector('#panel')!.getBoundingClientRect().height > 0);

  // #611: a house with neither walls nor a plot opens, and a picture can be traced in it before the first wall
  const bare = await ctx.newPage();
  bare.on('pageerror', e => errors.push(e.message));
  await answerAsks(bare);
  await bare.goto(String(server.url));
  await bare.evaluate(async () => {
    const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('house', { create: true });
    const w = await (await d.getFileHandle('house.yaml', { create: true })).createWritable();
    await w.write('house: Empty  # mine\nfloors:\n  - {id: ground, name: Ground floor, z: 0}\n'); await w.close();
  });
  await openFolder(bare);
  assert.equal(await bare.evaluate(() => (window as any).studio.ed.error), null);
  await openTool(bare);
  await addImage(bare);
  assert.ok(await imageInView(bare), 'the picture is in view');
  const traced = await underlay(bare), [mx, my] = traced.at;
  await bare.screenshot({ path: join(shots, 'empty-house.png') });
  assert.ok(await bare.evaluate(([x, y]) => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'walls'], [{ from: [x - 2, y], to: [x + 2, y], outer: true }])), [mx!, my!]).catch(() => false) !== false);
  await bare.waitForFunction(() => (window as any).studio.ed.ready && (window as any).studio.ed.house.floors[0].walls.length === 1);
  assert.deepEqual(await underlay(bare), traced, 'the picture stays where it was');
  assert.match(await text(bare), /# mine/);
  assert.deepEqual(errors, []);
  console.log('underlay: ok');
} finally {
  await browser.close();
  server.stop(true);
}
