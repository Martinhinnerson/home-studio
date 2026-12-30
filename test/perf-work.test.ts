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
import { hashWire, toWire, wireRoots, type WireMemo, type WireNode, type WireRoot } from '../src/app/wire.ts';
import { BuildKeep, same } from '../src/geom/keep.ts';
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
// what the editor's worker keeps between builds (#784): the builds here take from it, `afresh` takes nothing
const keep = new BuildKeep(), memo: WireMemo = new WeakMap();
/** Build the document as the editor's worker does, show it on the page, and hold the page against a full build. */
async function show(): Promise<number> {
  const t0 = performance.now();
  const r = await build(doc.house(), { readFile: files, lenient: true, now: new Date(0), keep });
  page.apply(wireRoots(r.nodes, sent, parts, memo));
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
}, 120_000);   // a limit for a loaded machine, not for the work (#760, #943)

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
}, 120_000);   // a limit for a loaded machine, not for the work (#760, #943)

test('only a tree\'s kind changed (#782): that tree is made again, alone, and nothing else (#784)', async () => {
  const start = doc.toString();
  await show();
  const tree = (doc.raw().site.outdoor as any[]).findIndex((x) => x.type === 'tree');
  const work = () => keep.work(), was = work();
  for (const kind of ['pine', 'birch', 'conifer', 'round']) {
    const before = page.hashes(), made = work().things!.made;
    doc.set(['site', 'outdoor', tree, 'shape'], kind);
    expect(await show()).toBe(1);                        // the tree itself
    expect(work().things!.made).toBe(made + 1);
    if (kind !== 'round') expect(page.hashes()).not.toEqual(before);
    expect(page.hashes()).toEqual(await afresh());
  }
  expect(work().floors!.made).toBe(was.floors!.made);     // no floor, feature or ground was made for it
  expect(work().features!.made).toBe(was.features!.made);
  expect(work().ground!.made).toBe(was.ground!.made);
  doc = HouseDocument.parse(start);
  await show();
}, 120_000);   // a limit for a loaded machine, not for the work (#760, #943)

test('a build that was not shown: its floors are sent again, the others stay', async () => {
  const main = (doc.raw().floors as any[]).findIndex((f) => f.id === 'main');
  doc.set(['floors', main, 'furniture', 1, 'at'], [2.2, 2.4]);
  const r = await build(doc.house(), { readFile: files, lenient: true, now: new Date(0), keep });
  const skipped = wireRoots(r.nodes, sent, parts, memo);                  // the page never applies these
  for (const x of skipped) if (x.node || x.patch) { sent.delete(x.key); parts.delete(x.key); }      // ModelBuilder.reset(keys)
  doc.set(['floors', main, 'furniture', 1, 'at'], [2.3, 2.4]);
  await show();                                                     // holds the page against a full build
  expect(page.roots.size).toBe(r.nodes.length);
}, 120_000);   // a limit for a loaded machine, not for the work (#760, #943)

// ---------------------------------------------------------------------------------------------------------------
// A long series of different edits (#784): after each one, what the page holds (built with everything the editor
// keeps between builds, sent as patches) is the model a build with nothing kept gives, and so are twin.json and
// building.json. By default every kind of edit once on a small made-up house and a few on two examples;
// KEEP_FUZZ=300 runs that many random edits on each house and on examples/hillside-house, KEEP_SEED another series.

type Rng = () => number;
const rng = (seed: number): Rng => () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const pick = <T>(r: Rng, list: T[]): T | undefined => list[Math.floor(r() * list.length)];
const round = (v: number) => Math.round(v * 1000) / 1000;
type Raw = any;
/** One kind of edit: makes it on `d` and says so, or false when this house has nothing of the kind. */
type Edit = (d: HouseDocument, raw: Raw, r: Rng) => boolean;

