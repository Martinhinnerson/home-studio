// #236, #275: an agent proposal reviewed in a real editor page. The card is mounted the way the chat dock does it, with a
// proposal made by the proposals module from the draft. Checks groups and dependencies, the binding tick, going to a
// changed object, stale and conflict rechecks when the draft is edited meanwhile, one undo step, reject, and that model
// text is never markup. Screenshots (wide and narrow) go to KEEP_PNG or a temporary folder.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor, type Page } from './guard.ts';

const root = join(import.meta.dir, '../..');
const shots = process.env.KEEP_PNG ?? mkdtempSync(join(tmpdir(), 'proposal-review-'));
mkdirSync(shots, { recursive: true });
const built = await Bun.build({ entrypoints: [join(import.meta.dir, 'proposal-review-page.ts')], format: 'iife', target: 'browser' });
assert(built.success, String(built.logs));
const script = await built.outputs[0]!.text();

// the health fixture (Home Assistant bindings, an overlap) without its deliberately missing model, so the editor builds
const house = mkdtempSync(join(tmpdir(), 'proposal-review-house-'));
writeFileSync(join(house, 'house.yaml'), readFileSync(join(root, 'test/fixtures/health/house.yaml'), 'utf8').replace(/^.*missing-bust.*\n/m, ''));
const server = serveEditor(() => new Map([['health', house]]));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });

const GROUPS = [
  { id: 'sofa', title: 'Move the sofa', ops: [{ op: 'move', id: 'sofa', at: [2.5, 3] }] },
  { id: 'table', title: 'Move the table off the sofa', ops: [{ op: 'move', id: 'table', at: [1.5, 1.5] }] },
  { id: 'turn', title: 'Turn the table', requires: ['table'], ops: [{ op: 'turn', id: 'table', deg: 90 }] },
  { id: 'area', title: 'Unlink the living room area', ops: [{ op: 'room.set', room: 'living', area: null }] },
];

async function mount(page: Page, input: Record<string, unknown>, width: number): Promise<void> {
  await page.evaluate(({ input, width }) => {
    const w = window as any, ed = w.studio.ed, text = ed.doc.toString();
    const p = w.review.createProposal(text, w.review.revisionOf(text), w.review.parseProposalInput(input), { id: 'trial', house: 'house.yaml', created: '2026-12-23T00:00:00.000Z' });
    document.getElementById('dock')?.remove();
    const dock = document.createElement('div');
    dock.id = 'dock';
    dock.style.cssText = `position:fixed;right:0;top:0;bottom:0;width:${width}px;overflow:auto;z-index:1000;padding:8px;box-sizing:border-box;background:var(--panel,#f5f7f5)`;
    document.body.append(dock);
    w.events = [];
    dock.addEventListener('proposal-accepted', (e: any) => w.events.push(['accepted', e.detail.groups]));
    dock.addEventListener('proposal-rejected', () => w.events.push(['rejected']));
    dock.append(w.review.proposalCard(ed, p));
  }, { input, width });
}
const state = (page: Page) => page.evaluate(() => (document.querySelector('.proposal-card') as HTMLElement).dataset.state);
const doc = (page: Page) => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
// #650: a group's pictures are drawn once they are in view
async function pictureOf(page: Page, group: string): Promise<{ state: string; before: string; after: string; ms: number }> {
  const el = page.locator(`.pr-pics[data-group=${group}]`);
  await el.scrollIntoViewIfNeeded();
  await page.waitForFunction((g) => !['waiting', undefined].includes((document.querySelector(`.pr-pics[data-group=${g}]`) as HTMLElement)?.dataset.state), group);
  return el.evaluate((e: HTMLElement) => ({ state: e.dataset.state!, ms: Number(e.dataset.ms ?? 0),
    before: e.querySelector<HTMLImageElement>('img[data-side=before]')?.src ?? '', after: e.querySelector<HTMLImageElement>('img[data-side=after]')?.src ?? '' }));
}
const svg = (src: string) => decodeURIComponent(src.slice(src.indexOf(',') + 1));
const waitState = (page: Page, s: string) => page.waitForFunction((s) => (document.querySelector('.proposal-card') as HTMLElement)?.dataset.state === s, s);

