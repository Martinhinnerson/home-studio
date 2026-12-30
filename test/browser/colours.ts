// The Colours of what is selected (#999): a row for each part that takes a colour, on a cabinet, a sofa, a stair, a
// door, a deck and an outer wall; a change is one undo step, Reset takes the key away, comments stay. At 1280 and
// 390 px, one part in Swedish. Run with bun run test:colours. SHOTS=<folder> saves pictures.
import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor } from './guard.ts';

deadline(200000);
const HOUSE = `house: Colours # kept
site:
  ground: false
  roofs: [{name: Roof, type: gable, floor: main}]
  features:
    - {type: deck, points: [[0, 7], [4, 7], [4, 9], [0, 9]], height: 0.4, name: Deck}
floors:
  - id: main
    name: Main
    z: 0
    facade: brick
    walls:
      - {id: s, from: [0, 0], to: [9, 0], outer: true} # south
      - {id: e, from: [9, 0], to: [9, 6], outer: true}
      - {id: n, from: [9, 6], to: [0, 6], outer: true}
      - {id: w, from: [0, 6], to: [0, 0], outer: true}
      - {id: a, from: [5, 0], to: [5, 6], openings: [{type: door, offset: 1, width: 0.9}]}
    rooms:
      - {key: living, name: Living, rects: [[0, 0, 5, 6]]}
    stairs:
      - {rect: [7.8, 1, 8.8, 4.5], rise: 2.6, railing: left}
    furniture:
      # the cabinet over the counter
      - {type: box, model: kitchenCabinetUpper, at: [2, 0.4], z: 1.5, size: [0.8, 0.35, 0.7], name: Cabinet, metal: brass}
      - {type: sofa, at: [2, 4], name: Sofa}
      - {type: sofa, at: [2, 5.2], name: Sofa two, material: "#336699"}
      - {type: tv, at: [4, 1], name: TV}
`;
const folder = await mkdtemp(join(tmpdir(), 'colours-'));
await Bun.write(join(folder, 'house.yaml'), HOUSE);
const server = serveEditor(() => new Map([['colours', folder]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(async (error) => { server.stop(true); await rm(folder, { recursive: true }); throw error; });

async function open(width: number, height: number, language = 'en') {
  const context = await browser.newContext({ viewport: { width, height }, locale: 'en' });
  await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), language);
  const page = await context.newPage(), errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url + '?example=colours&view=plan&floor=main');
  await page.waitForFunction(() => (window as any).studio?.ed.ready && !(window as any).studio.ed.building);
  /** a piece by its place in the list (selected by uid, as a click does), anything else by its place in the file */
  const select = async (...what: (number | string)[]) => {
    await page.evaluate(({ what, list }) => {
      const { ed } = (window as any).studio;
      const all = what.map((w) => ed.selectionFrom(typeof w === 'number' ? { uid: ed.house.floors[0][list].at(w).uid } : w.includes(':') ? { uid: w } : { src: w }));
      ed.select(all[0], all.slice(1));
    }, { what, list: 'furniture' });
    await page.waitForFunction(() => !!(window as any).studio.ed.selection);
    if (width < 800) await page.locator('#properties, #panel').first().scrollIntoViewIfNeeded();
  };
  const row = (part: string) => page.locator(`#panel-body [data-colour-part="${part}"]`);
  const parts = () => page.locator('#panel-body [data-colour-part]').evaluateAll((all) => all.map((r) => (r as HTMLElement).dataset.colourPart));
  const labels = () => page.locator('#panel-body [data-colour-part] label').allInnerTexts();
  const shot = async (name: string) => {
    if (!process.env.SHOTS) return;
    await page.waitForFunction(() => (window as any).studio.ed.ready && !(window as any).studio.ed.building);
    await page.waitForFunction(() => {          // drawing the panel again may put its scroll back: until it stays in view
      document.querySelector('#toast')?.classList.add('hidden');
      const r = document.querySelector('#panel-body [data-colour-part]')!, box = r.getBoundingClientRect(), w = window as any;
      const inView = box.top > 100 && box.bottom < innerHeight - 40;
      if (!inView) r.scrollIntoView({ block: 'center' });
      w.steady = inView ? (w.steady ?? 0) + 1 : 0;
      return w.steady > 20 && !(w.steady = 0);
    });
    await page.screenshot({ path: join(process.env.SHOTS, `${name}-${width}.png`) });
  };
  const text = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  const raw = () => page.evaluate(() => (window as any).studio.ed.raw);
  const undo = () => page.evaluate(() => (window as any).studio.ed.undo());
  const put = async (part: string, value: string) => { const f = row(part).locator('input[type=text]').first(); await f.fill(value); await f.press('Enter'); };
  return { context, page, errors, select, row, parts, labels, shot, text, raw, undo, put };
}

