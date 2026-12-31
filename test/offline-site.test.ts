// The published site as an app that works offline (#632): what tools/site.ts writes, and the service worker's rules
// against a pretend browser. test/browser/offline.ts runs the real thing.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync, inflateSync } from 'node:zlib';
import { cachePrefix, editorTabs, hashOf, laterCache, modelOf, OfflineSite, overLimit, route, shellCache, type FromOffline, type Listed, type SiteFiles } from '../src/app/sw-logic.ts';
import { check } from '../src/core/validate.ts';
import { bareIndex, bareSchema, bareThumbs, buildSite, isLaterScript, LATER_LIMIT, MANIFEST } from '../tools/site.ts';
import { holdsSwedish, startFiles, withImports } from '../src/app/first-scripts.ts';
import { iconPng } from '../tools/site-icons.ts';
import { shareRuntime } from '../src/share/bundle.ts';
import { scriptHash } from '../src/share/files.ts';
import { PACKED_RUNTIME, unpackRuntime } from '../src/share/packed.ts';

const SCOPE = 'https://someone.github.io/home-studio/';
const enc = (s: string) => new TextEncoder().encode(s);

// --- what is written ----------------------------------------------------------------------------------
let dir = '', again = '', removed = '';
const listOf = (d: string): SiteFiles => JSON.parse(readFileSync(join(d, 'sw.js'), 'utf8').split('\n')[0]!.replace(/^const HOME_STUDIO_SITE=/, '').replace(/;$/, ''));
beforeAll(async () => {
  [dir, again, removed] = ['a', 'b', 'c'].map((n) => mkdtempSync(join(tmpdir(), `hs-offline-${n}-`))) as [string, string, string];
  await Promise.all([buildSite(dir, { offline: true }), buildSite(again, { offline: true }), buildSite(removed, { offline: false })]);
}, 120_000);
afterAll(() => { for (const d of [dir, again, removed]) rmSync(d, { recursive: true, force: true }); });

// the modes are named here, so that these tests also pass, and the site can be published, with OFFLINE = false
test('sw.js is in the site in either mode: browsers keep the old worker when it is missing', () => {
  for (const d of [dir, removed]) expect(existsSync(join(d, 'sw.js'))).toBe(true);
});