const floorsOf = (raw: Raw): [number, Raw][] => (raw.floors ?? []).map((f: Raw, i: number) => [i, f] as [number, Raw]);
/** A random entry of a list in some floor: [path, value], or undefined. */
function inFloor(raw: Raw, r: Rng, key: string, ok: (x: Raw) => boolean = () => true): [(string | number)[], Raw] | undefined {
  const all = floorsOf(raw).flatMap(([i, f]) => ((f[key] ?? []) as Raw[]).map((x, k) => [['floors', i, key, k], x] as [(string | number)[], Raw]).filter(([, x]) => ok(x)));
  return pick(r, all);
}
function inSite(raw: Raw, r: Rng, key: string, ok: (x: Raw) => boolean = () => true): [(string | number)[], Raw] | undefined {
  return pick(r, ((raw.site?.[key] ?? []) as Raw[]).map((x, k) => [['site', key, k], x] as [(string | number)[], Raw]).filter(([, x]) => ok(x)));
}
const shifted = (pts: number[][], dx: number, dy: number) => pts.map((p) => [round(p[0] + dx), round(p[1] + dy), ...p.slice(2)]);
const there = <T>(hit: T | undefined, then: (hit: T) => void): boolean => { if (hit === undefined) return false; then(hit); return true; };
const isDeck = (x: Raw) => (x.type === 'deck' || x.type === 'terrace') && Array.isArray(x.points);

