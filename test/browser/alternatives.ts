// #388: design alternatives in the editor. Make one of the house with its unsaved edits, look at one in the plan and in
// 3D, compare it and go to what differs, choose it (a clash, a confirmed measurement, undo, save), delete one. Above
// all: while one is shown, Ctrl+S, the draft kept in the browser, the exports and a reload hold the house and never the
// alternative. An opened folder (real handles from the browser's private file system) and an example of the dev server.
// #842: a new one goes straight into editing; edits, undo and Save go into its file and never the house's; Done asks;
// choosing an edited one brings the edit into the house; duplicate, rename; greyed where they cannot be written.
// #855: one list of the three kinds with the same buttons, the rest under More; a look only (three colours, another sofa)
// follows a wall moved in the house, names what it could not put on, refuses the rest, and is one undo step when chosen.
// Only temporary houses. bun test/browser/alternatives.ts (installed Chrome or CHROME_PATH). Screenshots: KEEP_PNG.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { createAlt, saveAlt } from '../../src/cli/alt.ts';
import { parseAlt, type Alternative } from '../../src/core/alternatives.ts';
import { revisionOf } from '../../src/core/sha256.ts';
import { unpackArchive } from '../../src/io/archive.ts';
import { answerAsks } from './ask.ts';
import { exportFor } from './export.ts';
import { chromium, deadline, serveEditor, type Page } from './guard.ts';

deadline(300000);
const HOUSE = `# a comment that must survive
house: Cabin
site: {ground: grass, plot: [-6, -6, 14, 12]}
floors:
  - id: main
    name: Ground floor
    z: 0
    walls:
      - {id: w-s, from: [0, 0], to: [6, 0], openings: [{id: d1, type: door, offset: 1, width: 0.9}]}
      - {id: w-e, from: [6, 0], to: [6, 4]}
      - {id: w-n, from: [6, 4], to: [0, 4]}
      - {id: w-w, from: [0, 4], to: [0, 0], confirmed: [length]}
      - {id: w-m, from: [4, 0], to: [4, 4], thickness: 0.12}
    rooms:
      - {key: studio, name: Studio, rects: [[0, 0, 4, 4]], floor: wood_floor}
      - {key: bath, name: Bath, rects: [[4, 0, 6, 4]], floor: wood_floor}
    furniture:
      - {id: table, type: box, name: Table, at: [2, 2], size: [1, 0.6, 0.8]}
      - {id: chest, type: box, name: Chest, at: [3.2, 3.4], size: [0.8, 0.5, 0.6]}
    hidden:
      - {id: wire-1, kind: wire, in_wall: {wall: w-m, points: [[1, 2.2], [1, 1.1], [2, 1.1]]}}
`;
const ops = [{ op: 'wall.move', wall: 'w-m', by: [-1, 0] }, { op: 'room.reshape', room: 'studio', rects: [[0, 0, 3, 4]] },
  { op: 'room.reshape', room: 'bath', rects: [[3, 0, 6, 4]] }, { op: 'item.delete', id: 'chest' }];
const shots = process.env.KEEP_PNG;
if (shots) mkdirSync(shots, { recursive: true });
const temp = mkdtempSync(join(tmpdir(), 'hs-alts-')), example = join(temp, 'cabin'), house = join(example, 'house.yaml');
mkdirSync(example);
writeFileSync(house, HOUSE);
await createAlt(house, 'big-bath', { ops });
const bath = parseAlt(readFileSync(join(example, 'house.alts/big-bath.yaml'), 'utf8'));
await saveAlt(house, { ...bath, costs: { floor_m2: 1000, currency: 'SEK' } } as Alternative);
// a floor more, under the others: a floor's place in the list is not the same in both houses
const upper = `  - id: cellar\n    name: Cellar\n    z: -2.7\n    height: 2.4\n    walls:\n      - {id: u1, from: [0, 0], to: [6, 0]}\n      - {id: u2, from: [6, 0], to: [6, 4]}\n      - {id: u3, from: [6, 4], to: [0, 4]}\n      - {id: u4, from: [0, 4], to: [0, 0]}\n    rooms:\n      - {key: loft, name: Loft, rects: [[0, 0, 6, 4]]}\n`;
const current = readFileSync(house, 'utf8');
await saveAlt(house, { name: 'two-floors', created: '2026-01-01T10:00:00Z', base: { revision: revisionOf(current), text: current }, text: current.replace('floors:\n', `floors:\n${upper}`) });
await saveAlt(house, { name: 'longer', created: '2026-01-01T09:00:00Z', base: { revision: revisionOf(current), text: current }, text: current.replace('from: [0, 4], to: [0, 0]', 'from: [0, 4.5], to: [0, 0]') });
writeFileSync(join(example, 'house.alts/broken.yaml'), 'name: [');
const files = Object.fromEntries((readdirSync(example, { recursive: true }) as string[]).filter((f) => f.endsWith('.yaml')).map((f) => [f, readFileSync(join(example, f), 'utf8')]));

// a house with two detached buildings, one with a design (#855)
const cottages = join(temp, 'cottages'), cottage = join(cottages, 'house.yaml');
mkdirSync(cottages);
writeFileSync(cottage, readFileSync(join(import.meta.dir, '../fixtures/buildings/two-cottages.yaml'), 'utf8'));
await createAlt(cottage, 'one-bench', { building: 'Cottage 1', ops: [{ op: 'item.add', floor: 'c1', type: 'box', id: 'bench', name: 'Bench', at: [2, 2], size: [1.2, 0.4, 0.45] }] });
const cottageText = readFileSync(cottage, 'utf8');