test('the manifest can be installed from any folder, and its icons are what it says', () => {
  const m = JSON.parse(readFileSync(join(dir, 'manifest.webmanifest'), 'utf8'));
  expect(m).toEqual(MANIFEST);
  expect([m.name, m.display, m.start_url, m.scope]).toEqual(['Home Studio', 'standalone', './', './']);
  expect(m.id).toBeUndefined();      // './' would mean the root of github.io, shared with other sites
  expect(m.icons.map((i: any) => `${i.sizes} ${i.purpose}`)).toEqual(['192x192 any', '512x512 any', '512x512 maskable']);
  for (const i of m.icons) {
    const png = readFileSync(join(dir, i.src));
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`).toBe(i.sizes);
  }
  const html = readFileSync(join(dir, 'index.html'), 'utf8');
  for (const s of ['rel="manifest"', 'rel="apple-touch-icon"', 'name="theme-color"', 'src="./pwa.js"']) expect(html).toContain(s);
  expect(html.match(/<script type="module"[^>]*>/)![0]).toContain('./pwa.js');      // first, for its beforeunload listener
});

test('icons: a rounded tile with clear corners, or a full square', () => {
  const pixel = (size: number, corner: number, x: number, y: number) => {
    const png = Buffer.from(iconPng(size, corner)), n = png.readUInt32BE(33);
    const raw = inflateSync(png.subarray(41, 41 + n)), o = y * (size * 4 + 1) + 1 + x * 4;
    return [...raw.subarray(o, o + 4)];
  };
  expect(pixel(64, 8, 0, 0)[3]).toBe(0);
  expect(pixel(64, 0, 0, 0)).toEqual([0x1d, 0x5c, 0x4b, 255]);
  expect(pixel(64, 8, 32, 32)).toEqual([0xf6, 0xf3, 0xec, 255]);
});

test('every file is listed once with its own hash: the shell at once, library and PDF reader later', async () => {
  const { shell, later, limit, version } = listOf(dir);
  const all = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name).slice(dir.length + 1));
  expect([...Object.keys(shell), ...Object.keys(later)].sort()).toEqual(all.filter((p) => p !== 'sw.js' && !p.startsWith('about/')).sort());
  for (const [p, [hash, bytes]] of Object.entries({ ...shell, ...later })) {
    const b = new Uint8Array(readFileSync(join(dir, p)));
    expect([p, await hashOf(b), b.length]).toEqual([p, hash, bytes]);
  }
  for (const p of ['index.html', 'pwa.js', 'build-worker.js', 'manifest.webmanifest', 'api/examples', 'examples/small-villa/house.yaml']) expect(shell[p]).toBeDefined();
  // every script is there offline from the first visit, but those of Furnish a room (#977) and the garden's
  // year (#1014, no use without the plant library, which is fetched then too), kept when they are first opened, and the
  // agent's chat and Home Assistant's Why did this change?, which this site never opens (#1050)
  const opened = all.filter((x) => isLaterScript(x, () => readFileSync(join(dir, x), 'utf8')));
  expect(opened.length).toBe(5);
  expect(opened.reduce((n, p) => n + later[p]![1], 0)).toBeLessThan(155_000);
  for (const p of opened) expect(firstScripts(dir)).not.toContain(p);
  for (const p of all.filter((x) => /^chunk-.*\.(js|css)$/.test(x) && !opened.includes(x))) expect(shell[p]).toBeDefined();
  expect(later['pdfjs/pdf.min.mjs']).toBeDefined();
  // an example's README is for people, not the editor (#1023)
  expect(later['examples/hillside-house/README.md']).toBeDefined();
  // the examples' own models and each type's usual one come with the first visit, the others do not
  for (const m of ['loungeDesignSofa', 'bedSingle', 'bedDouble', 'pottedPlant', 'chairDesk']) expect(shell[`library/kenney/${m}.glb`]).toBeDefined();
  expect(Object.keys(later).filter((p) => p.startsWith('library/')).length).toBeGreaterThan(100);
  expect(limit).toBe(LATER_LIMIT);
  expect(readFileSync(join(dir, 'index.html'), 'utf8')).toContain(`name="home-studio-version" content="${version}"`);
  // a first visit stays reasonable: say so here when something large is added on purpose (9 to 9.2 MB: nothing large, the
  // editor had grown to 8.97 when solar panels, #878, added 0.05; 9.2 to 9.4: it stood at 9.15 when the building round a
  // home, #917, added 0.1, and the City apartment, #919, adds 0.06 with its file and the models it is drawn with;
  // 9.4 to 9.6: it stood at 9.32, and the names, sizes and search words of 98 pieces of furniture, #937, with the rest of
  // that round add 0.1. The pieces themselves are fetched when they are used;
  // 9.6 to 9.9: it stood at 9.45, and robots, the home's energy, coloured lamps, the kitchen builder and the tech pieces
  // (#939, #948 to #971) add 0.28: the viewer is in it three times, for the editor, shared views and view.html;
  // 9.9 to 10.1: it stood at 9.82, and people in Live, #967, the air, security, water and occupancy layers, #970, the
  // vacuum's maps, #957, kitchen corners, #944, and the names of 20 pieces, #979, add 0.16, no part of it large;
  // 10.1 to 9.35: it stood at 9.98, and the shared page's code, the viewer's second copy, is kept packed, #989: 9.22;
  // 9.35 to 9.38: it stood at 9.347, and the garden's plants, growing conditions and their fields, #1014 and #1015, add 0.02)
  expect(Object.values(shell).reduce((n, l) => n + l[1], 0)).toBeLessThan(9.38 * 1048576);
});

test('the shared page’s code is kept packed, and unpacks to the very code that view.html lets run (#989)', async () => {
  const bytes = readFileSync(join(dir, PACKED_RUNTIME)), code = await shareRuntime();
  expect(await unpackRuntime(new Response(bytes))).toBe(code);
  expect(bytes.length).toBeLessThan(0.4 * 1048576);
  expect(readFileSync(join(dir, 'view.html'), 'utf8')).toContain(scriptHash(code));
  // the name it had unpacked is gone: a tab from an older version must not take the packed bytes for the code
  expect(existsSync(join(dir, 'api/share-runtime'))).toBe(false);
  // a host's own page, a file cut short and a missing one are refused, so that no broken page is ever saved
  for (const r of [new Response('<!doctype html>'), new Response(code), new Response(bytes.subarray(0, 5000)), new Response('', { status: 404 })])
    expect(await unpackRuntime(r).then(() => 'taken', () => 'refused')).toBe('refused');
});

/** The scripts a page asks for before it can draw anything: its own and those it names ahead, and whatever those import. */
function firstScripts(d: string): string[] {
  const html = readFileSync(join(d, 'index.html'), 'utf8');
  return withImports(d, [...html.matchAll(/<(?:script|link rel="modulepreload")[^>]* (?:src|href)="\.\/([^"]+)"/g)].map((m) => m[1]!)).sort();
}
test('what a first visit fetches before the house is on the screen stays small (docs/performance.md, Opening)', () => {
  const first = firstScripts(dir), size = (l: string[]) => l.reduce((n, p) => n + gzipSync(readFileSync(join(dir, p))).length, 0);
  // the large ones are three; the page names them all, so they come side by side
  expect(first.length).toBeLessThanOrEqual(10);
  // as they come over the line. Something large that is opened by a click belongs behind an import() of its own
  // (1.99 when the Swedish texts became a file of their own, #910; 2.12 before Live became one, #985, and 2.05 after)
  expect(size(first)).toBeLessThan(2.1 * 1048576);
  // Live comes later (#985): its stage and the automation drafts are in files that only an import() asks for
  const holding = (word: string, l: string[]) => l.filter((p) => readFileSync(join(dir, p), 'utf8').includes(word)), scripts = readdirSync(dir).filter((p) => /^chunk-.*\.js$/.test(p));
  // and the home styles (#978): their cards and the code that puts one on come with an import() of their own
  // and the chat, the measuring session, and what a click with Paint does
  for (const word of ['render-live-why', 'home-studio-automation', 'styles-panel-css', 'chat-connect', 'measure-body', 'Painted the gable']) expect([word, holding(word, first), holding(word, scripts).length > 0]).toEqual([word, [], true]);
  // so does the garden's year chart (#1014); the plant records it is drawn from are in no script, but a file of the
  // library that is fetched when the chart is first opened and kept from then on (#1026)
  expect(holding('Syringa vulgaris', scripts)).toEqual([]);
  expect(listOf(dir).later['library/plants/index.json']).toBeDefined();
  for (const word of ['gy-strip']) expect([word, holding(word, first), holding(word, scripts).length > 0]).toEqual([word, [], true]);
  // the build worker's script is the page's own files, so opening a house fetches next to nothing more
  const html = readFileSync(join(dir, 'build-worker.js'), 'utf8');
  const worker = [...html.matchAll(/(?:\bfrom|\bimport)\s*"\.\/([^"]+\.js)"/g)].map((m) => m[1]!);
  expect(worker.filter((p) => !first.includes(p))).toEqual([]);
  // `node:crypto` in a page is a stand-in of half a megabyte (#787): publish-plan.ts and the like stay out of the editor
  for (const p of first) expect([p, /createECDH|createDiffieHellman/.test(readFileSync(join(dir, p), 'utf8'))]).toEqual([p, false]);
});

test('the house schema comes without its explanations, and checks a house just the same', () => {
  const text = readFileSync(join(import.meta.dir, '../schema/house.schema.json'), 'utf8'), full = JSON.parse(text), bare = JSON.parse(bareSchema(text));
  const texts: string[] = [];
  JSON.parse(text, (k, v) => { if (k === 'description' && typeof v === 'string' && v.length > 60 && !/["'`\\\n]/.test(v)) texts.push(v); return v; });      // whole: a command's help may begin with the same words
  expect(texts.length).toBeGreaterThan(100);
  const code = readdirSync(dir).filter((p) => p.endsWith('.js') && p !== 'sw.js').map((p) => readFileSync(join(dir, p), 'utf8')).join('\n');
  expect(texts.filter((x) => code.includes(x))).toEqual([]);
  // nothing but the texts is gone: the same keys, types and limits
  const without = (v: any): any => (Array.isArray(v) ? v.map(without) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k, x]) => k !== 'description' || typeof x !== 'string').map(([k, x]) => [k, without(x)])) : v);
  expect(bare).toEqual(without(full));
  const wrong = { name: 3, floors: [{ id: 'g', walls: [{ from: [0], to: 'x' }], furniture: [{ type: 'sofa', size: 'big' }] }], nonsense: true };
  expect(check(wrong, full, full).length).toBeGreaterThan(3);
  expect(check(wrong, bare, bare)).toEqual(check(wrong, full, full));
});

