// The Realistic switch (#415): the editor's own 3D view with Render's light. Mechanics, not pictures: editing
// gives the same file with it on as off, day and night differ, off gives the first picture back, nothing is
// drawn while idle, switching again and again holds no more memory, small screens keep the plain view. Lamp
// light stays in its room, its windows glow, lamps are switched by hand without touching the house, and a drag
// sets up no lights. Weather dims the light and is view only; the windows' hours of sun are Render's, worked out
// only while their list is open, and a click selects the window.
// Outdoors: rain, snow and a season lie on the ground and go again, falling only while nobody edits and never
// with reduced motion; the map and the neighbours are Render's, and no tile is asked for before a yes.
// Run with bun run test:realistic (installed Chrome or CHROME_PATH). SHOTS=<folder> saves screenshots.
import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { metresPerDegree } from '../../src/core/geo.ts';
import { chromium, deadline, serveEditor, stepTimeout, type Page } from './guard.ts';

deadline(420000);
stepTimeout(60000);                             // software-rendered AO frames are slow
const HOUSE = `house: Real # kept
site: {latitude: 59.3, longitude: 18.1}
floors:
  - id: main
    name: Main
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, openings: [{type: window, offset: 1.5, width: 1.5}, {type: window, offset: 6, width: 1}]}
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
      - {entity: light.living, kind: ceiling, at: [2.5, 3]}
      - {kind: ceiling, at: [6.5, 3]}
`;
const folder = await mkdtemp(join(tmpdir(), 'realistic-'));
await Bun.write(join(folder, 'house.yaml'), HOUSE);
// a second house: a bright lamp in the garden, 1 m west of the wall (#673)
const garden = await mkdtemp(join(tmpdir(), 'realistic-garden-'));
await Bun.write(join(garden, 'house.yaml'), HOUSE.replace('    lamps:\n', '    lamps:\n      - {entity: light.garden, kind: bollard, points: [[-1, 3]], watts: 60}\n'));
// a third: placed on the map, with a neighbour, a lawn and a paved path
const around = await mkdtemp(join(tmpdir(), 'realistic-around-'));
await Bun.write(join(around, 'house.yaml'), HOUSE.replace('site: {latitude: 59.3, longitude: 18.1}',
  'site: {geo: {lat: 59.3, lon: 18.1}, context: n.geojson, ground: lawn, plot: [-6, -6, 14, 12], outdoor: [{type: paving, rect: [-6, -5, 14, -3], material: asphalt}]}'));
const k = metresPerDegree(59.3);
const ring = [[20, 0], [28, 0], [28, 7], [20, 7], [20, 0]].map(([x, y]) => [18.1 + x! / k.lon, 59.3 + y! / k.lat]);
await Bun.write(join(around, 'n.geojson'), JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: { height: 6 }, geometry: { type: 'Polygon', coordinates: [ring] } }] }));
const server = serveEditor(() => new Map([['real', folder], ['garden', garden], ['around', around]]));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const errors: string[] = [];

const open = async (width = 1100, height = 760, house = 'real'): Promise<Page> => {
  const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (/THREE\.WebGLProgram|shader error|occlusion unavailable/i.test(m.text())) errors.push(m.text()); });
  await page.goto(server.url + `?example=${house}&view=floor`);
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

