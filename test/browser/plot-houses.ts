// Several houses on the plot and trying houses there (#746, #748): a shed made a house from the list, seen the same
// from the same camera; going inside and back; a house tried on a clicked spot while the house file stays as it is;
// a drag with its figures; two houses compared as pictures; My houses; an old whole-house alternative's house taken
// over as one to try; and one chosen. Then Swedish at phone width.
// bun test/browser/plot-houses.ts (installed Chrome or CHROME_PATH). Screenshots: PLOT_HOUSES_SHOTS.
import { strict as assert } from 'node:assert';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyCommands, type EditCommand } from '../../src/app/commands.ts';
import { createAlt } from '../../src/cli/alt.ts';
import { HouseDocument } from '../../src/core/document.ts';
import { answerAsks } from './ask.ts';
import { chromium, deadline, serveEditor, type Page } from './guard.ts';

deadline(330000);
const shots = process.env.PLOT_HOUSES_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const temp = mkdtempSync(join(tmpdir(), 'hs-plot-')), example = join(temp, 'plot'), house = join(example, 'house.yaml');
process.env.HOME_STUDIO_CONFIG = join(temp, 'config');
mkdirSync(example);
cpSync(join(import.meta.dir, '../fixtures/plot-houses/house.yaml'), house);
// an old whole-house alternative that only adds a house, as made before houses could be tried
await createAlt(house, 'old-idea', { ops: [{ op: 'building.import', name: 'Guest', template: 'small-cottage', params: { width: 5, depth: 5 }, at: [15, -9], rot: 90 }] });
const original = readFileSync(house, 'utf8');

