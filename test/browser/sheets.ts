// #444: File > Drawing sheets (several views at a scale on one page, saved in the house, one undo step each, exported
// as PDF and SVG) and the preset picker of the two drawing exports, also on a phone and in Swedish.
// Run with bun test/browser/sheets.ts. Screenshots: SHEET_SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { chromium, deadline, serveEditor, track } from './guard.ts';

deadline(180000);
const dir = await mkdtemp(join(tmpdir(), 'sheets-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.SHEET_SHOTS ?? join(dir, 'shots');
await mkdir(shots, { recursive: true });
const house = (inner: string) => `house: Sheets   # keep me
site: {ground: false, outdoor: [{type: box, name: Bench, at: [6, -0.8], size: [1.4, 0.5, 0.8]}, {type: chair, name: Garden chair, at: [4.6, -0.8]}]}
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, openings: [{type: window, offset: 2, width: 1.5}]}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
${inner}
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0, 0, 5, 6]]}
      - {key: hall, name: Hall, rects: [[5, 0, 8, 6]]}
    furniture:
      - {type: sofa, at: [2.5, 5.4], name: Sofa}
  - id: upper
    name: Upper floor
    z: 2.8
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
    rooms:
      - {key: loft, name: Loft, rects: [[0, 0, 8, 6]]}
sections:
  - {id: a, name: A, from: [-1, 3], to: [9, 3]}
`;
const now = house('      - {from: [5, 0], to: [5, 6]}');
await mkdir(join(dir, 'house.alts'));
await writeFile(join(dir, 'house.yaml'), now);
await writeFile(join(dir, 'house.alts', 'study.yaml'), stringify({ name: 'study', created: '2026-01-01T00:00:00Z', base: { revision: 'x', text: now },
  text: house('      - {from: [5, 0], to: [5, 6]}\n      - {from: [5, 3], to: [8, 3]}') }));
const server = serveEditor(() => new Map([['sheets', dir]]));
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });

