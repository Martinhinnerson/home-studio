// Run with bun test/browser/repeat-row.ts (installed Chrome or CHROME_PATH).
import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from './guard.ts';
import { houseFolders } from '../../src/app/server.ts';
import { serveEditor } from './guard.ts';

const example = houseFolders().get('small-villa');
assert(example, 'small-villa example is required');
const original = await Bun.file(join(example, 'house.yaml')).text();
const chair = '{type: chair, at: [7.05, 0.62], name: Dining chair 1}';
assert(original.includes(chair));
const folder = await mkdtemp(join(tmpdir(), 'repeat-row-'));
await Bun.write(join(folder, 'house.yaml'), original.replace(chair,
  '{id: repeat_source, type: chair, at: [7.05, 0.62], name: Dining chair 1, rot: 37, z: 0.15, entity: switch.test_chair, sensor: sensor.test_chair}'));
const server = serveEditor(() => new Map([['small-villa', folder]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(async (error) => { server.stop(true); await rm(folder, { recursive: true }); throw error; });

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url + '?example=small-villa&view=plan&floor=ground&tool=move');
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  const position = await page.evaluate(() => {
    const { vp } = (window as any).studio;
    const rect = vp.el.getBoundingClientRect();
    const [x, y] = vp.toScreen([7.05, 0.62, vp.floorZ()]);
    return { x: x + rect.left, y: y + rect.top };
  });
  await page.mouse.click(position.x, position.y);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.selection?.uid), 'repeat_source');
  const snapshot = () => page.evaluate(() => {
    const { ed } = (window as any).studio;
    return { yaml: ed.doc.toString(), items: ed.raw.floors[0].furniture, undo: ed.history.undoStack.length };
  });
  const centers = () => page.evaluate(() => {
    const { ov } = (window as any).studio.tools.move;
    return ov.names().filter((name: string) => name.startsWith('repeat-row-')).map((name: string) => {
      const corners = ov.parts.get(name).geometry.getAttribute('position');
      return [0, 1].map((axis) => Math.round(Array.from({ length: 4 }, (_, i) =>
        corners.array[i * 3 + axis]).reduce((total, x) => total + x, 0) * 250) / 1000);
    });
  });
  const before = await snapshot();
  const repeat = page.getByRole('button', { name: 'Repeat in row' });
  await repeat.click();
  const dialog = page.getByRole('dialog', { name: 'Repeat in row' });
  const submit = dialog.getByRole('button', { name: 'Create copies' });
  assert.deepEqual(await centers(), [[7.65, 0.62], [8.25, 0.62], [8.85, 0.62]]);
  await dialog.getByLabel('Axis').selectOption('y-');
  await dialog.getByLabel('Centre spacing').fill('40 cm');
  await dialog.getByLabel('Additional copies').fill('2');
  assert.deepEqual(await centers(), [[7.05, 0.22], [7.05, -0.18]]);
  await dialog.getByLabel('Centre spacing').fill('0');
  assert(await submit.isDisabled());
  assert.deepEqual(await centers(), []);
  await dialog.getByLabel('Centre spacing').fill('40 cm');
  assert.deepEqual(await centers(), [[7.05, 0.22], [7.05, -0.18]]);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual(await centers(), []);

  await repeat.click();
  await submit.click();
  const after = await snapshot();
  assert.equal(after.undo, before.undo + 1);
  assert.deepEqual(after.items.slice(0, before.items.length), before.items);
  const copies = after.items.slice(before.items.length);
  assert.deepEqual(copies.map((item: any) => item.at), [[7.65, 0.62], [8.25, 0.62], [8.85, 0.62]]);
  const ids = new Set(['repeat_source']);
  for (const copy of copies) {
    assert(copy.id && !ids.has(copy.id));
    ids.add(copy.id);
    assert.equal(copy.rot, 37);
    assert.equal(copy.z, 0.15);
    assert.equal(copy.entity, undefined);
    assert.equal(copy.sensor, undefined);
  }
  assert.deepEqual(await centers(), []);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual(errors, []);
  console.log('Chrome passed furniture repeat preview, validation, Escape, copy identity and bindings, and one-step undo.');
} finally {
  await browser.close();
  server.stop(true);
  await rm(folder, { recursive: true });
}
