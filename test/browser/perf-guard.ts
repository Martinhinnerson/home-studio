// The work guard in the editor itself (docs/performance.md): on the made-up large house (test/perf-house.ts) one
// edit may cause one build, send a handful of objects, draw the plan at once and leave no listener behind. Counts,
// not times: the machine's load does not matter. Run with bun run test:perf-guard.
import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, stepTimeout } from './guard.ts';
import { perfHouse } from '../perf-house.ts';

deadline(240000);
stepTimeout(90000);
const folder = await mkdtemp(join(tmpdir(), 'perf-guard-'));
const TEXT = perfHouse();
await Bun.write(join(folder, 'house.yaml'), TEXT);
const server = serveEditor(() => new Map([['large', folder]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(async (error) => { server.stop(true); await rm(folder, { recursive: true }); throw error; });

type Counts = Record<string, number>;
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'en' });
  const page = await context.newPage(), errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const idle = () => page.waitForFunction(() => { const ed = (window as any).studio?.ed; return ed?.ready && !ed.building && !ed.rebuildTimer; });
  const open = async (view: string) => { await page.goto(server.url + `?example=large&view=${view}&floor=main`); await idle(); };
  /** Run `act` in the page and wait for its model; what ran meanwhile. `seen`: read right after the act, before any build. */
  const during = async (act: string): Promise<{ counts: Counts; seen: any }> => {
    await idle();
    const seen = await page.evaluate((act) => { const s = (window as any).studio; s.perf.reset(); return new Function('s', `return (${act})(s)`)(s); }, act);
    await idle();
    return { counts: await page.evaluate(() => (window as any).studio.perf.read().count), seen };
  };
  const yaml = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  const WALL = 'main.walls[39]';      // an inner wall with nothing in it
  const select = `s.ed.select(s.ed.selectionFrom({ src: '${WALL}' }))`;
  const drawnWalls = `(s.ed.drawnHouse.floors[s.ed.floorIndex].walls.length)`;

  // --- opening: one build, begun before the panel is drawn; each file asked for once (#787)
  for (const view of ['plan', 'floor']) {
    const asked: string[] = [], on = (q: { url(): string }) => { asked.push(new URL(q.url()).pathname); };
    page.on('request', on);
    await open(view);
    page.off('request', on);
    const got = await page.evaluate(() => (window as any).studio.perf.read() as { count: Record<string, number>; marks: Record<string, number> });
    assert.equal(got.count['build (waited)'], 1, `${view}: opening a house builds it once`);
    assert.equal(got.count['parse the file'], 1);
    assert.ok(got.count.panel! <= 3, `${view}: the panel is drawn at most three times: ${got.count.panel}`);
    assert.ok(got.marks['build asked for']! < got.marks['house read']!, `${view}: the worker is at it before the panels are drawn`);
    // the agent panel asks with a time limit of its own; all the others share one answer
    assert.ok(asked.filter((p) => p === '/api/features').length <= 2, `${view}: ${asked.filter((p) => p === '/api/features').length} requests for what the server offers`);
    assert.deepEqual(asked.filter((p, i) => p !== '/api/features' && asked.indexOf(p) < i), [], `${view}: nothing else is asked for twice`);
    assert.ok(asked.length <= 12, `${view}: ${asked.length} requests: ${asked.join(' ')}`);
    assert.ok(await page.evaluate(() => document.querySelector('#properties')!.childElementCount > 3), `${view}: the panel is there with the house`);
  }

  // --- the plan: drawn at once from the new house, the model follows
  await open('plan');
  const walls = await page.evaluate(() => (window as any).studio.ed.house.floors[1].walls.length as number);
  let r = await during(`(s) => { ${select}; s.ed.edit((d) => d.remove(d.pathOf('${WALL}'))); return { drawn: ${drawnWalls}, ready: s.ed.ready, svg: document.querySelectorAll('[data-src="${WALL}"], [data-wall]').length }; }`);
  assert.equal(r.seen.drawn, walls - 1, 'the plan shows the house without the wall before the model is built');
  assert.equal(r.seen.ready, false, 'and the model is not said to be ready yet');
  assert.equal(r.counts['plan at once'], 1);
  assert.equal(r.counts['build (waited)'], 1, 'one build for one edit');
  assert.ok((r.counts['objects sent'] ?? 0) <= 14, `a deleted wall sends its floor's wall objects, not the floor: ${r.counts['objects sent']}`);
  assert.ok((r.counts.panel ?? 0) <= 2, `the panel is drawn at most twice: ${r.counts.panel}`);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.house.floors[1].walls.length), walls - 1, 'the built house is the edited one');
  assert.equal(await page.evaluate(() => (window as any).studio.ed.drawnHouse === (window as any).studio.ed.shownHouse || !(window as any).studio.ed.trial), true, 'the early picture is gone when the model is there');
  r = await during('(s) => { s.ed.undo(); return { drawn: ' + drawnWalls + ' }; }');
  assert.equal(r.seen.drawn, walls, 'undo shows at once too');
  assert.equal(await yaml(), TEXT, 'undo gives the file back, byte for byte');
  assert.equal(r.counts['build (waited)'], 1);

  // the Delete key (#786): the wall goes, the selection is put right and the rooms along it follow: one draw of the side panel
  r = await during(`async (s) => { ${select}; await new Promise((f) => requestAnimationFrame(f)); const n = s.ed.history.undoStack.length; s.perf.reset(); document.activeElement?.blur?.();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', code: 'Delete', bubbles: true, cancelable: true }));
    return { deleted: s.ed.history.undoStack.length > n, selected: s.ed.selected.length, panel: document.querySelector('#panel-tabs [data-tab].on')?.dataset.tab }; }`);
  assert.equal(r.seen.deleted, true, 'the Delete key deletes the wall');
  assert.equal(r.seen.selected, 0);
  assert.equal(r.seen.panel, 'house', 'and the side panel shows the house again at once');
  assert.equal(r.counts.edit, 1, `the wall and the rooms that follow it are one edit (#834): ${r.counts.edit}`);
  assert.equal(r.counts['told doc'], 1, 'told once');
  assert.equal(r.counts['plan at once'], 1, 'one plan');
  assert.equal(r.counts['build (waited)'], 1, 'and one build');
  assert.equal(await page.evaluate(() => (window as any).studio.ed.raw.floors.find((f: any) => f.id === 'main').rooms.length), 15, 'the two rooms became one');
  assert.equal(r.counts.panel, 1, `the Delete key draws the side panel once: ${r.counts.panel}`);
  await during('(s) => { s.ed.undo(); }');
  assert.equal(await yaml(), TEXT);

  // a drag in the plan while the model of an edit is still building: the drag's picture, then the edit's, never the old house
  r = await during(`(s) => { s.ed.edit((d) => d.remove(d.pathOf('${WALL}'))); s.ed.live(null); return { drawn: ${drawnWalls} }; }`);
  assert.equal(r.seen.drawn, walls - 1, 'ending a drag does not bring the old plan back while the model builds');
  await during('(s) => { s.ed.undo(); }');
  assert.equal(await yaml(), TEXT);

  // --- 3D: one build, a handful of objects, the ground and the garden stay
  await open('floor');
  const kept = await page.evaluate(() => { const { vp } = (window as any).studio; const g = vp.objectsWhere((x: any) => x.role === 'ground')[0]; (window as any).__ground = g; return !!g; });
  assert.ok(kept, 'there is a ground');
  r = await during(`(s) => { ${select}; s.ed.edit((d) => d.remove(d.pathOf('${WALL}'))); }`);
  assert.equal(r.counts['build (waited)'], 1);
  assert.equal(r.counts['floors sent'], 1);
  assert.ok((r.counts['objects sent'] ?? 99) <= 14, `objects sent: ${r.counts['objects sent']}`);
  assert.equal(await page.evaluate(() => (window as any).studio.vp.objectsWhere((x: any) => x.role === 'ground')[0] === (window as any).__ground), true, 'the ground is the same object: not made again');
  r = await during(`(s) => { s.ed.edit((d) => { const i = d.raw().site.features.findIndex((f) => f.id === 'deck-2'); d.set(['site', 'features', i, 'points'], [[16.8, 1], [21.6, 1], [21.6, 9], [16.8, 9]]); }); }`);
  assert.ok((r.counts['objects sent'] ?? 99) <= 3, `a moved deck sends itself: ${r.counts['objects sent']}`);
  await during('(s) => { s.ed.undo(2); }');
  assert.equal(await yaml(), TEXT);

  // --- a tree moved (#824): the plants' one mesh per material is written into, not made again, and no shader is
  // compiled for it: its materials are the ones it had
  const frame = () => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(0)))));
  const plants = () => page.evaluate(() => {
    const { vp } = (window as any).studio, w = window as any, now = vp.trees.group.children.map((m: any) => m.material);
    const same = !!w.__plants && w.__plants.length === now.length && now.every((m: any, i: number) => m === w.__plants[i]);
    w.__plants = now;
    // the shader programs made since the last look (one that is let go is no work)
    const had: Set<number> = (w.__programs ??= new Set()), first = !had.size;
    let fresh = 0;
    for (const q of vp.renderer.info.programs) if (!had.has(q.id)) { had.add(q.id); fresh++; }
    return { ...vp.trees.work, meshes: now.length, same, programs: first ? 0 : fresh };
  });
  await frame();
  const p0 = await plants();
  assert.ok(p0.meshes >= 2 && p0.built >= 1, `the plants are drawn in a few meshes: ${JSON.stringify(p0)}`);
  r = await during(`(s) => { s.ed.edit((d) => { const i = d.raw().site.outdoor.findIndex((x) => x.type === 'tree'); const at = d.raw().site.outdoor[i].at; d.set(['site', 'outdoor', i, 'at'], [at[0] + 0.7, at[1] + 0.4]); }); }`);
  assert.ok((r.counts['objects sent'] ?? 99) <= 2, `a moved tree sends itself: ${r.counts['objects sent']}`);
  await frame();
  const p1 = await plants();
  // (a tree of this house grows by where it stands: moved, it has other corners, so the meshes are laid out again)
  assert.equal(p1.written - p0.written, 1, `only the moved tree was worked out again: ${JSON.stringify([p0, p1])}`);
  assert.ok(p1.built + p1.patched > p0.built + p0.patched, 'and it is drawn where it stands now');
  assert.equal(p1.same, true, 'the same materials');
  assert.equal(p1.programs, 0, 'no shader compiled');
  // one deleted: the meshes are laid out again, every other plant copied as it was drawn, with the materials they had
  r = await during(`(s) => { s.ed.edit((d) => { const i = d.raw().site.outdoor.findIndex((x) => x.type === 'tree'); d.remove(['site', 'outdoor', i]); }); }`);
  await frame();
  const p2 = await plants();
  assert.equal(p2.built, p1.built + 1);
  assert.ok(p2.copied - p1.copied > 100 && p2.written - p1.written < 20, `the plants that stand are copied: ${JSON.stringify([p1, p2])}`);
  assert.equal(p2.same, true, 'the same materials after a tree was deleted');
  assert.equal(p2.materials, p0.materials, 'no material made');
  assert.equal(p2.programs, 0, 'no shader compiled for a deleted tree');
  await during('(s) => { s.ed.undo(2); }');
  assert.equal(await yaml(), TEXT);

  // --- a long session: listeners and objects do not pile up
  const size = () => page.evaluate(() => { const { ed, vp } = (window as any).studio; let n = 0; vp.model.traverse(() => n++); return { listeners: ed.listeners.size, live: ed.onLive.size, objects: n, geometries: vp.renderer.info.memory.geometries }; });
  const before = await size();
  for (let i = 0; i < 6; i++) {
    await during(`(s) => { s.ed.edit((d) => d.remove(d.pathOf('${WALL}'))); }`);
    await during(`(s) => { s.ed.undo(); }`);
  }
  const after = await size();
  assert.equal(after.listeners, before.listeners, 'no listener left behind');
  assert.equal(after.live, before.live);
  assert.equal(after.objects, before.objects, 'as many objects as before');
  assert.ok(after.geometries <= before.geometries + 2, `geometries are freed: ${before.geometries} -> ${after.geometries}`);
  assert.equal(await yaml(), TEXT);
  assert.deepEqual(errors, []);
  console.log('perf-guard: ok');
} finally {
  await browser.close();
  server.stop(true);
  await rm(folder, { recursive: true, force: true });
}
