// #688: designs of one building in the editor. Two cottages with two designs each: all four combinations on the plot,
// an edit kept in the design while the house is byte for byte as it was, the rest of the house locked, undo, Save and
// the draft in the browser holding the house only, a change of the file from outside, a new design that leaves a
// building out, a limit, compare, Choose as one step, and the shown designs back after a reload.
// bun test/browser/designs.ts (installed Chrome or CHROME_PATH). Screenshots: DESIGNS_SHOTS.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAlt } from '../../src/cli/alt.ts';
import { answerAsks } from './ask.ts';
import { exportFor } from './export.ts';
import { chromium, deadline, serveEditor, type Page } from './guard.ts';
import { closeSettings, openSection as openSettingsAt, unfold } from './sections.ts';

deadline(360000);
const shots = process.env.DESIGNS_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const temp = mkdtempSync(join(tmpdir(), 'hs-designs-')), example = join(temp, 'cottages'), house = join(example, 'house.yaml');
mkdirSync(example);
// a property line with setbacks, so the figures have something to say about the plot
writeFileSync(house, readFileSync(join(import.meta.dir, '../fixtures/buildings/two-cottages.yaml'), 'utf8')
  .replace('  plot: [-30, -20, 30, 24]\n', '  plot: [-30, -20, 30, 24]\n  parcel:\n    outline: [[-28, -18], [28, -18], [28, 22], [-28, 22]]\n    setbacks: {default: 4.5}\n'));
const bench = (floor: string, at: [number, number]) => ({ op: 'item.add', floor, type: 'box', id: 'bench', name: 'Bench', at, size: [1.2, 0.4, 0.45] });
await createAlt(house, 'one-big', { building: 'Cottage 1', box: [7, 5], height: 2.6 });
await createAlt(house, 'one-bench', { building: 'Cottage 1', ops: [bench('c1', [2, 2])] });
await createAlt(house, 'two-box', { building: 'Cottage 2', box: [6, 6] });
await createAlt(house, 'two-bench', { building: 'Cottage 2', ops: [bench('c2', [-12, 4])] });
const files = Object.fromEntries((readdirSync(example, { recursive: true }) as string[]).filter((f) => f.endsWith('.yaml')).map((f) => [f, readFileSync(join(example, f), 'utf8')]));

const server = serveEditor(() => new Map([['cottages', example]]), 0, true);
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const pickers = () => {
  const w = window as any, root = () => navigator.storage.getDirectory();
  w.showDirectoryPicker = async () => (await root()).getDirectoryHandle('cottages', { create: true });
  const p = (w.FileSystemHandle ?? {}).prototype;
  if (p) { p.queryPermission = async () => 'granted'; p.requestPermission = async () => 'granted'; }
};
const put = (page: Page, files: Record<string, string>) => page.evaluate(async (files) => {
  for (const [path, text] of Object.entries(files)) {
    const parts = path.split('/');
    let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('cottages', { create: true });
    for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create: true });
    const out = await (await dir.getFileHandle(parts.at(-1)!, { create: true })).createWritable();
    await out.write(text);
    await out.close();
  }
}, files);
const onDisk = (page: Page, path: string) => page.evaluate(async (path) => {
  const parts = path.split('/');
  let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('cottages');
  for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p);
  try { return await (await (await dir.getFileHandle(parts.at(-1)!)).getFile()).text(); } catch { return ''; }
}, path);
const drafts = (page: Page) => page.evaluate(() => new Promise<string[]>((resolve, reject) => {
  const open = indexedDB.open('home-studio');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const all = open.result.transaction('autosave').objectStore('autosave').getAll();
    all.onsuccess = () => { open.result.close(); resolve((all.result as { text: string }[]).map((d) => d.text)); };
  };
}));
const watch = (page: Page) => {
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/\/api\/(annotations\?|ha\/)/.test(m.location().url)) errors.push(`${m.text()} ${m.location().url}`); });
};
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }); };
const studio = <T,>(page: Page, fn: string): Promise<T> => page.evaluate(`(() => { const { ed, vp } = window.studio; ${fn} })()`) as Promise<T>;
const ready = (page: Page) => page.waitForFunction(() => { const e = (window as any).studio?.ed; return e?.ready && !e.building && !e.error; });
/** The house as it would be saved, and the house as it is drawn. */
const real = (page: Page) => studio<string>(page, 'return ed.fileDoc.toString()');
const drawnText = (page: Page) => studio<string>(page, 'return ed.doc.toString()');
const toast = (page: Page) => page.textContent('#toast');
/** The footprint widths of the two cottages as drawn, and the items of each. */
const plot = (page: Page) => studio<Record<string, { wide: number; items: string[] }>>(page, `
  return Object.fromEntries(['Cottage 1', 'Cottage 2'].map((b) => {
    const floors = ed.house.floors.filter((f) => f.building === b), rs = floors.flatMap((f) => f.walls.map((w) => w.rect));
    return [b, { wide: rs.length ? Math.round(Math.max(...rs.map((r) => r[2])) - Math.min(...rs.map((r) => r[0]))) : 0, items: floors.flatMap((f) => f.furniture.map((x) => x.uid)) }];
  }));`);
