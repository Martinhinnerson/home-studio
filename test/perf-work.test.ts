// The work guard (docs/performance.md): how much is done again for one edit of a large house, counted, not timed.
// A change that makes an edit rebuild the ground, or send a whole floor to the page again, fails here.
// And the proof that the quick path shows the right thing: after every edit of a long series, the page's model as
// patched from what was sent equals the model of a full build.
import { beforeAll, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { build } from '../src/build.ts';
import { HouseDocument } from '../src/core/document.ts';
import { groundWork } from '../src/geom/terrain-mesh.ts';
import { drapeWork } from '../src/geom/terrain-drape.ts';
import { hashWire, toWire, wireRoots, type WireNode, type WireRoot } from '../src/app/wire.ts';
import { perfHouse } from './perf-house.ts';

const LIBRARY = join(import.meta.dir, '..', 'library');
const files = async (p: string) => new Uint8Array(await readFile(p.startsWith('library:') ? join(LIBRARY, p.slice(8)) : p));
// a smaller plot than `bun run perf --synthetic` measures, so the test is quick; the same house and garden
const TEXT = perfHouse({ trees: 30, lake: 40, step: 2, contours: 20 });

/** The page's side of wire.ts, on plain data: the roots it holds, patched as viewport.applyRoots patches them. */
class Page {
  roots = new Map<string, { hash: string; node: WireNode }>();
  sent = 0;
  apply(roots: WireRoot[]): void {
    this.sent = 0;
    const keys = new Set(roots.map((r) => r.key));
    for (const k of [...this.roots.keys()]) if (!keys.has(k)) this.roots.delete(k);
    for (const r of roots) {
      const have = this.roots.get(r.key);
      if (r.node) { this.roots.set(r.key, { hash: r.hash, node: r.node }); this.sent += (r.node.children?.length ?? 0) + 1; }
      else if (r.patch) {
        expect(have?.hash).toBe(r.patch.from);
        const old = have!.node.children ?? [];
        const children = r.patch.children.map((c) => (typeof c === 'number' ? old[c]! : (this.sent++, c)));
        expect(children.every(Boolean)).toBe(true);
        expect(new Set(r.patch.children.filter((c) => typeof c === 'number')).size).toBe(r.patch.children.filter((c) => typeof c === 'number').length);
        this.roots.set(r.key, { hash: r.hash, node: { ...r.patch.top, children } });
      }
      else expect(have?.hash).toBe(r.hash);
    }
  }
  hashes(): string[] { return [...this.roots.values()].map((r) => hashWire(r.node)); }
}

let doc: HouseDocument;
const sent = new Map<string, string>(), parts = new Map<string, string[]>(), page = new Page();
/** Build the document as the editor's worker does, show it on the page, and hold the page against a full build. */
async function show(): Promise<number> {
  const t0 = performance.now();
  const r = await build(doc.house(), { readFile: files, lenient: true, now: new Date(0) });
  page.apply(wireRoots(r.nodes, sent, parts));
  expect(page.hashes()).toEqual(r.nodes.map((n) => hashWire(toWire(n))));
  if (process.env.PERF_WORK) console.log(`sent ${page.sent}, ground made ${groundWork.made} kept ${groundWork.kept}, ${Math.round(performance.now() - t0)} ms`);
  return page.sent;
}

beforeAll(async () => {
  doc = HouseDocument.parse(TEXT);
  await show();
});

test('an edit sends the objects it changed, not its floor, and leaves the ground alone', async () => {
  const all = [...page.roots.values()].reduce((n, r) => n + (r.node.children?.length ?? 0), 0);
  expect(all).toBeGreaterThan(120);
  const start = doc.toString(), made = groundWork.made, draped = drapeWork.made;
  expect(draped).toBeGreaterThan(3);      // the lake, the lawns, the path
  const main = (doc.raw().floors as any[]).findIndex((f) => f.id === 'main');
  const walls = doc.raw().floors[main].walls as any[], inner = walls.findIndex((w) => !w.outer && !w.openings);

  // nothing changed: nothing sent
  expect(await show()).toBe(0);

  // delete an inner wall (#772, #776)
  doc.remove(['floors', main, 'walls', inner]);
  expect(await show()).toBeLessThanOrEqual(14);      // the walls' shared objects of its floor (12 when written), of some 190
  expect(groundWork.made).toBe(made);

  // move a piece of furniture
  doc.set(['floors', main, 'furniture', 0, 'at'], [3.1, 1.2]);
  expect(await show()).toBeLessThanOrEqual(2);

  // move a deck (#777)
  const deck = (doc.raw().site.features as any[]).findIndex((f) => f.id === 'deck-2');
  doc.set(['site', 'features', deck, 'points'], [[16.8, 1], [21.6, 1], [21.6, 9], [16.8, 9]]);
  expect(await show()).toBeLessThanOrEqual(3);
  expect(groundWork.made).toBe(made);
  expect(page.hashes()).toEqual(await afresh());      // and it is the model a build from nothing gives

  // paint a room, change a wall's thickness
  doc.set(['floors', main, 'rooms', 2, 'floor'], 'tile');
  expect(await show()).toBeLessThanOrEqual(3);
  doc.set(['floors', main, 'walls', 20, 'thickness'], 0.2);
  expect(await show()).toBeLessThanOrEqual(14);
  expect(groundWork.made).toBe(made);
  expect(drapeWork.made).toBe(draped);      // nothing of the garden was laid on the ground again by any of these

  // an outer wall moves the footprint: now the ground is made again, once
  const w = doc.raw().floors[main].walls[0];
  doc.set(['floors', main, 'walls', 0, 'thickness'], (w.thickness ?? 0.3) + 0.1);
  await show();
  expect(groundWork.made).toBeLessThanOrEqual(made + 1);
  expect(page.hashes()).toEqual(await afresh());

  // undo everything: the page is back at the first model, from patches alone
  doc = HouseDocument.parse(start);
  await show();
  const fresh = await build(HouseDocument.parse(TEXT).house(), { readFile: files, lenient: true, now: new Date(0) });
  expect(page.hashes()).toEqual(fresh.nodes.map((n) => hashWire(toWire(n))));
  expect(page.hashes()).toEqual(await afresh());
}, 30000);

/** The model built with nothing taken from an earlier build. */
async function afresh(): Promise<string[]> {
  groundWork.off = drapeWork.off = true;
  try { return (await build(doc.house(), { readFile: files, lenient: true, now: new Date(0) })).nodes.map((n) => hashWire(toWire(n))); }
  finally { groundWork.off = drapeWork.off = false; }
}

test('what is kept between builds gives way to a ceiling height, a floor level and walls moved on both floors (#775)', async () => {
  const start = doc.toString();
  const at = (id: string) => (doc.raw().floors as any[]).findIndex((f) => f.id === id);
  const main = at('main'), basement = at('basement');
  const steps: (() => void)[] = [
    () => doc.set(['floors', basement, 'height'], 2.7),                     // the floor above stands on it
    () => doc.set(['floors', main, 'height'], 2.9),
    () => doc.set(['floors', main, 'z'], (doc.raw().floors[main].z ?? 0) + 0.25),
    () => doc.set(['floors', basement, 'z'], (doc.raw().floors[basement].z ?? 0) - 0.2),
    () => {                                                                 // an outer wall of each floor, as lining them up does
      for (const f of [main, basement]) {
        const w = doc.raw().floors[f].walls[0];
        doc.set(['floors', f, 'walls', 0, 'from'], [w.from[0], w.from[1] - 0.12]);
        doc.set(['floors', f, 'walls', 0, 'to'], [w.to[0], w.to[1] - 0.12]);
      }
    },
  ];
  let before = page.hashes();
  for (const step of steps) {
    step();
    await show();
    const now = page.hashes();
    expect(now).not.toEqual(before);
    expect(now).toEqual(await afresh());
    before = now;
  }
  doc = HouseDocument.parse(start);
  await show();
  expect(page.hashes()).toEqual(await afresh());
}, 30000);

test('a build that was not shown: its floors are sent again, the others stay', async () => {
  const main = (doc.raw().floors as any[]).findIndex((f) => f.id === 'main');
  doc.set(['floors', main, 'furniture', 1, 'at'], [2.2, 2.4]);
  const r = await build(doc.house(), { readFile: files, lenient: true, now: new Date(0) });
  const skipped = wireRoots(r.nodes, sent, parts);                  // the page never applies these
  for (const x of skipped) if (x.node || x.patch) { sent.delete(x.key); parts.delete(x.key); }      // ModelBuilder.reset(keys)
  doc.set(['floors', main, 'furniture', 1, 'at'], [2.3, 2.4]);
  await show();                                                     // holds the page against a full build
  expect(page.roots.size).toBe(r.nodes.length);
}, 30000);