test('the list of library models comes without what the editor never reads', () => {
  const text = readFileSync(join(import.meta.dir, '../library/models/index.json'), 'utf8'), full = JSON.parse(text).models, bare = JSON.parse(bareIndex(text)).models;
  expect(bare.map((m: any) => m.id)).toEqual(full.map((m: any) => m.id));
  for (const [i, m] of full.entries()) {
    const { thumb, measured, licence, ...rest } = m;
    expect(bare[i]).toEqual(licence === 'CC0-1.0' ? rest : { ...rest, licence });      // another licence is still said (assets-panel.ts)
  }
  // and the pictures' list makes the same addresses
  const pictures = readFileSync(join(import.meta.dir, '../library/thumbs/index.json'), 'utf8'), few = JSON.parse(bareThumbs(pictures)).thumbs, address = (id: string, e: any) => `${id} ${e.file}?v=${e.hash.slice(0, 8)}`;
  expect(Object.entries(few).map(([id, e]) => address(id, e))).toEqual(Object.entries(JSON.parse(pictures).thumbs).map(([id, e]) => address(id, e)));
  // the file itself is whole: a dashboard or another program may read it
  expect(readFileSync(join(dir, 'library/models/index.json'), 'utf8')).toBe(text);
});

test('the Swedish texts are one file of their own: asked for with the editor in Swedish, by nobody in English (#910)', () => {
  const all = readdirSync(dir).filter((p) => p.endsWith('.js')), first = firstScripts(dir), { editor, swedish } = startFiles(dir)!;
  expect(all.filter((p) => holdsSwedish(readFileSync(join(dir, p), 'utf8')))).toEqual([swedish]);
  expect(first).not.toContain(swedish);
  // no script imports it at once: only an import() gets it
  for (const p of all) expect([p, withImports(dir, [p]).includes(swedish)]).toEqual([p, p === swedish]);
  // the page names the whole editor ahead, so the small first script costs no round trip
  for (const p of editor) expect(first).toContain(p);
  const html = readFileSync(join(dir, 'index.html'), 'utf8');
  expect(html).toContain(`<script>if(document.documentElement.lang==='sv')`);
  expect(html.split(swedish).length).toBe(2);
  expect(html.indexOf('localStorage.getItem')).toBeLessThan(html.indexOf(swedish));      // the language is known by then
  expect(html.indexOf(swedish)).toBeLessThan(html.indexOf('rel="stylesheet"'));      // a script after a stylesheet waits for it
  // it works offline from the first visit
  expect(listOf(dir).shell[swedish]).toBeDefined();
});

