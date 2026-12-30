// Paint colours what is clicked (#994, #996, #997, #998): cabinets, sofas, beds, a joined worktop, doors, stairs and roofs
// in copies of the example houses. Each click changes the drawn colour in one step that Undo takes back. A television,
// and a lamp are left as they were, with the reason. Window frames change in the whole house, after a question (#1009).
// What a click will do is told before it (#1005). What was painted is there after Save and a reload.
import { strict as assert } from 'node:assert';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { answerAsks } from './ask.ts';
import { chromium, deadline, serveEditor, stepTimeout, type Page } from './guard.ts';

deadline(240000);
stepTimeout(60000);
const RED = '#c0392b', shots = process.env.SHOT_DIR ?? process.env.KEEP_PNG;
const temp = mkdtempSync(join(tmpdir(), 'hs-paint-all-'));
process.env.HOME_STUDIO_CONFIG = join(temp, 'config');
const dirs = new Map(['city-apartment', 'hillside-house', 'small-villa'].map((name) => [name, join(temp, name)]));
for (const [name, dir] of dirs) cpSync(join(import.meta.dir, '../../examples', name), dir, { recursive: true });
// three cabinets side by side under one worktop: the apartment's own kitchen is one thing
const file = join(dirs.get('city-apartment')!, 'house.yaml'), mark = '      # dining between the sofa';
const own = readFileSync(file, 'utf8');
assert(own.includes(mark));
writeFileSync(file, own.replace(mark, [0, 1, 2].map((i) => `      - {type: kitchen_unit, unit: base_door, run: test, at: [${(1.2 + i * 0.6).toFixed(1)}, 3.4], size: [0.6, 0.635, 0.9], name: Unit ${i + 1}}\n`).join('') + mark));
// a ramp, which no example has, and no window frame material of the house's own
const villa = join(dirs.get('small-villa')!, 'house.yaml'), garden = readFileSync(villa, 'utf8');
assert(/^site:$/m.test(garden) && !/^  ramps:/m.test(garden));
writeFileSync(villa, garden.replace(/^  frame: .*\n/m, '').replace(/^site:$/m, 'site:\n  ramps: [{name: Test ramp, points: [[15, -4], [15, 1]], levels: [0, -0.5], width: 3}]'));

const server = serveEditor(() => dirs);
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch((e) => { server.stop(true); throw e; });
const errors: string[] = [];

/** What a click should hit: the thing with this name, or what the 3D view calls the object. */
type What = { name?: string; src?: string; role?: string; over?: boolean; /** built with the wall, or a thing of its own on it */ wall?: boolean; /** the material there */ mat?: string };
const settled = (page: Page) => page.waitForFunction(() => (window as any).studio?.ed.ready && !(window as any).studio.ed.error);
const text = (page: Page) => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const steps = (page: Page) => page.evaluate(() => (window as any).studio.ed.history.steps.done.length as number);
const said = (page: Page) => page.evaluate(() => { const t = document.querySelector<HTMLElement>('#toast')!; return t.classList.contains('hidden') ? '' : t.innerText; });
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }); };

