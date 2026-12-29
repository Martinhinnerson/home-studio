// #935: one file, two houses. A planned part that replaces something: the planned house is shown first, its eye shows
// today's, never both at once in the plan, in 3D or under the pointer; what is replaced is marked in Contents and comes
// back from there; what a part replaces is set from its menu and from Search, one undo step each; the choice is kept over
// a reload and forgotten by Show everything; built, the old things can be deleted; 390 px in Swedish.
// bun test/browser/part-states.ts   Screenshots: SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { answerAsks } from './ask.ts';
import { chromium, deadline, serveEditor, track, type Page } from './guard.ts';
import { PLANNED_HOUSE } from '../fixtures/planned-house.ts';

deadline(200000);
const dir = await mkdtemp(join(tmpdir(), 'part-states-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.SHOTS;
if (shots) await mkdir(shots, { recursive: true });
await writeFile(join(dir, 'house.yaml'), PLANNED_HOUSE);
const server = serveEditor(() => new Map([['states', dir]]));
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });

const ready = async (p: Page) => {
  await p.waitForFunction(() => { const { ed } = (window as any).studio ?? {}; return ed?.ready && !ed.building && ed.lastBuild; }, null, { timeout: 90000 });
  await p.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
};
async function open(width: number, height: number, language = 'en', touch = false): Promise<Page> {
  const context = await browser.newContext({ viewport: { width, height }, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
  await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), language);
  const p = await context.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('dialog', (d) => void d.accept());
  await p.route('**/api/ha/**', (r) => r.fulfill({ status: 404, body: '{}' }));      // never a real Home Assistant
  await p.goto(server.url + '?example=states&view=plan');
  await ready(p);
  return p;
}
const shot = async (p: Page, name: string) => { if (shots) { await p.waitForTimeout(300); await p.screenshot({ path: join(shots, name + '.png') }); } };
const yaml = (p: Page) => p.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const selected = (p: Page) => p.evaluate(() => (window as any).studio.ed.selected.map((s: any) => s.uid ?? s.src ?? s.path.join('.')) as string[]);
const row = (p: Page, id: string) => p.locator(`.nav-row[data-id="${id}"]`);
const act = async (p: Page, id: string, what: string) => { await p.waitForTimeout(150); await row(p, id).hover(); await row(p, id).locator(`[data-act=${what}]`).click(); await ready(p); };
const menu = async (p: Page, what: string) => { await act(p, 'part:garden-room', 'part'); await p.locator(`.nav-part-menu [data-act=${what}]`).click(); await ready(p); };
/** What the plan and the 3D model hold, by uid or place. */
const drawn = (p: Page) => p.evaluate(() => {
  const plan = new Set([...document.querySelectorAll<SVGElement>('#plan-paper [data-src], #plan-paper [data-uid]')].map((e) => e.dataset.uid ?? e.dataset.src!)), model = new Set<string>();
  (window as any).studio.vp.model.traverse((o: any) => { for (const k of ['uid', 'src']) if (o.userData?.[k]) model.add(o.userData[k]); });
  return { plan: [...plan], model: [...model], walls: (window as any).studio.vp.floors[0].walls.length as number, drafting: !!(window as any).studio.vp.drafting };
});
const TODAY = ['old_cupboard', 'ground.rooms[0]', 'ground.rooms[1]'], PLANNED = ['island', 'ground.rooms[2]', 'ground.rooms[3]'];
async function shows(p: Page, planned: boolean, when: string): Promise<void> {
  const [on, off] = planned ? [PLANNED, TODAY] : [TODAY, PLANNED], d = await drawn(p);
  for (const what of d.drafting ? ['plan', 'model'] as const : ['model'] as const) {      // in 3D the plan waits
    for (const r of on) assert.ok(d[what].includes(r), `${when}: ${r} is in the ${what}`);
    for (const r of off) assert.ok(!d[what].includes(r), `${when}: ${r} is not in the ${what}`);
  }
  assert.equal(d.walls, planned ? 7 : 5, `${when}: the walls`);
}
/** What a click on the plan at a point takes. */
async function click(p: Page, x: number, y: number): Promise<string[]> {
  const at = await p.evaluate(([x, y]) => {
    const { vp } = (window as any).studio, v = vp.controls.target.clone().set(x, vp.floorZ(), -y!).project(vp.camera), r = vp.el.getBoundingClientRect();
    return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height];
  }, [x, y] as const);
  await p.mouse.click(at[0]!, at[1]!);
  await ready(p);
  return p.evaluate(() => (window as any).studio.ed.selected.map((s: any) => (s.kind === 'opening' ? `${s.path.join('/')}` : s.uid ?? s.src)) as string[]);
}
const command = async (p: Page, words: string, id: string) => {
  await p.keyboard.press('Control+k');
  await p.locator('#find-input').fill(words);
  await p.locator(`#find .cmd-row[data-command="${id}"]`).first().click();
  await ready(p);
};