try {
  for (const [width, height] of [[1280, 900], [390, 780]] as const) {
    const s = await open(width, height), before = await s.text();

    // a wall cabinet: fronts, handles; the handles are its own, the fronts are not
    await s.select(0);
    await s.row('frame').waitFor();
    assert.ok((await s.parts()).includes('metal'));
    assert.equal(await s.page.locator('#panel-body [data-inherit="material"]:not([data-colour-part])').count(), 0, 'no second Material row that does nothing');
    assert.equal(await s.row('frame').locator('.inh-reset').count(), 0);
    assert.equal(await s.row('metal').locator('.inh-reset').count(), 1);
    await s.shot('cabinet');
    await s.put('frame', '#7a8f6a');
    await s.row('frame').locator('.inh-reset').waitFor();
    assert.equal((await s.raw()).floors[0].furniture[0].material, '#7a8f6a');
    await s.shot('cabinet-painted');
    await s.undo();
    assert.equal(await s.text(), before, 'one change, one undo step');
    await s.row('metal').locator('.inh-reset').click();
    await s.page.waitForFunction(() => !document.querySelector('#panel-body [data-colour-part="metal"] .inh-reset'));
    assert.equal('metal' in (await s.raw()).floors[0].furniture[0], false);
    assert.ok((await s.text()).includes('# the cabinet over the counter'));
    await s.undo();

    // a sofa, then two of them
    await s.select(1);
    await s.row('fabric').waitFor();
    await s.shot('sofa');
    await s.select(1, 2);
    const shared = (await s.parts())[0]!;
    assert.ok(shared, 'the parts both have');
    await s.put(shared, 'oak');
    await s.page.waitForFunction(() => (window as any).studio.ed.doc.toString().split('oak').length === 3);
    await s.undo();
    assert.equal(await s.text(), before);

    // a stair, a door, a deck and an outer wall
    await s.select('main.stairs[0]');
    await s.row('railing').waitFor();
    await s.put('railing', '#222222');
    assert.equal((await s.raw()).floors[0].stairs[0].railing_material, '#222222');
    await s.shot('stair');
    await s.undo();
    await s.select('main.walls[4].openings[0]');
    await s.put('leaf', '#c0392b');
    assert.equal((await s.raw()).floors[0].walls[4].openings[0].door.material, '#c0392b');
    await s.shot('door');
    await s.undo();
    await s.select('main.walls[0]');
    await s.put('plinth', 'concrete');
    assert.equal((await s.raw()).floors[0].walls[0].plinth, 'concrete');
    await s.shot('wall');
    await s.undo();
    await s.select('main.walls[0]', 'main.walls[1]');      // two outer walls: one row, one change for both
    await s.put('plinth', 'concrete');
    assert.deepEqual((await s.raw()).floors[0].walls.map((w: any) => w.plinth ?? null), ['concrete', 'concrete', null, null, null]);
    await s.undo();
    await s.select('main.walls[4]');
    assert.deepEqual(await s.parts(), [], 'an inner wall has no plinth');
    await s.select('site:deck:deck');
    await s.put('sides', '#444444');
    assert.equal((await s.raw()).site.features[0].sides, '#444444');
    await s.shot('deck');
    await s.undo();
    assert.equal(await s.text(), before);
    await s.select(3);
    assert.deepEqual(await s.parts(), [], 'a TV has no colour to change');
    const wide = await s.page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(wide <= 0, 'nothing sticks out to the side');
    assert.deepEqual(s.errors, []);
    await s.context.close();
    console.log(`colours at ${width}px passed`);
  }
  const sv = await open(1280, 900, 'sv');
  await sv.select(0);
  await sv.row('frame').waitFor();
  const said = await sv.labels();
  assert.ok(said.includes('Luckor') && said.includes('Handtag'), said.join(', '));
  await sv.shot('sv-cabinet');
  assert.deepEqual(sv.errors, []);
  await sv.context.close();
} finally {
  await browser.close();
  server.stop(true);
  await rm(folder, { recursive: true });
}
