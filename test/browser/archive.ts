// #304 (N1): File > Export project archive downloads a .hstudio with the house and its palettes/textures/references;
// File > Open project archive reads it back with no folder access (showOpenFilePicker removed, as in Safari).
// A damaged archive leaves the open house alone. Temporary folders and made-up files only.
import { strict as assert } from 'node:assert';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unpackArchive } from '../../src/io/archive.ts';
import { exportFor } from './export.ts';
import { chromium, serveEditor } from './guard.ts';

const tmp = mkdtempSync(join(tmpdir(), 'hs-arch-'));
const house = join(tmp, 'house');
for (const d of ['palettes', 'textures', 'references']) mkdirSync(join(house, d), { recursive: true });
const yaml = '# a comment that must survive\n' + readFileSync(join(import.meta.dir, '../fixtures/editor/house.yaml'), 'utf8');
writeFileSync(join(house, 'house.yaml'), yaml);
writeFileSync(join(house, 'palettes/acme.json'), '{"vendor":"acme","colours":[]}');
writeFileSync(join(house, 'textures/oak.png'), new Uint8Array(200).map((_, i) => i));
writeFileSync(join(house, 'references/token.txt'), 'x');         // looks like a credential: never packed
writeFileSync(join(house, 'references/plan.png'), new Uint8Array([1, 2, 3]));
const server = serveEditor(() => new Map([['workshop', house]]));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  await ctx.addInitScript(() => { delete (window as any).showOpenFilePicker; delete (window as any).showSaveFilePicker; delete (window as any).showDirectoryPicker; });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(server.url + '?example=workshop&view=floor');
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  const rawJson = () => page.evaluate(() => JSON.stringify((window as any).studio.ed.raw));
  const before = await rawJson();

  const dl = await exportFor(page, 'me', async () => { await page.click('#file-button'); await page.click('#export-archive'); });
  assert.match(dl.suggestedFilename(), /\.hstudio$/);
  const file = join(tmp, dl.suggestedFilename());
  await dl.saveAs(file);
  const u = await unpackArchive(new Uint8Array(readFileSync(file)));
  assert.equal(new TextDecoder().decode(u.files.get('house.yaml')).startsWith('# a comment that must survive'), true, 'comments are kept');
  for (const p of ['house.yaml', 'hstudio.json', 'palettes/acme.json', 'textures/oak.png', 'references/plan.png']) assert.ok(u.files.has(p), p);
  assert.ok(!u.files.has('references/token.txt'), 'credential-like files are left out');

  // a damaged archive does not replace the open house
  writeFileSync(join(tmp, 'bad.hstudio'), 'not a zip');
  await page.click('#file-button');
  const [c1] = await Promise.all([page.waitForEvent('filechooser'), page.click('#open-archive')]);
  await c1.setFiles(join(tmp, 'bad.hstudio'));
  const told = page.locator('dialog[data-file-problem]');
  await told.waitFor();
  assert.match(await told.innerText(), /Could not open the archive[\s\S]*bad\.hstudio cannot be read as a project archive[\s\S]*Export the project again/);
  assert.match(await told.locator('p.detail').innerText(), /zip/);
  assert.equal(await rawJson(), before);
  await told.locator('[data-ask=cancel]').click();
  await told.waitFor({ state: 'detached' });

  // a good one opens: same house, files readable from the archive
  await page.click('#file-button');
  const [c2] = await Promise.all([page.waitForEvent('filechooser'), page.click('#open-archive')]);
  await c2.setFiles(file);
  await page.waitForFunction(() => /\.hstudio/.test((window as any).studio.ed.source?.label ?? ''));
  await page.waitForFunction(() => (window as any).studio.ed.ready);
  assert.equal(await rawJson(), before, 'the same house after the round trip');
  const listed = await page.evaluate(async () => { const s = (window as any).studio.ed.source; return { l: await s.list(), n: (await s.readFile('textures/oak.png')).length }; });
  assert.deepEqual(listed.l.sort(), ['house.yaml', 'palettes/acme.json', 'references/plan.png', 'textures/oak.png']);
  assert.equal(listed.n, 200);
  assert.deepEqual(errors, []);
  console.log('archive: ok');
} finally {
  await browser.close();
  server.stop(true);
}