const EDITS: Record<string, Edit> = {
  'a wall thickness': (d, raw, r) => there(inFloor(raw, r, 'walls'), ([p]) => d.set([...p, 'thickness'], round(0.08 + r() * 0.3))),
  'an inner wall moved': (d, raw, r) => there(inFloor(raw, r, 'walls', (w) => !w.outer && w.from && w.to), ([p, w]) => {
    const dx = round((r() - 0.5) * 0.4), dy = round((r() - 0.5) * 0.4);
    d.set([...p, 'from'], [round(w.from[0] + dx), round(w.from[1] + dy)]); d.set([...p, 'to'], [round(w.to[0] + dx), round(w.to[1] + dy)]);
  }),
  'an outer wall moved': (d, raw, r) => there(inFloor(raw, r, 'walls', (w) => w.outer && w.from && w.to), ([p, w]) => {
    const dx = round((r() - 0.5) * 0.2);
    d.set([...p, 'from'], [round(w.from[0] + dx), round(w.from[1] + dx)]); d.set([...p, 'to'], [round(w.to[0] + dx), round(w.to[1] + dx)]);
  }),
  'an inner wall deleted': (d, raw, r) => there(inFloor(raw, r, 'walls', (w) => !w.outer && !w.openings), ([p]) => d.remove(p)),
  'a wall added': (d, raw, r) => there(inFloor(raw, r, 'walls', (w) => w.from && w.to), ([p, w]) => {
    const x = (w.from[0] + w.to[0]) / 2 + 0.7, y = (w.from[1] + w.to[1]) / 2 + 0.7;
    d.insert(p.slice(0, -1), 0, { from: [round(x), round(y)], to: [round(x + 1.2), round(y)] });
  }),
  'an opening made wider': (d, raw, r) => there(inFloor(raw, r, 'walls', (w) => w.openings?.length), ([p, w]) => d.set([...p, 'openings', 0, 'width'], round(Number(w.openings[0].width ?? 0.9) + (r() < 0.5 ? 0.1 : -0.1)))),
  'an opening moved': (d, raw, r) => there(inFloor(raw, r, 'walls', (w) => w.openings?.length && typeof w.openings[0].offset === 'number'), ([p, w]) => d.set([...p, 'openings', 0, 'offset'], round(w.openings[0].offset + 0.1))),
  'an opening added': (d, raw, r) => there(inFloor(raw, r, 'walls', (w) => !w.openings && w.from && w.to && Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]) > 2), ([p, w]) =>
    d.set([...p, 'openings'], [{ type: w.outer ? 'window' : 'door', offset: 0.4, width: 0.8 }])),
  'an opening removed': (d, raw, r) => there(inFloor(raw, r, 'walls', (w) => w.openings?.length), ([p]) => d.remove([...p, 'openings', 0])),
  'a stair moved': (d, raw, r) => there(inFloor(raw, r, 'stairs', (s) => Array.isArray(s.rect)), ([p, s]) => d.set([...p, 'rect'], [s.rect[0] + 0.1, s.rect[1], s.rect[2] + 0.1, s.rect[3]].map(round))),
  'a stair\'s own railing': (d, raw, r) => there(inFloor(raw, r, 'stairs'), ([p, s]) => d.set([...p, 'railing'], pick(r, ['left', 'right', 'both', 'none'].filter((v) => v !== s.railing)))),
  'a stair\'s material': (d, raw, r) => there(inFloor(raw, r, 'stairs'), ([p]) => d.set([...p, 'material'], pick(r, ['oak', 'walnut', 'white', 'concrete']))),
  'a roof\'s pitch': (d, raw, r) => there(inSite(raw, r, 'roofs', (x) => x.type !== 'flat'), ([p]) => d.set([...p, 'pitch'], 18 + Math.floor(r() * 25))),
  'a roof\'s material': (d, raw, r) => there(inSite(raw, r, 'roofs'), ([p]) => d.set([...p, 'material'], pick(r, ['roof_tiles', 'roof_metal', 'roof_seam']))),
  'a roof\'s overhang': (d, raw, r) => there(inSite(raw, r, 'roofs'), ([p]) => d.set([...p, 'overhang'], round(0.2 + r() * 0.5))),
  'a device moved': (d, raw, r) => there(inFloor(raw, r, 'devices', (x) => Array.isArray(x.at)), ([p, x]) => d.set([...p, 'at'], [round(x.at[0] + 0.15), round(x.at[1] - 0.1), ...x.at.slice(2)])),
  'a device deleted': (d, raw, r) => there(inFloor(raw, r, 'devices'), ([p]) => d.remove(p)),
  'a lamp moved': (d, raw, r) => there(inFloor(raw, r, 'lamps', (x) => Array.isArray(x.at)), ([p, x]) => d.set([...p, 'at'], [round(x.at[0] + 0.2), round(x.at[1] + 0.1), ...x.at.slice(2)])),
  'a lamp\'s kind': (d, raw, r) => there(inFloor(raw, r, 'lamps', (x) => Array.isArray(x.at)), ([p, x]) => d.set([...p, 'kind'], pick(r, ['pendant', 'floor', 'table', 'ball', 'window', 'wall', 'bollard'].filter((v) => v !== x.kind)))),
  'a lamp added first in the list': (d, raw, r) => there(inFloor(raw, r, 'rooms', (x) => !!x.rects), ([p, x]) => (raw.floors[p[1] as number].lamps ? d.insert(['floors', p[1]!, 'lamps'], 0, { kind: 'pendant', at: [round(x.rects[0][0] + 0.8), round(x.rects[0][1] + 0.8)] }) : d.set(['floors', p[1]!, 'lamps'], [{ kind: 'window', at: [1, 1] }]))),
  'a lamp deleted': (d, raw, r) => there(inFloor(raw, r, 'lamps'), ([p]) => d.remove(p)),
  'a roof put on': (d, raw, r) => there(pick(r, floorsOf(raw)), ([, f]) => d.insert(['site', 'roofs'], 0, { type: pick(r, ['gable', 'hip', 'shed', 'flat']), name: `Tried roof ${Math.floor(r() * 1000)}`, pitch: 25, floor: f.id })),
  'a roof taken off': (d, raw, r) => there(inSite(raw, r, 'roofs', (x) => !raw.site.roofs.some((y: Raw) => y.joins)), ([p]) => d.remove(p)),
  'furniture moved': (d, raw, r) => there(inFloor(raw, r, 'furniture', (x) => Array.isArray(x.at)), ([p, x]) => d.set([...p, 'at'], [round(x.at[0] + (r() - 0.5) * 0.6), round(x.at[1] + (r() - 0.5) * 0.6), ...x.at.slice(2)])),
  'furniture turned': (d, raw, r) => there(inFloor(raw, r, 'furniture', (x) => Array.isArray(x.at)), ([p, x]) => d.set([...p, 'rot'], (Number(x.rot ?? 0) + 90) % 360)),
  'furniture painted': (d, raw, r) => there(inFloor(raw, r, 'furniture'), ([p]) => d.set([...p, 'material'], pick(r, ['oak', 'walnut', 'white', '#335577']))),
  'furniture deleted': (d, raw, r) => there(inFloor(raw, r, 'furniture'), ([p]) => d.remove(p)),
  'furniture copied': (d, raw, r) => there(inFloor(raw, r, 'furniture', (x) => Array.isArray(x.at) && !x.id), ([p, x]) => d.insert(p.slice(0, -1), 0, { ...x, at: [round(x.at[0] + 0.4), round(x.at[1] + 0.4), ...x.at.slice(2)] })),
  'the house\'s own material': (d, raw, r) => {
    const own = Object.keys(raw.materials ?? {}), name = pick(r, own.length ? own : ['wood_floor', 'wall', 'leaves', 'decking'])!;
    d.set(['materials', name], { ...(raw.materials?.[name] ?? {}), color: '#' + Math.floor(r() * 0xffffff).toString(16).padStart(6, '0') });
    return true;
  },
  'a room\'s floor': (d, raw, r) => there(inFloor(raw, r, 'rooms'), ([p, x]) => d.set([...p, 'floor'], pick(r, ['floor_tiles', 'wood_floor', 'carpet', 'concrete'].filter((v) => v !== x.floor)))),
  'a floor\'s height': (d, raw, r) => there(pick(r, floorsOf(raw)), ([i, f]) => d.set(['floors', i, 'height'], round(Number(f.height ?? 2.5) + (r() < 0.5 ? 0.1 : -0.1)))),
  'a floor\'s level': (d, raw, r) => there(pick(r, floorsOf(raw)), ([i, f]) => d.set(['floors', i, 'z'], round(Number(f.z ?? 0) + (r() < 0.5 ? 0.15 : -0.15)))),
  'a floor\'s façade': (d, raw, r) => there(pick(r, floorsOf(raw)), ([i, f]) => d.set(['floors', i, 'facade'], pick(r, ['brick', 'render', 'boards', 'panel_white'].filter((v) => v !== f.facade)))),
  'a building moved': (d, raw, r) => {
    const names = [...new Set((raw.floors as Raw[]).map((f) => f.building).filter(Boolean))] as string[];
    const name = pick(r, names);
    if (!name) return false;
    const list: Raw[] = raw.buildings ?? [], k = list.findIndex((b) => b.name === name);
    if (k < 0) d.set(['buildings'], [...list, { name, at: [round(r() * 2), round(r() * 2)], rot: 15 }]);
    else if (r() < 0.5) d.set(['buildings', k, 'at'], [round((list[k].at?.[0] ?? 0) + 0.5), round((list[k].at?.[1] ?? 0) - 0.3)]);
    else d.set(['buildings', k, 'rot'], (Number(list[k].rot ?? 0) + 20) % 360);
    return true;
  },
  'a tree\'s kind': (d, raw, r) => there(inSite(raw, r, 'outdoor', (x) => x.type === 'tree'), ([p, x]) => d.set([...p, 'shape'], pick(r, ['round', 'conifer', 'pine', 'birch'].filter((v) => v !== (x.shape ?? 'round'))))),
  'a tree made a bush': (d, raw, r) => there(inSite(raw, r, 'outdoor', (x) => x.type === 'tree' || x.type === 'bush'), ([p, x]) => d.set([...p, 'type'], x.type === 'tree' ? 'bush' : 'tree')),
  'a tree moved': (d, raw, r) => there(inSite(raw, r, 'outdoor', (x) => Array.isArray(x.at)), ([p, x]) => d.set([...p, 'at'], [round(x.at[0] + (r() - 0.5) * 3), round(x.at[1] + (r() - 0.5) * 3), ...x.at.slice(2)])),
  'a tree\'s size': (d, raw, r) => there(inSite(raw, r, 'outdoor', (x) => x.type === 'tree'), ([p]) => d.set([...p, 'r'], round(0.8 + r() * 2))),
  'a garden thing deleted': (d, raw, r) => there(inSite(raw, r, 'outdoor'), ([p]) => d.remove(p)),
  'a tree planted first in the list': (d, raw, r) => there(inSite(raw, r, 'outdoor', (x) => Array.isArray(x.at)), ([, x]) => d.insert(['site', 'outdoor'], 0, { type: 'tree', at: [round(x.at[0] + 1.5), round(x.at[1] + 1.5)] })),
  'a deck moved': (d, raw, r) => there(inSite(raw, r, 'features', isDeck), ([p, x]) => d.set([...p, 'points'], shifted(x.points, (r() - 0.5) * 1.2, (r() - 0.5) * 1.2))),
  'a deck\'s height': (d, raw, r) => there(inSite(raw, r, 'features', (x) => isDeck(x) && !x.level), ([p, x]) => d.set([...p, 'height'], round(Number(x.height ?? 0.3) + 0.1))),
  'a deck held at a floor': (d, raw, r) => there(inSite(raw, r, 'features', isDeck), ([p, x]) => (x.level ? d.remove([...p, 'level']) : d.set([...p, 'level'], pick(r, (raw.floors as Raw[]).filter((f) => !f.building).map((f) => f.id))))),
  'a deck\'s railing': (d, raw, r) => there(inSite(raw, r, 'features', isDeck), ([p, x]) => (x.railing ? d.remove([...p, 'railing']) : d.set([...p, 'railing'], r() < 0.5 ? true : { style: 'glass', height: 1.1 }))),
  'a railing of its own on a deck': (d, raw, r) => there(inSite(raw, r, 'features', (x) => isDeck(x) && x.id), ([, x]) => d.insert(['site', 'features'], raw.site.features.length, { type: 'railing', name: 'Tried railing', points: x.points.slice(0, 3), style: pick(r, ['bars', 'glass', 'rail']), on: x.id })),
  'a railing\'s look': (d, raw, r) => there(inSite(raw, r, 'features', (x) => x.type === 'railing'), ([p, x]) => (r() < 0.5 ? d.set([...p, 'style'], pick(r, ['bars', 'glass', 'rail', 'picket'].filter((v) => v !== x.style))) : d.set([...p, 'height'], round(0.9 + r() * 0.3)))),
  'a stair railing\'s side': (d, raw, r) => there(inSite(raw, r, 'features', (x) => x.type === 'railing' && x.stair), ([p, x]) => (r() < 0.5 ? d.set([...p, 'side'], x.side === 'left' ? 'right' : 'left') : d.set([...p, 'from'], round(r() * 0.4)))),
  'a path\'s width': (d, raw, r) => there(inSite(raw, r, 'features', (x) => x.type === 'path' || x.type === 'driveway' || x.type === 'road'), ([p, x]) => d.set([...p, 'width'], round(Number(x.width ?? 1) + 0.2))),
  'a feature moved': (d, raw, r) => there(inSite(raw, r, 'features', (x) => Array.isArray(x.points)), ([p, x]) => d.set([...p, 'points'], shifted(x.points, (r() - 0.5) * 2, (r() - 0.5) * 2))),
  'a feature painted': (d, raw, r) => there(inSite(raw, r, 'features', (x) => Array.isArray(x.points) && x.type !== 'railing'), ([p]) => d.set([...p, 'material'], pick(r, ['gravel', 'slabs', 'decking_grey', 'stone']))),
  'a feature deleted': (d, raw, r) => there(inSite(raw, r, 'features', (x) => !x.id || !JSON.stringify(raw.site.features).includes(`"on":"${x.id}"`)), ([p]) => d.remove(p)),
  'a spot height': (d, raw, r) => there(pick(r, ((raw.site?.terrain?.points ?? []) as Raw[]).map((x, k) => [k, x] as [number, Raw])), ([k, x]) => d.set(['site', 'terrain', 'points', k, 'h'], round(Number(x.h) + (r() - 0.5)))),
  'the plot\'s corner heights': (d, raw, r) => (Array.isArray(raw.site?.terrain?.corners) ? (d.set(['site', 'terrain', 'corners'], raw.site.terrain.corners.map((v: number) => round(v + (r() - 0.5) * 0.6))), true) : false),
  'the grade': (d, raw) => (d.set(['site', 'grade'], round(Number(raw.site?.grade ?? 0) - 0.05)), true),
  'the ground\'s material': (d, raw, r) => (d.set(['site', 'ground'], pick(r, ['grass', 'gravel', 'lawn'].filter((v) => v !== raw.site?.ground))), true),
  'plain furniture for the whole house': (d, raw) => (d.set(['defaults', 'furniture'], raw.defaults?.furniture === 'simple' ? 'library' : 'simple'), true),
  'the language': (d, raw) => (d.set(['language'], raw.language === 'sv' ? 'en' : 'sv'), true),
};