/** The screen point well inside the visible part of a thing. */
async function find(page: Page, what: What): Promise<[number, number]> {
  const look = (N = 14) => page.evaluate(([w, N]) => {
    const { vp, ed } = (window as any).studio, r = vp.el.getBoundingClientRect();
    const hits = (e: any) => (w.over ? !!e.over : !e.over) && (!w.role || e.role === w.role) && (!w.src || new RegExp(w.src).test(String(e.src ?? '')))
      && (!w.name || (e.uid && ed.doc.findItem(String(e.uid))?.item.name === w.name));
    // only where the thing is drawn, on a coarse net: a pick in a house with much ground takes its time
    // (`wallPart` is what a pick says; an object drawn for all walls has no `src`)
    for (const o of vp.objectsWhere((e: any) => hits(e) && (w.wall === undefined || !e.src === w.wall))) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      o.updateWorldMatrix(true, true);
      o.traverse((m: any) => {
        if (!m.geometry) return;
        m.geometry.computeBoundingBox();
        const { min, max } = m.geometry.boundingBox;
        for (let c = 0; c < 8; c++) {
          const v = min.clone().set(c & 1 ? max.x : min.x, c & 2 ? max.y : min.y, c & 4 ? max.z : min.z).applyMatrix4(m.matrixWorld).project(vp.camera);
          const x = r.left + (v.x + 1) / 2 * r.width, y = r.top + (1 - v.y) / 2 * r.height;
          x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        }
      });
      x0 = Math.max(x0, r.left + 6); y0 = Math.max(y0, r.top + 6); x1 = Math.min(x1, r.right - 6); y1 = Math.min(y1, r.bottom - 6);
      if (!(x1 > x0 && y1 > y0)) continue;
      const at = (i: number, k: number): [number, number] => [Math.round(x0 + (x1 - x0) * (i + 0.5) / N), Math.round(y0 + (y1 - y0) * (k + 0.5) / N)], found = new Set<string>();
      for (let i = 0; i < N; i++) for (let k = 0; k < N; k++) {
        const [x, y] = at(i, k), el = document.elementFromPoint(x, y);
        if (!el || !(el === vp.el || vp.el.contains(el))) continue;
        const h = vp.pick({ clientX: x, clientY: y });
        if (h && hits(h.extras) && (!w.mat || h.mat === w.mat) && (w.wall === undefined || !!h.extras.wallPart === w.wall)) found.add(`${i},${k}`);
      }
      // the point with the most of the thing round it
      let best: [number, number] | null = null, score = -1;
      for (const f of found) {
        const [i, k] = f.split(',').map(Number) as [number, number];
        const n = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([a, b]) => found.has(`${i + a!},${k + b!}`)).length;
        if (n > score) { score = n; best = at(i, k); }
      }
      if (best) return best;
    }
    return null;
  }, [what, N] as const);
  // another level's parts are shown from the next drawn frame on
  let at = await look();
  for (const end = Date.now() + 10000; !at && Date.now() < end; at = await look()) await page.waitForTimeout(100);
  at ??= await look(70);      // all window frames are one object as large as the house: thin, on a finer net
  if (!at) await shot(page, 'not-found');
  assert(at, `${JSON.stringify(what)} is on the screen`);
  return at;
}
/** Is the thing at this point drawn with this colour anywhere? All its objects count: a door is a leaf and a handle. */
const drawn = (page: Page, src: string, colour: string) => page.evaluate(([src, colour]) => {
  const { vp } = (window as any).studio;
  let yes = false;
  for (const o of vp.objectsWhere((e: any) => e.src === src || (e.over && `over:${e.over.join()}` === src))) o.traverse((m: any) => { for (const x of [m.material].flat()) if (x?.color && `#${x.color.getHexString()}` === colour) yes = true; });
  return yes;
}, [src, colour] as const);

async function open(name: string, query: string): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    const w = window as any;
    const handle: any = { name: 'house.yaml', kind: 'file', isSameEntry: async (h: unknown) => h === handle, getFile: async () => new Blob([w.saved ?? '']),
      createWritable: async () => { let t = ''; return { write: async (x: string) => { t = x; }, close: async () => { w.saved = t; } }; } };
    w.showSaveFilePicker = async () => handle;
  });
  await page.goto(`${server.url}?example=${name}${query}`);
  await settled(page);
  await arm(page);
  return page;
}
async function arm(page: Page): Promise<void> {
  await page.evaluate(() => document.querySelector<HTMLElement>('#tools [data-tool=paint]')!.click());
  await page.waitForSelector('.paint-picker');
  await page.evaluate((c) => { (window as any).studio.tools.paint.material = c; }, RED);
}
async function click(page: Page, at: [number, number], modifiers: 'Shift'[] = []): Promise<string> {
  await page.evaluate(() => { const t = document.querySelector('#toast')!; t.textContent = ''; t.classList.add('hidden'); });
  for (const k of modifiers) await page.keyboard.down(k);
  await page.mouse.click(at[0], at[1]);
  for (const k of modifiers) await page.keyboard.up(k);
  await page.waitForFunction(() => { const t = document.querySelector<HTMLElement>('#toast')!; return !t.classList.contains('hidden') && !!t.textContent; });
  await settled(page);
  return said(page);
}
/** One click paints it: said, one step, drawn; Undo takes it back. */
async function paints(page: Page, label: string, what: What, message: RegExp, keep = false): Promise<void> {
  const at = await find(page, what), before = await text(page), n = await steps(page);
  const src = await page.evaluate(([x, y]) => { const e = (window as any).studio.vp.pick({ clientX: x, clientY: y }).extras; return e.over ? `over:${e.over.join()}` : String(e.src); }, at);
  assert.equal(await drawn(page, src, RED), false, `${label} is not red yet`);
  assert.match(await click(page, at), message, label);
  assert.notEqual(await text(page), before, `${label}: written`);
  assert.equal(await steps(page), n + 1, `${label}: one step`);
  await page.waitForFunction(() => (window as any).studio.ed.ready);
  assert.equal(await drawn(page, src, RED), true, `${label} is drawn red`);
  await shot(page, label);
  if (keep) return;
  await page.evaluate(() => (window as any).studio.ed.undo());
  await settled(page);
  assert.equal(await text(page), before, `${label}: one Undo takes it back`);
  assert.equal(await drawn(page, src, RED), false, `${label}: drawn as before`);
}
/** Nothing changes, and the reason is said. */
async function refuses(page: Page, label: string, what: What, message: RegExp): Promise<void> {
  const at = await find(page, what), before = await text(page), n = await steps(page), words = await click(page, at);
  assert.match(words, message, label);
  assert.doesNotMatch(words, /Painted|undefined/, label);
  assert.equal(await text(page), before, `${label}: nothing is written`);
  assert.equal(await steps(page), n, `${label}: no step`);
  await shot(page, label);
}