/** The brightness drawn round a point of the house. */
const colourOn = async (page: Page, point: [number, number, number]) => {
  const where = await at(page, point);
  return page.evaluate(({ x, y }) => {
    const c = (window as any).studio.vp.renderer.domElement as HTMLCanvasElement, r = c.getBoundingClientRect(), k = c.width / r.width;
    const one = document.createElement('canvas').getContext('2d')!;
    one.canvas.width = one.canvas.height = 1;
    one.drawImage(c, (x - r.left) * k - 2, (y - r.top) * k - 2, 4, 4, 0, 0, 1, 1);
    return [...one.getImageData(0, 0, 1, 1).data].slice(0, 3).reduce((n, v) => n + v, 0) / 3;
  }, where);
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

  // --- the light stays in its room: the ground west of the house is as dark as with the lamps off
  const studio = <T>(f: (s: any) => T) => p.evaluate(`(${f})((window).studio)`) as Promise<T>;
  const colour = (point: [number, number, number]) => colourOn(p, point);
  const outside: [number, number, number] = [-0.6, 3, 0], indoors: [number, number, number] = [1.2, 3, 0];
  const glows = () => studio((s) => s.realistic.glows as number), lit = () => studio((s) => s.realistic.lit as number);
  const press = async (name: string) => { await p.click(`[data-real=${name}]`); await still(p); };
  assert.equal(await glows(), 2, 'both rooms\' windows glow at night');
  const dark = { out: await colour(outside), in: await colour(indoors) };
  await press('lamps-off');
  assert.equal(await lit(), 0, 'all off');
  assert.equal(await glows(), 0, 'no glow without lamps');
  const off0 = { out: await colour(outside), in: await colour(indoors) };
  assert(Math.abs(dark.out - off0.out) < 6, `no lamp light on the ground outside: ${off0.out} -> ${dark.out}`);
  assert(dark.in > off0.in + 10, `the room is lit: ${off0.in} -> ${dark.in}`);
  if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, 'night-all-off.png') });
  await press('lamps-time');
  // (the control: lights without their mark have no room, and then the ground outside is lit)
  await studio((s) => { for (const l of s.realistic.lights.children) l.distance = 6.5; s.vp.requestRender(); });
  await still(p);
  assert(await colour(outside) > off0.out + 8, `unbounded, the lamp reaches outside: ${off0.out} -> ${await colour(outside)}`);
  await press('lamps-off'); await press('lamps-time');

  // --- lamps by hand: the view only, never the house
  const dirty = await studio((s) => s.ed.dirty as boolean);
  await setTime(p, 12 * 60); await still(p);
  await press('lamps-on');
  assert.equal(await lit(), 2, 'all on by day');
  assert.equal(await glows(), 0, 'no window glow by day');
  await setTime(p, 23 * 60 + 30); await still(p);
  assert(await p.locator('[data-real=lamp]').isHidden(), 'no lamp selected');
  await studio((s) => s.ed.select(s.ed.selectionFrom({ uid: s.ed.house.floors[0].lamps[0].uid })));
  await still(p);
  await press('lamp');
  assert.equal(await lit(), 1, 'the selected lamp is off');
  assert.equal(await glows(), 1, 'and its room\'s window');
  assert.equal(await p.textContent('[data-real=lamp]'), 'Turn this lamp on');
  await press('lamp');
  assert.equal(await lit(), 2);
  await press('lamps-off');
  await press('lamp');
  assert.equal(await lit(), 1, 'one lamp alone');
  await studio((s) => s.ed.select(null));
  assert.equal(await p.evaluate(() => (window as any).studio.ed.doc.toString()), sunless, 'the lamps are not in the file');
  assert.equal(await studio((s) => s.ed.dirty as boolean), dirty, 'nothing to save');
  await studio((s) => s.ed.undo());
  assert.equal(await p.evaluate(() => (window as any).studio.ed.doc.toString()), sunless, 'no step of undo');
  assert.equal(await studio((s) => localStorage.getItem('home-studio:realistic-lamps')), 'off', 'the choice is kept');
  await press('lamps-time');

  // --- a drag sets up no lights
  const relights = () => studio((s) => s.realistic.stats.relights as number);
  await studio((s) => {
    const r = s.realistic, prepare = r.prepare.bind(r);
    r.times = [];
    r.prepare = (busy: boolean) => { const a = performance.now(); try { return prepare(busy); } finally { r.times.push(performance.now() - a); } };
  });
  const crate = await at(p, [2.5, 2.5, 0.8]), to = await at(p, [3.5, 3.5, 0.8]);
  await p.mouse.click(crate.x, crate.y);
  await still(p);
  const before2 = await relights();
  await studio((s) => { s.realistic.times.length = 0; });
  await p.mouse.move(crate.x, crate.y); await p.mouse.down();
  await p.mouse.move(to.x, to.y, { steps: 12 });
  const during = (await relights()) - before2;
  await p.mouse.up();
  await p.waitForFunction(() => (window as any).studio.ed.ready);
  await still(p);
  const times = await studio((s) => [...s.realistic.times].sort((a: number, b: number) => a - b) as number[]);
  console.log(`drag: ${times.length} frames, the lamps took ${times[times.length >> 1]?.toFixed(2)} ms median, ${times.at(-1)?.toFixed(2)} ms at most; lights set up ${during} times while dragging, ${(await relights()) - before2} in all`);
  assert.equal(during, 0, 'a drag sets up no lights');
  await studio((s) => { s.ed.undo(); s.ed.select(null); });
  // the undone house is built, and undo's outline of what changed (history-flash.ts) has gone: it draws once as it goes
  await p.waitForFunction(() => { const s = (window as any).studio; return s.ed.ready && !s.historyFlash.shown.changed.length && !s.historyFlash.shown.ghosts.length; });
  await still(p);

  // --- weather: a dimmer day, the view only
  await setTime(p, 12 * 60); await still(p);
  const clear = await picture(p);
  for (const weather of ['cloudy']) {
    await p.selectOption('[data-real=weather]', weather);
    await still(p);
    assert(difference(clear, await picture(p)) > 2, `${weather} looks different: ${difference(clear, await picture(p))}`);
    if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, `${weather}.png`) });
  }
  assert.equal(await p.evaluate(() => (window as any).studio.ed.doc.toString()), sunless, 'the weather is not in the file');
  assert.equal(await studio((s) => s.ed.dirty as boolean), dirty, 'nothing to save');
  assert.equal(await studio((s) => localStorage.getItem('home-studio:realistic-weather')), 'cloudy', 'the choice is kept');
  await p.selectOption('[data-real=weather]', 'clear'); await still(p);
  assert(difference(clear, await picture(p)) < 1, 'clear again');

  // --- direct sun by window: nothing is worked out until the list is opened
  const studies = () => studio((s) => s.realistic.stats.studies as number);
  assert.equal(await studies(), 0, 'folded: not worked out');
  await p.click('[data-real=sun] summary');
  await p.locator('#realistic-bar [data-window] button').first().waitFor();
  assert.equal(await p.locator('#realistic-bar [data-window]').count(), 2);
  assert.match(await p.locator('#realistic-bar [data-window]').first().innerText(), /Living, S\n?\s*[\d.]+ h/);
  assert.equal(await studies(), 1);
  await setTime(p, 15 * 60); await still(p);
  assert.equal(await studies(), 1, 'the time of day changes no hours');
  const crate3 = await at(p, [2.5, 2.5, 0.8]), to3 = await at(p, [3.5, 3.5, 0.8]);
  await p.mouse.click(crate3.x, crate3.y);
  await p.mouse.move(crate3.x, crate3.y); await p.mouse.down();
  await p.mouse.move(to3.x, to3.y, { steps: 6 });
  assert.equal(await studies(), 1, 'not during a drag');
  await p.mouse.up();
  await p.waitForFunction(() => (window as any).studio.ed.ready);
  await still(p);
  assert.equal(await studies(), 1, 'moving furniture changes no hours');
  await studio((s) => { s.ed.undo(); s.ed.select(null); });
  await p.locator('#realistic-bar [data-window] button').nth(1).click();
  assert.deepEqual(await studio((s) => [s.ed.selection?.kind, s.ed.selection?.index]), ['opening', 1], 'the second window is selected');
  assert.equal(await p.evaluate(() => (window as any).studio.ed.doc.toString()), sunless, 'selecting writes nothing');
  await p.fill('[data-real=date]', '2026-12-21');
  await p.waitForFunction(() => (window as any).studio.realistic.stats.studies === 2);
  if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, 'sun-list.png') });
  await setTime(p, 23 * 60 + 30);
  await studio((s) => s.ed.select(null));
  await p.click('[data-real=sun] summary');
  await still(p);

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

  // --- the bounds are compiled into the editor's shaders only: Render mode's never carry them
  const r = await browser.newPage({ viewport: { width: 1100, height: 760 }, reducedMotion: 'reduce' });
  r.on('pageerror', (e) => errors.push(e.message));
  await r.addInitScript(() => {
    const seen = { editor: 0, other: 0, lit: 0 }, source = WebGL2RenderingContext.prototype.shaderSource;
    (window as any).shaders = seen;
    WebGL2RenderingContext.prototype.shaderSource = function (shader: WebGLShader, text: string) {
      const editor = this.canvas === (window as any).studio?.vp?.renderer.domElement;
      if (!editor && text.includes('uniform PointLight pointLights')) seen.lit++;
      if (text.includes('uHouseLight')) seen[editor ? 'editor' : 'other']++;
      return source.call(this, shader, text);
    };
  });
  await r.goto(server.url + '?example=real&view=floor');
  await r.waitForFunction(() => (window as any).studio?.ed.ready && (window as any).studio.ed.lastBuild);
  await switchTo(r, true);
  await setTime(r, 23 * 60 + 30); await still(r);
  const shaders = () => r.evaluate(() => (window as any).shaders as { editor: number; other: number; lit: number });
  assert((await shaders()).editor > 0, 'the editor\'s lit shaders carry the bounds');
  await r.click('#render-button');
  await r.waitForFunction(() => {
    const m = (window as any).studio.render;
    return m.active && m.shown && m.shown === m.draftId() && !document.querySelector('.render-msg:not([hidden])');
  });
  await r.waitForFunction(() => (window as any).shaders.lit > 0);
  assert.equal((await shaders()).other, 0, `Render's programs carry no bounds: ${JSON.stringify(await shaders())}`);
  await r.close();

  // --- a lamp outdoors lights the ground, not the floors inside (#673)
  const g = await open(1100, 760, 'garden');
  await still(g);
  await switchTo(g, true);
  await setTime(g, 23 * 60 + 30); await still(g);
  const garden = (on: boolean) => g.evaluate((on) => {
    const r = (window as any).studio.realistic;
    for (const key of ['light.living', 'light.garden']) r.own.delete(key);
    r.own.set('light.living', false);
    r.own.set('light.garden', on);
    r.vp.requestRender();
  }, on).then(() => still(g));
  const floorIn: [number, number, number] = [1, 3, 0], ground: [number, number, number] = [-1.4, 2.4, 0];
  await garden(false);
  const unlit = { in: await colourOn(g, floorIn), out: await colourOn(g, ground) };
  await garden(true);
  const inside = await colourOn(g, floorIn), lawn = await colourOn(g, ground);
  assert(Math.abs(inside - unlit.in) < 6, `no light indoors from the garden lamp: ${unlit.in} -> ${inside}`);
  assert(lawn > unlit.out + 10, `the ground outside is lit: ${unlit.out} -> ${lawn}`);
  if (process.env.SHOTS) await g.screenshot({ path: join(process.env.SHOTS, 'garden-lamp.png') });
  // (the control: without its mark the light has no bound, and then the floor inside is lit)
  await g.evaluate(() => { const s = (window as any).studio; for (const l of s.realistic.lights.children) l.distance = 6.5; s.vp.requestRender(); });
  await still(g);
  assert(await colourOn(g, floorIn) > unlit.in + 8, `unbounded, it reaches indoors: ${unlit.in} -> ${await colourOn(g, floorIn)}`);
  await g.close();
  // --- outdoors: weather, seasons, the map and the neighbours
  const context = await browser.newContext({ viewport: { width: 1100, height: 760 }, reducedMotion: 'reduce' });
  const asked: string[] = [];
  const tile = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNMX+VxBgADGgF6wUnEZAAAAABJRU5ErkJggg==', 'base64');
  await context.route(/tiles\.test|openstreetmap|arcgisonline/, (route) => {
    asked.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: tile });
  });
  await context.addInitScript(() => {
    localStorage.setItem('home-studio:map-source', 'custom');
    localStorage.setItem('home-studio:map-tiles', 'http://tiles.test/{z}/{x}/{y}.png');
  });
  const o = await context.newPage();
  o.on('pageerror', (e) => errors.push(e.message));
  o.on('console', (m) => { if (/THREE\.WebGLProgram|shader error/i.test(m.text())) errors.push(m.text()); });
  await o.goto(server.url + '?example=around&view=floor');
  await o.waitForFunction(() => (window as any).studio?.ed.ready && (window as any).studio.ed.lastBuild);
  const house = await file(o);
  await switchTo(o, true);
  await setTime(o, 12 * 60); await still(o);
  const kept = () => o.evaluate(() => (window as any).studio.realistic.outside.held() as { covers: number; map: boolean; neighbours: number; precip: boolean });
  const scene = () => o.evaluate(() => {
    const { vp } = (window as any).studio;
    let patched = 0, outside = 0;
    vp.model.traverse((x: any) => { for (const m of [x.material ?? []].flat()) if (/^(cover|puddle|leaf)/.test(m.customProgramCacheKey())) patched++; });
    vp.root.traverse((x: any) => { if (x.name === 'Outside') outside++; });
    const box = vp.modelBox();
    return { patched, outside, box: [...box.min.toArray(), ...box.max.toArray()] };
  });
  const dry = await picture(o), box = (await scene()).box;
  await o.waitForFunction(() => (window as any).studio.realistic.outside.held().neighbours > 0);
  assert.equal(asked.length, 0, 'no tile without a yes');
  assert.equal((await kept()).covers, 0, 'a clear sky covers nothing');
  const looks: number[][] = [];
  for (const weather of ['rain', 'snow']) {
    await o.selectOption('[data-real=weather]', weather);
    await still(o);
    looks.push(await picture(o));
    assert((await kept()).covers > 0 && (await kept()).precip, `${weather}: surfaces covered and something falling`);
    assert.equal((await scene()).patched, 0, 'the model keeps its own materials between frames');
    if (process.env.SHOTS) await o.screenshot({ path: join(process.env.SHOTS, `around-${weather}.png`) });
  }
  assert(difference(dry, looks[0]!) > 3 && difference(looks[0]!, looks[1]!) > 3, `rain and snow look different: ${difference(dry, looks[0]!)}, ${difference(looks[0]!, looks[1]!)}`);
  assert(brightness(looks[1]!) > brightness(looks[0]!) + 5, 'snow lies white');
  assert.deepEqual((await scene()).box, box, 'weather changes no bounds');
  assert.equal(await o.evaluate(() => (window as any).studio.realistic.outside.stats.falls), 0, 'nothing moves with reduced motion');

  // the map: the note first, and no tile when it is turned down
  await o.click('[data-real=surroundings] summary');
  assert.equal(await o.locator('#realistic-bar [data-surround=christmas]').count(), 0);
  await o.click('#realistic-bar [data-surround=map]');
  await o.click('dialog.map-note button[value=no]');
  await still(o);
  assert.equal(asked.length, 0, 'no tile after a no');
  await o.click('#realistic-bar [data-surround=map]');
  await o.click('[data-surround=agree]');
  await o.waitForFunction(() => (window as any).studio.realistic.outside.held().map);
  await still(o);
  assert(asked.length > 0 && asked.every((u) => u.startsWith('http://tiles.test/')), 'tiles from the address chosen');
  assert.equal(await o.evaluate(() => localStorage.getItem('home-studio:map')), 'on', 'the same setting as Render\'s');
  assert.equal(await o.locator('.realistic-credit').count(), 1);
  await o.click('#realistic-bar [data-surround=neighbours]');
  await still(o);
  assert.equal(await o.evaluate(() => (window as any).studio.realistic.outside.world.getObjectByName('Neighbours').visible), false);
  await o.click('#realistic-bar [data-surround=neighbours]');

  // edits with everything on: the same file, nothing doubled
  await o.click('[data-real=surroundings] > summary');        // folded again: it lies over the clicks
  const ids = (text: string) => text.replace(/\bw-\w+/g, 'w');     // a new wall's id is made up each time
  assert.equal(ids(await edits(o)), ids(off.replace('site: {latitude: 59.3, longitude: 18.1}', house.split('\n')[1]!)), 'the same edits give the same file in the snow');
  const hung = await o.evaluate(() => (window as any).studio.realistic.outside.world.children.map((c: any) => c.name || c.type).sort());
  assert.deepEqual(hung, ['LineSegments', 'Map', 'Neighbours', 'Points'], 'one of each after rebuilds');
  await o.evaluate(() => { const { ed } = (window as any).studio; while (ed.dirty) ed.undo(); });
  await o.waitForFunction(() => (window as any).studio.ed.ready);
  assert.equal(await file(o), house, 'nothing written to the house');

  // a season: Render's date, a clear sky, the weather waits
  await o.selectOption('[data-real=season]', 'winter');
  await still(o);
  assert.match(await o.inputValue('[data-real=date]'), /-01-15$/);
  assert(await o.locator('[data-real=weather]').isDisabled());
  assert(!(await kept()).precip && (await kept()).covers > 0, 'snow lies, nothing falls');
  await o.selectOption('[data-real=season]', 'off');
  assert.equal(await o.inputValue('[data-real=weather]'), 'snow', 'the weather is back');

  // the plan shows none of it; off frees all of it
  await o.click('#views [data-view="plan"]');
  await still(o);
  assert(await o.locator('.realistic-credit').isHidden());
  assert.equal((await scene()).patched, 0);
  await o.click('#views [data-view="floor"]');
  await still(o);
  await switchTo(o, false);
  assert.deepEqual(await kept(), { covers: 0, map: false, neighbours: 0, precip: false });
  assert.equal(await o.evaluate(() => (window as any).studio.realistic.outside.frame.parent), null, 'Realistic\'s own is gone');
  // what stays is the editing view's own map and neighbours (#743), one Outside of its own
  assert.equal((await scene()).outside, await o.evaluate(() => (window as any).studio.around.held().live ? 1 : 0));
  assert.equal(await o.locator('.realistic-credit').count(), 0);
  // with the Around menu's ground and neighbours off too, nothing is left behind
  await o.click('#around-menu > summary');
  await o.selectOption('#around-menu [data-around=ground]', '');
  if (await o.locator('#around-menu [data-around=neighbours]').isChecked()) await o.click('#around-menu [data-around=neighbours]');
  await o.click('#around-menu > summary');
  await o.waitForFunction(() => !(window as any).studio.around.held().live);
  assert.equal((await scene()).outside, 0);
  assert.equal(await o.locator('.around-credit').count(), 0);
  await context.close();

  // falling: for a while after the view is turned or the weather chosen, then it hangs still
  const f = await browser.newPage({ viewport: { width: 1100, height: 760 } });
  f.on('pageerror', (e) => errors.push(e.message));
  await f.goto(server.url + '?example=real&view=floor');
  await f.waitForFunction(() => (window as any).studio?.ed.ready && (window as any).studio.ed.lastBuild);
  await switchTo(f, true);
  await f.selectOption('[data-real=weather]', 'rain');
  const falls = () => f.evaluate(() => (window as any).studio.realistic.outside.stats.falls as number);
  await f.waitForFunction(() => (window as any).studio.realistic.outside.stats.falls >= 2);
  await f.waitForTimeout(5000);
  await still(f);
  const stopped = await falls();
  await f.waitForTimeout(800);
  assert.equal(await falls(), stopped, 'an idle view draws nothing');
  await f.selectOption('[data-real=weather]', 'clear');
  await f.close();
  assert.deepEqual(errors, []);
  console.log('realistic: ok');
} finally {
  await browser.close();
  server.stop();
  await rm(folder, { recursive: true, force: true });
  await rm(garden, { recursive: true, force: true });
  await rm(around, { recursive: true, force: true });
}
