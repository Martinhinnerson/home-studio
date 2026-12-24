// The Realistic switch (#415): the editor's own 3D view with Render's light. Mechanics, not pictures: editing
// gives the same file with it on as off, day and night differ, off gives the first picture back, nothing is
// drawn while idle, switching again and again holds no more memory, small screens keep the plain view.
// Run with bun run test:realistic (installed Chrome or CHROME_PATH). SHOTS=<folder> saves screenshots.
import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, stepTimeout, type Page } from './guard.ts';

deadline(240000);
stepTimeout(60000);                             // software-rendered AO frames are slow
const HOUSE = `house: Real # kept
site: {latitude: 59.3, longitude: 18.1}
floors:
  - id: main
    name: Main
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
      - {from: [5, 0], to: [5, 6]}
    rooms:
      - {key: living, name: Living, rects: [[0, 0, 5, 6]], floor: wood_floor}
      - {key: hall, name: Hall, rects: [[5, 0, 8, 6]], floor: wood_floor}
    furniture:
      - {id: crate, type: box, name: Crate, at: [2.5, 2.5], size: [1.6, 1.2, 0.8]}
    lamps:
      - {entity: light.living, kind: ceiling, points: [[2.5, 3]]}
      - {kind: ceiling, points: [[6.5, 3]]}
`;
const folder = await mkdtemp(join(tmpdir(), 'realistic-'));
await Bun.write(join(folder, 'house.yaml'), HOUSE);
const server = serveEditor(() => new Map([['real', folder]]));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const errors: string[] = [];

const open = async (width = 1100, height = 760): Promise<Page> => {
  const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (/THREE\.WebGLProgram|shader error|occlusion unavailable/i.test(m.text())) errors.push(m.text()); });
  await page.goto(server.url + '?example=real&view=floor');
  await page.waitForFunction(() => (window as any).studio?.ed.ready && (window as any).studio.ed.lastBuild);
  return page;
};
/** Wait until no frame has been drawn for a while. */
const still = (page: Page) => page.evaluate(async () => {
  const { vp } = (window as any).studio;
  const render = vp.renderer.render;
  let last = performance.now();
  vp.renderer.render = function (...a: unknown[]) { last = performance.now(); return render.apply(this, a); };
  try { while (performance.now() - last < 600) await new Promise((r) => setTimeout(r, 50)); }
  finally { vp.renderer.render = render; }
});
/** The canvas as a coarse grid of colours. */
const picture = (page: Page) => page.evaluate(() => {
  const c = (window as any).studio.vp.renderer.domElement as HTMLCanvasElement;
  const t = document.createElement('canvas');
  t.width = 64; t.height = 48;
  const x = t.getContext('2d')!;
  x.drawImage(c, 0, 0, 64, 48);
  return Array.from(x.getImageData(0, 0, 64, 48).data);
});
const difference = (a: number[], b: number[]) => a.reduce((n, v, i) => n + Math.abs(v - b[i]!), 0) / a.length;
const brightness = (a: number[]) => a.filter((_, i) => i % 4 !== 3).reduce((n, v) => n + v, 0) / (a.length * 0.75);
const setTime = (page: Page, minutes: number) => page.evaluate((m) => {
  const date = document.querySelector<HTMLInputElement>('[data-real=date]')!, time = document.querySelector<HTMLInputElement>('[data-real=time]')!;
  date.value = '2026-06-15'; date.dispatchEvent(new Event('change'));
  time.value = String(m); time.dispatchEvent(new Event('input'));
}, minutes);
const switchTo = async (page: Page, on: boolean) => {
  if (await page.evaluate(() => (window as any).studio.realistic.on) !== on) await page.click('#realistic');
  if (on) await page.waitForFunction(() => (window as any).studio.realistic.ao);
  await still(page);
};
const at = (page: Page, p: [number, number, number]) => page.evaluate((p) => {
  const { vp } = (window as any).studio;
  const [x, y] = vp.toScreen(p), r = vp.renderer.domElement.getBoundingClientRect();
  return { x: x + r.left, y: y + r.top };
}, p);
const file = (page: Page) => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);