/** The series on one house. `steps` edits: with `every`, each kind of edit in turn (in an order of the seed's). */
async function series(text: string, read: (p: string) => Promise<Uint8Array>, seed: number, steps: number, every: boolean): Promise<{ done: string[]; refused: number }> {
  const r = rng(seed), keep = new BuildKeep(), memo: WireMemo = new WeakMap(), sent = new Map<string, string>(), parts = new Map<string, string[]>(), page = new Page();
  const opts = { readFile: read, lenient: true, now: new Date(0) };
  const names = Object.keys(EDITS).map((n) => [r(), n] as const).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  let d = HouseDocument.parse(text);
  const history = [text], done: string[] = [];
  let refused = 0;
  /** The house as it is now, both ways; false when it cannot be built (the same error both ways). */
  const hold = async (what: string): Promise<boolean> => {
    let house;
    try { house = d.house(); } catch { return false; }
    const kept = await build(house, { ...opts, keep }).catch((e: Error) => e.message);
    groundWork.off = drapeWork.off = true;
    const fresh = await build(house, opts).catch((e: Error) => e.message).finally(() => { groundWork.off = drapeWork.off = false; });
    if (typeof kept === 'string' || typeof fresh === 'string') {
      if (kept !== fresh) throw new Error(`${what}: with what is kept: ${typeof kept === 'string' ? kept : 'built'}; with nothing kept: ${typeof fresh === 'string' ? fresh : 'built'}`);
      return false;
    }
    page.apply(wireRoots(kept.nodes, sent, parts, memo));
    const want = fresh.nodes.map((n) => hashWire(toWire(n))), got = page.hashes();
    if (got.join() !== want.join()) {
      const k = want.findIndex((h, i) => h !== got[i]), a = fresh.nodes[k]?.children ?? [], b = [...page.roots.values()][k]?.node.children ?? [];
      const at = a.findIndex((n, i) => !b[i] || hashWire(toWire(n)) !== hashWire(b[i]!));
      throw new Error(`${what}: the page's model is not the one a build with nothing kept gives (root ${fresh.nodes[k]?.name}, object ${at}: ${a[at]?.name} / ${b[at]?.name}; ${a.length} and ${b.length} objects)`);
    }
    if (JSON.stringify(kept.twin) !== JSON.stringify(fresh.twin)) throw new Error(`${what}: twin.json differs`);
    if (JSON.stringify(kept.building) !== JSON.stringify(fresh.building)) throw new Error(`${what}: building.json differs`);
    return true;
  };
  expect(await hold('the house as it is')).toBe(true);
  for (let i = 0; i < steps; i++) {
    const before = d.toString();
    let name = every ? names[i % names.length]! : pick(r, names)!;
    if (!every && r() < 0.12 && history.length > 1) {          // undo: some state of the last few, or all the way back
      name = 'undo';
      d = HouseDocument.parse(r() < 0.2 ? history[0]! : history[Math.max(0, history.length - 1 - Math.floor(r() * 4))]!);
    } else {
      let made = false;
      try { made = EDITS[name]!(d, d.raw(), r); } catch { d = HouseDocument.parse(before); }      // an edit the document refuses
      if (!made) continue;
    }
    const what = `seed ${seed}, edit ${i + 1} (${name}) after ${done.slice(-6).join(', ')}`;
    if (await hold(what)) { done.push(name); history.push(d.toString()); }
    else { refused++; d = HouseDocument.parse(before); }
  }
  // and back to the start: the page is at the first model again
  d = HouseDocument.parse(text);
  expect(await hold('back at the start')).toBe(true);
  expect(keep.broken).toBe(0);            // no build had to start again because something added to a kept mesh
  return { done, refused };
}

