// #504: a Live Home 3D project (.lhzd) opens as an unsaved new house: from File > Open file and dropped on the page, with a
// report of what came in. A damaged one, or No to the question about unsaved changes, leaves the open house alone.
// A made-up project only (test/fixtures/livehome.ts). HS_SHOTS=<folder> keeps pictures.
import { strict as assert } from 'node:assert';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cabin, lhzd } from '../fixtures/livehome.ts';
import { answerAsks } from './ask.ts';
import { chromium, serveEditor } from './guard.ts';

const tmp = mkdtempSync(join(tmpdir(), 'hs-livehome-'));
const good = join(tmp, 'Cabin <i>plan</i>.lhzd'.replace(/[<>/]/g, '_')), bad = join(tmp, 'Broken.lhzd');
const bytes = await lhzd(cabin());
writeFileSync(good, bytes);
writeFileSync(bad, bytes.slice(0, 700));
const server = serveEditor(() => new Map());
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch((e) => { server.stop(true); throw e; });
try {
  const open = async (o: { width?: number; height?: number; lang?: string; scheme?: 'light' | 'dark' } = {}) => {
    const ctx = await browser.newContext({ viewport: { width: o.width ?? 1280, height: o.height ?? 900 }, colorScheme: o.scheme ?? 'light' });
    await ctx.addInitScript((lang) => {
      for (const k of ['showOpenFilePicker', 'showSaveFilePicker', 'showDirectoryPicker']) delete (window as any)[k];
      if (lang) localStorage.setItem('home-studio:language', lang);
      (window as any).__pwned = 0;
    }, o.lang ?? '');
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    const ask = await answerAsks(page);
    await page.goto(String(server.url));
    await page.waitForSelector('#start-open');
    const shot = async (name: string) => { if (process.env.HS_SHOTS) await page.screenshot({ path: join(process.env.HS_SHOTS, `${name}.png`) }); };
    const pick = async (file: string, button = '#start-open') => { const [c] = await Promise.all([page.waitForEvent('filechooser'), page.click(button)]); await c.setFiles(file); };
    const drop = async (name: string, data: Uint8Array, on: string) => {
      const dt = await page.evaluateHandle(({ name, b64 }) => { const d = new DataTransfer(); d.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name)); return d; }, { name, b64: Buffer.from(data).toString('base64') });
      await page.dispatchEvent(on, 'dragover', { dataTransfer: dt });
      await page.dispatchEvent(on, 'drop', { dataTransfer: dt });
    };
    const state = () => page.evaluate(() => { const ed = (window as any).studio.ed; return { house: ed.raw?.house, floors: ed.raw?.floors?.length, dirty: ed.dirty, handle: ed.source?.handle ?? null, name: ed.source?.name }; });
    return { ctx, page, ask, shot, pick, drop, state };
  };

  // picked on the start screen
  const a = await open();
  await a.pick(good);
  await a.page.waitForSelector('dialog.import-report[open]');
  const said = await a.page.innerText('dialog.import-report');
  for (const s of ['not saved yet', '3 floors, 10 walls, 2 doors', 'Changed on the way', 'turned 17°', 'Left out', 'Straight stairs']) assert.ok(said.includes(s), `${s} in: ${said}`);
  assert.ok((await a.page.textContent('dialog.import-report'))!.includes('Sun deck'));
  assert.equal(await a.page.evaluate(() => document.activeElement?.textContent), 'Close');
  assert.deepEqual(await a.state(), { house: 'Cabin _i_plan__i_', floors: 4, dirty: true, handle: null, name: 'house.yaml' });
  await a.shot('report');
  await a.page.keyboard.press('Escape');
  await a.page.waitForFunction(() => !document.querySelector('dialog.import-report'));
  await a.page.waitForFunction(() => (window as any).studio.ed.ready);
  await a.shot('plan');

  // a damaged file and a No keep the house that is open
  await a.page.evaluate(() => { (window as any).studio.ed.raw.__mark = 1; });
  await a.drop('Broken.lhzd', bytes.slice(0, 700), '#viewport');
  await a.page.waitForFunction(() => /Broken\.lhzd: This is not a Live Home 3D project/.test(document.body.innerText));
  assert.equal(a.ask.asked.length, 0, 'nothing is asked about a file that cannot be read');
  const told = a.page.locator('dialog[data-file-problem]');
  assert.match(await told.innerText(), /The file was not opened[\s\S]*save it again/);
  // a file dropped while the notice is up is taken: the notice gives way to it (the next two steps)
  a.ask.answer = false;
  await a.drop('Other.lhzd', bytes, '#viewport');
  await a.ask.until(1);
  assert.equal(await told.count(), 0);
  assert.equal((await a.state()).house, 'Cabin _i_plan__i_');
  // dropped, and Yes: replaced, with its own report; the drawing's own drop never saw it
  a.ask.answer = true;
  await a.drop('Other <img src=x onerror=__pwned=1>.lhzd', bytes, '#viewport');
  await a.page.waitForSelector('dialog.import-report[open]');
  assert.equal((await a.state()).house, 'Other <img src=x onerror=__pwned=1>');
  assert.equal(await a.page.locator('dialog.import-report img, dialog.import-report b').count(), 0, 'names are text');
  assert.equal(await a.page.evaluate(() => (window as any).__pwned), 0);
  assert.equal(await a.page.evaluate(() => /one model at a time|\.glb/i.test(document.querySelector('#toast')?.textContent ?? '')), false);
  await a.page.keyboard.press('Escape');
  // the 3D view of it
  await a.page.waitForFunction(() => (window as any).studio.ed.ready);
  await a.page.keyboard.press('Escape');
  if (process.env.HS_SHOTS) { await a.page.evaluate(() => (window as any).studio.setSite?.()); await a.page.waitForTimeout(2500); await a.shot('site'); }
  await a.ctx.close();

  // dropped on the start screen, in Swedish, dark, on a phone
  const b = await open({ width: 390, height: 780, lang: 'sv', scheme: 'dark' });
  await b.shot('start-sv');
  await b.drop('Stuga.lhzd', bytes, '#empty');
  await b.page.waitForSelector('dialog.import-report[open]');
  const sv = await b.page.innerText('dialog.import-report');
  for (const s of ['Stuga från Live Home 3D', '3 våningar, 10 väggar', 'Utelämnat']) assert.ok(sv.includes(s), `${s} in: ${sv}`);
  assert.ok(!/\{\w+\}|\b(wall|floor|room)s?\b/i.test(sv.replace(/Big &.*?room/g, '')), sv);
  assert.deepEqual(await b.page.evaluate(() => (window as any).studio.ed.raw.floors.map((f: any) => f.name)), ['Källare', 'Bottenvåning', 'Övervåning', 'Tak']);
  const box = await b.page.locator('dialog.import-report').boundingBox();
  assert.ok(box && box.x >= 0 && box.x + box.width <= 390 && box.height <= 780, JSON.stringify(box));
  await b.shot('report-sv-phone');
  await b.ctx.close();
  assert.deepEqual(errors, []);
  console.log('livehome: ok');
} finally {
  await browser.close();
  server.stop(true);
}
