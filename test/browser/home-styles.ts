// #978: home styles in the editor. The fold in the House tab fetches nothing before it is opened; then twelve cards with
// pictures and colours. A card, its changes and what is left as it is (a confirmed armchair, an outdoor roller); Preview
// draws the house with it and changes nothing; Apply is one step of undo; chosen rooms only; Keep as an alternative
// writes a look alternative beside the house; no styles while an alternative is shown, and the command says why; Search finds it; the
// keyboard; and a phone 390 px wide in Swedish. A made-up house in a temporary folder.
// bun test/browser/home-styles.ts (installed Chrome or CHROME_PATH). Screenshots: STYLES_SHOTS.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseAlt } from '../../src/core/alternatives.ts';
import { answerAsks } from './ask.ts';
import { chromium, deadline, serveEditor, type Page } from './guard.ts';

deadline(240000);
const HOUSE = `house: Style flat
floors:
  - id: main
    z: 0
    height: 2.5
    walls:
      - from: [0, 0]
        to: [7, 0]
        outer: true
        openings:
          - {id: win-l, type: window, offset: 1, width: 1.2}
          - {id: win-k, type: window, offset: 5, width: 1, covering: {type: roller, side: out}}
      - {from: [7, 0], to: [7, 3], outer: true}
      - {from: [7, 3], to: [0, 3], outer: true}
      - {from: [0, 3], to: [0, 0], outer: true}
      - from: [4, 0]
        to: [4, 3]
        openings: [{type: open, offset: 1, width: 1}]
    rooms:
      - {key: living, name: Living room, rects: [[0, 0, 4, 3]], floor: wood_floor}
      - {key: kitchen, name: Kitchen, rects: [[4, 0, 7, 3]], floor: floor_tiles}
    furniture:
      - {id: sofa, type: sofa, at: [2, 2.4], rot: 180, size: [2.2, 0.9], material: "#8d939a", name: Sofa}
      - {id: old-chair, type: armchair, at: [0.7, 1], material: "#a05030", name: Old armchair, confirmed: [size]}
      - {id: rug, type: rug, at: [2, 1.6], size: [2, 1.4], material: "#ddd2bf", name: Rug}
      - {id: table, type: table, at: [5.5, 1.5], size: [1.2, 0.8, 0.74], material: walnut, name: Dining table}
`;
const shots = process.env.STYLES_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const temp = mkdtempSync(join(tmpdir(), 'hs-styles-')), example = join(temp, 'flat');
mkdirSync(example);
writeFileSync(join(example, 'house.yaml'), HOUSE);

const server = serveEditor(() => new Map([['flat', example]]), 0, true);
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const pickers = () => {
  const w = window as any, root = () => navigator.storage.getDirectory();
  w.showDirectoryPicker = async () => (await root()).getDirectoryHandle('flat', { create: true });
  const p = (w.FileSystemHandle ?? {}).prototype;
  if (p) { p.queryPermission = async () => 'granted'; p.requestPermission = async () => 'granted'; }
};
const put = (page: Page) => page.evaluate(async (text) => {
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('flat', { create: true });
  const out = await (await dir.getFileHandle('house.yaml', { create: true })).createWritable();
  await out.write(text);
  await out.close();
}, HOUSE);
const onDisk = (page: Page) => page.evaluate(async () => {
  const out: Record<string, string> = {};
  const walk = async (dir: any, prefix: string) => { for await (const [n, h] of dir.entries()) { if (h.kind === 'file') out[prefix + n] = await (await h.getFile()).text(); else await walk(h, `${prefix}${n}/`); } };
  await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle('flat'), '');
  return out;
});
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }); };
const ready = (page: Page) => page.waitForFunction(() => (window as any).studio?.ed.ready && !(window as any).studio.ed.error);
const text = (page: Page) => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const drawnFloor = (page: Page, room: string) => page.evaluate((room) => (window as any).studio.ed.drawnHouse.floors[0].rooms.find((r: any) => r.key === room).floor, room);
const steps = (page: Page) => page.evaluate(() => (window as any).studio.ed.history.steps.done.length as number);
const watch = (page: Page) => {
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/\/api\/(annotations\?|ha\/)/.test(m.location().url)) errors.push(`${m.text()} ${m.location().url}`); });
};
const fold = async (page: Page) => {
  await page.click('#panel-tabs [data-tab=house]');
  if (!await page.locator('#properties details.alts[open]').count()) await page.click('#alts-heading');
  if (!await page.locator('#properties details.styles[open]').count()) await page.click('#styles-heading');
  await page.waitForSelector('#properties details.styles .style-card img');
};
const card = (id: string) => `#properties details.styles .style-card[data-style="${id}"]`;