const LONG = Number(process.env.KEEP_FUZZ ?? 0), SEED = Number(process.env.KEEP_SEED ?? 1);
const example = (name: string) => {
  const dir = join(import.meta.dir, '..', 'examples', name);
  return { dir, read: async (p: string) => new Uint8Array(await readFile(p.startsWith('library:') ? join(LIBRARY, p.slice(8)) : join(dir, p))) };
};

test('a series of every kind of edit on the made-up house: the page is always what a build with nothing kept gives (#784)', async () => {
  const small = perfHouse({ trees: 10, lake: 12, step: 4, contours: 5 });
  const { done } = await series(small, files, SEED, LONG || Object.keys(EDITS).length, !LONG);
  if (process.env.PERF_WORK) console.log(`made-up house: ${done.length} edits held: ${[...new Set(done)].join(', ')}`);
  // most kinds of edit have something to change on this house (it has no roof, device, lamp or other building)
  expect(new Set(done).size).toBeGreaterThanOrEqual(LONG ? 30 : 36);
}, LONG ? 600000 : 30000);

for (const [name, steps] of [['bungalow', 10], ['small-villa', 6], ...(LONG ? [['hillside-house', 0]] : [])] as [string, number][]) {
  test(`a series of edits on examples/${name} (#784)`, async () => {
    const { dir, read } = example(name);
    const { done, refused } = await series(await Bun.file(join(dir, 'house.yaml')).text(), read, SEED + 7, LONG || steps, false);
    if (process.env.PERF_WORK) console.log(`${name}: ${done.length} edits held, ${refused} not buildable: ${[...new Set(done)].join(', ')}`);
    expect(done.length).toBeGreaterThanOrEqual(Math.floor((LONG || steps) / 3));
  }, LONG ? 600000 : 30000);
}

