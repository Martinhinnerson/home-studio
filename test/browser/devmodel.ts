// #140: a device takes a library model (device.add/set `model`, the Model field in Properties): it draws
// that model instead of a box, keeps its entity, and one undo takes it back. Run with bun test/browser/devmodel.ts.
// Screenshots go to DEVMODEL_SHOTS (default: a temporary folder).
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';

const shots = process.env.DEVMODEL_SHOTS ?? await mkdtemp(join(tmpdir(), 'devmodel-shots-'));
await mkdir(shots, { recursive: true });
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });
try {
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(server.url + '?example=workshop&view=plan');
  const ready = () => page.waitForFunction(() => (window as any).studio?.ed.ready);
  await ready();
  const devices = () => page.evaluate(() => (window as any).studio.ed.raw.floors[0].devices as any[]);
  const text = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  const initial = await text();
  const point = (x: number, y: number) => page.evaluate(([x, y]) => {
    const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
    return { x: u + r.left, y: v + r.top };
  }, [x, y]);
  /** Meshes and triangles of what is drawn for the device named `name` in the 3D scene. */
  const drawn = (name: string) => page.evaluate((name) => {
    let meshes = 0, tris = 0;
    (window as any).studio.vp.scene.traverse((o: any) => {
      if (o.name !== name) return;
      o.traverse((m: any) => { if (m.isMesh) { meshes++; const g = m.geometry; tris += (g.index ? g.index.count : g.attributes.position.count) / 3; } });
    });
    return { meshes, tris };
  }, name);

  // a device placed from the Device tool (a tv), bound in Properties
  await page.keyboard.press('b');
  await page.getByLabel('Device category').selectOption('device');
  const p = await point(4, 1);
  await page.mouse.click(p.x, p.y);
  await ready();
  await page.click('#panel-tabs [data-tab=properties]');
  const entity = page.locator('input.ha-field').first();
  await entity.fill('media_player.shelf');
  await entity.press('Tab');
  await ready();
  const before = await text();
  await page.click('#views [data-view=floor]').catch(() => {});
  await page.waitForTimeout(800);
  const box = await drawn('Tv');
  assert(box.meshes > 0, 'the device is in the 3D scene');

  // an unknown model is refused with a message
  const model = page.getByLabel('Model', { exact: true });
  await model.fill('lib:no-such-model');
  await model.press('Tab');
  await ready();
  assert.equal((await devices())[0].model, undefined, 'unknown library model refused');

  // a library model: drawn as the model, entity kept
  await model.fill('lib:cabinet-blue');
  await model.press('Tab');
  await ready();
  const d = (await devices())[0];
  assert.equal(d.model, 'lib:cabinet-blue');
  assert.equal(d.entity, 'media_player.shelf', 'the entity binding stays');
  await page.waitForTimeout(1500);
  const lib = await drawn('Tv');
  assert(lib.tris > box.tris, `draws the model, not a box (${box.tris} -> ${lib.tris} triangles)`);
  await page.screenshot({ path: join(shots, '1-device-model.png') });

  // undo is one step
  await page.click('#undo');
  await ready();
  assert.equal(await text(), before, 'one undo takes the model off');
  await page.waitForTimeout(800);
  assert.equal((await drawn('Tv')).tris, box.tris, 'a box again');
  await page.screenshot({ path: join(shots, '2-after-undo.png') });
  assert.notEqual(before, initial);
  assert.deepEqual(errors, []);
  console.log('Device model: Properties field, unknown id refused, drawn as the library model, entity kept, undo passed');
} finally { await browser.close(); server.stop(true); }
