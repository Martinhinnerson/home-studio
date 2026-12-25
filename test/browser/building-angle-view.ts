// Render of a cottage standing at 336 degrees (#603, slice 2): bun test/browser/building-angle-view.ts (installed
// Chrome or CHROME_PATH). The house is made up from test/fixtures/building/cottage-text.ts. A floor view frames the
// turned cottage; its lamps, rooms, door, temperature reading and walls are where the turned building is; a tap on a
// lamp and on the door picks them; the figure in the game mode walks its rooms and not through its walls.
// Screenshots go to ANGLE_SHOTS or out/.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stageCommands } from '../../src/app/commands.ts';
import { toSite } from '../../src/core/frame.ts';
import { HouseDocument, normalize } from '../../src/core/index.ts';
import { COTTAGE } from '../fixtures/building/cottage-text.ts';
import { chromium, serveEditor, deadline, stepTimeout, type Page } from './guard.ts';

deadline(270000);
stepTimeout(90000);                                                    // software-rendered frames under load

const text = stageCommands(COTTAGE
  .replace('  plot: [-30, -20, 40, 30]\n', '  plot: [-30, -20, 40, 30]\n  features:\n    - {type: lawn, name: Lawn, points: [[-20, -15], [35, -15], [35, 25], [-20, 25]]}\n')
  .replace('area: kitchen, floor: concrete}', 'area: kitchen, floor: concrete, temperature: sensor.cottage_kitchen_temperature}'),
[{ op: 'building.turn', building: 'Cottage', deg: -24 }] as any).document.toString();
const frame = normalize(HouseDocument.parse(text).raw()).floors.find((f) => f.id === 'cottage')!.frame!;
const site = (x: number, y: number) => toSite(frame, [x, y]);

const dir = mkdtempSync(join(tmpdir(), 'building-angle-'));
writeFileSync(join(dir, 'house.yaml'), text);
const shots = process.env.ANGLE_SHOTS ?? join(import.meta.dir, '../../out/building-angle-shots');
mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map([['angle', dir]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
});

/** The camera and the floors at rest. */
const rest = (page: Page) => page.waitForFunction(() => {
  const c = (window as any).studio.render.viewer.core;
  return c._focus && ['x', 'y', 'z', 'dist'].every((k) => c._focus[k] === c._focusTo[k]) && Object.values(c._floors).every((f: any) => f.lift === f.liftTo);
});
async function floor(page: Page, key: string) {
  await page.click(`.render-floors [data-floor=${key}]`);
  await rest(page);
}
/** Where a point on the site (x, y, height) is on the screen. */
const screen = (page: Page, p: number[]) => page.evaluate((p) => {
  const c = (window as any).studio.render.viewer.core, cam = c._camera;
  cam.updateMatrixWorld();
  const v = new cam.position.constructor(p[0], p[2], -p[1]!).project(cam), r = c._renderer.domElement.getBoundingClientRect();
  return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height] as [number, number];
}, p);
const near = (a: number[], b: number[], what: string, tolerance = 0.02) => assert(a.every((v, i) => Math.abs(v - b[i]!) < tolerance), `${what}: ${a.map((v) => v.toFixed(2))} is not ${b.map((v) => v.toFixed(2))}`);