test('a lamp and the roofs are made again only when something they are made from changed (#834)', async () => {
  const text = `house: Lamps and roofs
site:
  plot: [-5, -5, 30, 20]
  roofs:
    - {type: gable, name: Main roof, pitch: 30, floor: main}
    - {type: shed, name: Shed roof, pitch: 12, floor: shed}
buildings: [{name: Shed, at: [15, 2], rot: 20}]
floors:
  - id: main
    walls: [{from: [0, 0], to: [8, 0], outer: true}, {from: [8, 0], to: [8, 5], outer: true}, {from: [8, 5], to: [0, 5], outer: true}, {from: [0, 5], to: [0, 0], outer: true}, {from: [4, 0], to: [4, 5]}]
    lamps:
      - {entity: light.one, kind: pendant, at: [2, 2]}
      - {kind: floor, at: [6, 2]}
      - {entity: light.garden, kind: bollard, points: [[10, 2], [10, 4]]}
  - id: shed
    building: Shed
    walls: [{from: [0, 0], to: [3, 0], outer: true}, {from: [3, 0], to: [3, 2], outer: true}, {from: [3, 2], to: [0, 2], outer: true}, {from: [0, 2], to: [0, 0], outer: true}]
`;
  const keep = new BuildKeep(), d = HouseDocument.parse(text), at = { readFile: files, lenient: true, now: new Date(0) };
  /** Builds it both ways and holds them against each other; how many lamps and roofs were made. */
  const made = async (): Promise<[number, number]> => {
    const had = keep.work(), kept = await build(d.house(), { ...at, keep }), fresh = await build(d.house(), at), now = keep.work();
    expect(kept.nodes.map((n) => hashWire(toWire(n)))).toEqual(fresh.nodes.map((n) => hashWire(toWire(n))));
    expect(JSON.stringify([kept.twin, kept.building])).toBe(JSON.stringify([fresh.twin, fresh.building]));
    return [now.lamps!.made - (had.lamps?.made ?? 0), now.roofs!.made - (had.roofs?.made ?? 0)];
  };
  expect(await made()).toEqual([3, 1]);
  expect(await made()).toEqual([0, 0]);
  d.set(['floors', 0, 'walls', 4, 'thickness'], 0.2);          // an inner wall
  expect(await made()).toEqual([0, 0]);
  d.remove(['floors', 0, 'lamps', 1]);                         // the ones after it are written elsewhere now, not made again
  expect(await made()).toEqual([0, 0]);
  d.set(['floors', 0, 'lamps', 0, 'at'], [2.5, 2]);
  expect(await made()).toEqual([1, 0]);
  d.set(['floors', 0, 'height'], 2.8);                         // the ceiling the lamps hang from, the eaves
  expect(await made()).toEqual([2, 1]);
  d.set(['site', 'grade'], -0.3);
  expect(await made()).toEqual([2, 1]);
  d.set(['buildings', 0, 'rot'], 35);                          // the shed is turned, with its roof
  expect(await made()).toEqual([0, 1]);
  d.set(['floors', 0, 'walls', 0, 'thickness'], 0.5);          // the house's own outside
  expect(await made()).toEqual([0, 1]);
  d.set(['site', 'roofs', 0, 'pitch'], 40);
  expect(await made()).toEqual([0, 1]);
});