try {
  const p = await open(1440, 900), ask = await answerAsks(p);
  await shows(p, true, 'at first');
  await p.locator('#panel-tabs [data-tab=tree]').click();
  await row(p, 'part:garden-room').waitFor();
  const whole = await yaml(p);
  assert.equal(whole, PLANNED_HOUSE);
  // nothing is hidden: the replaced things are said to be replaced
  assert.equal(await p.locator('.nav-everything').isVisible(), false);
  assert.equal(await row(p, 'level:ground').locator('.nav-note-of').innerText(), '', 'nothing on the floor counts as hidden');
  assert.match((await row(p, 'ground/living').getAttribute('aria-label'))!, /replaced by Garden room/);
  await shot(p, 'planned-plan-1440');

  // --- the doorway is there and the window is not; today it is the other way round ------------------------------------
  assert.deepEqual(await click(p, 8, 2.1), ['floors/0/walls/1/openings/1'], 'the doorway');
  await act(p, 'part:garden-room', 'eye');
  await shows(p, false, 'its eye');
  assert.deepEqual(await selected(p), [], 'what goes out is not selected');
  assert.deepEqual(await click(p, 8, 2.1), ['floors/0/walls/1/openings/0'], 'the window');
  assert.match((await row(p, 'part:garden-room').locator('[data-act=eye]').getAttribute('aria-label'))!, /^Show Garden room, without what it replaces$/);
  await shot(p, 'today-plan-1440');
  assert.equal(await yaml(p), whole, 'never in the file');

  // --- kept over a reload; Show everything brings the planned house back ----------------------------------------------------
  await p.reload();
  await ready(p);
  await p.waitForFunction(() => (window as any).studio.ed.states.off.length === 1, null, { timeout: 10000 });
  await ready(p);
  await shows(p, false, 'after a reload');
  await p.locator('#panel-tabs [data-tab=tree]').click();
  await p.locator('.nav-everything').click();
  await ready(p);
  await shows(p, true, 'Show everything');
  assert.equal(await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('home-studio:hidden:')).length), 0);

  // --- from Search, and from a replaced thing's own row --------------------------------------------------------------------------
  await command(p, 'today', 'house-today');
  await shows(p, false, 'Search: today');
  await command(p, 'planned', 'house-planned');
  await shows(p, true, 'Search: planned');
  await row(p, 'ground/living').locator('.nav-name').click();
  assert.deepEqual((await selected(p)).includes('ground.rooms[1]'), false, 'a thing that is out is not selected');
  await act(p, 'ground/living', 'eye');
  await shows(p, false, 'the eye of a replaced room');
  await act(p, 'part:garden-room', 'eye');

  // --- 3D, both -----------------------------------------------------------------------------------------------------------------------------
  await p.locator('#views').getByText('3D', { exact: true }).click();
  await ready(p);
  assert.equal((await drawn(p)).drafting, false);
  await shot(p, 'planned-3d-1440');
  await act(p, 'part:garden-room', 'eye');
  await shot(p, 'today-3d-1440');
  await act(p, 'part:garden-room', 'eye');

  // --- what it replaces is set from the menu: one undo step each --------------------------------------------------------------------
  const pick = (refs: string[]) => p.evaluate((l) => { const { ed } = (window as any).studio; const s = l.map((r) => (r.includes('[') ? ed.selectionFrom({ src: r }) : ed.selectionFrom({ uid: r }))); ed.select(s[0], s.slice(1)); }, refs);
  await pick(['sofa']);
  await menu(p, 'replace');
  assert.match(await yaml(p), /replaces: \[[^\]]*sofa/);
  assert.deepEqual(await selected(p), [], 'it went with the planned house');
  assert.ok(!(await drawn(p)).model.includes('sofa'));
  await p.keyboard.press('Control+z');
  await ready(p);
  assert.equal(await yaml(p), whole, 'one undo step');
  await pick(['island']);
  await menu(p, 'replace');
  assert.equal(await yaml(p), whole, 'a member cannot be replaced too');
  await menu(p, 'replaced');
  await shows(p, false, 'Select what it replaces');
  assert.ok((await selected(p)).includes('old_cupboard'));
  await pick(['old_cupboard']);
  await menu(p, 'keep');
  assert.doesNotMatch(await yaml(p), /replaces: \[[^\]]*old_cupboard/);
  await pick(['old_cupboard']);
  await command(p, 'replace', 'part-replaces:garden-room');
  assert.match(await yaml(p), /replaces: \[[^\]]*old_cupboard/);

  // --- built: no choice any more, and the old things can be deleted ---------------------------------------------------------------------
  await menu(p, 'built');
  await shows(p, true, 'built');
  await row(p, 'part:garden-room').hover();
  await act(p, 'part:garden-room', 'part');
  await p.locator('.nav-part-menu [data-act=clear]').waitFor();
  await shot(p, 'menu-built-1440');
  await p.locator('.nav-part-menu [data-act=clear]').click();
  await ask.until(1);
  await ready(p);
  assert.match(ask.last(), /Garden room replaced/);
  const cleared = await yaml(p);
  for (const gone of ['replaces', 'old_shed', 'old_cupboard', 'o-old', 'w-inner', 'r-living']) assert.doesNotMatch(cleared, new RegExp(gone), `${gone} left the file`);
  for (const left of ['island', 'o-new', 'r-open', 'w-x1', 'sofa']) assert.match(cleared, new RegExp(left), `${left} stays`);
  await p.keyboard.press('Control+z');
  await ready(p);
  assert.match(await yaml(p), /old_shed[\s\S]*replaces:/, 'one undo step');
  await p.context().close();

  // --- a phone, in Swedish -----------------------------------------------------------------------------------------------------------------------
  const m = await open(390, 844, 'sv', true);
  await shot(m, 'planned-plan-390');
  await m.locator('#panel-tabs [data-tab=tree]').tap();
  await row(m, 'part:garden-room').locator('.nav-name').tap();
  await ready(m);
  await row(m, 'part:garden-room').locator('[data-act=eye]').tap();
  await ready(m);
  await shows(m, false, 'on a phone');
  assert.match((await row(m, 'part:garden-room').locator('[data-act=eye]').getAttribute('aria-label'))!, /^Visa Garden room, utan det som ersätts$/);
  await shot(m, 'today-tree-390');
  await row(m, 'part:garden-room').locator('.nav-name').tap();          // selecting a part shows it
  await ready(m);
  await shows(m, true, 'selected on a phone');
  await row(m, 'part:garden-room').locator('[data-act=part]').tap();
  const box = (await m.locator('.nav-part-menu').boundingBox())!;
  assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.y >= 0 && box.y + box.height <= 844, `the menu is on the screen: ${JSON.stringify(box)}`);
  await shot(m, 'menu-390');
  await m.keyboard.press('Escape');
  await m.keyboard.press('Escape');
  await m.locator('#views [data-view=floor]').tap();
  const eye = async () => { await row(m, 'part:garden-room').locator('.nav-name').tap(); await ready(m); await row(m, 'part:garden-room').locator('[data-act=eye]').tap(); await ready(m); };
  const picture = async (name: string) => {                               // the panel folded, so that the house is seen
    const grip = m.locator('#sheet-handle');
    for (let i = 0; i < 3 && await grip.getAttribute('data-size') !== 'small'; i++) { await grip.tap(); await m.waitForTimeout(350); }
    await m.locator('#frame').tap();
    await m.waitForTimeout(700);
    await shot(m, name);
    await grip.tap();
    await m.waitForTimeout(350);
  };
  await ready(m);
  await shows(m, true, 'in 3D on a phone');
  await picture('planned-3d-390');
  await eye();
  await shows(m, false, 'in 3D on a phone');
  await picture('today-3d-390');

  assert.deepEqual(errors, []);
  console.log('part-states: ok');
} finally {
  await browser.close();
  await server.stop(true);
}
