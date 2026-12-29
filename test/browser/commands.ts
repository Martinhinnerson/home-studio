// #217 and #330: the command palette in the Ctrl/⌘+K box. Run a tool, a selection action and a setting; a locked
// one says why; ">" shows commands only; pins and recents over a reload; cancel changes nothing and gives the focus
// back. At 1280 px in English and 390 px by touch in Swedish. bun test/browser/commands.ts   Screenshots: SHOTS.
import { answerAsks } from './ask.ts';
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, track, type Page } from './guard.ts';
import { closeSettings } from './sections.ts';

deadline(240000);
const dir = await mkdtemp(join(tmpdir(), 'commands-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.SHOTS;
if (shots) await mkdir(shots, { recursive: true });
await writeFile(join(dir, 'house.yaml'), `house: Palette
site: {ground: false}
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
      - {from: [5, 0], to: [5, 6], openings: [{type: door, offset: 2}]}
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0, 0, 5, 6]]}
      - {key: hall, name: Hall, rects: [[5, 0, 8, 6]]}
    furniture:
      - {id: sofa, type: sofa, name: Blue sofa, at: [2, 2], rot: 0}
    lamps:
      - {id: hall_lamp, name: Hall lamp, kind: ceiling, at: [6.5, 3]}
  - id: upper
    name: Upper floor
    z: 2.8
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
`);
const server = serveEditor(() => new Map([['palette', dir]]));
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });

async function open(width: number, height: number, language = 'en', touch = false): Promise<Page> {
  const context = await browser.newContext({ viewport: { width, height }, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
  await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), language);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/ha/**', (r) => r.fulfill({ status: 404, body: '{}' }));   // never a real Home Assistant
  await page.goto(server.url + '?example=palette&view=plan');
  await ready(page);
  return page;
}
const ready = async (page: Page) => {
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
};
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
const palette = async (page: Page, q = '') => {
  await page.keyboard.press('Control+k');
  await page.locator('#find-input').waitFor();
  await page.locator('#find-input').fill(q);
};
const row = (page: Page, id: string) => page.locator(`#find .cmd-row[data-command="${id}"]`).first();
const commands = (page: Page) => page.locator('#find .cmd-row').evaluateAll((l) => l.map((e) => (e as HTMLElement).dataset.command!));
const sectionIds = (page: Page, title: string) => page.locator(`#find .cmd-list[aria-label="${title}"] .cmd-row`).evaluateAll((l) => l.map((e) => (e as HTMLElement).dataset.command!));
const boxes = (page: Page) => page.locator('#find').count();
const stored = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('home-studio:commands') ?? '{"pins":[],"recent":[]}') as { pins: string[]; recent: string[] });
const tool = (page: Page) => page.evaluate(() => document.querySelector('#tools [data-tool].on')?.getAttribute('data-tool'));
const yaml = (page: Page) => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const toast = (page: Page) => page.locator('#toast').innerText();
const focused = (page: Page) => page.evaluate(() => document.activeElement === (window as any).studio.vp.renderer.domElement ? 'canvas'
  : (document.activeElement as HTMLElement)?.id || (document.activeElement as HTMLElement)?.tagName || '');
const sofa = (page: Page) => page.evaluate(() => {
  const { ed } = (window as any).studio;
  ed.select(ed.selectionFrom({ uid: 'sofa' }) ?? ed.selectionFrom({ src: 'ground.furniture[0]' }));
  return ed.selected.length;
});
const rot = (page: Page) => page.evaluate(() => (window as any).studio.ed.raw.floors[0].furniture[0].rot as number);

try {
  const page = await open(1280, 860);

  // --- an empty box lists the kinds of commands (#752); a tool by its name, run with Enter ----------------------------
  await palette(page);
  assert.ok(await page.locator('#find .cmd-kind').count() >= 9);
  assert.equal(await page.locator('#find .cmd-list[aria-label=Recent]').count(), 0);
  await page.locator('#find-input').fill('walls');
  assert.equal((await commands(page))[0], 'tool:walls');
  assert.match(await row(page, 'tool:walls').innerText(), /Walls[\s\S]*Tools[\s\S]*L/);
  await shot(page, '1280-walls');
  await page.keyboard.press('Enter');
  assert.equal(await boxes(page), 0);
  assert.equal(await tool(page), 'walls');
  assert.deepEqual((await stored(page)).recent, ['tool:walls']);

  // --- a selection action, with the reason when there is nothing to do it to ----------------------------------------
  await palette(page, 'select tool');
  await page.keyboard.press('Enter');
  assert.equal(await tool(page), 'select');
  await palette(page, 'turn 90');
  assert.equal(await row(page, 'turn').getAttribute('aria-disabled'), 'true');
  assert.match(await row(page, 'turn').innerText(), /Select one piece of furniture, one roof or one garden shape first/);
  await page.keyboard.press('Escape');
  assert.equal(await sofa(page), 1);
  await palette(page);
  const suggested = await sectionIds(page, 'For the selection');
  assert.ok(suggested.includes('turn') && suggested.includes('duplicate'), String(suggested));
  await page.locator('#find-input').fill('turn 90');
  await page.keyboard.press('Enter');
  await ready(page);
  assert.equal(await rot(page), 90);
  assert.deepEqual((await stored(page)).recent, ['turn', 'tool:select', 'tool:walls']);

  // --- a setting ----------------------------------------------------------------------------------------------------
  await palette(page, 'dark theme');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
  await palette(page, 'light theme');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');

  // --- a locked one says why, stays in the box, changes nothing and is not remembered --------------------------------
  await sofa(page);
  await palette(page, 'lock');
  await row(page, 'lock').click();
  await ready(page);
  await sofa(page);
  const before = await yaml(page), recents = (await stored(page)).recent;
  await palette(page, 'turn 90');
  assert.equal(await row(page, 'turn').getAttribute('aria-disabled'), 'true');
  assert.match(await row(page, 'turn').innerText(), /Locked\. Unlock it to change it\./);
  await page.keyboard.press('Enter');
  assert.match(await toast(page), /Locked/);
  assert.equal(await boxes(page), 1);
  await shot(page, '1280-locked');
  // those that can run come first
  await page.locator('#find-input').fill('turn');
  const off = await page.locator('#find .cmd-row').evaluateAll((l) => l.map((e) => e.hasAttribute('aria-disabled')));
  assert.deepEqual(off, [...off].sort((a, b) => Number(a) - Number(b)));
  await page.keyboard.press('Escape');
  assert.equal(await yaml(page), before);
  assert.deepEqual((await stored(page)).recent, recents);
  await palette(page, 'unlock all');
  await page.keyboard.press('Enter');

  // --- ">" is commands only, everything listed; shortcuts agree with the shortcut sheet ------------------------------
  await palette(page, 'kitchen');
  assert.ok(await page.locator('#find [data-isolate]').count(), 'the house is still searched');
  await palette(page, 'lamps');
  assert.equal(await page.locator('#find .find-row').count(), 1);
  await page.locator('#find-input').fill('> lamps');
  assert.equal(await page.locator('#find .find-row').count(), 0);
  await page.locator('#find-input').fill('>');
  const all = await commands(page);
  for (const id of ['tool:walls', 'view:plan', 'view:floor', 'render', 'floor:upper', 'site', 'layer:walls', 'tab:materials', 'menu-new', 'open', 'menu-save', 'export-drawing',
    'undo', 'redo', 'fit', 'tool:measure', 'theme:dark', 'language:sv', 'units:cm', 'turn', 'delete', 'help', 'missing', 'place-devices', 'grid', 'example:palette']) assert.ok(all.includes(id), id);
  assert.equal(new Set(all).size, all.length, 'no command is listed twice');
  // every labelled shortcut of the sheet is either a command showing the same keys, or a gesture or a canvas key
  const shown = Object.fromEntries(await page.locator('#find .cmd-row').evaluateAll((l) => l.map((e) => [(e as HTMLElement).dataset.command!, e.querySelector('kbd')?.textContent ?? ''])));
  const { SHORTCUTS } = await import('../../src/app/shortcuts.ts');
  // shortcut id → command id; the rest of the sheet are gestures and keys that mean nothing from a list
  const SAME: Record<string, string> = { furniture: 'tool:furniture', whole: 'whole', surroundings: 'surroundings', fit: 'fit', 'fit-selection': 'frame', 'fit-house': 'fit-house',
    'look:back': 'look-back', 'look:forward': 'look-forward', 'zoom-in': 'zoom-in', 'sel:type': 'sel:type', 'sel:hide': 'hide', 'sel:lock': 'lock', 'sel:restore': 'restore',
    delete: 'delete', turn: 'turn', 'point:remove': 'remove-point', 'flip-door': 'flip-hinge', copy: 'copy', duplicate: 'duplicate', open: 'open', save: 'menu-save', undo: 'undo', help: 'help', site: 'site', xray: 'xray' };
  Object.assign(SAME, { 'view-back': 'camera-back', 'view-forward': 'camera-forward', 'zoom-out': 'zoom-out', 'sel:room': 'sel:room', 'sel:isolate': 'isolate' });
  const NOT_COMMANDS = /^(draw:|bar:|cam:|canvas:|diff:|point:edit$|sel:(add|surface|box|next)$|floor$|nudge$|clearance$|deselect$|find$|task$)/;
  for (const s of SHORTCUTS.filter((x) => x.label)) {
    const id = /^(tool|view):/.test(s.id) ? s.id : SAME[s.id];
    if (!id) { assert.match(s.id, NOT_COMMANDS, `no command for the shortcut ${s.id}`); continue; }
    assert.ok(id in shown, `missing command ${id}`);
    const first = /\[([^\]]+)\]/.exec(s.show)?.[1] ?? '';     // no key: the four tools of #575
    assert.ok(shown[id]!.includes(first), `${id} shows “${shown[id]}”, the sheet “${s.show}”`);
  }
  await shot(page, '1280-all');
  await page.keyboard.press('Escape');

  // --- the lights without a Home Assistant link -----------------------------------------------------------------------
  await palette(page, 'unbound lights');
  assert.equal((await commands(page))[0], 'missing');
  await page.keyboard.press('Enter');
  await page.locator('#house-settings .missing .missing-cat[data-category=lamps]').waitFor();
  await closeSettings(page);

  // --- pins: by keyboard; recents and pins stay over a reload ----------------------------------------------------------
  await palette(page, 'fit the floor');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).title), 'Pin Fit the floor');
  await page.keyboard.press('Enter');
  assert.deepEqual((await stored(page)).pins, ['fit']);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-pressed')), 'true', 'the star keeps the focus');
  await page.keyboard.press('Escape');
  const kept = await stored(page);
  await page.reload();
  await ready(page);
  await palette(page);
  assert.deepEqual(await sectionIds(page, 'Pinned'), ['fit']);
  assert.deepEqual(await sectionIds(page, 'Recent'), kept.recent.filter((id) => id !== 'fit').slice(0, 5));
  assert.ok(kept.recent.length <= 8);
  await shot(page, '1280-empty');
  // Home and End move between rows
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('End');
  const last = await page.evaluate(() => (document.activeElement as HTMLElement).dataset.command);
  await page.keyboard.press('Home');
  assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.command), 'fit');
  assert.notEqual(last, 'fit');
  await page.keyboard.press('Escape');

  // --- cancel: nothing changes, the focus goes back ------------------------------------------------------------------------
  await page.evaluate(() => (window as any).studio.vp.renderer.domElement.focus());
  const text = await yaml(page);
  await palette(page, 'delete');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  assert.equal(await focused(page), 'canvas');
  assert.equal(await yaml(page), text);
  assert.deepEqual(await stored(page), kept);
  await page.locator('#help-button').focus();
  await palette(page, 'undo');
  await page.keyboard.press('Escape');
  assert.equal(await focused(page), 'help-button');
  // a command that opens something keeps its own focus, and gives it back
  await palette(page, 'keyboard shortcuts');
  await page.keyboard.press('Enter');
  await page.locator('#help').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await focused(page), 'help-button');
  // "no" to "discard the changes?" is a cancelled command: the list keeps its order
  await sofa(page);
  await palette(page, 'duplicate');
  await page.keyboard.press('Enter');
  await ready(page);
  const order = (await stored(page)).recent;
  const ask = await answerAsks(page, false);
  await palette(page, 'open example palette');
  await row(page, 'example:palette').click();
  await ask.until(1);
  assert.deepEqual((await stored(page)).recent, order);
  await palette(page, 'undo');
  await page.keyboard.press('Enter');
  await ready(page);

  // --- broken and unknown stored values ------------------------------------------------------------------------------------
  await page.evaluate(() => localStorage.setItem('home-studio:commands', '{"pins":["gone","fit"],"recent":7}'));
  await palette(page);
  assert.deepEqual(await sectionIds(page, 'Pinned'), ['fit']);
  await page.evaluate(() => localStorage.setItem('home-studio:commands', '{nonsense'));
  await page.locator('#find-input').fill(' ');
  assert.equal(await page.locator('#find .cmd-list[aria-label=Pinned]').count(), 0);
  await page.context().close();

  // --- no house yet: the commands are still there ----------------------------------------------------------------------
  const start = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  start.on('pageerror', (e) => errors.push(e.message));
  await start.goto(String(server.url));
  await start.locator('#new-house').waitFor();
  await start.waitForFunction(() => !!(window as any).studio);
  await palette(start);
  assert.deepEqual((await sectionIds(start, 'Suggestions')).slice(0, 2), ['menu-new', 'open']);
  await start.locator('#find-input').fill('walls');
  assert.equal(await row(start, 'tool:walls').getAttribute('aria-disabled'), 'true');
  assert.match(await row(start, 'tool:walls').innerText(), /Open a house first/);
  await start.keyboard.press('Escape');
  await start.close();

  // --- a phone, in Swedish, by touch ---------------------------------------------------------------------------------------
  const phone = await open(390, 780, 'sv', true);
  await phone.locator('#find-button').tap();
  await phone.locator('#find-input').fill('vaggar');
  assert.equal((await commands(phone))[0], 'tool:walls');
  assert.match(await row(phone, 'tool:walls').innerText(), /Väggar[\s\S]*Verktyg/);
  await shot(phone, '390-sv-walls');
  await phone.locator('#find .cmd-pin[data-pin="tool:walls"]').tap();
  assert.deepEqual((await stored(phone)).pins, ['tool:walls']);
  await row(phone, 'tool:walls').tap();
  assert.equal(await boxes(phone), 0);
  assert.equal(await tool(phone), 'walls');
  // the English name finds it too
  await phone.locator('#find-button').tap();
  await phone.locator('#find-input').fill('> furniture');
  assert.ok((await commands(phone)).includes('tool:furniture'));
  await phone.locator('#find-input').fill('vänd gångjärn');
  assert.match(await row(phone, 'flip-hinge').innerText(), /Markera en dörr först/);
  await row(phone, 'flip-hinge').tap({ force: true });      // aria-disabled: still tappable, to say why
  assert.match(await toast(phone), /Markera en dörr först/);
  await shot(phone, '390-sv-reason');
  await phone.locator('#find-input').fill('');
  assert.deepEqual(await sectionIds(phone, 'Fästa'), ['tool:walls']);
  await shot(phone, '390-sv-empty');
  const fits = await phone.evaluate(() => {
    const out = document.querySelector<HTMLElement>('#find-out')!, box = document.querySelector('#find')!.getBoundingClientRect();
    return { over: out.scrollWidth - out.clientWidth, left: box.left, right: box.right, small: [...document.querySelectorAll('#find .cmd-item button')].filter((b) => b.getBoundingClientRect().height < 34).length };
  });
  assert.ok(fits.over <= 0 && fits.left >= 0 && fits.right <= 390 && !fits.small, JSON.stringify(fits));
  await phone.locator('#find-close').tap();
  assert.equal(await boxes(phone), 0);

  assert.deepEqual(errors, []);
  console.log('commands: ok');
} finally {
  await browser.close();
  server.stop(true);
}