test('the same content is the same version', () => expect(listOf(again)).toEqual(listOf(dir)));

test('the way out: sw.js stays, removes itself, and pages ask for none', () => {
  const sw = readFileSync(join(removed, 'sw.js'), 'utf8'), html = readFileSync(join(removed, 'index.html'), 'utf8');
  expect(sw).toContain('unregister');
  expect(sw).toContain('skipWaiting');
  expect(sw).not.toContain('HOME_STUDIO_SITE');
  expect(sw).not.toContain('respondWith');
  expect(html).not.toContain('pwa.js');
  expect(html).not.toContain('home-studio-version');
  expect(html).toContain('rel="manifest"');
  expect(existsSync(join(removed, 'pwa.js'))).toBe(false);
});

test('only the published site has it: not the page the dev server and the Home Assistant panel use', () => {
  const app = join(import.meta.dir, '../src/app');
  for (const f of ['index.html', 'main.ts', 'server.ts']) expect(readFileSync(join(app, f), 'utf8')).not.toMatch(/serviceWorker|sw\.js|pwa\.(ts|js)|webmanifest/);
  expect(JSON.parse(readFileSync(join(app, '../../package.json'), 'utf8')).scripts['build:app']).not.toMatch(/pwa|sw\.ts/);
});

// --- the rules --------------------------------------------------------------------------------------------
const files = { shell: { 'index.html': ['a', 1], 'build-worker.js': ['b', 1] }, later: { 'library/kenney/å b.glb': ['c', 1] } } as unknown as SiteFiles;
const kind = (url: string, o: object = {}) => route({ method: 'GET', url: new URL(url, SCOPE).href, ...o }, SCOPE, files);