try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await context.addInitScript(pickers);
  const page = await context.newPage();
  watch(page);
  const ask = await answerAsks(page);
  const fetched: string[] = [];
  page.on('request', (r) => fetched.push(new URL(r.url()).pathname));
  await page.goto(server.url.href);
  await put(page);
  await page.click('#file-button');
  await page.click('#open-folder');
  await ready(page);
  const house = await text(page);

  // --- nothing of the styles before the fold is opened
  await page.click('#panel-tabs [data-tab=house]');
  await page.waitForSelector('#properties details.alts');
  assert.equal(fetched.filter((p) => p.includes('/library/styles/')).length, 0, 'no style fetched before the fold is opened');
  assert.equal(await page.evaluate(() => !!document.getElementById('styles-panel-css')), false, 'nor its code run');
  await fold(page);
  assert.ok(fetched.some((p) => p.endsWith('/library/styles/editor/index.json')), 'the styles come when it is opened');
  const cards = await page.locator('#properties details.styles .style-card').count();
  assert.ok(cards >= 12, `${cards} cards`);
  await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>('#properties details.styles .style-card img')].slice(0, 4).every((i) => i.complete && i.naturalWidth > 0));
  assert.ok(await page.locator(`${card('sage-sixties')} .swatches span`).count() >= 5, 'a card shows the colours');
  await shot(page, '1-cards');

  // --- a card: what changes and what is left
  await page.click(card('sage-sixties'));
  assert.equal(await page.getAttribute(card('sage-sixties'), 'aria-pressed'), 'true');
  const said = (await page.textContent('#properties .style-chosen'))!;
  assert.match(said, /\d+ changes to the house/);
  assert.match(said, /Old armchair: marked confirmed/);
  assert.match(said, /win-k: an outdoor shade or shutter/);

  // --- Preview: drawn, not in the house
  const was = await drawnFloor(page, 'living');
  await page.click('#properties .style-preview');
  await page.waitForFunction((was) => (window as any).studio.ed.drawnHouse.floors[0].rooms.find((r: any) => r.key === 'living').floor !== was, was);
  assert.equal(await text(page), house, 'a preview changes nothing');
  assert.equal(await page.getAttribute('#properties .style-preview', 'aria-pressed'), 'true');
  assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('style-preview')), true, 'the focus stays on the button');
  await shot(page, '2-preview');
  await page.click('#properties .style-preview');
  await page.waitForFunction((was) => (window as any).studio.ed.drawnHouse.floors[0].rooms.find((r: any) => r.key === 'living').floor === was, was);

  // --- Apply: one step of undo
  const before = await steps(page);
  await page.click('#properties .style-apply');
  await page.waitForFunction((h) => (window as any).studio.ed.doc.toString() !== h, house);
  assert.equal(await steps(page), before + 1, 'one step');
  const styled = await text(page);
  assert.match(styled, /sage_sixties_/);
  assert.match(styled, /material: "#a05030"/, 'the confirmed armchair keeps its colour');
  assert.match(styled, /covering: \{type: roller, side: out\}/, 'the outdoor roller stays');
  assert.match((await page.textContent('#properties .style-chosen'))!, /The house already looks like this/);
  await page.keyboard.press('Control+z');
  await page.waitForFunction((h) => (window as any).studio.ed.doc.toString() === h, house);

  // --- chosen rooms: the kitchen only
  await page.check('#properties .style-scope input[type=radio] >> nth=1');
  assert.match((await page.textContent('#properties .style-chosen'))!, /Choose one or more rooms/);
  await page.locator('#properties .style-rooms label', { hasText: 'Kitchen' }).locator('input').check();
  await page.click('#properties .style-apply');
  await page.waitForFunction((h) => (window as any).studio.ed.doc.toString() !== h, house);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.raw.floors[0].rooms[0].floor), 'wood_floor', 'the living room is left');
  assert.notEqual(await page.evaluate(() => (window as any).studio.ed.raw.floors[0].rooms[1].floor), 'floor_tiles', 'the kitchen has the style');
  await page.keyboard.press('Control+z');
  await page.waitForFunction((h) => (window as any).studio.ed.doc.toString() === h, house);
  await page.check('#properties .style-scope input[type=radio] >> nth=0');

  // --- Keep as an alternative: beside the house, which does not change
  ask.text = 'Salvia';
  await page.click('#properties .style-keep');
  await page.waitForFunction(() => /Kept “Salvia”/.test(document.querySelector('#toast')?.textContent ?? ''));
  ask.text = null;
  const disk = await onDisk(page);
  assert.equal(disk['house.yaml'], HOUSE, 'the house file is not written');
  assert.equal(await text(page), house);
  const alt = parseAlt(disk['house.alts/salvia.yaml']!);
  assert.ok(alt.look && alt.look.length > 0, 'an alternative of the look only');

  // --- while an alternative is shown there is nothing to apply
  if (!await page.locator('#properties .alts[open]').count()) await page.click('#alts-heading');
  await page.waitForSelector('[data-alt=salvia]');
  await page.click('[data-alt=salvia] [data-act=show]');
  await page.waitForSelector('#alternative-shown');
  await page.click('#panel-tabs [data-tab=house]');
  assert.equal(await page.locator('#properties details.styles').count(), 0, 'the House tab offers no styles for an alternative shown');
  await page.keyboard.press('Control+k');
  await page.locator('#find-input').fill('home styles');
  await page.locator('#find .cmd-row[data-command="menu-styles"]').first().click();
  await page.waitForFunction(() => /An alternative is shown/.test(document.querySelector('#toast')?.textContent ?? ''));
  assert.equal(await text(page), house);
  await page.click('#alternative-shown [data-act=back]');
  await page.waitForSelector('#alternative-shown', { state: 'detached' });
  await ready(page);

  // --- the keyboard: a card by Enter, the focus kept
  await fold(page);
  await page.focus(card('country-pine'));
  await page.keyboard.press('Enter');
  await page.waitForFunction((s) => document.querySelector(s)?.getAttribute('aria-pressed') === 'true', card('country-pine'));
  assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement)?.dataset.style), 'country-pine');

  // --- Search
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+k');
  await page.locator('#find-input').fill('home styles');
  await page.locator('#find .cmd-row[data-command="menu-styles"]').first().click();
  await page.waitForFunction(() => (document.activeElement as HTMLElement)?.id === 'styles-heading');
  assert.equal(await page.locator('#properties details.styles[open]').count(), 1);
  assert.deepEqual(errors, []);
  await context.close();

  // --- a phone, in Swedish
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await phone.addInitScript(pickers);
  await phone.addInitScript(() => localStorage.setItem('home-studio:language', 'sv'));
  const p = await phone.newPage();
  watch(p);
  await p.goto(server.url.href);
  await put(p);
  await p.evaluate(() => (document.querySelector('#open-folder') as HTMLElement).click());
  await ready(p);
  await fold(p);
  assert.equal(await p.textContent('#styles-heading'), 'Hemstilar');
  await p.click(card('greige-linen'));
  const sv = (await p.textContent('#properties .style-chosen'))!;
  assert.match(sv, /Gråbeige och linne/);
  assert.match(sv, /ändringar i huset/);
  assert.match(sv, /Mjukt gråbeige/, 'the description in Swedish');
  const wide = await p.evaluate(() => {
    const cards = [...document.querySelectorAll<HTMLElement>('#properties details.styles .style-card')].map((c) => c.getBoundingClientRect());
    const buttons = [...document.querySelectorAll<HTMLElement>('#properties .style-chosen .actions button')].map((b) => b.getBoundingClientRect());
    return { page: document.documentElement.scrollWidth, card: Math.min(...cards.map((r) => r.width)), right: Math.max(...cards.map((r) => r.right), ...buttons.map((r) => r.right)), tall: Math.min(...buttons.map((r) => r.height)) };
  });
  assert.ok(wide.page <= 390, `the page is ${wide.page} wide`);
  assert.ok(wide.right <= 390, `nothing past the edge (${wide.right})`);
  assert.ok(wide.card >= 120, `a card is ${wide.card} wide`);
  assert.ok(wide.tall >= 32, `buttons are ${wide.tall} tall for a finger`);
  await shot(p, '3-phone');
  assert.deepEqual(errors, []);
  await phone.close();
  console.log('home-styles: ok');
} finally {
  await browser.close();
  server.stop(true);
  rmSync(temp, { recursive: true, force: true });
}
