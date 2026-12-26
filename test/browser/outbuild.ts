// Outbuildings (#122): a detached garage (a floor with `building`), a porch canopy on posts and a driveway
// ramp. The floor buttons list the garage; entered, the Walls tool draws a wall on it, the Doors tool puts a
// door in its wall and the Roof tool a roof on it; looking at the house hides the garage and the other way
// round; the Site plan draws all three, and the Outside view builds them.
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { chromium, serveEditor } from './guard.ts';
import { pressInShow } from './show-open.ts';

const shots = process.env.OUTBUILD_SHOTS ?? join(import.meta.dir, '../../out/outbuild-shots');
mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
});
const extra = `
  - id: garage
    name: Garage
    building: Garage
    z: -0.3
    height: 2.4
    facade: garage_panel
    walls:
      - {from: [-6.9, -4.9], to: [-2.1, -4.9], outer: true, thickness: 0.2}
      - {from: [-2.1, -4.9], to: [-2.1, -0.1], outer: true, thickness: 0.2}
      - {from: [-2.1, -0.1], to: [-6.9, -0.1], outer: true, thickness: 0.2}
      - {from: [-6.9, -0.1], to: [-6.9, -4.9], outer: true, thickness: 0.2}
    rooms:
      - {key: garage, name: Garage, rects: [[-6.8, -4.8, -2.2, -0.2]], floor: concrete}
`;
const site = `site:
  grade: -0.3
  roofs:
    - {name: Porch, floor: main, type: shed, rect: [2, 4, 4, 5.2], low: n, against: s, eave: 2.3, pitch: 12, overhang: 0.15, gutters: false, posts: true}
  ramps:
    - {name: Ramp, points: [[-1, -6], [5, -6]], levels: [0, -1.5], width: 2.4, walls: {height: 0.3}}
`;
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url + '?example=workshop&view=plan');
  const ready = () => page.waitForFunction(() => (window as any).studio.ed.ready);
  await ready();
  await page.evaluate(([extra, site]) => {
    const { ed } = (window as any).studio;
    const text = ed.doc.toString().replace('site: {ground: false}\n', site).replace(/\n*$/, '\n') + extra.replace(/^\n/, '');
    ed.load(text, ed.source);
  }, [extra, site]);
  await ready();
  const raw = () => page.evaluate(() => (window as any).studio.ed.raw);
  const frame = () => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  const at = (x: number, y: number) => page.evaluate(([x, y]) => {
    const { vp } = (window as any).studio;
    const b = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
    return [b.left + u, b.top + v] as [number, number];
  }, [x, y]);
  const click = async (x: number, y: number) => { const p = await at(x, y); await page.mouse.move(p[0], p[1], { steps: 2 }); await page.mouse.click(p[0], p[1]); };

  // the floor buttons list the garage; entering it frames it
  const garage = page.locator('#floors button', { hasText: 'Garage' });
  assert(await garage.isVisible(), 'a Garage floor button');
  await garage.click();
  await page.waitForFunction(() => (window as any).studio.vp.floors[(window as any).studio.vp.floor]?.id === 'garage');
  await page.evaluate(() => (window as any).studio.vp.frame());
  await frame();

  // Walls: a wall across the garage (two clicks, Escape ends the chain)
  await page.click('[data-tool=walls]');
  await frame();
  await click(-4.5, -4.8);
  await click(-4.5, -2.5);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[2].walls.length === 6);      // and the south wall in two (#363)
  await ready();
  const w = (await raw()).floors[2].walls[4];
  assert.deepEqual([w.from, w.to].map((p: number[]) => p.map((v) => Math.round(v * 10) / 10)), [[-4.5, -4.9], [-4.5, -2.5]]);   // the start snaps onto the south wall's centre line
  const south = (await raw()).floors[2].walls[5];
  assert.deepEqual([south.from, south.to], [[-4.5, -4.9], [-2.1, -4.9]], 'which is split there');

  // Doors & windows: a door in the garage's north wall
  await page.click('[data-tool=openings]');
  await frame();
  await page.selectOption('#op-kind', 'door');
  await click(-3.5, -0.1);
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[2].walls[2].openings?.length === 1);
  await ready();
  assert.equal((await raw()).floors[2].walls[2].openings[0].type, 'door');

  // Roof: a click inside its outer walls puts a roof on the garage
  await page.keyboard.press('k');
  await page.waitForFunction(() => document.querySelector('#tools [data-tool=roof]')?.classList.contains('on'));
  await click(-3, -1.5);
  await page.waitForFunction(() => (window as any).studio.ed.raw.site.roofs.length === 2);
  await ready();
  assert.equal((await raw()).site.roofs[1].floor, 'garage');
  await page.screenshot({ path: join(shots, 'garage-plan.png') });

  // looking at the garage hides the house in 3D; looking at the house hides the garage
  const shown = () => page.evaluate(() => {
    const { vp } = (window as any).studio;
    return vp.model.children.filter((r: any) => r.visible && r.userData.floor !== undefined).map((r: any) => String(r.userData.floor)).sort();
  });
  await page.click('[data-view=floor]');
  await frame();
  // with the surroundings on the house stands round the garage, closed: its rooms stay hidden, its ground shows (#599)
  const house = () => page.evaluate(() => {
    const { vp } = (window as any).studio;
    const drawn = (role: (x: any) => boolean) => vp.objectsWhere(role).filter((o: any) => { for (; o; o = o.parent) if (!o.visible) return false; return true; }).length;
    return { ground: drawn((x) => x.role === 'ground'), rooms: drawn((x) => x.room === 'studio'), garage: drawn((x) => x.room === 'garage') };
  });
  const on = await house();
  assert(on.ground > 0, 'the ground shows in the garage');
  assert.equal(on.rooms, 0, "the house's rooms stay hidden");
  assert(on.garage > 0);
  await page.screenshot({ path: join(shots, 'garage-3d.png') });
  await pressInShow(page, '#site');                                             // Surroundings off: the garage alone
  await frame();
  assert.deepEqual(await shown(), ['garage']);
  assert.equal((await house()).ground, 0);
  await pressInShow(page, '#site');
  await page.locator('#floors button', { hasText: 'Main' }).last().click();
  await frame();
  assert.equal((await house()).garage, 0, "the garage's rooms are not shown from the house");

  // the site plan draws the garage, the canopy with its posts and the ramp
  await page.click('[data-view=plan]');
  await page.click('#floors [data-site]');
  await page.waitForFunction(() => !!document.querySelector('[data-canopy="Porch"]'));
  for (const sel of ['[data-building="Garage"]', '[data-ramp="site:ramp:ramp"]']) assert(await page.locator(sel).count(), sel);
  await page.screenshot({ path: join(shots, 'site-plan.png') });

  // Outside builds them: the posts and the ramp
  await page.keyboard.press('1');
  await page.waitForFunction(() => (window as any).studio.vp.site);
  await ready();
  await page.waitForFunction(() => {
    const { vp } = (window as any).studio;
    return vp.objectsWhere((x: any) => x.src === 'site.roofs[0].posts').length > 0 && vp.objectsWhere((x: any) => x.src === 'site.ramps[0]').length > 0;
  });
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(shots, 'outside.png') });

  assert.deepEqual(errors, []);
  console.log('outbuild: ok');
} finally {
  await browser.close();
  server.stop(true);
}