test('only GET requests for the site’s own files are answered', () => {
  expect(kind('./?example=small-villa', { mode: 'navigate' })).toEqual({ kind: 'page', path: 'index.html' });
  expect(kind('index.html').kind).toBe('page');
  expect(kind('build-worker.js?x=1').kind).toBe('shell');
  expect(kind('library/kenney/%C3%A5%20b.glb?v=12')).toEqual({ kind: 'later', path: 'library/kenney/å b.glb' });
  expect(kind('build-worker.js', { method: 'POST' }).kind).toBe('pass');
  for (const u of ['https://example.com/home-studio/build-worker.js', '/other-site/build-worker.js', '/home-studio-2/', '/api/tasks', 'my-house.yaml', '%E0%A4%A', 'toString', 'blob:https://someone.github.io/1']) expect(kind(u).kind).toBe('pass');
  expect(kind('about/', { mode: 'navigate' }).kind).toBe('pass');
  expect(kind('api/project-files?house=x').kind).toBe('absent');      // the site has no server
  expect(kind('api/agent', { method: 'POST' }).kind).toBe('pass');
});

test('open tabs: the editor’s own, not the project page nor other sites', () => {
  const tab = (url: string) => ({ url: new URL(url, SCOPE).href });
  expect(editorTabs([tab('?example=a'), tab('index.html'), tab('about/'), tab('/other/')], SCOPE)).toHaveLength(2);
});

test('the oldest go first when the kept files are over the limit, never the one just fetched', () => {
  const kept = [{ key: 'a', bytes: 5 }, { key: 'b', bytes: 5 }, { key: 'c', bytes: 5 }];
  expect(overLimit(kept, 15, 'c')).toEqual([]);
  expect(overLimit(kept, 9, 'c')).toEqual(['a', 'b']);
  expect(overLimit(kept, 9, 'a')).toEqual(['b', 'c']);
});

test('which model a library file is', () => {
  expect([modelOf('library/kenney/loungeSofa.glb'), modelOf('library/models/heat-pump/model.glb'), modelOf('library/thumbs/sofa.webp')]).toEqual(['loungeSofa', 'lib:heat-pump', null]);
});

// --- the worker against a pretend browser -----------------------------------------------------------------
class FakeCache {
  entries = new Map<string, Response>();
  async put(k: string, r: Response) { this.entries.delete(k); this.entries.set(k, r); }
  async match(k: string) { return this.entries.get(k)?.clone(); }
  async keys() { return [...this.entries.keys()].map((url) => ({ url })); }
  async delete(k: string | { url: string }) { return this.entries.delete(typeof k === 'string' ? k : k.url); }
}
class FakeCaches {
  all = new Map<string, FakeCache>();
  async open(n: string) { if (!this.all.has(n)) this.all.set(n, new FakeCache()); return this.all.get(n)!; }
  async has(n: string) { return this.all.has(n); }
  async keys() { return [...this.all.keys()]; }
  async delete(n: string) { return this.all.delete(n); }
  async match(k: string, o: { cacheName: string }) { return this.all.get(o.cacheName)?.match(k); }
}
type Net = { files: Record<string, string>; up: boolean; asked: string[] };
const listed = async (o: Record<string, string>) => Object.fromEntries(await Promise.all(Object.entries(o).map(async ([k, v]) => [k, [await hashOf(enc(v)), enc(v).length] as Listed])));
async function site(version: string, shell: Record<string, string>, later: Record<string, string>, net: Net, store = new FakeCaches(), limit = 1000) {
  const told: FromOffline[] = [], gone: number[] = [];
  const w = new OfflineSite({ version, shell: await listed(shell), later: await listed(later), limit }, {
    scope: SCOPE, caches: store as unknown as CacheStorage, tell: (m) => told.push(m), unregister: async () => gone.push(1),
    fetch: async (url) => {
      const path = new URL(url).pathname.slice('/home-studio/'.length) || 'index.html';
      if (!net.up) throw new TypeError('Failed to fetch');
      net.asked.push(path);
      return path in net.files ? new Response(net.files[path]) : new Response('', { status: 404 });
    } });
  const get = async (path: string) => { const r = await w.answer({ method: 'GET', url: new URL(path, SCOPE).href }); return r && (r.type === 'error' ? 'error' : r.status === 200 ? r.text() : r.status); };
  return { w, get, told, gone, store };
}
const V1 = { 'index.html': 'one', 'build-worker.js': 'worker one', 'same.js': 'same' }, V2 = { 'index.html': 'two', 'build-worker.js': 'worker two', 'same.js': 'same' };