/** Select the crate, drag it, draw a wall, place a chair; the file afterwards. */
const edits = async (page: Page) => {
  const crate = await at(page, [2.5, 2.5, 0.8]);
  await page.mouse.click(crate.x, crate.y);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.selection?.kind), 'item');
  const to = await at(page, [3.5, 3.5, 0.8]);
  await page.mouse.move(crate.x, crate.y); await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 }); await page.mouse.up();
  await still(page);
  await page.keyboard.press('Escape');
  // a wall is drawn (walls are dragged in the plan only): two points and Enter
  await page.keyboard.press('l');
  for (const x of [5, 8]) {
    const point = await at(page, [x, 2, 0]);
    await page.mouse.move(point.x, point.y, { steps: 3 });
    await page.mouse.click(point.x, point.y);
  }
  await page.keyboard.press('Enter');
  await still(page);
  await page.keyboard.press('Escape');
  await page.keyboard.press('v');
  await page.keyboard.press('i');
  await page.locator('#panel [data-place="chair"]').first().click();
  const spot = await at(page, [6.5, 4.5, 0]);
  await page.mouse.move(spot.x, spot.y, { steps: 3 });
  await page.mouse.click(spot.x, spot.y);
  await still(page);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await still(page);
  return file(page);
};

try {
  // --- the same edits give the same file
  const plain = await open();
  await still(plain);
  const before = await file(plain);
  const off = await edits(plain);
  assert.notEqual(off, before, 'the edits change the file');
  assert(!off.includes('at: [2.5, 2.5]'), 'the crate was dragged');
  assert.match(off, /type: chair/, 'the chair was placed');
  assert.match(off, /from: \[5, [\d.]+\], to: \[8, [\d.]+\]/, 'the wall was drawn');
  await plain.close();

  const page = await open();
  await still(page);
  await switchTo(page, true);
  assert.equal(await page.getAttribute('#realistic', 'aria-pressed'), 'true');
  assert.equal(await file(page), before, 'the switch writes nothing to the house');
  assert.equal(await edits(page), off, 'the same edits with Realistic on give the same file');
  const stats = await page.evaluate(() => (window as any).studio.realistic.stats);
  assert(stats.ao > 0 && stats.plain > 0, `frames with contact shading when still, without while moving: ${JSON.stringify(stats)}`);
  await page.close();

  // --- the light: day and night differ, the lamps come on, off gives the first picture back
  const p = await open();
  await still(p);
  const first = await picture(p);
  const sunless = await p.evaluate(() => (window as any).studio.ed.doc.toString());
  await switchTo(p, true);
  await setTime(p, 12 * 60); await still(p);
  const noon = await picture(p);
  assert.equal(await p.evaluate(() => (window as any).studio.realistic.lit), 0, 'no lamps by day');
  if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, 'noon.png') });
  await setTime(p, 23 * 60 + 30); await still(p);
  const night = await picture(p);
  assert.equal(await p.evaluate(() => (window as any).studio.realistic.lit), 2, 'both lamps shine at night, bound or not');
  if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, 'night.png') });
  assert(brightness(noon) > brightness(night) + 20, `day ${brightness(noon)} is brighter than night ${brightness(night)}`);
  assert(brightness(night) > 25, `the night is not black: ${brightness(night)}`);
  assert.equal(await p.evaluate(() => (window as any).studio.ed.doc.toString()), sunless, 'the time of day is not in the file');

  // --- nothing is drawn while idle, and a camera move draws without contact shading first
  const idle = await p.evaluate(async () => {
    const { vp, realistic } = (window as any).studio;
    const count = () => realistic.stats.ao + realistic.stats.plain;
    const a = count();
    await new Promise((r) => setTimeout(r, 800));
    const quiet = count() - a, from = { ...realistic.stats };
    vp.orbitBy(0.2);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const moving = { plain: realistic.stats.plain - from.plain, ao: realistic.stats.ao - from.ao, shadows: realistic.stats.shadows - from.shadows };
    while (realistic.stats.ao === from.ao) await new Promise((r) => setTimeout(r, 50));
    return { quiet, moving };
  });
  assert.equal(idle.quiet, 0, 'nothing drawn while idle');
  assert.deepEqual({ ao: idle.moving.ao, shadows: idle.moving.shadows }, { ao: 0, shadows: 0 }, 'an orbit draws no contact shading and no shadow maps');
  assert(idle.moving.plain >= 1);
  await p.evaluate(() => (window as any).studio.vp.orbitBy(-0.2));
  await still(p);

  // --- the plan is the plain one; back in 3D the switch is still on
  await p.click('#views [data-view="plan"]');
  await still(p);
  assert(await p.locator('#realistic').isHidden() && await p.locator('#realistic-bar').isHidden(), 'not in the plan');
  assert.equal(await p.evaluate(() => (window as any).studio.vp.renderer.toneMapping), 0);
  await p.click('#views [data-view="floor"]');
  await still(p);
  assert(await p.locator('#realistic-bar').isVisible());

  // --- off: the first picture
  await switchTo(p, false);
  assert.equal(await p.locator('#realistic-bar').count(), 0);
  assert(difference(first, await picture(p)) < 1, `off restores the picture: ${difference(first, await picture(p))}`);

  // --- twenty switches hold no more memory
  const memory = () => p.evaluate(() => ({ ...(window as any).studio.vp.renderer.info.memory }));
  const flip = () => p.evaluate(async () => {
    const { vp, realistic } = (window as any).studio;
    const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    realistic.set(true, true);
    while (!realistic.ao) await new Promise((r) => setTimeout(r, 20));
    vp.requestRender();
    while (!realistic.stats.ao || (await frame(), false)) await frame();
    await new Promise((r) => setTimeout(r, 300));
    realistic.set(false, true);
    await frame();
  });
  await flip();
  const held = await memory();
  for (let i = 0; i < 19; i++) await flip();
  const after = await memory();
  assert(after.geometries <= held.geometries && after.textures <= held.textures, `no leak: ${JSON.stringify(held)} -> ${JSON.stringify(after)}`);
  await still(p);
  assert(difference(first, await picture(p)) < 1, 'still the first picture');

  // --- a lost context comes back
  await switchTo(p, true);
  await p.evaluate(async () => {
    const { vp } = (window as any).studio;
    const lose = vp.renderer.getContext().getExtension('WEBGL_lose_context');
    lose.loseContext();
    await new Promise((r) => setTimeout(r, 200));
    lose.restoreContext();
    await new Promise((r) => setTimeout(r, 500));
    vp.requestRender();
  });
  await still(p);
  assert(brightness(await picture(p)) > 25, 'drawn again after the context came back');

  // --- remembered in this browser; a small screen keeps the plain view and says why
  await p.reload();
  await p.waitForFunction(() => (window as any).studio?.ed.ready && (window as any).studio.realistic.on);
  await p.setViewportSize({ width: 390, height: 780 });
  await p.waitForFunction(() => !(window as any).studio.realistic.on);
  assert.equal(await p.getAttribute('#realistic', 'aria-pressed'), 'false');
  assert.match((await p.textContent('#toast'))!, /larger screen/);
  await p.setViewportSize({ width: 1100, height: 760 });
  await p.waitForFunction(() => (window as any).studio.realistic.on);
  await p.close();
  assert.deepEqual(errors, []);
  console.log('realistic: ok');
} finally {
  await browser.close();
  server.stop();
  await rm(folder, { recursive: true, force: true });
}