try {
  for (const [width, dock] of [[1280, 360], [390, 390]] as const) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(server.url + '?example=health&view=plan');
    await page.waitForFunction(() => (window as any).studio?.ed.ready);
    await page.addScriptTag({ content: script });
    const original = await doc(page);
    await mount(page, { title: 'Make room around the sofa', reason: 'The table overlaps the sofa.', by: 'agent', groups: GROUPS }, dock);
    const card = page.locator('.proposal-card');
    assert.equal(await state(page), 'open');
    // a picture per group that moves something; the one that only unlinks an area says so instead
    const sofa = await pictureOf(page, 'sofa');
    assert.equal(sofa.state, 'drawn');
    assert.match(svg(sofa.before), /#c62828/);
    assert.match(svg(sofa.after), /#12804a/);
    const view = /viewBox="[^"]+"/;
    assert.equal(svg(sofa.before).match(view)![0], svg(sofa.after).match(view)![0]);
    console.log(`proposal-review: a picture pair took ${sofa.ms} ms at ${width}`);
    const pics = card.locator('.pr-pics[data-group=sofa] img');
    await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>('img.pr-pic')].every((i) => i.complete && i.naturalWidth > 0));
    assert.match((await pics.first().getAttribute('alt'))!, /before.*sofa/i);
    const [one, two] = [await pics.nth(0).boundingBox(), await pics.nth(1).boundingBox()];
    assert.ok(Math.abs(two!.y - one!.y) < 2 && two!.x >= one!.x + one!.width && one!.width > 140, 'side by side, a phone too');
    assert.equal((await pictureOf(page, 'area')).state, 'none');
    assert.match(await card.locator('.pr-pics[data-group=area]').innerText(), /Nothing to see on the plan.*living/s);
    assert.equal((await pictureOf(page, 'turn')).state, 'drawn');
    await card.locator('.pr-pics[data-group=sofa]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(shots, `pictures-${width}.png`) });
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    await page.screenshot({ path: join(shots, `pictures-dark-${width}.png`) });
    await page.evaluate(() => { delete document.documentElement.dataset.theme; });
    assert.match(await card.innerText(), /Make room around the sofa[\s\S]*The table overlaps the sofa/);
    assert.equal(await card.locator('.pr-groups input').count(), 4);
    assert.match(await card.locator('.pr-groups').innerText(), /needs table/);
    // losing a binding needs the tick
    const accept = card.locator('.pr-accept');
    assert.equal(await accept.innerText(), 'Accept all');
    assert.ok(await accept.isDisabled());
    assert.match(await card.locator('.pr-drop').innerText(), /area:living_room/);
    await card.locator('.pr-drop-ok').check();
    assert.ok(await accept.isEnabled());
    // dependencies: unticking table unticks turn; ticking turn ticks table again
    await card.locator('input[data-group=area]').uncheck();
    await card.locator('input[data-group=table]').uncheck();
    assert.equal(await card.locator('input[data-group=turn]').isChecked(), false);
    assert.equal(await accept.innerText(), 'Accept 1 group');
    await card.locator('input[data-group=turn]').check();
    assert.equal(await card.locator('input[data-group=table]').isChecked(), true);
    assert.equal(await card.locator('.pr-drop').count(), 0);
    assert.ok(await accept.isEnabled());
    // what changes, health, and going to an object
    assert.match(await card.locator('.pr-changes').innerText(), /What changes \(2\)[\s\S]*sofa[\s\S]*at[\s\S]*\[3,3\][\s\S]*\[2\.5,3\]/);
    await page.waitForFunction(() => !/checking/.test(document.querySelector('.pr-health summary')?.textContent ?? 'checking'));
    assert.match(await card.locator('.pr-health summary').innerText(), /resolved/);
    await card.locator('.pr-obj[data-object=sofa] button').click();
    assert.equal(await page.evaluate(() => (window as any).studio.ed.selection?.uid), 'sofa');
    await page.screenshot({ path: join(shots, `open-${width}.png`) });

    // the draft is edited meanwhile: stale, rechecked
    await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.moveItem('far-chair', [11, 7])));
    await waitState(page, 'stale');
    assert.match(await card.locator('.pr-status').innerText(), /Rechecked/);
    // the pictures follow the draft: with the sofa moved by hand, its "before" is another one
    await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.moveItem('sofa', [4, 4])));
    await page.waitForFunction((was) => { const i = document.querySelector<HTMLImageElement>('.pr-pics[data-group=sofa] img[data-side=before]'); document.querySelector('.pr-pics[data-group=sofa]')?.scrollIntoView(); return !!i && i.src !== was; }, sofa.before);
    await page.evaluate(() => (window as any).studio.ed.undo());
    // the table goes: its groups conflict, the sofa can still be accepted
    await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.remove(['floors', 0, 'furniture', 1])));
    await waitState(page, 'conflict');
    assert.ok(await card.locator('input[data-group=table]').isDisabled());
    assert.ok(await card.locator('input[data-group=turn]').isDisabled());
    assert.match(await card.locator('.pr-groups').innerText(), /Conflict:/);
    assert.ok(await accept.isEnabled());
    await page.screenshot({ path: join(shots, `conflict-${width}.png`) });
    await page.evaluate(() => (window as any).studio.ed.undo());
    await waitState(page, 'stale');

    // accept: one undo step, the draft only
    const before = await doc(page);
    await card.locator('input[data-group=area]').uncheck();
    await accept.click();
    await waitState(page, 'accepted');
    const after = await page.evaluate(() => (window as any).studio.ed.raw.floors[0].furniture.filter((f: any) => ['sofa', 'table'].includes(f.id)).map((f: any) => [f.id, f.at, f.rot ?? 0]));
    assert.deepEqual(after, [['sofa', [2.5, 3], 0], ['table', [1.5, 1.5], 90]]);
    assert.deepEqual(await page.evaluate(() => (window as any).events), [['accepted', ['sofa', 'table', 'turn']]]);
    assert.equal(await page.evaluate(() => (window as any).studio.ed.dirty), true);
    assert.match(await card.locator('.pr-status').innerText(), /one undo step\. Not saved/);
    await page.screenshot({ path: join(shots, `accepted-${width}.png`) });
    await page.evaluate(() => (window as any).studio.ed.undo());
    assert.equal(await doc(page), before);
    await waitState(page, 'stale');
    assert.match(await card.locator('.pr-status').innerText(), /Undone/);
    // and the card's own Undo
    await accept.click();
    await waitState(page, 'accepted');
    await card.locator('.pr-undo').click();
    assert.equal(await doc(page), before);
    await page.evaluate(() => (window as any).studio.ed.undo());
    assert.equal(await doc(page), original);

    // reject leaves the draft alone; model text is never markup
    await mount(page, { title: '<img src=x onerror="window.pwned=1">Tidy', reason: '<b>bold</b>', groups: [{ id: 'a', title: '<script>window.pwned=2</script>', ops: [{ op: 'move', id: 'sofa', at: [2, 3] }] }] }, dock);
    const hostile = await pictureOf(page, 'a');
    assert.doesNotMatch(svg(hostile.before) + svg(hostile.after), /<script|onerror/);
    assert.equal(await page.locator('.proposal-card img:not(.pr-pic), .proposal-card b, .proposal-card script').count(), 0);
    assert.match(await page.locator('.proposal-card h3').innerText(), /<img src=x/);
    await page.locator('.pr-reject').click();
    await waitState(page, 'rejected');
    assert.equal(await doc(page), original);
    assert.equal(await page.evaluate(() => (window as any).pwned), undefined);
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log(`proposal-review: ok (screenshots in ${shots})`);
} finally {
  await browser.close();
  server.stop(true);
}