test('a page keeps its own version while a new one is deployed and waits; then the old is cleared', async () => {
  const net: Net = { files: V1, up: true, asked: [] }, store = new FakeCaches();
  await store.open('other-site-v1');
  await store.open('home-studio:/home-studio-2/:shell:x');
  const one = await site('v1', V1, {}, net, store);
  await one.w.install();
  await one.w.activate();
  net.files = V2;
  net.asked = [];
  const two = await site('v2', V2, {}, net, store);
  await two.w.install();
  expect(net.asked.sort()).toEqual(['build-worker.js', 'index.html']);      // the unchanged file is copied
  net.up = false;
  expect([await one.get(''), await one.get('build-worker.js')]).toEqual(['one', 'worker one']);
  await two.w.activate();
  expect([await two.get('?example=a'), await two.get('build-worker.js'), await two.get('same.js')]).toEqual(['two', 'worker two', 'same']);
  expect(await store.keys()).toEqual(['other-site-v1', 'home-studio:/home-studio-2/:shell:x', shellCache(SCOPE, 'v2')]);
});

test('a version that cannot be had whole is not kept at all, and never mixed', async () => {
  const net: Net = { files: { ...V2, 'build-worker.js': 'worker one' }, up: true, asked: [] };      // halfway through a deploy
  const s = await site('v2', V2, {}, net);
  await expect(s.w.install()).rejects.toThrow('build-worker.js');
  expect(await s.store.keys()).toEqual([]);
});

test('library files: kept when first used, under the limit, replaced with their version', async () => {
  const L = { 'library/a.glb': 'aaaa', 'library/b.glb': 'bbbb', 'library/c.glb': 'cccc' };
  const net: Net = { files: { ...V1, ...L }, up: true, asked: [] };
  const s = await site('v1', V1, L, net, undefined, 8);
  await s.w.install();
  for (const p of Object.keys(L)) expect(await s.get(p)).toBe(L[p as keyof typeof L]);
  net.up = false;
  expect([await s.get('library/c.glb'), await s.get('library/b.glb?v=1'), await s.get('library/a.glb')]).toEqual(['cccc', 'bbbb', 'error']);
  expect(s.told).toEqual([{ type: 'hs-missing', path: 'library/a.glb', why: 'offline' }]);
  // the next version changes b: c stays, the old b goes
  const next = await site('v2', V1, { ...L, 'library/b.glb': 'new' }, net, s.store, 8);
  await next.w.activate();
  expect([await next.get('library/c.glb'), await next.get('library/b.glb')]).toEqual(['cccc', 'error']);
  expect((await (await s.store.open(laterCache(SCOPE))).keys()).length).toBe(1);
});

test('a file that a later deploy changed is refused, and the page is told', async () => {
  const net: Net = { files: { ...V1, 'library/a.glb': 'newer' }, up: true, asked: [] };
  const s = await site('v1', V1, { 'library/a.glb': 'aaaa' }, net);
  await s.w.install();
  expect(await s.get('library/a.glb')).toBe('error');
  expect(s.told).toEqual([{ type: 'hs-missing', path: 'library/a.glb', why: 'changed' }]);
});

test('files the browser threw away: the worker steps aside and removes itself', async () => {
  const net: Net = { files: V2, up: true, asked: [] };
  const s = await site('v1', V1, {}, net);
  expect(await s.get('')).toBe('two');
  expect(await s.get('build-worker.js')).toBe('worker two');
  expect(s.gone).toHaveLength(1);
});

test('answers that belong to no file', async () => {
  const s = await site('v1', V1, {}, { files: V1, up: false, asked: [] });
  expect(await s.get('api/project-files?house=x')).toBe(404);
  expect(await s.get('my-house.yaml')).toBeNull();
  expect(cachePrefix(SCOPE)).toBe('home-studio:/home-studio/:');
});