async function open(size: { width: number; height: number }, language = 'en', touch = false) {
  const context = await browser.newContext({ viewport: size, hasTouch: touch, acceptDownloads: true });
  await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), language);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/ha/**', (r) => r.fulfill({ status: 404, body: '{}' }));   // never a real Home Assistant
  await page.goto(server.url + '?example=sheets&view=plan');
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
  return page;
}
type Page = Awaited<ReturnType<typeof open>>;
const sheets = (page: Page) => page.evaluate(() => (window as any).studio.ed.raw.sheets ?? []);
const text = (page: Page) => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const download = async (page: Page, click: () => Promise<unknown>) => {
  const [d] = await Promise.all([page.waitForEvent('download'), click()]);
  return { name: d.suggestedFilename(), bytes: await readFile((await d.path())!) };
};
const menu = async (page: Page, id: string) => { await page.locator('#file-button').click(); await page.locator(id).click(); };

try {
  const page = await open({ width: 1280, height: 860 });

  // --- the drawing export: a preset shows what it sets and can be changed; big paper ----------------------------
  await menu(page, '#export-drawing');
  const d = page.locator('.drawing-dialog');
  await d.locator('[name=preset]').selectOption('technical');
  assert.equal(await d.locator('[data-layer=codes]').isChecked(), true);
  assert.equal(await d.locator('[data-layer=furniture]').isChecked(), false);
  assert.match(await d.locator('.preset-summary').innerText(), /black walls/);
  await d.locator('[data-layer=furniture]').check();
  assert.match(await d.locator('.preset-summary').innerText(), /You have changed what is shown/);
  await d.locator('[name=paper]').selectOption('A2');
  assert.match(await d.locator('.drawing-info').innerText(), /^A2 /);
  await page.screenshot({ path: join(shots, 'desktop-drawing-preset.png') });
  let file = await download(page, () => d.locator('[type=submit]').click());
  assert.equal(file.bytes.subarray(0, 5).toString(), '%PDF-');
  assert.match(file.name, /a2\.pdf$/);

  // --- a facade (#874): a whole side of the house, in the same dialog; what only a plan has is put away ------------
  await menu(page, '#export-drawing');
  await d.locator('[name=plan]').selectOption('facade:south');
  assert.deepEqual(await d.locator('[name=plan] optgroup option').allInnerTexts().then((l) => l.length), 4);
  assert.equal(await d.locator('[name=preset]').isVisible(), false);
  assert.equal(await d.locator('[name=levels]').isVisible(), false);
  assert.equal(await d.locator('[data-list]').isVisible(), false);
  await d.locator('[name=format]').selectOption('SVG');
  assert.equal(await d.locator('[name=loose]').isChecked(), false, 'loose things only when asked for (#907)');
  file = await download(page, () => d.locator('[type=submit]').click());
  assert.doesNotMatch(file.bytes.toString(), /data-of="outdoor"/);
  await menu(page, '#export-drawing');
  await d.locator('[name=plan]').selectOption('facade:south');
  await d.locator('[name=loose]').check();
  await page.screenshot({ path: join(shots, 'desktop-facade.png') });
  file = await download(page, () => d.locator('[type=submit]').click());
  assert.match(file.name, /facade-south.*\.svg$/);
  assert.match(file.bytes.toString(), /data-facade="south"/);
  assert.match(file.bytes.toString(), /data-of="outdoor"/, 'the bench by the wall (#907)');
  assert.doesNotMatch(file.bytes.toString(), /drawn as a box/, 'the library chair was read before the download');
  await menu(page, '#export-drawing');
  assert.equal(await d.locator('[name=loose]').isVisible(), false, 'a plan does not ask');
  assert.equal(await d.locator('[name=loose]').isChecked(), true, 'remembered');
  await d.locator('[name=format]').selectOption('PDF');
  assert.equal(await d.locator('[name=preset]').isVisible(), true, 'a plan has its layers again');
  await d.locator('[data-cancel]').click();

  // --- the drawing set: a preset, A1, and the pages of a design alternative --------------------------------------
  await menu(page, '#export-drawing-set');
  const set = page.locator('.drawing-set-dialog');
  await set.locator('[name=paper]').selectOption('A1');
  await set.locator('[name=preset]').selectOption('presentation');
  await set.locator('[name=renovation]').selectOption({ label: 'study' });
  await set.locator('[name=sections]').uncheck();
  await page.screenshot({ path: join(shots, 'desktop-set.png') });
  file = await download(page, () => set.locator('[type=submit]').click());
  assert.equal(file.bytes.toString('latin1').match(/\/Type \/Page\b/g)!.length, 3, 'two floors and the proposed page');

  // four facades with one tick (#874)
  await menu(page, '#export-drawing-set');
  await set.locator('[name=facades]').check();
  file = await download(page, () => set.locator('[type=submit]').click());
  assert.equal(file.bytes.toString('latin1').match(/\/Type \/Page\b/g)!.length, 6, 'two floors and four facades');

  // the walls inside are offered by name (#719), and only the ticked ones become pages
  await menu(page, '#export-drawing-set');
  await set.locator('[name=facades]').uncheck();
  assert.equal(await set.locator('.set-walls').isVisible(), false);
  await set.locator('[name=elevations]').check();
  await set.locator('.set-walls summary').click();
  const walls = await set.locator('.set-walls label').allInnerTexts();
  assert.ok(walls.length && walls.every((w) => !/walls\[|:/.test(w)), walls.join(' | '));
  await page.screenshot({ path: join(shots, 'desktop-set-walls.png') });
  for (const box of await set.locator('.set-walls input').all()) await box.uncheck();
  await set.locator('.set-walls input').first().check();
  assert.match(await set.locator('.set-walls summary').innerText(), new RegExp(`^Walls to include: 1 of ${walls.length}$`));
  file = await download(page, () => set.locator('[type=submit]').click());
  assert.equal(file.bytes.toString('latin1').match(/\/Type \/Page\b/g)!.length, 3, 'two floors and one wall');

  // --- a new sheet with three views -----------------------------------------------------------------------------
  await menu(page, '#menu-sheets');
  const s = page.locator('.sheet-layout');
  await s.locator('[data-key=new]').click();
  await s.locator('[name=sheet-title]').fill('Plans');
  await s.locator('[name=sheet-title]').press('Enter');
  await s.locator('[name=size]').selectOption('A2');
  const add = async (kind: string, which: string | null, scale: string) => {
    await s.locator('[name=add-kind]').selectOption(kind);
    if (which) await s.locator('[name=add-which]').selectOption({ label: which });
    await s.locator('[name=add-scale]').selectOption(scale);
    await s.locator('[data-key=add-view]').click();
  };
  await add('plan', 'Ground floor', '100');
  await add('section', 'Section A', '100');
  await add('elevation', null, '100');
  let saved = (await sheets(page))[0];
  assert.deepEqual([saved.title, saved.size, saved.views.map((v: any) => v.view)], ['Plans', 'A2', ['plan', 'section', 'elevation']]);
  assert.ok(saved.views.every((v: any) => Array.isArray(v.at)));
  assert.match(saved.views[2].title, /Kitchen/);
  assert.equal(await s.locator('.sl-problems').count(), 0, 'new views are put clear of each other');
  assert.equal(await s.locator('[data-view-handle]').count(), 3);
  assert.doesNotMatch(await s.locator('.sl-rows').innerText(), /ground|walls\[/, 'no internal ids');

  // a facade is a view too; taken off again it leaves the sheet as it was
  await add('facade', null, '200');
  assert.equal((await sheets(page))[0].views[3].side, 'north');
  assert.match(await s.locator('.sl-rows').innerText(), /4\. .*[Ff]acade/);
  assert.equal(await s.locator('.sl-problems').count(), 0);
  await page.screenshot({ path: join(shots, 'desktop-sheet-facade.png') });
  await s.locator('[data-key=remove-view]').click();
  assert.equal((await sheets(page))[0].views.length, 3);

  // relabel, and a preset for the plan
  await s.locator('[data-key=row-0]').click();
  await s.locator('[name=view-title]').fill('Downstairs');
  await s.locator('[name=view-title]').press('Enter');
  await s.locator('.sl-view-editor summary').click();
  await s.locator('.sl-view-editor [name=preset]').selectOption('furnished');
  await s.locator('.sl-view-editor [data-layer=areas]').check();
  saved = (await sheets(page))[0];
  assert.deepEqual([saved.views[0].title, saved.views[0].preset, saved.views[0].layers], ['Downstairs', 'furnished', '+areas']);
  assert.equal(await s.locator('.sl-view-editor details').evaluate((e: any) => e.open), true, 'stays open across edits');
  await page.screenshot({ path: join(shots, 'desktop-sheet.png') });

  // move by dragging and by arrow key, one undo step each
  const at = async () => (await sheets(page))[0].views[0].at as number[];
  const before = await at();
  const box = (await s.locator('[data-view-handle="0"]').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 2 + 40, { steps: 5 });
  await page.mouse.up();
  const dragged = await at();
  assert.ok(dragged[0]! > before[0]! && dragged[1]! > before[1]!, `moved ${before} -> ${dragged}`);
  await s.locator('[data-view-handle="0"]').focus();
  await page.keyboard.press('Shift+ArrowRight');
  assert.equal((await at())[0], dragged[0]! + 10);
  assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.key), 'handle-0');
  await page.keyboard.press('Control+z');
  assert.deepEqual(await at(), dragged);
  await s.locator('[data-key=undo]').click();
  assert.deepEqual(await at(), before);

  // too large for the paper at its scale: said plainly, never shrunk
  await s.locator('[name=size]').selectOption('A4');
  await s.locator('[name=orientation]').selectOption('portrait');
  await s.locator('[data-key=row-1]').click();
  await s.locator('[name=view-scale]').selectOption('50');
  assert.match(await s.locator('.sl-problems').innerText(), /View 2 \(Section A\) does not fit at 1:50: it needs \d+ × \d+ mm/);
  assert.equal((await sheets(page))[0].views[1].scale, 50);
  await page.screenshot({ path: join(shots, 'desktop-sheet-nofit.png') });
  for (let i = 0; i < 3; i++) await s.locator('[data-key=undo]').click();
  assert.equal(await s.locator('.sl-problems').count(), 0);

  // remove and bring back
  await s.locator('[data-key=row-2]').click();
  await s.locator('[data-key=remove-view]').click();
  assert.equal((await sheets(page))[0].views.length, 2);
  await s.locator('[data-key=undo]').click();
  assert.equal((await sheets(page))[0].views.length, 3);

  // export, and the exported sheet as an image
  file = await download(page, () => s.locator('[data-key=pdf]').click());
  assert.equal(file.name, 'Sheets-sheet-1.pdf');
  assert.equal(file.bytes.subarray(0, 5).toString(), '%PDF-');
  file = await download(page, () => s.locator('[data-key=svg]').click());
  const svg = file.bytes.toString();
  assert.match(svg, /width="594mm"/);
  assert.match(svg, /Downstairs/);
  assert.match(svg, />Check measurements on site</);
  // the line can be left out of a composed sheet too: the preview and the file both, and it is remembered
  const tick = s.getByRole('checkbox', { name: '“Check measurements on site” line' });
  await tick.focus();
  await page.keyboard.press('Space');
  assert.equal(await tick.isChecked(), false);
  assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.key), 'check');
  assert.ok(!(await s.locator('.sl-preview').evaluate((i: HTMLImageElement) => fetch(i.src).then((r) => r.text()))).includes('Check measurements on site'));
  assert.ok(!(await download(page, () => s.locator('[data-key=svg]').click())).bytes.toString().includes('Check measurements on site'));
  const picture = await (await browser.newContext({ viewport: { width: 1600, height: 1131 } })).newPage();
  await picture.setContent(`<body style="margin:0">${svg.replace(/width="[\d.]+mm" height="[\d.]+mm"/, 'width="1600" height="1131"')}</body>`);
  await picture.screenshot({ path: join(shots, 'exported-sheet.png') });

  // a second sheet, all sheets, delete and undo
  await s.locator('[data-key=new]').click();
  assert.equal((await sheets(page)).length, 2);
  file = await download(page, () => s.locator('[data-key=all]').click());
  assert.equal(file.bytes.toString('latin1').match(/\/Type \/Page\b/g)!.length, 2);
  await s.locator('[data-key=delete-sheet]').click();
  assert.equal((await sheets(page)).length, 1);
  await s.locator('[data-key=undo]').click();
  assert.equal((await sheets(page)).length, 2);
  assert.match(await text(page), /# keep me/);
  assert.equal(await tick.isChecked(), false);
  assert.equal(await page.evaluate(() => localStorage.getItem('home-studio:sheet-check')), '0');
  await tick.check();
  await s.locator('[data-key=close]').click();
  await page.waitForSelector('.sheet-layout', { state: 'detached' });
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'file-button');

  // --- phone, in Swedish: pick a preset and export; the sheets fit the width -------------------------------------
  const phone = await open({ width: 390, height: 800 }, 'sv', true);
  await menu(phone, '#export-drawing');
  const pd = phone.locator('.drawing-dialog');
  await pd.locator('[name=preset]').selectOption('furnished');
  assert.match(await pd.locator('.preset-summary').innerText(), /Möbler/);
  await phone.screenshot({ path: join(shots, 'phone-preset-sv.png') });
  await pd.locator('[type=submit]').scrollIntoViewIfNeeded();
  file = await download(phone, () => pd.locator('[type=submit]').click());
  assert.equal(file.bytes.subarray(0, 5).toString(), '%PDF-');
  await menu(phone, '#menu-sheets');
  const ps = phone.locator('.sheet-layout');
  await ps.locator('[data-key=new]').click();
  await ps.locator('[data-key=add-view]').click();
  assert.equal(await ps.locator('[data-view-handle]').count(), 1);
  await phone.screenshot({ path: join(shots, 'phone-sheet-sv.png') });
  await ps.locator('[data-key=pdf]').scrollIntoViewIfNeeded();
  file = await download(phone, () => ps.locator('[data-key=pdf]').click());
  assert.equal(file.bytes.subarray(0, 5).toString(), '%PDF-');
  await ps.locator('[data-key=add-view]').scrollIntoViewIfNeeded();
  await phone.screenshot({ path: join(shots, 'phone-sheet-settings-sv.png') });
  const wide = await phone.evaluate(() => Math.max(...[...document.querySelectorAll('.sheet-layout .sl-body, .sheet-layout')].map((e) => e.scrollWidth)));
  assert.ok(wide <= 390, `the dialog is ${wide}px wide`);

  assert.deepEqual(errors, []);
  console.log('sheets: ok, screenshots in ' + shots);
} finally {
  await browser.close();
  server.stop(true);
}