test('the house\'s materials and how strict the build is are part of what is kept (#784)', async () => {
  const keep = new BuildKeep(), text = perfHouse({ trees: 3, lake: 8, step: 5, contours: 3 });
  const hashes = async (d: HouseDocument, lenient: boolean, k?: BuildKeep) => (await build(d.house(), { readFile: files, lenient, now: new Date(0), keep: k })).nodes.map((n) => hashWire(toWire(n)));
  const d = HouseDocument.parse(text);
  expect(await hashes(d, true, keep)).toEqual(await hashes(d, true));
  d.set(['materials', 'trunk'], { color: '#101010' });                          // every tree's stem, though no tree changed
  expect(await hashes(d, true, keep)).toEqual(await hashes(d, true));
  d.set(['site', 'outdoor', 0, 'material'], 'no_such_material');
  expect(await hashes(d, true, keep)).toEqual(await hashes(d, true));           // magenta in the editor
  expect(hashes(d, false, keep)).rejects.toThrow();                             // an error for the command line, kept or not
  // a keep too small for the house: what does not fit is made every time, and the model is the same
  const tight = new BuildKeep();
  tight.limit = 3000;
  for (let i = 0; i < 2; i++) expect(await hashes(d, true, tight)).toEqual(await hashes(d, true));
  expect(tight.full).toBeGreaterThan(0);
  expect(tight.weight).toBeLessThanOrEqual(3000);
  // only the model: the same nodes, no twin or building data
  const only = await build(d.house(), { readFile: files, lenient: true, now: new Date(0), keep, modelOnly: true });
  expect(only.nodes.map((n) => hashWire(toWire(n)))).toEqual(await hashes(d, true));
  expect(only.twin).toEqual({});
});