const section = (b: string) => `#properties details.designs[data-designs="${b}"]`;
const openSection = async (page: Page, b: string) => {
  await page.waitForSelector(section(b), { state: 'attached' });
  await unfold(page, section(b));      // in Alternatives and designs (#868)
  await page.waitForSelector(`${section(b)} .design-list`);
};
const show = async (page: Page, b: string, key: string) => {
  await openSection(page, b);
  await page.click(`${section(b)} li[data-design="${key}"] [data-act=show]`);
  await page.waitForFunction(([b, key]) => ((window as any).studio.ed.designs?.shown.get(b)?.file ?? 'present') === key, [b, key]);
  await ready(page);
  await page.waitForSelector(`${section(b)} li[data-design="${key}"].shown`);
};
const site = async (page: Page) => {
  await page.locator('#floors [data-site]').first().evaluate((e: HTMLElement) => e.click());
  await page.waitForFunction(() => (window as any).studio.vp.site);
  await studio(page, 'return 0');
};
const edit = (page: Page, path: (string | number)[], value: unknown) => page.evaluate(([path, value]) => (window as any).studio.ed.edit((d: any) => d.set(path, value)) as boolean, [path, value] as const);
const floorIndex = (page: Page, id: string) => page.evaluate((id) => (window as any).studio.ed.raw.floors.findIndex((f: any) => f.id === id) as number, id);
const present = async (page: Page) => { await page.click('#design-shown [data-act=present]'); await page.waitForSelector('#design-shown', { state: 'detached' }); await ready(page); };
/** Ctrl+S, and until the folder holds the house. */
const save = async (page: Page) => {
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+s' : 'Control+s');
  await page.waitForFunction(() => !(window as any).studio.ed.dirty);
};

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  await context.addInitScript(pickers);
  const page = await context.newPage();
  watch(page);
  const ask = await answerAsks(page);
  await page.goto(server.url.href);
  await put(page, files);
  await page.click('#file-button'); await page.click('#open-folder');
  await ready(page);
  await site(page);
  await openSection(page, 'Cottage 1');
  assert.equal(await page.locator(`${section('Cottage 1')} li[data-design]`).count(), 3, 'present and two designs');
  assert.match((await page.textContent(`${section('Cottage 1')} li[data-design=one-big] small`))!, /Floor area .*Footprint 35 m²/);

  // --- an unsaved edit of the house, then the four combinations
  assert.equal(await edit(page, ['floors', 0, 'furniture', 0, 'at'], [1.5, 2]), true);
  const mine = await real(page);
  const was = await plot(page);
  for (const [a, b] of [['one-big', 'two-box'], ['one-big', 'two-bench'], ['one-bench', 'two-box'], ['one-bench', 'two-bench']]) {
    await show(page, 'Cottage 1', a!);
    await show(page, 'Cottage 2', b!);
    const now = await plot(page);
    assert.equal(now['Cottage 1']!.wide, a === 'one-big' ? 7 : was['Cottage 1']!.wide);
    assert.equal(now['Cottage 2']!.wide, b === 'two-box' ? 6 : was['Cottage 2']!.wide);
    assert.equal(now['Cottage 1']!.items.length, a === 'one-bench' ? 1 : 0);
    assert.equal(now['Cottage 2']!.items.length, b === 'two-bench' ? 1 : 0);
    assert.equal(await real(page), mine, 'the house is not touched');
    await shot(page, `combo-${a}-${b}`);
  }
  assert.match((await page.textContent('#design-shown'))!, /Cottage 1: one-bench, Cottage 2: two-bench/);
  const view = async (name: 'plan' | 'floor') => { await page.evaluate((n) => (window as any).studio.setView(n), name); await ready(page); };
  await view('plan');
  await page.keyboard.press('f');
  await page.waitForTimeout(600);
  await shot(page, 'shown-1440-plan');
  await view('floor');
  await page.waitForTimeout(600);
  await shot(page, 'shown-1440-3d');
  await view('plan');

  // --- an edit goes into the design; the house is byte for byte as it was
  const oneFile = 'house.alts/one-bench.yaml', before = await onDisk(page, oneFile), c1 = await floorIndex(page, 'c1');
  assert.equal(await edit(page, ['floors', c1, 'walls', 0, 'thickness'], 0.25), true);
  await page.waitForFunction(() => (window as any).studio.ed.history.canUndo);
  const kept = async (path: string, has: RegExp, what: string) => {
    for (let i = 0; i < 100; i++) { if (has.test(await onDisk(page, path))) return; await page.waitForTimeout(100); }
    assert.fail(what);
  };
  await kept(oneFile, /thickness: 0\.25/, 'the design holds the edit');
  assert.equal(await real(page), mine);
  assert.equal(await onDisk(page, 'house.yaml'), files['house.yaml']);

  // --- the main house is locked, and said why
  for (const [path, value] of [[['floors', 0, 'walls', 0, 'thickness'], 0.4], [['house'], 'Other']] as const) {
    assert.equal(await edit(page, [...path], value), false);
    assert.match((await toast(page))!, /Only Cottage 1, Cottage 2 can be changed/);
  }
  assert.equal(await real(page), mine);
  await shot(page, 'locked-1440');

  // --- undo and redo stay within the design
  const drawn = await drawnText(page);
  await studio(page, 'ed.undo()');
  await page.waitForFunction(() => !(window as any).studio.ed.doc.toString().includes('thickness: 0.25'));
  for (let i = 0; (await onDisk(page, oneFile)).includes('thickness: 0.25'); i++) { assert.ok(i < 100, 'undo is kept in the design'); await page.waitForTimeout(100); }
  assert.equal(await studio(page, 'return ed.history.canUndo'), false, 'the house\'s own history is not reachable from here');
  await studio(page, 'ed.redo()');
  assert.equal(await drawnText(page), drawn);
  await kept(oneFile, /thickness: 0\.25/, 'redo is kept in the design');
  assert.notEqual(await onDisk(page, oneFile), before);

  // --- Save, and the draft in the browser, hold the house
  await save(page);
  assert.equal(await onDisk(page, 'house.yaml'), mine);
  assert.doesNotMatch(await onDisk(page, 'house.yaml'), /building designs shown|thickness: 0\.25|bench/);
  assert.match((await toast(page))!, /The designs shown are not in it/);
  await present(page);
  assert.equal(await drawnText(page), mine);
  assert.equal(await studio(page, 'return ed.history.canUndo'), true, 'the house has its own history back');
  await studio(page, 'ed.undo()');                              // unsaved again, then a draft is written while shown
  const unsaved = await real(page);
  await show(page, 'Cottage 1', 'one-big');
  await page.waitForTimeout(900);
  for (const d of await drafts(page)) assert.equal(d, unsaved, 'the draft kept in the browser is the house');

  // --- the File menu works on the house
  const download = await exportFor(page, 'others', async () => { await page.click('#file-button'); await page.click('#export-archive'); });
  assert.ok(download.suggestedFilename().endsWith('.hstudio'));
  assert.equal(await page.locator('#design-shown').count(), 0, 'exporting shows the present');
  assert.equal(await real(page), unsaved);
  await studio(page, 'ed.redo()');
  await save(page);

  // --- the file changes from outside while a design is shown: taken only once back at the present
  await show(page, 'Cottage 1', 'one-big');
  const outside = (await onDisk(page, 'house.yaml')).replace('name: Living room', 'name: Lounge');
  await put(page, { 'house.yaml': outside });
  await page.waitForTimeout(5000);
  assert.doesNotMatch(await real(page), /Lounge/);
  await present(page);
  await page.waitForFunction(() => (window as any).studio.ed.doc.toString().includes('Lounge'), null, { timeout: 15000 });
  assert.equal((await plot(page))['Cottage 1']!.wide, was['Cottage 1']!.wide, 'no design came into the house');

  // --- a new design that leaves a building out stays reachable; limits
  await openSettingsAt(page, 'plot:limits');
  await page.click('#house-settings [data-act=limit-add]');
  await page.fill('[data-limit-field=name]', 'Outbuildings');
  await page.fill('[data-limit-field=count]', '1');
  await page.fill('[data-limit-field=footprint]', '40');
  await page.fill('[data-limit-field=height]', '4');
  await page.fill('[data-limit-field=distance]', '4.5');
  await shot(page, 'limit-form-1440');
  await page.click('[data-act=limit-save]');
  await page.waitForSelector('#house-settings [data-limit=Outbuildings][data-status=not-met]');
  await closeSettings(page);
  await openSection(page, 'Cottage 2');
  await page.click(`${section('Cottage 2')} [data-act=new]`);
  await page.fill('[data-new=name]', 'None');
  await page.click('.design-dialog input[value=out]');
  await page.click('.design-dialog [data-act=create]');
  await page.waitForFunction(() => (window as any).studio.ed.designs?.shown.has('Cottage 2'));
  await ready(page);
  assert.equal((await plot(page))['Cottage 2']!.wide, 0);
  await openSection(page, 'Cottage 2');
  assert.match((await page.textContent(`${section('Cottage 2')} li.shown small`))!, /Left out: not built/);
  assert.match((await page.textContent(`${section('Cottage 2')} .design-figures`))!, /is left out, so it does not count|Cottage 2 is left out: not built/);
  await page.waitForSelector(`${section('Cottage 2')} [data-limit=Outbuildings]`);
  await openSettingsAt(page, 'plot:limits');
  assert.equal(await page.isDisabled('#house-settings [data-act=limit-add]'), true, 'limits are the house\'s: locked');
  await closeSettings(page);
  assert.equal(await edit(page, ['site', 'limits', 0, 'height_max'], 9), false);
  await shot(page, 'left-out-1440');
  await show(page, 'Cottage 2', 'present');

  // --- new from a template and as a box, rename, duplicate, delete
  await page.click(`${section('Cottage 2')} [data-act=new]`);
  await page.fill('[data-new=name]', 'Small one');
  await page.click('.design-dialog input[value=template]');
  // a small building (4.3 × 4.3 m outside) is offered the small cottage, at its least depth (#696)
  assert.equal(await page.inputValue('[data-new=template]'), 'small-cottage');
  assert.deepEqual([await page.inputValue('[data-new=width]'), await page.inputValue('[data-new=depth]')].map((v) => parseFloat(v.replace(',', '.'))), [4.3, 4.5]);
  assert.match((await page.textContent('.design-dialog'))!, /Width, outside[\s\S]*Depth, outside/);
  // the cottage is measured on its centre lines, and its fields say so
  await page.selectOption('[data-new=template]', 'cottage');
  assert.doesNotMatch((await page.textContent('.design-dialog'))!, /, outside/);
  await page.selectOption('[data-new=template]', 'small-cottage');
  await shot(page, 'new-design-1440');
  await page.click('.design-dialog [data-act=create]');
  await page.waitForSelector(`${section('Cottage 2')} li.shown[data-design="cottage-2-small-one"]`);
  ask.text = 'Small house';
  await openSection(page, 'Cottage 2');
  await page.click(`${section('Cottage 2')} li[data-design="cottage-2-small-one"] [data-act=rename]`);
  await page.waitForFunction(() => document.querySelector('#design-shown')?.textContent?.includes('Small house'));
  await openSection(page, 'Cottage 2');
  await page.click(`${section('Cottage 2')} li[data-design="cottage-2-small-one"] [data-act=duplicate]`);
  await page.waitForSelector(`${section('Cottage 2')} li[data-design="cottage-2-small-house-copy"]`);
  await page.click(`${section('Cottage 2')} li[data-design="cottage-2-small-house-copy"] [data-act=delete]`);
  await page.waitForSelector(`${section('Cottage 2')} li[data-design="cottage-2-small-house-copy"]`, { state: 'detached' });
  assert.match(ask.asked.join('\n'), /The same building is also in/);
  // an empty box with a roof: its height can be measured
  await page.click(`${section('Cottage 2')} [data-act=new]`);
  await page.fill('[data-new=name]', 'Roofed box');
  await page.click('.design-dialog input[value=box]');
  await page.fill('[data-new=width]', '5'); await page.fill('[data-new=depth]', '4.5'); await page.fill('[data-new=pitch]', '27');
  await shot(page, 'new-box-1440');
  await page.click('.design-dialog [data-act=create]');
  await page.waitForSelector(`${section('Cottage 2')} li.shown[data-design="cottage-2-roofed-box"]`);
  assert.match((await page.textContent(`${section('Cottage 2')} .design-figures`))!, /Footprint\s*22\.5 m²\s*Highest point\s*\d\.\d+ m/);
  await shot(page, 'roofed-box-1440');
  await show(page, 'Cottage 2', 'present');

  // --- compare two designs
  await openSection(page, 'Cottage 1');
  await page.click(`${section('Cottage 1')} li[data-design=one-big] [data-act=compare]`);
  await openSection(page, 'Cottage 1');
  await page.click(`${section('Cottage 1')} li[data-design=one-bench] [data-act=compare]`);
  await page.waitForSelector(`${section('Cottage 1')} .design-table`);
  assert.match((await page.textContent(`${section('Cottage 1')} .design-table`))!, /Footprint.*35 m²/);
  await shot(page, 'compare-1440');

  // --- shots at the narrower widths and in Swedish
  await show(page, 'Cottage 1', 'one-big');
  for (const [w, h] of [[1440, 900], [1180, 800], [820, 1000]] as const) {
    await page.setViewportSize({ width: w, height: h });
    await ready(page);
    await shot(page, `shown-en-${w}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  // --- choose: one step, the building as it was is kept, undo takes it back
  await present(page);
  const chosenFrom = await real(page);
  await openSection(page, 'Cottage 1');
  await page.click(`${section('Cottage 1')} li[data-design=one-big] [data-act=choose]`);
  await page.waitForSelector('.alt-dialog[open]');
  assert.match((await page.textContent('.alt-dialog'))!, /This changes in Cottage 1[\s\S]*kept as a design/);
  await shot(page, 'choose-1440');
  await page.click('.alt-dialog [data-act=choose-ok]');
  await page.waitForSelector('.alt-dialog', { state: 'detached' });
  await ready(page);
  assert.equal((await plot(page))['Cottage 1']!.wide, 7);
  assert.equal((await plot(page))['Cottage 2']!.wide, was['Cottage 2']!.wide);
  await openSection(page, 'Cottage 1');
  await page.waitForSelector(`${section('Cottage 1')} li[data-design^="cottage-1-before-"]`);
  await studio(page, 'ed.undo()');
  await ready(page);
  assert.equal(await real(page), chosenFrom, 'one undo step');
  await context.close();

  // --- an example of the dev server: designs are written there, and what was shown is shown again after a reload
  const other = await browser.newContext({ viewport: { width: 1180, height: 800 } });
  await other.addInitScript(() => localStorage.setItem('home-studio:language', 'sv'));
  const second = await other.newPage();
  watch(second);
  await second.goto(server.url.href + '?example=cottages&view=plan');
  await ready(second);
  await site(second);
  const houseBefore = readFileSync(house, 'utf8');
  await show(second, 'Cottage 1', 'one-bench');
  await show(second, 'Cottage 2', 'two-box');
  assert.equal(await edit(second, ['floors', await floorIndex(second, 'c1'), 'walls', 0, 'thickness'], 0.22), true);
  for (let i = 0; !readFileSync(join(example, 'house.alts/one-bench.yaml'), 'utf8').includes('thickness: 0.22'); i++) { assert.ok(i < 100, 'the server wrote the design'); await second.waitForTimeout(100); }
  await second.reload();
  await ready(second);
  await second.waitForFunction(() => (window as any).studio.ed.designs?.shown.size === 2);
  await ready(second);
  assert.match((await second.textContent('#design-shown'))!, /Förslag som visas: Cottage 1: one-bench, Cottage 2: two-box/);
  assert.match(await drawnText(second), /thickness: 0\.22/);
  assert.equal(readFileSync(house, 'utf8'), houseBefore);
  await site(second);
  await openSection(second, 'Cottage 1');
  await shot(second, 'reload-sv-1180');
  for (const [w, h] of [[1440, 900], [820, 1000]] as const) {
    await second.setViewportSize({ width: w, height: h });
    await ready(second);
    await shot(second, `shown-sv-${w}`);
    await openSection(second, 'Cottage 1');
    await second.locator(`${section('Cottage 1')} .design-list`).evaluate((e) => e.scrollIntoView({ block: 'start' }));
    await shot(second, `panel-sv-${w}`);
  }
  await present(second);
  await second.reload();
  await ready(second);
  assert.equal(await studio(second, 'return !!ed.designs'), false, 'back to present is remembered too');
  await other.close();
  assert.deepEqual(errors, []);
  console.log('designs: ok');
} finally {
  await browser.close();
  server.stop(true);
  rmSync(temp, { recursive: true, force: true });
}
