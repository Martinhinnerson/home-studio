// #571: the plan's room tags keep off furniture, device symbols and each other on small-villa, stay put under a
// zoom and while furniture is dragged (the item's ghost moves; the plan is drawn again at the drop), and move out of its way once it is dropped. 1440 and 390 px.
// bun test/browser/room-labels.ts   Screenshots: SHOTS.
import { strict as assert } from 'node:assert';
import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, track } from './guard.ts';
import type { Page } from './guard.ts';

deadline(240000);
const dir = await mkdtemp(join(tmpdir(), 'room-labels-'));
track(() => rm(dir, { recursive: true, force: true }));
await cp(join(import.meta.dir, '../fixtures/viewer/small-villa'), dir, { recursive: true });
const shots = process.env.SHOTS;
if (shots) await mkdir(shots, { recursive: true });
const server = serveEditor(() => new Map([['villa', dir]]));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const errors: string[] = [];

async function open(width: number, height: number, floor: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/ha/**', (r) => r.fulfill({ status: 404, body: '{}' }));
  await page.goto(server.url + `?example=villa&view=plan&floor=${floor}`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
  await page.waitForFunction(() => {
    const s = (window as any).studio;
    return s.roomTags.took > 0 && document.querySelectorAll('.room-tag').length && !document.querySelector('.gliding');
  });
  return page;
}

/** Each shown tag's covering of furniture (not rugs), device symbols and other tags; the hidden tags. */
const covered = (page: Page) => page.evaluate(() => {
  const { ed } = (window as any).studio;
  const rugs = new Set(ed.house.floors.flatMap((f: any) => f.furniture).filter((i: any) => i.type === 'rug').map((i: any) => i.uid));
  const things = [...document.querySelectorAll('#plan-paper .plan-furniture [data-uid], #plan-paper .plan-devices circle')]
    .filter((e) => !rugs.has(e.getAttribute('data-uid')))
    .map((e) => ({ what: e.getAttribute('data-uid') ?? 'symbol', r: e.getBoundingClientRect() }));
  const tags = [...document.querySelectorAll<HTMLElement>('.room-tag')];
  const hidden = tags.filter((t) => t.style.visibility === 'hidden').map((t) => t.textContent);
  const out: string[] = [];
  const over = (a: DOMRect, b: DOMRect) => a.left < b.right - .5 && b.left < a.right - .5 && a.top < b.bottom - .5 && b.top < a.bottom - .5;
  for (const [i, tag] of tags.entries()) {
    const r = tag.getBoundingClientRect();
    for (const t of things) if (over(r, t.r)) out.push(`${tag.textContent} on ${t.what}`);
    for (const other of tags.slice(i + 1)) if (over(r, other.getBoundingClientRect())) out.push(`${tag.textContent} on ${other.textContent}`);
  }
  return { out, hidden, count: tags.length, took: (window as any).studio.roomTags.took as number };
});

/** Where each tag stands, in house metres. */
const places = (page: Page) => page.evaluate(() => Object.fromEntries(
  [...(window as any).studio.ed.overlay.labels].filter(([k]: [string]) => k.startsWith('room:')).map(([k, l]: [string, any]) => [k, [l.at[0], l.at[1]]])));
const frame = (page: Page) => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));

try {
  for (const floor of ['ground', 'upper']) {
    const page = await open(1440, 900, floor);
    const wide = await covered(page);
    assert.deepEqual(wide.out, [], `${floor}: tags clear of everything at 1440 px`);
    assert.deepEqual(wide.hidden, [], `${floor}: every tag shown`);
    console.log(`${floor}: ${wide.count} tags placed in ${wide.took.toFixed(1)} ms`);
    if (shots) await page.screenshot({ path: join(shots, `room-labels-${floor}-1440.png`) });

    // a zoom in leaves them where they are
    const before = await places(page);
    for (let i = 0; i < 2; i++) {
      const mpp = await page.evaluate(() => (window as any).studio.vp.metresPerPixel());
      await page.click('#zoom-in');
      await page.waitForFunction((m) => (window as any).studio.vp.metresPerPixel() < m * .95, mpp);
    }
    await frame(page);
    assert.deepEqual(await places(page), before, `${floor}: a zoom moves no tag`);
    await page.context().close();
  }

  const narrow = await open(390, 844, 'ground');
  const small = await covered(narrow);
  assert.deepEqual(small.out, [], 'tags clear of everything at 390 px (each room has a free spot there)');
  assert.deepEqual(small.hidden, [], 'every tag shown at 390 px');
  if (shots) await narrow.screenshot({ path: join(shots, 'room-labels-ground-390.png') });
  await narrow.context().close();

  // drag the sofa under the Living room tag: the tag holds still until the drop, then gives way
  const page = await open(1440, 900, 'ground');
  const { from, to, key } = await page.evaluate(() => {
    const { ed, vp } = (window as any).studio;
    const floor = ed.house.floors[vp.floor], sofa = floor.furniture.find((i: any) => i.type === 'sofa');
    const [key, tag] = [...ed.overlay.labels].find(([, l]: any) => l.el.textContent.startsWith('Living room'))!;
    const view = vp.el.getBoundingClientRect(), screen = (p: number[]) => { const [x, y] = vp.toScreen([p[0], p[1], vp.floorZ()]); return [x + view.left, y + view.top]; };
    return { from: screen(sofa.at), to: screen(tag.at), key };
  });
  const before = await places(page);
  await page.mouse.click(from[0]!, from[1]!);
  await page.waitForFunction(() => (window as any).studio.ed.selection?.kind === 'item');
  await page.mouse.move(from[0]!, from[1]!);
  await page.mouse.down();
  await page.mouse.move(to[0]!, to[1]!, { steps: 6 });
  await frame(page);
  assert.deepEqual((await places(page))[key], before[key], 'the tag holds still while the sofa is dragged');
  await page.mouse.up();
  await page.waitForFunction(([k, at]) => {
    const l = (window as any).studio.ed.overlay.labels.get(k);
    return l && Math.hypot(l.at[0] - (at as number[])[0], l.at[1] - (at as number[])[1]) > .1;
  }, [key, before[key]] as const);
  await frame(page);
  assert.deepEqual((await covered(page)).out.filter((s) => s.startsWith('Living room')), [], 'after the drop it is clear of the sofa');
  assert.deepEqual(errors, []);
  console.log('room-labels: ok');
} finally {
  await browser.close();
  server.stop(true);
}