const server = serveEditor(() => new Map([['cabin', example], ['cottages', cottages]]), 0, true), published = serveEditor(() => new Map([['cabin', example]]), 0, false);
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const pickers = () => {
  const w = window as any, root = () => navigator.storage.getDirectory();
  w.showDirectoryPicker = async () => (await root()).getDirectoryHandle('cabin', { create: true });
  w.showOpenFilePicker = async () => [await (await (await root()).getDirectoryHandle('cabin')).getFileHandle('house.yaml')];
  const p = (w.FileSystemHandle ?? {}).prototype;
  if (p) { p.queryPermission = async () => 'granted'; p.requestPermission = async () => 'granted'; }
};
const put = (page: Page, files: Record<string, string>) => page.evaluate(async (files) => {
  for (const [path, text] of Object.entries(files)) {
    const parts = path.split('/');
    let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('cabin', { create: true });
    for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create: true });
    const out = await (await dir.getFileHandle(parts.at(-1)!, { create: true })).createWritable();
    await out.write(text);
    await out.close();
  }
}, files);
const onDisk = (page: Page) => page.evaluate(async () => {
  const out: Record<string, string> = {};
  const walk = async (dir: any, prefix: string) => { for await (const [n, h] of dir.entries()) { if (h.kind === 'file') out[prefix + n] = await (await h.getFile()).text(); else await walk(h, `${prefix}${n}/`); } };
  // a file still being written (a kept version) may be gone between its listing and its reading: read once more
  for (let i = 0; ; i++) {
    try { await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle('cabin'), ''); return out; }
    catch (e) { if (i > 20 || !['NotReadableError', 'NotFoundError'].includes((e as Error).name)) throw e; }
    for (const k of Object.keys(out)) delete out[k];
    await new Promise((r) => setTimeout(r, 100));
  }
});
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }); };
const ready = (page: Page) => page.waitForFunction(() => (window as any).studio?.ed.ready && !(window as any).studio.ed.error);
const text = (page: Page) => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const menu = async (page: Page, item: string) => { await page.click('#file-button'); await page.click(item); };
/** House tab ▸ Alternatives and designs (#757), opened when it is folded. */
const section = async (page: Page) => {
  await page.click('#panel-tabs [data-tab=house]');
  if (!await page.locator('#properties .alts[open]').count()) await page.click('#alts-heading');
};
const open = async (page: Page) => { await section(page); await page.waitForSelector('#properties .alt-list'); };
/** A button of an alternative; the ones under More after opening it. */
const act = async (page: Page, alt: string, act: string) => {
  const b = `[data-alt="${alt}"] [data-act="${act}"]`;
  if (await page.locator(`[data-alt="${alt}"] .alt-more:not([open]) [data-act="${act}"]`).count()) await page.click(`[data-alt="${alt}"] .alt-more > summary`);
  await page.click(b);
};
const show = async (page: Page, alt: string) => {
  await act(page, alt, 'show');
  await page.waitForSelector('#alternative-shown');
  await page.waitForFunction(() => { const e = (window as any).studio.ed; return e.lookDrawn.length === 0 && !e.building; });
};
const back = async (page: Page) => { await page.click('#alternative-shown [data-act=back]'); await page.waitForSelector('#alternative-shown', { state: 'detached' }); await ready(page); };
const toast = (page: Page) => page.textContent('#toast');
/** What the plan and the 3D model are drawn from, and the middle wall's place in the model. */
const drawn = (page: Page) => page.evaluate(() => {
  const { ed, vp } = (window as any).studio, f = ed.drawnHouse.floors.find((x: any) => x.id === 'main');
  return { bath: f.rooms.find((r: any) => r.key === 'bath').rects[0], chest: f.furniture.some((x: any) => x.uid === 'chest'),
    model: vp.objectsWhere((x: any) => x.uid === 'chest').length > 0, floors: vp.floors.map((x: any) => x.id) };
});
const watch = (page: Page) => { page.on('pageerror', (e) => errors.push(String(e))); page.on('console', (m) => { 
  // a temporary house has no notes of its own, and there is no Home Assistant
  if (m.type() === 'error' && !/\/api\/(annotations\?|ha\/)/.test(m.location().url)) errors.push(`${m.text()} ${m.location().url}`); }); };

