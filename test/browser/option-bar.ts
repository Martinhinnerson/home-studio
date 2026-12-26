// The option bar's fields (#464, #465): a value the core would refuse is said beside the field, a refused wall
// says why in a toast, Enter and Escape hand the keyboard back and Tab still walks. And the plan draws a path
// with varying width with its real outline (#463). Run with bun test/browser/option-bar.ts.
// Screenshots: BAR_SHOTS (a folder).
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';

const shots = process.env.BAR_SHOTS ?? await mkdtemp(join(tmpdir(), 'bar-shots-'));
await mkdir(shots, { recursive: true });
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });
try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(server.url + '?example=workshop&view=plan');
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
  const settle = () => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  const floor = () => page.evaluate(() => (window as any).studio.ed.raw.floors[0]);
  const walls = async () => (await floor()).walls.length as number;
  const pt = (x: number, y: number) => page.evaluate(([x, y]) => {
    const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
    return { x: u + r.left, y: v + r.top };
  }, [x, y]);
  const click = async (x: number, y: number) => { const p = await pt(x, y); await page.mouse.move(p.x, p.y, { steps: 2 }); await page.mouse.click(p.x, p.y); };
  const active = () => page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
  const barTool = () => page.getAttribute('#context-bar', 'data-tool');
  const mode = () => page.evaluate(() => (window as any).studio.vp.mode);
  const error = (id: string) => page.evaluate((id) => document.getElementById(id)!.closest('label')!.querySelector('.ctl-error')!.textContent, id);
  const toast = () => page.evaluate(() => { const e = document.getElementById('toast')!; return e.classList.contains('hidden') ? '' : e.textContent; });
  const hideToast = () => page.evaluate(() => document.getElementById('toast')!.classList.add('hidden'));
  const type = async (id: string, text: string) => { await page.click('#' + id, { clickCount: 3 }); await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type(text); };
  const zoomOut = async () => {
    const box = (await page.locator('#viewport').boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let i = 0; i < 12; i++) await page.mouse.wheel(0, 300);
    await settle();
  };
  await zoomOut();

  // ---- #465: Enter commits and Escape restores, and both give the keyboard back ----------------------
  await page.keyboard.press('l');
  assert.equal(await barTool(), 'walls');
  await type('wall-t', '0.5');
  await page.keyboard.press('Enter');
  assert.equal(await active(), 'BODY', 'Enter leaves the field');
  assert.equal(await page.inputValue('#wall-t'), '0.5');
  await page.keyboard.press('v');
  assert.equal(await barTool(), 'select', 'V works again');
  await page.keyboard.press('l');
  await type('wall-t', '0.3');
  await page.keyboard.press('Escape');
  assert.equal(await active(), 'BODY', 'Escape leaves the field');
  assert.equal(await page.inputValue('#wall-t'), '0.5', 'and puts the value back');
  await page.keyboard.press('3');
  assert.notEqual(await mode(), 'plan', '3 switches to 3D');
  await page.keyboard.press('2');
  assert.equal(await mode(), 'plan');

  // ---- #464: the field takes the core's range ------------------------------------------------------
  await page.keyboard.press('l');
  await type('wall-t', '0.25');
  await page.keyboard.press('Enter');
  await type('wall-t', '2.5');
  assert.equal(await error('wall-t'), '', 'not while typing');
  await page.keyboard.press('Enter');
  assert.equal(await error('wall-t'), 'At most 2 m');
  assert.equal(await page.getAttribute('#wall-t', 'aria-invalid'), 'true');
  await page.screenshot({ path: join(shots, 'wall-limit-1280.png') });
  await type('wall-t', '0.005');
  await page.keyboard.press('Enter');
  assert.equal(await error('wall-t'), 'At least 0.01 m');
  await type('wall-t', '0.4');
  await page.keyboard.press('Enter');
  assert.equal(await error('wall-t'), '');
  await type('wall-t', '0.6');
  await page.keyboard.press('Escape');
  assert.equal(await page.inputValue('#wall-t'), '0.4', 'Escape restores the value the field had');

  // the tool never got the refused or the abandoned value
  let n = await walls();
  await click(8, 0); await click(10, 0); await page.keyboard.press('Escape');
  assert.equal(await walls(), n + 1);
  assert.equal((await floor()).walls.at(-1).thickness, 0.4);

  // a refused wall says why, and the toast stays when the draft is gone
  await hideToast();
  await click(8, 0); await click(10, 0); await page.keyboard.press('Enter');
  assert.equal(await walls(), n + 1);
  assert.match((await toast())!, /\S/, 'a refused segment has a toast');
  await page.click('#wall-modes button[data-value=rect]');
  await click(12, 0); await click(14, 2);
  n = await walls();
  await hideToast();
  await click(12, 0); await click(14, 2);
  assert.equal(await walls(), n, 'the same rectangle again is refused');
  assert.match((await toast())!, /A wall is already there/, 'and says why');
  await page.screenshot({ path: join(shots, 'wall-refused-1280.png') });

  // ---- other bars: Tab walks, Escape restores, the roof's fields refuse ------------------------------
  await page.keyboard.press('u');
  await page.click('#stair-width');
  await page.keyboard.press('Tab');
  assert.equal(await active(), 'stair-z', 'Tab walks on');
  await type('stair-width', '1.4');
  await page.keyboard.press('Escape');
  assert.equal(await page.inputValue('#stair-width'), '1');
  await type('stair-width', '9');
  await page.keyboard.press('Enter');
  assert.equal(await error('stair-width'), 'At most 4 m');
  assert.equal(await active(), 'BODY');

  await page.keyboard.press('o');
  await type('op-w', '1.1');
  await page.keyboard.press('Enter');
  await page.keyboard.press('v');
  assert.equal(await barTool(), 'select');

  await page.keyboard.press('k');
  const pitch = page.locator('#tool-options input[aria-label=Pitch]'), over = page.locator('#tool-options input[aria-label^=Overhang]');
  const beside = (l: typeof pitch) => l.evaluate((e) => e.parentElement!.querySelector('.ctl-error')!.textContent);
  const was = await pitch.inputValue();
  await pitch.fill('85'); await pitch.press('Enter');
  assert.equal(await beside(pitch), 'Under 80°');
  await over.fill('-1'); await over.press('Enter');
  assert.equal(await beside(over), 'At least 0 m');
  await pitch.fill('30'); await pitch.press('Escape');
  assert.equal(await pitch.inputValue(), '85');
  await pitch.fill(was); await pitch.press('Enter');
  assert.equal(await beside(pitch), '');
  await page.keyboard.press('v');
  assert.equal(await barTool(), 'select');

  // ---- 390 px: the message fits on the phone ----------------------------------------------------------
  await page.setViewportSize({ width: 390, height: 780 });
  await page.keyboard.press('l');
  await type('wall-t', '2.5');
  await page.keyboard.press('Enter');
  await settle();
  await page.waitForFunction(() => { const e = document.querySelector('#wall-t-l .ctl-error')!.getBoundingClientRect(), bar = document.querySelector('#context-bar')!.getBoundingClientRect(), g = document.querySelector('#drawing-guide')!.getBoundingClientRect(); return e.top >= bar.top && e.bottom <= Math.min(bar.bottom, g.top) + 1; }, null, { timeout: 5000 });
  await page.screenshot({ path: join(shots, 'wall-limit-390.png') });
  const [right, edge] = await page.evaluate(() => [document.querySelector('#wall-t-l .ctl-error')!.getBoundingClientRect().right, document.querySelector('#context-bar')!.getBoundingClientRect().right]);
  assert(right <= edge, `the message is inside the bar (${right} > ${edge})`);
  await page.setViewportSize({ width: 1280, height: 800 });

  // ---- #463: a path with widths is drawn with its real outline ----------------------------------------
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['site', 'features'], [
    { type: 'driveway', points: [[0, -8], [6, -8], [12, -5]], width: 3, widths: [{ at: 0, width: 2 }, { at: 6, width: 5 }, { at: 12, width: 2.5 }], kerbs: { material: 'asphalt', width: 0.15, height: 0.06 } },
    { type: 'path', points: [[0, -13], [12, -13]], width: 1, widths: [{ at: 0, width: 0.6 }, { at: 12, width: 2.4 }] },
    { type: 'path', points: [[0, -16], [12, -16]], width: 1 },
  ])));
  await page.keyboard.press('v');
  await page.keyboard.press('1');
  await page.waitForFunction(() => (window as any).studio.vp.site && (window as any).studio.ed.ready);
  if (await mode() !== 'plan') await page.keyboard.press('2');
  await page.click('#frame');
  await page.waitForSelector('path[data-feature]');
  const drawn = await page.evaluate(() => [...document.querySelectorAll<SVGPathElement>('path[data-feature]')].map((p) => { const b = p.getBBox(); return { fill: p.getAttribute('fill'), stroke: p.getAttribute('stroke-width'), h: b.height, y: b.y }; }));
  const widened = drawn.find((p) => Math.abs(p.y - -14.2) < 0.01)!;
  assert(widened && widened.fill !== 'none' && Math.abs(widened.h - 2.4) < 0.01, `the path's outline: ${JSON.stringify(drawn)}`);
  assert(drawn.some((p) => p.fill === 'none' && p.stroke === '1' && p.h === 0), 'a path without widths is the line it was');
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'site.features[0]' })); });
  await settle();
  await page.screenshot({ path: join(shots, 'widths-1280.png') });
  await page.setViewportSize({ width: 390, height: 780 });
  await page.click('#frame');
  await settle();
  await page.screenshot({ path: join(shots, 'widths-390.png') });

  assert.deepEqual(errors, []);
  console.log('option bar passed; screenshots in', shots);
} finally { await browser.close(); server.stop(true); }
