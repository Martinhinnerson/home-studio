// #717: the built-in materials in Swedish (the Materials tab and the Paint field), found in both languages by name,
// kind and colour word; ids in the file never change; Enter on text that matches nothing says so.
// #723: painting in the plan says what was painted with what, with Undo, and shows it. SHOTS=<dir> saves screenshots.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, track, type Page } from './guard.ts';

deadline(200000);
const HOUSE = `house: Two rooms
site: {ground: false}
materials:
  sage: {name: Sage, color: "#8fae9c"}
floors:
  - id: g
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 4], outer: true}
      - {from: [8, 4], to: [0, 4], outer: true}
      - {from: [0, 4], to: [0, 0], outer: true}
      - {from: [4, 0], to: [4, 4]}
    rooms:
      - {key: kitchen, name: Kök, rects: [[0, 0, 4, 4]], floor: floor_tiles}
      - {key: living, name: Vardagsrum, rects: [[4, 0, 8, 4]], floor: wood_floor}
    furniture:
      - {id: sofa-1, type: sofa, name: "Soffa <b>1</b>", at: [6, 3.3]}
`;
const dir = mkdtempSync(join(tmpdir(), 'hs-matnames-'));
writeFileSync(join(dir, 'house.yaml'), HOUSE);
track(() => rmSync(dir, { recursive: true, force: true }));
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map([['two', dir]]));
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });

const settle = (p: Page) => p.waitForFunction(() => (window as any).studio?.ed.ready);
const raw = (p: Page) => p.evaluate(() => (window as any).studio.ed.raw);
const cards = (p: Page) => p.locator('.materials .card').evaluateAll((c) => c.map((x) => [(x as HTMLElement).dataset.material, x.querySelector('b')!.textContent]));
async function open(lang: 'en' | 'sv', width: number, height: number, query = '', dark = false): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width, height }, colorScheme: dark ? 'dark' : 'light', hasTouch: width < 500 })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(([l, d]) => { localStorage.setItem('home-studio:language', l as string); if (d) localStorage.setItem('home-studio:dark-canvas', '1'); }, [lang, dark]);
  await page.goto(`${server.url}?example=two&view=plan${query}`);
  await settle(page);
  return page;
}
const shot = async (p: Page, name: string) => { if (shots) await p.screenshot({ path: join(shots, name + '.png') }); };

try {
  const page = await open('sv', 1280, 800);
  await page.click('#panel-tabs [data-tab=materials]');
  const names = new Map(await cards(page) as [string, string][]);
  assert.deepEqual(['wood_floor', 'floor_tiles', 'brick', 'grass', 'sage'].map((id) => names.get(id)), ['Trägolv', 'Klinker', 'Tegel', 'Gräs', 'Sage'], 'Swedish names; the house keeps its own');
  await shot(page, 'materials-sv');
  const search = async (q: string) => { await page.fill('.materials input[type=search]', q); return (await cards(page)).map((c) => c[0]); };
  assert((await search('vit')).includes('wall'));
  assert((await search('trä')).includes('wood_floor'));
  assert((await search('sten')).includes('stone_tiles'));
  assert((await search('wood')).includes('wood_floor'), 'English is found too');
  const green = await search('grön');
  assert(green.includes('sage') && green.includes('grass') && !green.includes('wood_floor'), 'by colour, the house\'s own too');
  await shot(page, 'materials-sv-green');

  // the Paint field: Enter takes the first match, ids go to the tool; nothing that matches says so
  await page.keyboard.press('Escape');
  await page.click('#tools [data-tool=paint]');
  const field = page.locator('#paint-mat'), armed = () => page.evaluate(() => (window as any).studio.tools.paint.material);
  const type = async (text: string) => { await field.fill(text); await field.press('Enter'); };
  for (const [text, id, shown] of [['vit', 'white', 'Vit'], ['trägolv', 'wood_floor', 'Trägolv'], ['white', 'white', 'Vit'], ['Ek', 'oak', 'Ek']] as const) {
    await type(text);
    assert.deepEqual([await armed(), await field.inputValue()], [id, shown], text);
  }
  await field.fill('vit');
  await shot(page, 'paint-field-sv');
  await field.fill('zzz');
  assert.match(await page.locator('#paint-mat-list').innerText(), /Inga träffar/);
  await field.press('Enter');
  const said = page.locator('#panel .ctl-error:not(:empty)');
  assert.match(await said.innerText(), /Inget material ”zzz”/);
  assert.equal(await page.locator('#paint-mat-list').isVisible(), false, 'the list does not cover the message');
  assert.equal(await armed(), 'oak');
  await shot(page, 'paint-none-sv');

  // #723: what was painted with what, with Undo; the sofa shows its colour in the plan
  const at = (p: Page, x: number, y: number) => p.evaluate(([x, y]) => {
    const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [sx, sy] = vp.toScreen([x, y, vp.floorZ()]);
    return { x: sx + r.left, y: sy + r.top };
  }, [x, y]);
  const click = async (p: Page, x: number, y: number) => { const s = await at(p, x, y); if (await p.evaluate(() => innerWidth < 500)) await p.touchscreen.tap(s.x, s.y); else await p.mouse.click(s.x, s.y); await settle(p); };
  const toast = page.locator('#toast'), tints = (p: Page) => p.locator('#viewport [data-uid="sofa-1"] [data-tint]').count();
  await type('#b5533c');
  assert.equal(await tints(page), 0);
  await click(page, 6, 3.3);
  assert.match(await toast.innerText(), /^Målade Soffa <b>1<\/b> med #b5533c\s+Ångra$/);
  assert.equal((await raw(page)).floors[0].furniture[0].material, '#b5533c');
  assert(await tints(page) > 0, 'the plan shows the colour');
  assert.match(await page.locator('#viewport [data-uid="sofa-1"] [data-tint]').first().getAttribute('fill') ?? '', /rgb\(181,83,60\)/);
  await shot(page, 'painted-sofa-sv');
  await toast.locator('button').click();
  await settle(page);
  assert.equal((await raw(page)).floors[0].furniture[0].material, undefined, 'Undo in the message');
  assert.equal(await tints(page), 0);

  await type('ek');
  await click(page, 6, 1);
  assert.match(await toast.innerText(), /^Målade golvet i Vardagsrum med Ek/);
  await click(page, 4.03, 1.5);
  assert.match(await toast.innerText(), /^Målade väggens östra sida i Vardagsrum med Ek/);
  await shot(page, 'painted-wall-sv');
  // a button from an earlier message never takes back something newer
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.edit((d: any) => d.set(['house'], 'Annat')); });
  await toast.locator('button').click();
  assert.match(await toast.innerText(), /Något annat har ändrats/);
  assert.equal((await raw(page)).house, 'Annat');
  const file = await page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  assert.match(file, /floor: oak/, 'the file has the id, not the Swedish name');

  for (const [width, height, dark] of [[1280, 800, true], [390, 844, false], [390, 844, true]] as const) {
    const p = await open('sv', width, height, '&tool=paint', dark);
    await p.evaluate(() => { (window as any).studio.tools.paint.material = '#f7f6f3'; });
    await click(p, 6, 3.3);
    assert.match(await p.locator('#toast').innerText(), /^Målade Soffa/);
    assert(await tints(p) > 0);
    await shot(p, `painted-${width}${dark ? '-dark' : ''}`);
    await p.context().close();
  }

  assert.deepEqual(errors, []);
  console.log('Material names passed');
} finally { await browser.close(); server.stop(true); }