try {
  let page = await open('city-apartment', '&view=floor');
  await shot(page, '00-apartment');
  await paints(page, '01-wall-cabinet', { name: 'Wall cabinet 2' }, /Painted Wall cabinet 2/);
  await paints(page, '02-sofa', { name: 'Sofa' }, /Painted Sofa/);
  await paints(page, '03-bed', { name: 'Bed' }, /Painted Bed/);
  await paints(page, '04-worktop', { over: true }, /Painted the worktop/);
  await paints(page, '05-door', { src: 'openings', role: 'door' }, /Painted the door/);
  await refuses(page, '06-tv', { src: 'devices\\[0\\]' }, /colour/);
  await refuses(page, '07-lamp', { role: 'lamp' }, /colour/);

  // window frames: a question first, then every one of them, in one step; this house has a material for them
  const frames = (colour: string) => page.evaluate((c) => { let yes = false; for (const o of (window as any).studio.vp.objectsWhere((e: any) => !e.src && e.role === 'window')) o.traverse((m: any) => { for (const x of [m.material].flat()) if (x?.color && `#${x.color.getHexString()}` === c) yes = true; }); return yes; }, colour);
  const ask = await answerAsks(page, false), as = await text(page), window1 = await find(page, { role: 'window', wall: true });
  await page.mouse.click(...window1);
  await ask.until(1);
  assert.match(ask.last(), /Change the colour of all window frames\?/);
  assert.equal(await text(page), as, 'Cancel changes nothing');
  ask.answer = true;
  assert.match(await click(page, window1), /Painted all window frames/);
  assert.equal(await frames(RED), true);
  await shot(page, '08-window');
  await page.evaluate(() => (window as any).studio.ed.undo());
  await settled(page);
  assert.equal(await text(page), as);
  assert.equal(await frames(RED), false);

  // skirting is drawn with the wall: its question comes, and the wall behind is not painted
  const board = await find(page, { wall: true, mat: 'trim' });
  ask.answer = false;
  await page.mouse.click(...board);
  await ask.until(3);
  assert.match(ask.last(), /Change the colour of all skirting and door frames\?/);
  assert.equal(await text(page), as, 'Cancel changes nothing, not the wall either');
  await shot(page, '08-skirting');
  ask.answer = true;
  assert.match(await click(page, board), /Painted all skirting and door frames/);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.raw.materials.trim.color), RED);
  await page.evaluate(() => (window as any).studio.ed.undo());
  await settled(page);
  assert.equal(await text(page), as);

  // blinds and curtains are only drawn with whole walls
  await page.evaluate(() => document.querySelector<HTMLElement>('#whole')!.click());
  await page.waitForFunction(() => (window as any).studio.vp.wholeWalls);
  await paints(page, '08-blind', { role: 'window', wall: false }, /Painted the blind or curtain/);
  await page.evaluate(() => document.querySelector<HTMLElement>('#whole')!.click());
  await page.waitForFunction(() => !(window as any).studio.vp.wholeWalls);

  // told before the click: the thing and its part, its parts in the panel, what Shift picks up, and why not
  const tag = (re: RegExp) => page.waitForFunction((s) => new RegExp(s).test(document.querySelector('.paint-tag:not([hidden])')?.textContent ?? ''), re.source);
  const cab = await find(page, { name: 'Wall cabinet 2' });
  await page.mouse.move(...cab);
  await tag(/^Wall cabinet 2 · Fronts$/);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.hovered?.label), 'Wall cabinet 2', 'outlined');
  assert.match(await page.locator('.pk-parts').innerText(), /Wall cabinet 2[\s\S]*Fronts[\s\S]*Handles/);
  await page.waitForFunction(() => (window as any).studio.tools.paint.tell.colour.shown > 0);      // in the new colour (#1010)
  await shot(page, '14-hover');
  // after the click it tells the new colour, with the pointer where it was
  await click(page, cab);
  await page.waitForFunction((c) => document.querySelector('.pk-parts li.on .pk-part-now')?.textContent === c, RED);
  await page.evaluate(() => (window as any).studio.ed.undo());
  await settled(page);
  await page.keyboard.down('Shift');
  await tag(/^Pick up /);
  await page.keyboard.up('Shift');
  await tag(/^Wall cabinet 2 · Fronts$/);
  await page.mouse.move(...await find(page, { src: 'devices\\[0\\]' }));
  await tag(/^TV has no colour to change\.$/);
  await shot(page, '15-hover-tv');
  await page.mouse.move(1200, 300);
  await page.waitForSelector('.paint-tag', { state: 'hidden' });

  // Shift-click picks up the colour a thing has now, also one from its component
  await click(page, await find(page, { name: 'Wall cabinet 1' }), ['Shift']);
  assert.equal(await page.evaluate(() => (window as any).studio.tools.paint.material), 'kitchen_blue');
  await page.evaluate((c) => { (window as any).studio.tools.paint.material = c; }, RED);

  // painted, saved and read again
  await paints(page, '09-kept', { name: 'Wall cabinet 2' }, /Painted/, true);
  await page.click('#save');
  await page.waitForFunction(() => typeof (window as any).saved === 'string' && !(window as any).studio.ed.dirty);
  const saved = await page.evaluate(() => (window as any).saved as string);
  assert.match(saved, /component: wall_cabinet.*Wall cabinet 2.*#c0392b/);
  writeFileSync(file, saved);
  await page.context().close();
  page = await open('city-apartment', '&view=floor');
  const src = await page.evaluate(([x, y]) => String((window as any).studio.vp.pick({ clientX: x, clientY: y }).extras.src), await find(page, { name: 'Wall cabinet 2' }));
  assert.equal(await drawn(page, src, RED), true, 'still red after a reload');
  await shot(page, '10-reloaded');
  await page.context().close();

  page = await open('hillside-house', '&view=floor&floor=garden');
  await paints(page, '11-stairs', { src: 'stairs' }, /Painted the (stairs|railing)/);
  await page.click('#floors [data-roof]');
  await page.waitForFunction(() => (window as any).studio.vp.roof);
  await settled(page);
  await arm(page);
  await paints(page, '12-roof', { role: 'roof' }, /Painted the roof/);
  assert.equal(await page.evaluate(() => (window as any).studio.vp.roof), true, 'Paint works on the roof level');
  // the same in the plan
  await page.click('#views [data-view=plan]');
  await page.waitForFunction(() => (window as any).studio.vp.mode === 'plan');
  await settled(page);
  const was = await text(page), at = await page.evaluate(() => {
    const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [x, y] = vp.toScreen([6, 4, 0]);
    return [x + r.left, y + r.top] as [number, number];
  });
  assert.match(await click(page, at), /Painted the roof/, 'a roof in the plan');
  assert.match(await text(page), /name: Main roof.*material: "?#c0392b/);
  await shot(page, '13-roof-plan');
  await page.evaluate(() => (window as any).studio.ed.undo());
  await settled(page);
  assert.equal(await text(page), was);
  await page.context().close();

  page = await open('small-villa', '&view=floor');
  await page.click('#floors [data-roof]');
  await page.waitForFunction(() => (window as any).studio.vp.roof);
  await paints(page, '16-dormer', { src: 'dormers\\[\\d+\\]$', role: 'roof' }, /Painted the dormer/);
  await page.click('#floors [data-site]');
  await page.waitForFunction(() => (window as any).studio.vp.site);
  await paints(page, '17-ramp', { src: 'ramps' }, /Painted the ramp/);
  // no frame material here: the same question makes one
  await answerAsks(page);
  await page.locator('#floors button', { hasText: /ground/i }).first().click();
  await page.waitForFunction(() => !(window as any).studio.vp.site);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.raw.materials?.frame), undefined);
  assert.match(await click(page, await find(page, { role: 'window', wall: true })), /Painted all window frames/);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.raw.materials.frame.color), RED);
  await shot(page, '18-window-new');
  await page.context().close();
  assert.deepEqual(errors, []);
  console.log('paint-everything: ok');
} finally {
  await browser.close().catch(() => {});
  server.stop(true);
  rmSync(temp, { recursive: true, force: true });
}