test('what is kept is compared value for value: 0 is not -0, NaN is NaN, keys in their order, nothing but plain data (#784)', () => {
  expect(same({ a: [1, 'x', null, { b: NaN }] }, { a: [1, 'x', null, { b: NaN }] })).toBe(true);
  expect(same(0, -0)).toBe(false);
  expect(same([0], [-0])).toBe(false);
  expect(same({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(false);
  expect(same({ a: undefined }, {})).toBe(false);
  expect(same([1, 2], [1, 2, 3])).toBe(false);
  expect(same(new Float32Array(2), new Float32Array(2))).toBe(false);
  expect(same(new Map(), new Map())).toBe(false);
  const f = () => 1;
  expect(same({ f }, { f })).toBe(true);
  expect(same({ f }, { f: () => 1 })).toBe(false);
  // what is kept does not change with the caller's object afterwards, and is dropped when it is not used
  const keep = new BuildKeep(), kind = keep.kind<string>('x'), inputs = { at: [1, 2] };
  keep.begin({});
  kind.put('slot', inputs, 'made');
  inputs.at[0] = 5;
  expect(kind.get('slot', { at: [1, 2] })).toBe('made');
  expect(kind.get('slot', inputs)).toBeUndefined();
  for (let i = 0; i < 4; i++) { keep.begin({}); keep.end(); }
  expect(kind.get('slot', { at: [1, 2] })).toBeUndefined();
  expect(kind.size).toBe(0);
  // a full keep: what does not fit is made, not kept; what is dropped makes room
  keep.limit = 100;
  kind.put('a', 1, 'large', 80);
  kind.put('b', 2, 'too large', 30);
  expect([kind.get('a', 1), kind.get('b', 2), keep.weight, keep.full]).toEqual(['large', undefined, 80, 1]);
  for (let i = 0; i < 4; i++) { keep.begin({}); keep.end(); }
  expect(keep.weight).toBe(0);
  // another world (materials, defaults, files): nothing is taken
  kind.put('slot', 1, 'made');
  keep.begin({ materials: { wall: { color: '#000000' } } });
  expect(kind.get('slot', 1)).toBeUndefined();
});