// the same plot with the old cottage already a house, for how a house opens
const two = join(temp, 'two'), doc = HouseDocument.parse(original);
applyCommands(doc, [{ op: 'building.from-shed', item: 'old_cottage' } as unknown as EditCommand]);
mkdirSync(two);
writeFileSync(join(two, 'house.yaml'), doc.toString());
const server = serveEditor(() => new Map([['plot', example], ['two', two]]), 0, true);
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const errors: string[] = [];
const watch = (page: Page) => {
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/\/api\/(annotations|ha\/)/.test(m.location().url)) errors.push(`${m.text()} ${m.location().url}`); });
};
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }); };
const studio = <T,>(page: Page, fn: string): Promise<T> => page.evaluate(`(() => { const { ed, vp } = window.studio; ${fn} })()`) as Promise<T>;
const ready = (page: Page) => page.waitForFunction(() => { const e = (window as any).studio?.ed; return e?.ready && !e.building && !e.error; });
const real = (page: Page) => studio<string>(page, 'return ed.fileDoc.toString()');
const buildings = (page: Page) => studio<string[]>(page, 'return [...new Set(ed.house.floors.map((f) => f.building).filter(Boolean))]');
/** Where a point of the site is on the screen. */
const screen = (page: Page, x: number, y: number) => page.evaluate(([x, y]) => {
  const { vp } = (window as any).studio, v = vp.camera.position.clone().set(x, vp.siteZ, -y).project(vp.camera), r = vp.renderer.domElement.getBoundingClientRect();
  return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height] as [number, number];
}, [x, y] as const);
const toSite = async (page: Page) => {
  await page.evaluate(() => (window as any).studio.setSite());
  await page.waitForFunction(() => (window as any).studio.vp.site);
  await page.waitForSelector('#properties .houses-list');
};
const view = async (page: Page, mode: 'plan' | 'floor') => { await page.evaluate((m) => (window as any).studio.setView(m), mode); await ready(page); };
const settle = (page: Page) => page.evaluate(() => new Promise<void>((done) => { (window as any).studio.vp.requestRender(); setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => done())), 500); }));
const altFiles = () => { const d = join(temp, 'plot', 'house.alts'); return existsSync(d) ? readdirSync(d).filter((f) => f.endsWith('.yaml')).sort() : []; };
const row = (name: string) => `#properties .houses-list button[data-building="${name}"]`;
/** The row's actions open: a second click on a row closes them. */
const openRow = async (page: Page, sel: string) => { if (await page.getAttribute(sel, 'aria-expanded') !== 'true') await page.click(sel); };
const act = (id: string) => `#properties .houses-list [data-house-act=${id}]`;
const tryAct = (id: string) => `#properties .try-houses [data-try-act=${id}]`;

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  watch(page);
  await answerAsks(page);
  await page.goto(new URL('/?example=plot&view=plan', server.url).href);
  await ready(page);
  await toSite(page);
  assert.equal(await page.locator('#properties .houses-list > button[data-house], #properties .houses-list > button[data-shed]').count(), 2, 'the main house and the shed');
  await shot(page, '01-list-1440');
  // found in the Ctrl/⌘+K box with everyday words
  for (const [words, id] of [['attefall', 'try-house'], ['outbuildings', 'houses'], ['convert shed', 'make-house']] as const) {
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
    await page.locator('#find-input').fill(`>${words}`);
    await page.waitForSelector(`#find .cmd-row[data-command=${id}]`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('#find-input', { state: 'hidden' });
  }

  // --- the shed, seen from one camera, made a house from the list, seen again from the same camera
  await view(page, 'floor');
  const look = () => studio(page, 'vp.focusBox([-13.5, 3, -0.4], [-6.5, 9, 3.5]);');
  await look(); await settle(page); await shot(page, '02-shed-before');
  /** The same camera swung to the other side, where the door is. */
  const behind = () => studio(page, 'const p = vp.camera.position, t = vp.controls.target; p.set(2 * t.x - p.x, p.y, 2 * t.z - p.z); vp.controls.update();');
  await behind(); await settle(page); await shot(page, '02b-shed-before-behind');
  await look(); await settle(page);
  const camera = await studio<string>(page, 'return JSON.stringify([vp.camera.position.toArray(), vp.controls.target.toArray()])');
  await page.click('#properties .houses-list button[data-shed]');
  await page.click(act('make'));
  await page.waitForFunction(() => (window as any).studio.ed.house.floors.some((f: any) => f.building === 'Old cottage'));
  await ready(page);
  await page.evaluate((c) => { const { vp } = (window as any).studio, [p, t] = JSON.parse(c); vp.camera.position.fromArray(p); vp.controls.target.fromArray(t); vp.controls.update(); }, camera);
  await settle(page); await shot(page, '03-shed-after');
  await behind(); await settle(page); await shot(page, '03b-shed-after-behind');
  assert.equal(await studio<number>(page, "return ed.house.site.outdoor.filter((i) => i.type === 'shed').length"), 0);
  assert.equal(await studio<number>(page, "return ed.house.floors.find((f) => f.building === 'Old cottage').walls.reduce((n, w) => n + w.ops.length, 0)"), 2, 'door and window, as ticked');
  await studio(page, 'ed.undo()'); await ready(page);
  assert.equal(await real(page), original, 'one step of undo gives the file back');
  await studio(page, 'ed.redo()'); await ready(page);

  // --- double click the house in 3D, from outside
  await look(); await settle(page);
  const [dx, dy] = await page.evaluate(() => {
    const { vp } = (window as any).studio, v = vp.camera.position.clone().set(-10, 1.8, -6).project(vp.camera), r = vp.renderer.domElement.getBoundingClientRect();
    return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height] as [number, number];
  });
  await page.mouse.dblclick(dx, dy);
  await page.waitForSelector('#back-to-plot');
  assert.equal(await studio<string>(page, 'return vp.floors[vp.floor].building'), 'Old cottage');
  await ready(page); await settle(page); await shot(page, '04b-inside-from-3d');
  await page.click('#back-to-plot');
  await page.waitForFunction(() => (window as any).studio.vp.site);
  await settle(page); await shot(page, '04c-back-on-the-plot-3d');

  // --- go inside, back to the plot; double click on the plan
  await toSite(page);
  await view(page, 'plan');
  await openRow(page, row('Old cottage'));
  await page.click(act('inside'));
  await page.waitForSelector('#back-to-plot');
  assert.equal(await studio<string>(page, 'return vp.floors[vp.floor].building'), 'Old cottage');
  await ready(page); await shot(page, '04-inside');
  await page.click('#back-to-plot');
  await page.waitForSelector('#back-to-plot', { state: 'detached' });
  await page.waitForFunction(() => (window as any).studio.vp.site);
  await page.keyboard.press('f'); await settle(page);
  const [cx, cy] = await screen(page, -10, 6);
  await page.mouse.dblclick(cx, cy);
  await page.waitForSelector('#back-to-plot');
  await page.click('#back-to-plot');
  await page.waitForFunction(() => (window as any).studio.vp.site);

  // --- hide and show
  await openRow(page, row('Old cottage'));
  await page.click(act('hide'));
  assert.equal(await studio<boolean>(page, "return vp.hiddenBuildings.has('Old cottage')"), true);
  await page.click(act('hide'));
  assert.equal(await studio<number>(page, 'return vp.hiddenBuildings.size'), 0);

  // --- try a house on a clicked spot: the house file stays as it is
  const before = await real(page);
  await page.keyboard.press('f'); await settle(page);
  await page.click(tryAct('try'));
  await page.waitForSelector('#try-banner');
  await shot(page, '05-click-the-spot');
  await page.mouse.click(...await screen(page, 15, 9));
  await page.waitForSelector('dialog.try-dialog');
  await page.fill('dialog.try-dialog [data-try=spot]', 'Attefall');
  await page.fill('dialog.try-dialog [data-try=width]', '6');
  await page.fill('dialog.try-dialog [data-try=depth]', '5');
  await shot(page, '06-what-to-try');
  await page.click('dialog.try-dialog [data-act=try]');
  await page.waitForSelector('#design-shown');
  await ready(page);
  assert.deepEqual(await buildings(page), ['Old cottage', 'Attefall']);
  assert.equal(await real(page), before, 'nothing in the house changed');
  assert.equal(await page.locator(row('Attefall')).count(), 0, 'a house being tried is not listed as one of the house');
  const spot = '#properties .try-spot[data-spot=Attefall]';
  await page.waitForSelector(`${spot} .design-figures dl`);
  assert.match((await page.textContent(`${spot} .design-figures`))!, /To the plot edge/);
  assert.match((await page.textContent('#properties [data-try-total]'))!, /1 house shown, 30 m²/);
  assert.match((await page.textContent('#properties .try-houses .design-limits'))!, /Small houses.*Met|Small houses.*Not met/);
  await page.keyboard.press('f'); await settle(page); await shot(page, '07-tried');

  // --- drag it: the figures follow, and it is kept in the design
  await page.evaluate(() => (window as any).studio.setTool?.('select'));
  const from = await screen(page, 15, 9), to = await screen(page, 14, -2);
  await page.mouse.move(...from); await page.mouse.down();
  await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 3 }); await page.mouse.move(...to, { steps: 3 });
  await page.waitForSelector('#try-live dl');
  await shot(page, '08-dragging');
  await page.mouse.up();
  await page.waitForSelector('#try-live', { state: 'detached' });
  await ready(page);
  const at = await studio<number>(page, "const b = ed.house.floors.find((f) => f.building === 'Attefall'); return Math.min(...b.walls.map((w) => w.rect[1]))");
  assert.ok(at < 1, `moved south (${at})`);
  assert.equal(await real(page), before);

  // --- another choice on the same spot, and the two compared as pictures
  await page.click(`${spot} [data-try-act=another]`);
  await page.waitForSelector('dialog.try-dialog');
  await page.fill('dialog.try-dialog [data-try=width]', '5');
  await page.fill('dialog.try-dialog [data-try=depth]', '6');
  await page.fill('dialog.try-dialog [data-try=name]', 'Narrow one');
  await page.click('dialog.try-dialog [data-act=try]');
  await page.waitForFunction(() => (window as any).studio.ed.designs?.shown.get('Attefall')?.alt.title === 'Narrow one');
  await ready(page);
  await page.locator('#properties [data-try-act=compare]').click();
  await page.click('dialog [data-act=take]');
  await page.waitForSelector('dialog.try-compare img');
  assert.equal(await page.locator('dialog.try-compare img').count(), 2);
  const pictures = await page.$$eval('dialog.try-compare img', (all) => all.map((i) => (i as HTMLImageElement).src));
  assert.notEqual(pictures[0], pictures[1], 'two different houses give two different pictures');
  await shot(page, '09-compare');
  await page.click('dialog.try-compare .actions button');
  await ready(page);
  assert.equal(await real(page), before);
  assert.equal(await studio<string>(page, "return ed.designs.shown.get('Attefall').alt.title"), 'Narrow one', 'what was shown is shown again');

  // --- save to My houses
  await toSite(page);
  await page.click(`${spot} [data-try-act=keep]`);
  await page.waitForFunction(() => !document.querySelector('dialog[data-ask-dialog]'));
  const kept = () => (existsSync(join(temp, 'config/houses')) ? readdirSync(join(temp, 'config/houses')).filter((f) => f.endsWith('.json')) : []);
  for (let i = 0; i < 200 && !kept().length; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(kept().length, 1);

  // --- the other things to try, each through the dialog: My houses, another house file, an alternative
  const another = async (kind: string, choose: () => Promise<unknown>, title: string) => {
    await page.click(`${spot} [data-try-act=another]`);
    await page.waitForSelector('dialog.try-dialog');
    await page.check(`dialog.try-dialog input[name=try-kind][value=${kind}]`);
    await choose();
    await page.fill('dialog.try-dialog [data-try=name]', title);
    await page.click('dialog.try-dialog [data-act=try]');
    await page.waitForFunction((title) => (window as any).studio.ed.designs?.shown.get('Attefall')?.alt.title === title, title);
    await ready(page);
    assert.deepEqual((await buildings(page)).sort(), ['Attefall', 'Old cottage']);
    assert.equal(await real(page), before, `${kind}: the house is not touched`);
  };
  await another('mine', async () => {}, 'From mine');
  const other = `house: Other
floors:
  - id: ground
    walls:
      - {from: [0, 0], to: [4, 0], outer: true}
      - {from: [4, 0], to: [4, 3], outer: true}
      - {from: [4, 3], to: [0, 3], outer: true}
      - {from: [0, 3], to: [0, 0], outer: true}
    rooms:
      - {key: one, name: One, rects: [[0.1, 0.1, 3.9, 2.9]]}
`;
  await another('file', async () => {
    await page.setInputFiles('dialog.try-dialog [data-try=file]', { name: 'other.yaml', mimeType: 'text/yaml', buffer: Buffer.from(other) });
    await page.waitForFunction(() => document.querySelectorAll('dialog.try-dialog [data-try=file-building] option').length > 0);
  }, 'From a file');
  await another('alternative', async () => {
    assert.equal((await page.textContent('dialog.try-dialog [data-try=alternative]'))!.trim(), 'Old idea');
  }, 'From an alternative');

  // --- nothing here: switched off
  await page.click(`${spot} input[data-try-choice=""]`);
  await page.waitForFunction(() => !(window as any).studio.ed.designs);
  await ready(page);
  assert.deepEqual(await buildings(page), ['Old cottage']);

  // --- the old alternative's house becomes one to try
  const count = altFiles().length;
  await page.click('#properties .try-from [data-try-act=use]');
  await page.waitForSelector('#properties .try-spot[data-spot=Guest]');
  assert.equal(altFiles().length, count + 1);
  await page.click('#properties .try-spot[data-spot=Guest] input[data-try-choice]:not([data-try-choice=""])');
  await page.waitForFunction(() => (window as any).studio.ed.designs?.shown.has('Guest'));
  await ready(page);
  await shot(page, '10-from-alternative');

  // --- choose: part of the house in one step
  await page.click(`${spot} input[data-try-choice]:not([data-try-choice=""]) >> nth=0`);
  await page.waitForFunction(() => (window as any).studio.ed.designs?.shown.size === 2);
  await ready(page);
  await page.click(`${spot} [data-try-act=choose]`);
  await page.waitForSelector('dialog [data-try-act=choose-ok]');
  await shot(page, '11-choose');
  await page.click('dialog [data-try-act=choose-ok]');
  await page.waitForFunction(() => (window as any).studio.ed.fileDoc.toString().includes('building: Attefall'));
  await ready(page);
  assert.match(await real(page), /building: Attefall/);
  assert.doesNotMatch(await real(page), /building: Guest/, 'the other spot stays only tried');
  assert.match(await real(page), /buildings: \[\s*Attefall\s*\]/);
  await page.waitForFunction(() => (window as any).studio.ed.designs?.shown.has('Guest'));
  await page.click('#design-shown [data-act=present]');
  await ready(page);
  await studio(page, 'ed.undo()'); await ready(page);
  assert.equal(await real(page), before, 'one step of undo takes the chosen house away');

  // --- Swedish, at phone width
  await page.evaluate(() => localStorage.setItem('home-studio:language', 'sv'));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(page.url());      // a new visit, without the edits so far (#821)
  await ready(page);
  await toSite(page);
  const wide = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.houses-list, .try-houses, dialog[open], #try-banner, #back-to-plot')]
    .filter((e) => e.offsetParent || e.tagName === 'DIALOG').filter((e) => { const r = e.getBoundingClientRect(); return r.right > innerWidth + 1 || r.left < -1 || e.scrollWidth > e.clientWidth + 1; }).map((e) => e.className || e.id));
  // the panel is a sheet on a phone: open it
  await page.evaluate(() => (window as any).studio.ed.emit('status'));
  await shot(page, '12-phone-plot-sv');
  const open = page.locator('#properties-toggle, #panel-toggle, [data-phone=properties]').first();
  if (await open.count()) await open.click().catch(() => {});
  // nothing was saved: the old cottage is a shed again
  await page.locator('#properties .houses-list button[data-shed]').evaluate((e: HTMLElement) => e.click());
  await page.locator('#properties .houses-list').evaluate((e) => e.scrollIntoView());
  assert.match((await page.textContent('#properties .houses-list'))!, /Hus på tomten/);
  assert.deepEqual(await wide(), []);
  await shot(page, '13-phone-list-sv');
  await page.locator(act('make')).evaluate((e: HTMLElement) => e.click());
  await page.waitForSelector('dialog[data-ask-dialog]', { state: 'detached' });
  await page.waitForSelector(row('Old cottage'));
  await ready(page);
  await openRow(page, row('Old cottage')).catch(() => {});
  await page.locator(act('inside')).evaluate((e: HTMLElement) => e.click());
  await page.waitForSelector('#back-to-plot');
  await ready(page); await shot(page, '13b-phone-inside-sv');
  // the button lies on nothing else
  const covered = await page.evaluate(() => {
    const b = document.getElementById('back-to-plot')!.getBoundingClientRect();
    return [[b.left + 2, b.top + 2], [b.right - 2, b.top + 2], [b.left + 2, b.bottom - 2], [b.right - 2, b.bottom - 2]].filter(([x, y]) => !document.elementFromPoint(x!, y!)?.closest('#back-to-plot')).length;
  });
  assert.equal(covered, 0);
  await page.locator('#back-to-plot').evaluate((e: HTMLElement) => e.click());
  await page.waitForFunction(() => (window as any).studio.vp.site);
  await page.waitForSelector('#properties .try-houses');
  await page.locator('#properties .try-houses').evaluate((e) => e.scrollIntoView());
  assert.match((await page.textContent('#properties .try-houses'))!, /Hus du provar/);
  await shot(page, '14-phone-trying-sv');
  await page.locator(tryAct('try')).evaluate((e: HTMLElement) => e.click());
  await page.waitForSelector('#try-banner');
  assert.deepEqual(await wide(), []);
  await shot(page, '15-phone-click-sv');
  await page.mouse.click(250, 190 + (await page.locator('#home-line').boundingBox())!.height);      // the line about where the house is (#802)
  await page.waitForSelector('dialog.try-dialog');
  assert.deepEqual(await wide(), []);
  await shot(page, '16-phone-what-sv');
  await page.click('dialog.try-dialog .actions button[type=button]');

  // --- a house opens whole, walls and roof (#744): going inside a building and back is not disturbed by it
  const fresh = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  watch(fresh);
  await fresh.goto(new URL('/?example=two', server.url).href);
  await ready(fresh);
  assert.equal(await studio<boolean>(fresh, 'return vp.roof'), true, 'opens whole');
  assert.equal(await fresh.locator('#back-to-plot').count(), 0);
  await fresh.locator('#panel-tabs [data-tab=house]').click();
  await openRow(fresh, row('Old cottage'));
  await fresh.click(act('inside'));
  await fresh.waitForSelector('#back-to-plot');
  assert.deepEqual(await studio(fresh, 'return [vp.roof, vp.site, vp.floors[vp.floor].building]'), [false, false, 'Old cottage']);
  await ready(fresh); await shot(fresh, '17-inside-after-open');
  await fresh.click('#back-to-plot');
  await fresh.waitForFunction(() => (window as any).studio.vp.site);
  await fresh.waitForSelector('#back-to-plot', { state: 'detached' });

  assert.deepEqual(errors, []);
  console.log('plot-houses: ok');
} finally {
  await browser.close();
  server.stop(true);
  rmSync(temp, { recursive: true, force: true });
}