try {
  const errors: string[] = [];
  for (const [w, h] of [[1440, 900], [390, 844]] as const) {
    const context = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: w < 500 });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(server.url + '?example=angle&view=plan');
    await page.waitForFunction(() => (window as any).studio?.ed.ready);
    await page.click('#render-button');
    await page.waitForFunction(() => { const r = (window as any).studio.render; return r.active && r.shown && r.shown === r.draftId(); }, null, { timeout: 90_000 });
    await page.evaluate(() => {
      const { render } = (window as any).studio;
      (window as any).picked = [];
      render.viewer.on('select', (e: any) => (window as any).picked.push(e));
      render.viewer.setLayers(['lighting', 'temperature']);
      for (const id of ['light.cottage_porch', 'light.cottage_spots']) render.sim.set(id, 'on', { brightness: 255 });
      render.sim.set('sensor.cottage_kitchen_temperature', '23.5', { unit_of_measurement: '°C', device_class: 'temperature' });
    });
    const shot = (name: string) => page.screenshot({ path: join(shots, `${name}-${w}.png`) });

    await floor(page, 'outdoor');
    await shot('outside');

    await floor(page, 'cottage');
    // the view looks at the middle of the turned cottage
    const target = await page.evaluate(() => { const t = (window as any).studio.render.viewer.core._controls.target; return [t.x, -t.z]; });
    near(target, site(15.5, 3), 'the view\'s target');
    await shot('cottage');

    // lamps, the rooms' middles and the temperature reading are in the turned building
    const at = await page.evaluate(() => {
      const c = (window as any).studio.render.viewer.core;
      const world = (o: any) => { const v = o.getWorldPosition(new c._camera.position.constructor()); return [v.x, -v.z]; };
      return {
        own: (window as any).studio.render.viewer && (window as any).studio.render.shownPair.twin.lamps.find((l: any) => l.entity === 'light.cottage_porch').points[0],
        porch: world(c._lamps['light.cottage_porch'].parts[0].lights[0]),
        spots: c._lamps['light.cottage_spots'].parts[0].lights.map(world),
        label: c._labels.filter((l: any) => l.floor === 'cottage').map((l: any) => [l.pos.x, -l.pos.z]),
        roots: ['ground', 'cottage'].map((k) => { const n = c._floors[k].node; return [n.position.x, n.position.z, n.quaternion.y]; }),
        sofa: (() => { let p: number[] = []; c._floors.cottage.node.traverse((o: any) => { if (o.isMesh && /sofa/i.test(o.name + o.parent?.name) && !p.length) { o.geometry.computeBoundingBox(); const v = o.localToWorld(o.geometry.boundingBox.getCenter(new c._camera.position.constructor())); p = [v.x, -v.z]; } }); return p; })(),
      };
    });
    near([at.own[0], at.own[1]], [13.5, 0.9], 'twin.json keeps the lamp in the cottage\'s own metres', 0.35);
    near(at.porch, site(at.own[0], at.own[1]), 'the porch lamp');
    near(at.spots[0]!, site(13, 2), 'the first spot');
    near(at.spots[1]!, site(13, 4), 'the second spot');
    assert.equal(at.label.length, 1);
    near(at.label[0]!, site((12.15 + 14) / 2, 3), 'the kitchen\'s reading');
    for (const root of at.roots) near(root, [0, 0, 0], 'a floor\'s root stays on the site');
    near(at.sofa, site(16, 2), 'the sofa', 0.35);
    await page.waitForFunction(() => [...document.querySelectorAll('.label')].some((e) => (e as HTMLElement).offsetParent && /23[.,]5/.test(e.textContent ?? '')));

    // a ray down onto each room hits that room's floor, from the camera as it is
    for (const [key, x, y] of [['kitchen', 13.1, 3], ['parlour', 17, 3]] as const) {
      const p = site(x, y);
      const hit = await page.evaluate(([px, py]) => {
        const c = (window as any).studio.render.viewer.core, plates = Object.entries(c._rooms).filter(([, r]: any) => r.def?.floor === 'cottage').map(([k, r]: any) => [k, r.node]);
        c._model.updateMatrixWorld(true);
        return plates.filter(([, node]: any) => {
          let inside = false;
          node.traverse((o: any) => {
            if (!o.isMesh) return;
            const pos = o.geometry.attributes.position, idx = o.geometry.index, n = idx ? idx.count : pos.count;
            const v = [0, 1, 2].map(() => new c._camera.position.constructor());
            for (let i = 0; i < n; i += 3) {
              v.forEach((q, k) => q.fromBufferAttribute(pos, idx ? idx.getX(i + k) : i + k).applyMatrix4(o.matrixWorld));
              const d = [0, 1, 2].map((k) => (v[(k + 1) % 3]!.x - v[k]!.x) * (-py! - v[k]!.z) - (v[(k + 1) % 3]!.z - v[k]!.z) * (px! - v[k]!.x));
              if (d.every((s) => s >= 0) || d.every((s) => s <= 0)) inside ||= d.some((s) => Math.abs(s) > 1e-9);
            }
          });
          return inside;
        }).map(([k]) => k);
      }, p);
      assert.deepEqual(hit, [key], `the floor under ${x}, ${y} of the cottage`);
    }

    // a tap on a lamp and on the front door picks them
    const z = await page.evaluate(() => (window as any).studio.render.viewer.core._floors.cottage.z);
    const lamp = await page.evaluate(() => { const c = (window as any).studio.render.viewer.core, v = c._lamps['light.cottage_spots'].parts[0].lights[0].position; return [v.x, -v.z, v.y]; });
    let p = await screen(page, lamp);
    await page.mouse.click(p[0], p[1]);
    await page.waitForFunction(() => (window as any).picked.some((e: any) => e.entityId === 'light.cottage_spots' && e.floor === 'cottage'));
    const door = await page.evaluate(() => {
      const c = (window as any).studio.render.viewer.core, d = c._doors.find((d: any) => d.floor === 'cottage' && /front/i.test(d.name));
      const b = new c._cut.uCutCam.value.constructor();
      d.node.updateWorldMatrix(true, true);
      let n = 0;
      d.node.traverse((o: any) => { if (o.isMesh) { o.geometry.computeBoundingBox(); b.add(o.localToWorld(o.geometry.boundingBox.getCenter(new c._camera.position.constructor()))); n++; } });
      b.divideScalar(n);
      return [b.x, -b.z, b.y];
    });
    near(door.slice(0, 2), site(12 + 0.625 + 0.45, 1), 'the front door', 0.4);

    // the walls: cut towards the camera where the turned walls stand
    await page.evaluate(() => (window as any).studio.render.viewer.core._setFullWalls(true));
    await page.waitForFunction(() => (window as any).studio.render.viewer.core._cut.uCutLowN.value > 0);
    await page.waitForTimeout(600);                                    // walls ease down
    const cut = await page.evaluate((pts) => {
      const c = (window as any).studio.render.viewer.core;
      return pts.map(([x, y, zz]) => c._cutAt(new c._camera.position.constructor(x, zz, -y!), false) > 0.5);
    }, [[...site(15.5, 1), z + 2], [...site(15.5, 5), z + 2]]);
    assert.deepEqual(cut, [true, false], 'the near (south) wall is down, the far one stands');
    await shot('cottage-full-walls');
    await page.evaluate(() => (window as any).studio.render.viewer.core._setFullWalls(false));

    // a tap on the door opens it (Render without a live house: the door only)
    // (on the phone the floor list and the panel may lie over it: the wide screen is the one that must reach it)
    p = await screen(page, [door[0]!, door[1]!, z + 0.9]);
    const free = await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.tagName === 'CANVAS', p);
    if (w > 500) assert(free, 'the door is not covered');
    if (free) {
      await page.mouse.click(p[0], p[1]);
      await page.waitForFunction(() => (window as any).picked.some((e: any) => /^door:/.test(e.elementId ?? '') && e.floor === 'cottage'), null, { timeout: 30_000 });
    } else console.log(`${w}: the door is under the panels, not tapped`);

    // straight from above
    await page.evaluate(() => (window as any).studio.render.viewer.setCamera({ polar: 0.5, azimuth: 180 }));
    await page.waitForTimeout(800);
    await shot('cottage-above');

    // the figure walks the rooms and not through the walls
    const nav = await page.evaluate((pts) => {
      const c = (window as any).studio.render.viewer.core, n = c._buildNav('cottage');
      return pts.map(([x, y]) => c._navAt(n, x, -y!, null) !== null);
    }, [site(13, 1.7), site(15.3, 2.6), site(19, 2.2), site(12, 3), site(16, 5)]);
    assert.deepEqual(nav, [true, true, false, false, false], 'two rooms, then three points in walls');

    // the whole-house view stacks the cottage, whole: nothing of it is taken for the garden
    await floor(page, 'all');
    const layers = await page.evaluate(() => {
      const c = (window as any).studio.render.viewer.core, out: string[] = [];
      c._floors.cottage.node.traverse((o: any) => { let p = o; while (p && !p.userData.role) p = p.parent; if (o.isMesh && ['walls', 'floor', 'base_slab'].includes(p?.userData.role) && o.layers.mask !== 1) out.push(o.name); });
      return out;
    });
    assert.deepEqual(layers, [], 'walls and floors of the cottage are not put outside');
    await shot('cottage-stacked');
    await context.close();
  }
  assert.deepEqual(errors, []);
  console.log('building-angle-view ok; screenshots in', shots);
} finally {
  await browser.close();
  server.stop(true);
  rmSync(dir, { recursive: true, force: true });
}