try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, acceptDownloads: true });
  await context.addInitScript(pickers);
  const page = await context.newPage();
  watch(page);
  const ask = await answerAsks(page);
  await page.goto(server.url.href);
  await put(page, files);
  await menu(page, '#open-folder');
  await ready(page);

  // --- an unsaved edit, and an alternative made of the house as it is
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'furniture', 0, 'at'], [1, 2])));
  const draft = await text(page);
  assert.match(draft, /# a comment that must survive/);
  await open(page);
  assert.match((await page.textContent('#properties .alts [role=alert]'))!, /broken\.yaml/, 'a file that cannot be read is named');
  ask.text = 'Större kök';
  await page.click('[data-act=create]');
  await page.waitForSelector('[data-alt=storre-kok]');
  ask.text = null;
  let disk = await onDisk(page);
  assert.equal(parseAlt(disk['house.alts/storre-kok.yaml']!).base.text, draft, 'the copy holds the unsaved edit');
  assert.equal(disk['house.yaml'], current, 'making one leaves the house file alone');
  assert.equal(await text(page), draft);
  assert.deepEqual(await page.$$eval('.alt-list > li', (l) => l.map((x) => (x as HTMLElement).dataset.alt)), ['storre-kok', 'big-bath', 'two-floors', 'longer'], 'newest first');
  await shot(page, '1-list');

  // --- looking at one: drawn in 3D and in the plan, the house untouched and read only
  const undoable = await page.evaluate(() => (window as any).studio.ed.history.steps.done.length);
  // the wires in the walls are the house's own: not drawn over the alternative (#268)
  const wires = () => page.evaluate(() => document.querySelectorAll('#plan-walls *').length);
  const inWalls = (on: boolean) => page.evaluate((on) => { const b = document.querySelector<HTMLInputElement>('#walls-hidden-setting')!; b.checked = on; b.dispatchEvent(new Event('change')); }, on);
  await inWalls(true);
  await page.waitForFunction(() => document.querySelectorAll('#plan-walls *').length > 0);
  await show(page, 'big-bath');
  assert.deepEqual(await drawn(page), { bath: [3, 0, 6, 4], chest: false, model: false, floors: ['main'] });
  await page.waitForFunction(() => document.querySelectorAll('#plan-walls *').length === 0);
  await inWalls(false);
  assert.equal(await wires(), 0);
  assert.match((await page.textContent('#alternative-shown'))!, /You are looking at “big-bath”/);
  await shot(page, '2-shown-3d');
  await page.click('#views [data-view=plan]');
  await page.waitForFunction(() => [...document.querySelectorAll('.room-tag, .label')].some((x) => /Bath\s*11\.17/.test(x.textContent ?? '')));      // its own area, inside the walls: 2.88 x 3.88
  await shot(page, '3-shown-plan');
  const refused = await page.evaluate(() => { const { ed } = (window as any).studio; const r = [ed.edit((d: any) => d.set(['house'], 'X')), ed.undo(), ed.redo()]; return [r[0], ed.doc.toString()]; });
  assert.deepEqual(refused, [false, draft]);
  assert.match((await toast(page))!, /Go back to the house to change it/);
  assert.ok(await page.isDisabled('#undo'));
  assert.ok(await page.isDisabled('#tools [data-tool=walls]'));
  await page.mouse.click(500, 450);
  for (const key of ['Delete', 'w', 'Control+z', 'Control+v', 'r']) await page.keyboard.press(key);
  assert.equal(await page.evaluate(() => (window as any).studio.tools && (window as any).studio.ed.selection), null);
  assert.equal(await text(page), draft, 'clicks and keys change nothing');
  assert.equal(await page.evaluate(() => (window as any).studio.ed.history.steps.done.length), undoable, 'no undo step');
  // --- Render (#820): the alternative as shown, read only; switching and Back to the house keep Render on
  const rendered = (key: string) => page.waitForFunction((key) => { const r = (window as any).studio.render;
    return r.active && r.shown && r.shownText === key && !r.building && document.querySelector<HTMLElement>('.render-msg')?.hidden; }, key);
  const inRender = () => page.evaluate(() => { const { render, ed } = (window as any).studio, p = render.shownPair;
    return { active: render.active, floors: Object.keys(p.twin.floors).sort(), chest: new TextDecoder().decode(p.glb).includes('chest'),
      alt: document.querySelector('.render-alt:not([hidden]) p')?.textContent ?? '', info: document.querySelector('.render-info')!.getAttribute('title'),
      text: ed.doc.toString(), shown: render.shown, id: render.draftId(), banner: !!document.querySelector('#alternative-shown') }; });
  const key = () => page.evaluate(() => { const { ed } = (window as any).studio; return ed.alternative ? null : ed.doc.toString(); });
  const altKey = () => page.waitForFunction(() => { const r = (window as any).studio.render, ed = (window as any).studio.ed;
    return ed.alternative && r.shownText?.startsWith('alternative ') && r.shownText.endsWith(ed.alternative) && !r.building && document.querySelector<HTMLElement>('.render-msg')?.hidden; });
  await page.click('#render-button');
  await page.waitForSelector('#render-stage');
  await altKey();
  let r = await inRender();
  assert.deepEqual([r.active, r.floors, r.chest, r.banner, r.text], [true, ['main'], false, true, draft], 'Render builds the alternative: no chest in it');
  assert.equal(r.shown, r.id);
  assert.match(r.alt, /Alternative “big-bath”/);
  assert.match(r.info!, /Alternative “big-bath”, build/);
  assert.equal(await page.evaluate(() => document.querySelector('#panel')!.hasAttribute('inert')), true, 'nothing to edit in Render');
  await page.waitForTimeout(300);
  await shot(page, '2b-render-alternative');
  // another alternative, chosen in Render: built again, Render stays
  await page.selectOption('.render-alt select', 'two-floors');
  await page.waitForFunction(() => (window as any).studio.ed.alternative === 'two-floors');
  await altKey();
  r = await inRender();
  assert.deepEqual([r.active, r.floors, r.chest, r.text], [true, ['cellar', 'main'], true, draft]);
  assert.match(r.alt, /two-floors/);
  assert.ok(await page.$('.render-floors [data-floor=cellar]'), 'its floors in Render');
  // the house itself: its own build, not an alternative's
  await page.selectOption('.render-alt select', { index: 0 });
  await page.waitForSelector('#alternative-shown', { state: 'detached' });
  await rendered((await key())!);
  r = await inRender();
  assert.deepEqual([r.active, r.floors, r.chest, r.alt, r.text], [true, ['main'], true, '', draft]);
  assert.match(r.info!, /^Draft build/);
  const houseBuild = r.shown;
  // and the banner's Back to the house, while Render is on
  await page.selectOption('.render-alt select', 'big-bath');
  await altKey();
  assert.equal((await inRender()).chest, false);
  await page.click('#alternative-shown [data-act=back]');
  await rendered((await key())!);
  r = await inRender();
  assert.deepEqual([r.active, r.chest, r.shown], [true, true, houseBuild], 'the house as it was built before');
  await page.selectOption('.render-alt select', 'big-bath');
  await altKey();
  await page.click('#render-stage .render-back');
  await page.waitForSelector('#render-stage', { state: 'detached' });
  assert.equal(await page.evaluate(() => (window as any).studio.ed.alternative), 'big-bath', 'the alternative stays on show');
  assert.equal(await text(page), draft);
  await page.waitForFunction(() => { const e = (window as any).studio.ed; return e.lookDrawn.length === 0 && !e.building; });

  // the draft kept in the browser
  const drafts = () => page.evaluate(async () => { await (window as any).studio.ed.drafts.flush(); return new Promise<string[]>((ok, no) => { const r = indexedDB.open('home-studio'); r.onerror = () => no(r.error); r.onsuccess = () => { const q = r.result.transaction('autosave').objectStore('autosave').getAll(); q.onsuccess = () => { r.result.close(); ok(q.result.map((x: any) => x.text)); }; }; }); });
  assert.deepEqual(await drafts(), [draft]);
  // the exports
  const download = await exportFor(page, 'me', () => menu(page, '#export-archive'));
  const zip = await unpackArchive(new Uint8Array(readFileSync((await download.path())!)));
  assert.equal(new TextDecoder().decode(zip.files.get('house.yaml')!), draft, 'an exported project holds the house');
  // the page left while it is shown: the house comes back with its unsaved edit, the alternative is not on show
  await page.goto(page.url().split('?')[0]!);
  await ask.until(1);
  await menu(page, '#open-folder');
  await ready(page);
  await page.click('#draft-offer .primary');
  await page.waitForFunction((d) => (window as any).studio.ed.doc?.toString() === d, draft);
  await ready(page);
  assert.equal(await page.$('#alternative-shown'), null);
  // Ctrl+S saves the house, and says so
  await open(page);
  await show(page, 'big-bath');
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => !(window as any).studio.ed.dirty);
  assert.match((await toast(page))!, /Saved your house to house\.yaml.*only shown/);
  disk = await onDisk(page);
  assert.equal(disk['house.yaml'], draft, 'the file holds the house, not the alternative');
  assert.equal(disk['house.alts/big-bath.yaml'], files['house.alts/big-bath.yaml']);
  // the file changed by something else meanwhile waits until the house is back
  await put(page, { 'house.yaml': draft.replace('house: Cabin', 'house: Hut') });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForTimeout(700);
  assert.equal(await text(page), draft);
  await put(page, { 'house.yaml': draft });
  await back(page);
  assert.deepEqual(await drawn(page), { bath: [4, 0, 6, 4], chest: true, model: true, floors: ['main'] });
  assert.equal(await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['house'], 'Cabin 2'))), true, 'editing goes on');
  await page.click('#undo');
  assert.equal(await text(page), draft);

  // --- one with another list of floors
  await open(page);
  await show(page, 'two-floors');
  assert.deepEqual((await drawn(page)).floors, ['cellar', 'main']);
  assert.equal(await page.evaluate(() => { const { vp } = (window as any).studio; return vp.floors[vp.floor].id; }), 'main', 'still on the same floor');
  await page.click('#floors [data-key="floor cellar"]');
  await shot(page, '4-other-floors');
  // a drawing printed meanwhile is of the house, which has no cellar
  await menu(page, '#export-drawing');
  await page.waitForSelector('.drawing-dialog');
  assert.deepEqual(await page.$$eval('.drawing-dialog [name=plan] option', (l) => l.map((o) => (o as HTMLOptionElement).value)), ['main', 'site', 'facade:north', 'facade:east', 'facade:south', 'facade:west']);
  assert.equal(await page.inputValue('.drawing-dialog [name=plan]'), 'main');
  await page.selectOption('.drawing-dialog [name=format]', { label: 'SVG' });
  const drawing = page.waitForEvent('download');
  await page.click('.drawing-dialog [type=submit]');
  const svg = readFileSync((await (await drawing).path())!, 'utf8');
  assert.ok(/Studio/.test(svg) && !/Hall|Cellar|Loft/.test(svg));
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  await page.click('#floors [data-key="site"]');
  await back(page);
  assert.deepEqual((await drawn(page)).floors, ['main']);
  await page.click('#floors [data-key="floor main"]');

  // --- compared with the house
  await open(page);
  await act(page, 'big-bath', 'compare');
  const said = (await page.innerText('.alt-compare')).replace(/\s+/g, ' ');
  // inside the 0.12 m walls (#712), 3.88 m deep: Studio 3.88 then 2.88 wide (15.05, 11.17 m²), Bath 1.88 then 2.88 (7.29,
  // 11.17); the floor is 22.35 m² both times, 22 348 SEK at 1000 a m²
  for (const part of ['Floor area 22.3 m² 22.3 m²', 'Bath 7.3 m² 11.2 m² +3.9 m²', 'Studio 15.1 m² 11.2 m² −3.9 m²', 'own rates 22,348 SEK 22,348 SEK', 'Removed Chest']) assert.ok(said.includes(part), `${part} in ${said}`);
  await shot(page, '5-compared');
  await page.click('.alt-things button:has-text("Removed Chest")');
  await page.waitForSelector('#alternative-shown');
  await page.waitForFunction(() => (window as any).studio.historyFlash.shown.ghosts.length === 1);
  await page.click('.alt-things button:has-text("Bath")');
  await page.waitForFunction(() => (window as any).studio.historyFlash.shown.changed[0] === 'main.rooms[1]');
  await shot(page, '6-difference');
  assert.equal(await text(page), draft);

  // --- chosen: said what changes, one undo step, what the house was is kept, marked once it is saved
  await page.evaluate(() => (window as any).studio.ed.leaveAlternative());
  await ready(page);
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['house'], 'My cabin')));     // unsaved when it is chosen
  const mine = await text(page);
  await act(page, 'big-bath', 'show');
  await page.waitForSelector('#alternative-shown');
  // #830: chosen from where it is looked at, too
  assert.ok(await page.isEnabled('#alternative-shown [data-act=choose-shown]'));
  await page.click('#alternative-shown [data-act=choose-shown]');
  await page.waitForSelector('.alt-dialog');
  await page.click('.alt-dialog [data-act=cancel]');
  await act(page, 'big-bath', 'choose');
  await page.waitForSelector('.alt-dialog');
  assert.match((await page.textContent('.alt-dialog'))!, /Removed: 1 piece of furniture \(Chest\).*unsaved changes included/s);
  await shot(page, '7-choose');
  await page.click('.alt-dialog [data-act=cancel]');
  assert.equal(await text(page), mine);
  await act(page, 'big-bath', 'choose');
  await page.click('.alt-dialog [data-act=choose-ok]');
  await page.waitForSelector('#alternative-shown', { state: 'detached' });
  await ready(page);
  let now = await text(page);
  assert.deepEqual([parse(now).house, parse(now).floors[0].rooms[1].rects, parse(now).floors[0].furniture.length], ['My cabin', [[3, 0, 6, 4]], 1], 'the edit made since is still there');
  assert.match(now, /# a comment that must survive/);
  disk = await onDisk(page);
  assert.equal(disk['house.yaml'], draft, 'the file waits for Save');
  const kept = Object.keys(disk).find((f) => f.startsWith('house.alts/original-'))!;
  assert.equal(parseAlt(disk[kept]!).text, mine, 'the unsaved house is kept');
  await page.click('#undo');
  assert.equal(await text(page), mine, 'one step back');
  await page.click('#redo');
  assert.equal(await text(page), now);
  assert.equal(parseAlt((await onDisk(page))['house.alts/big-bath.yaml']!).adopted, undefined);
  await page.click('#save');
  await page.waitForFunction(() => !(window as any).studio.ed.dirty);
  // (a file that is read while the editor replaces it is not found for that moment: look again, #1047)
  await page.waitForFunction(async () => { try { return await (await (await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle('cabin')).getDirectoryHandle('house.alts')).getFileHandle('big-bath.yaml')).getFile()).text().then((x) => x.includes('adopted:')); } catch (e) { if ((e as Error).name === 'NotFoundError') return false; throw e; } });
  assert.equal(parseAlt((await onDisk(page))['house.alts/big-bath.yaml']!).adopted!.revision, revisionOf(now));
  await act(page, 'big-bath', 'choose');
  assert.match((await toast(page))!, /Nothing differs/);

  // --- a clash is named, and nothing can be chosen; a confirmed measurement needs a yes of its own
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'walls', 3, 'thickness'], 0.2)));
  now = await text(page);
  await act(page, 'longer', 'choose');
  await page.waitForSelector('.alt-dialog .alt-conflict');
  assert.match((await page.textContent('.alt-conflict'))!, /1 wall/);
  assert.ok(await page.isHidden('.alt-dialog [data-act=choose-ok]'));
  await shot(page, '8-clash');
  await page.click('.alt-dialog [data-act=cancel]');
  await act(page, 'longer', 'show');
  await page.waitForSelector('#alternative-shown:has-text("Shown as it was made")');
  await back(page);
  await page.click('#undo');
  await act(page, 'longer', 'choose');
  await page.waitForSelector('.alt-measured');
  assert.match((await page.textContent('.alt-measured'))!, /w-w · Length: 4\.\d+ m → 4\.\d+ m/i);
  assert.ok(await page.isDisabled('.alt-dialog [data-act=choose-ok]'));
  await shot(page, '9-confirmed');
  await page.click('.alt-measured input');
  await page.click('.alt-dialog [data-act=choose-ok]');
  await page.waitForSelector('.alt-dialog', { state: 'detached' });
  assert.equal(parse(await text(page)).floors[0].walls[3].confirmed, undefined);
  await page.click('#undo');

  // --- #842: a new alternative, edited in place; Save writes its file and never the house's
  const saved = await text(page), ed = (f: string) => page.evaluate(f);
  assert.equal((await onDisk(page))['house.yaml'], saved);
  const houseSteps = await ed('studio.ed.history.steps.done.length');
  const moveTable = (to: number[]) => page.evaluate((to) => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'furniture', 0, 'at'], to)), to);
  const table = (t: string) => parse(t.replace(/^#.*\n/, '')).floors[0].furniture[0].at;
  ask.text = 'Dark style';
  await page.click('[data-act=new]');
  await page.waitForSelector('#alternative-editing');
  ask.text = null;
  assert.equal(await ed('studio.ed.editingAlternative'), 'Dark style');
  assert.match((await page.textContent('#alternative-editing'))!, /Editing “Dark style”/);
  assert.ok(await page.isEnabled('#tools [data-tool=walls]'), 'the tools work on it');
  assert.equal(await ed('studio.ed.history.steps.done.length'), 0, 'an undo history of its own');
  assert.equal(await moveTable([1.5, 1.5]), true);
  assert.equal(await ed('studio.ed.altDirty'), true);
  await page.click('#undo');
  assert.equal(await ed('studio.ed.altDirty'), false, 'undo works on it');
  await page.click('#redo');
  assert.deepEqual(table(await text(page)), [1.5, 1.5]);
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => !(window as any).studio.ed.altDirty);
  disk = await onDisk(page);
  let dark = parseAlt(disk['house.alts/dark-style.yaml']!);
  assert.deepEqual([dark.title, dark.copy, dark.base.text, table(dark.text!)], ['Dark style', undefined, saved, [1.5, 1.5]], 'kept against the house it was made from');
  assert.equal(disk['house.yaml'], saved, 'the house file is not written');
  // Save as and what uses the house wait while it has changes not saved
  assert.equal(await moveTable([2, 1]), true);
  await page.keyboard.press('Control+Shift+s');
  assert.match((await toast(page))!, /Go back to the house/);
  await menu(page, '#export-drawing');
  assert.match((await toast(page))!, /This uses the house/);
  assert.equal(await page.$('.drawing-dialog[open]'), null);
  await page.keyboard.press('Escape');
  // Done asks, and saves (the first answer)
  const asked = ask.asked.length;
  await page.click('#alternative-editing [data-act=done]');
  await page.waitForSelector('#alternative-editing', { state: 'detached' });
  assert.match(ask.asked[asked]!, /“Dark style” has changes that are not saved/);
  await ready(page);
  assert.equal(await text(page), saved, 'back to the house as it was');
  assert.equal(await ed('studio.ed.history.steps.done.length'), houseSteps, 'with its own undo');
  dark = parseAlt((await onDisk(page))['house.alts/dark-style.yaml']!);
  assert.deepEqual(table(dark.text!), [2, 1]);
  assert.equal((await onDisk(page))['house.yaml'], saved);
  // chosen, the edit comes into the house, and what was changed in the house since stays
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['house'], 'Styled cabin')));
  await act(page, 'dark-style', 'choose');
  await page.click('.alt-dialog [data-act=choose-ok]');
  await page.waitForSelector('.alt-dialog', { state: 'detached' });
  now = await text(page);
  assert.deepEqual([parse(now).house, table(now)], ['Styled cabin', [2, 1]]);
  await page.click('#undo');
  await page.click('#undo');
  assert.equal(await text(page), saved);
  // duplicated and renamed
  ask.text = 'Dark style 2';
  await act(page, 'dark-style', 'duplicate');
  await page.waitForSelector('[data-alt=dark-style-2]');
  ask.text = 'Mörk stil';
  await act(page, 'dark-style', 'rename');
  await page.waitForSelector('[data-alt=dark-style] strong:has-text("Mörk stil")');
  ask.text = null;
  disk = await onDisk(page);
  const copy = parseAlt(disk['house.alts/dark-style-2.yaml']!);
  assert.deepEqual([copy.title, copy.text, copy.base.text], ['Dark style 2', dark.text, dark.base.text]);
  assert.deepEqual([parseAlt(disk['house.alts/dark-style.yaml']!).title, parseAlt(disk['house.alts/dark-style.yaml']!).text], ['Mörk stil', dark.text]);
  // edited from where it is looked at; Done with nothing changed goes straight back
  await show(page, 'dark-style-2');
  await page.click('#alternative-shown [data-act=edit-shown]');
  await page.waitForSelector('#alternative-editing');
  assert.deepEqual(table(await text(page)), [2, 1]);
  await page.click('#alternative-editing [data-act=done]');
  await page.waitForSelector('#alternative-editing', { state: 'detached' });
  assert.equal(await text(page), saved);
  assert.equal((await onDisk(page))['house.yaml'], saved);

  // --- #855: a look only: three colours and another sofa; a wall moved in the house since is kept
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.insert(['floors', 0, 'furniture'], Infinity, { id: 'sofa', type: 'sofa', name: 'Sofa', at: [1.5, 3], size: [2, 0.9, 0.8] })));
  const withSofa = await text(page);
  ask.text = 'Warm look';
  ask.pick = '[data-alt-kind=look]';
  await page.click('#properties [data-act=new]');
  await page.waitForSelector('#alternative-editing:has-text("Only colours, materials and furniture pieces")');
  ask.text = null;
  ask.pick = undefined;
  const looked = await text(page);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'furniture', 0, 'at'], [1, 1]))), false, 'a move is no look');
  assert.match((await toast(page))!, /Only colours, materials and furniture pieces/);
  assert.equal(await text(page), looked);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.edit((d: any) => {
    const f = d.raw().floors[0], w = (id: string) => f.walls.findIndex((x: any) => x.id === id);
    d.set(['floors', 0, 'walls', w('w-e'), 'finish'], { w: '#884422' });
    d.set(['floors', 0, 'walls', w('w-n'), 'finish'], { s: '#aabbaa' });
    d.set(['floors', 0, 'rooms', 0, 'floor'], 'tiles_white');
    const n = f.furniture.findIndex((x: any) => x.id === 'sofa');
    d.set(['floors', 0, 'furniture', n, 'type'], 'armchair');
    d.set(['floors', 0, 'furniture', n, 'size'], [0.9, 0.9, 0.8]);
  })), true);
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => !(window as any).studio.ed.altDirty);
  const warm = parseAlt((await onDisk(page))['house.alts/warm-look.yaml']!);
  assert.deepEqual([warm.look!.length, warm.text], [4, undefined]);
  await page.click('#alternative-editing [data-act=done]');
  await page.waitForSelector('#alternative-editing', { state: 'detached' });
  await ready(page);
  assert.equal(await text(page), withSofa, 'the house is as it was');
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => { const i = d.raw().floors[0].walls.findIndex((x: any) => x.id === 'w-m'); d.set(['floors', 0, 'walls', i, 'from'], [3.2, 0]); d.set(['floors', 0, 'walls', i, 'to'], [3.2, 4]); }));
  const wallMoved = await text(page);
  await show(page, 'warm-look');
  const worn = await page.evaluate(() => { const f = (window as any).studio.ed.drawnHouse.floors.find((x: any) => x.id === 'main'); return [f.furniture.find((x: any) => x.uid === 'sofa').type, f.rooms.find((x: any) => x.key === 'studio').floor]; });
  assert.deepEqual(worn, ['armchair', 'tiles_white']);
  assert.ok(!/Could not be shown/.test((await page.textContent('#alternative-shown'))!));
  await shot(page, '9b-look');
  await back(page);
  assert.match((await page.textContent('[data-alt=warm-look] small'))!, /Look only/);
  assert.match((await page.textContent('[data-alt=dark-style] small'))!, /The whole house/);
  assert.deepEqual(await page.$$eval('[data-alt=warm-look] > .actions > button', (l) => l.map((b) => b.textContent)), ['Show', 'Edit', 'Compare', 'Choose…']);
  await act(page, 'warm-look', 'choose');
  await page.click('.alt-dialog [data-act=choose-ok]');
  await page.waitForSelector('.alt-dialog', { state: 'detached' });
  const taken = parse(await text(page)).floors[0], byId = (l: any[], id: string) => l.find((x) => x.id === id);
  assert.deepEqual([byId(taken.walls, 'w-m').from, byId(taken.walls, 'w-e').finish, byId(taken.furniture, 'sofa').type], [[3.2, 0], { w: '#884422' }, 'armchair'], 'the wall where it was moved, in the look');
  await page.click('#undo');
  assert.equal(await text(page), wallMoved, 'one undo step');
  // the sofa is taken out of the house: said, and the rest is shown
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.remove(['floors', 0, 'furniture', d.raw().floors[0].furniture.findIndex((x: any) => x.id === 'sofa')])));
  await show(page, 'warm-look');
  assert.match((await page.textContent('#alternative-shown'))!, /Could not be shown: Sofa: not in the house any more/);
  await back(page);
  for (let i = 0; i < 3; i++) await page.click('#undo');
  assert.equal(await text(page), saved);

  // --- deleted after a question
  ask.answer = false;
  await act(page, 'two-floors', 'delete');
  await page.waitForFunction(() => !document.querySelector('dialog'));
  assert.ok((await onDisk(page))['house.alts/two-floors.yaml']);
  ask.answer = true;
  await act(page, 'two-floors', 'delete');
  await page.waitForSelector('[data-alt=two-floors]', { state: 'detached' });
  assert.equal((await onDisk(page))['house.alts/two-floors.yaml'], undefined);
  await page.close();

  // --- opened as a file: said why there are none
  const single = await context.newPage();
  watch(single);
  await answerAsks(single);
  await single.goto(server.url.href);
  await menu(single, '#open');
  await ready(single);
  await section(single);
  await single.waitForSelector('.alt-why');
  assert.match((await single.textContent('.alt-why'))!, /kept in the house’s folder/);
  assert.equal(await single.$('[data-act=create]'), null);
  assert.ok(await single.isDisabled('[data-act=new]'), 'New alternative is greyed');
  assert.match((await single.getAttribute('[data-act=new]', 'title'))!, /kept in the house’s folder/, 'and says why');
  await single.close();
  await context.close();

  // --- an example of the dev server, in Swedish, dark, in feet, on a phone
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await phone.addInitScript(() => { localStorage.setItem('home-studio:language', 'sv'); localStorage.setItem('home-studio:theme', 'dark'); localStorage.setItem('home-studio:units', 'ft-in'); });
  const small = await phone.newPage();
  watch(small);
  await answerAsks(small);
  await small.goto(`${server.url.href}?example=cabin&view=plan`);
  await ready(small);
  await open(small);
  await act(small, 'big-bath', 'compare');
  assert.ok(!/m²/.test(await small.innerText('.alt-compare')), 'areas in square feet');
  await small.locator('.alt-compare').scrollIntoViewIfNeeded();
  await shot(small, '10-phone-compare');
  await show(small, 'big-bath');
  await shot(small, '11-phone-shown');
  const box = await small.evaluate(() => ({ wide: document.documentElement.scrollWidth, banner: document.querySelector('#alternative-shown')!.getBoundingClientRect().right, h: document.querySelector('#viewport')!.getBoundingClientRect().height }));
  // #863: the words are not squeezed beside the buttons
  assert.ok(await small.evaluate(() => document.querySelector('#alternative-shown > div')!.getBoundingClientRect().width) > 250, 'the words have room');
  assert.ok(box.wide <= 390 && box.banner <= 390 && box.h > 120, JSON.stringify(box));
  await act(small, 'big-bath', 'choose');
  await small.waitForSelector('.alt-dialog');
  await shot(small, '12-phone-choose');
  await small.click('.alt-dialog [data-act=choose-ok]');
  await small.waitForSelector('.alt-dialog', { state: 'detached' });
  assert.equal(parse(await text(small)).floors[0].furniture.length, 1);
  assert.equal(readFileSync(house, 'utf8'), current, 'the example’s file is never written');
  assert.ok(readdirSync(join(example, 'house.alts')).some((f) => f.startsWith('original-')));
  await phone.close();

  // --- #855: a building's design is in the same list, with the same buttons
  const two = await browser.newPage();
  watch(two);
  await answerAsks(two);
  await two.goto(`${server.url.href}?example=cottages&view=plan`);
  await ready(two);
  await open(two);
  assert.match((await two.textContent('[data-alt=one-bench] small'))!, /Only Cottage 1/);
  await show(two, 'one-bench');
  await back(two);
  await act(two, 'one-bench', 'edit');
  await two.waitForSelector('#alternative-editing:has-text("Only Cottage 1 can be changed")');
  assert.equal(await two.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['house'], 'X'))), false);
  assert.match((await toast(two))!, /Only Cottage 1 can be changed/);
  assert.equal(await two.evaluate(() => (window as any).studio.ed.edit((d: any) => { const f = d.raw().floors.findIndex((x: any) => x.id === 'c1'), i = d.raw().floors[f].furniture.findIndex((x: any) => x.name === 'Bench'); d.set(['floors', f, 'furniture', i, 'at'], [2.5, 2]); })), true);
  await two.click('#alternative-editing [data-act=save-alt]');
  await two.waitForFunction(() => !(window as any).studio.ed.altDirty);
  await two.click('#alternative-editing [data-act=done]');
  await two.waitForSelector('#alternative-editing', { state: 'detached' });
  const bench = parseAlt(readFileSync(join(cottages, 'house.alts/one-bench.yaml'), 'utf8'));
  assert.equal(bench.building, 'Cottage 1');
  assert.match(bench.text!, /2\.5, 2/);
  assert.equal(readFileSync(cottage, 'utf8'), cottageText);
  await two.close();

  // --- the editor without the local server's features: looked at, not made
  const plain = await browser.newPage();
  watch(plain);
  await plain.goto(`${published.url.href}?example=cabin&view=plan`);
  await ready(plain);
  await open(plain);
  assert.match((await plain.textContent('.alt-why'))!, /use the editor on your own computer/);
  assert.equal(await plain.$('[data-act=choose]'), null);
  for (const a of ['new', 'edit', 'duplicate', 'rename']) {
    const b = a === 'new' ? '#properties [data-act=new]' : `[data-alt="big-bath"] [data-act=${a}]`;
    assert.ok(await plain.isDisabled(b), `${a} is greyed`);
    assert.match((await plain.getAttribute(b, 'title'))!, /use the editor on your own computer/);
  }
  await show(plain, 'big-bath');
  assert.ok(await plain.isDisabled('#alternative-shown [data-act=edit-shown]'), 'Edit is greyed where it is looked at');
  assert.ok(await plain.isDisabled('#alternative-shown [data-act=choose-shown]'), 'cannot be written: disabled');
  assert.ok((await plain.getAttribute('#alternative-shown [data-act=choose-shown]', 'title'))!.length > 0, 'and says why');
  await back(plain);
  // and from the command search
  await plain.keyboard.press('Control+k');
  await plain.locator('#find-input').fill('alternativ');
  await plain.locator('#find .cmd-row[data-command="menu-alternatives"]').first().click();
  await plain.waitForFunction(() => (document.activeElement as HTMLElement)?.closest('.alts'));
  await plain.close();

  assert.deepEqual(errors, []);
  console.log('alternatives: ok');
} finally {
  await browser.close();
  server.stop(true);
  published.stop(true);
  rmSync(temp, { recursive: true, force: true });
}
