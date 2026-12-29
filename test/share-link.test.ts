// #645: a shared view opened from a link. Everything about it is untrusted: the address, the answer and the file.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { folderFiles, shareData, singleFile } from '../src/share/files.ts';
import { checkLink, cleanGlb, extractData, fetchShare, fetchText, linkFromHash, ShareError, validateShare } from '../src/share/link.ts';
import { shareModel, shareReader, type ShareModel } from '../src/share/model.ts';
import { glbJson } from '../src/viewer/contract.ts';
import { packGlb } from '../src/export/glb.ts';

const root = join(import.meta.dir, '..');
const temp = mkdtempSync(join(tmpdir(), 'hs-share-link-'));
afterAll(() => rmSync(temp, { recursive: true, force: true }));
const NAME = '</script><img src=x onerror=alert(1)> "&';

async function modelOf(example: string): Promise<ShareModel> {
  const dir = join(root, 'examples', example);
  const { house } = loadHouse(readFileSync(join(dir, 'house.yaml'), 'utf8'), { dir, lenient: true });
  const read = async (p: string) => new Uint8Array(readFileSync(p.startsWith('library:') ? join(root, 'library', p.slice(8)) : join(dir, p)));
  return shareModel(house, { readFile: shareReader(read, read), name: NAME });
}

const models: ShareModel[] = [];
beforeAll(async () => { for (const n of ['small-villa', 'bungalow', 'hillside-house', 'city-apartment']) models.push(await modelOf(n)); }, 120_000);
const villa = () => models[0]!;
/** The villa's data as a file holds it, to be spoiled. */
const data = (): any => JSON.parse(JSON.stringify(shareData(villa())));
const why = (f: () => unknown): string => { try { f(); return 'accepted'; } catch (e) { return e instanceof ShareError ? e.why : `threw ${e}`; } };
const whyLater = async (p: Promise<unknown>): Promise<string> => { try { await p; return 'accepted'; } catch (e) { return e instanceof ShareError ? e.why : `threw ${e}`; } };

describe('what a shared view of ours holds is all kept', () => {
  test('the examples: twin, views and every part of the model', () => {
    for (const m of models) {
      for (const html of [singleFile(m, '1'), folderFiles(m, '1').get('house.js')!]) {
        const out = validateShare(extractData(html));
        const plain = JSON.parse(JSON.stringify(m.twin));
        for (const s of [out.twin, plain]) for (const w of Object.values(s.walls as Record<string, any[]>).flat()) if (w.arc && !Object.keys(w.arc).length) delete w.arc;
        expect(out.name).toBe(m.name);
        expect(out.twin).toEqual(plain);
        expect(out.views).toEqual(JSON.parse(JSON.stringify(m.views)));
        const was = glbJson(m.glb) as any, now = glbJson(out.glb) as any;
        expect(now).toEqual(was);
        expect(out.glb.length).toBe(m.glb.length);
      }
    }
  });
  test('a folder page is known as one', () => {
    expect(extractData(folderFiles(villa(), '1').get('index.html')!)).toBe('folder');
  });
});

describe('the link', () => {
  test('https, and http to this computer only', () => {
    expect(checkLink(' https://example.com/a-view.html#x ').href).toBe('https://example.com/a-view.html');
    expect(checkLink('http://localhost:8000/v.html').hostname).toBe('localhost');
    expect(checkLink('http://127.0.0.1/v.html').hostname).toBe('127.0.0.1');
    for (const bad of ['javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'file:///etc/passwd', 'blob:https://a/b', 'http://example.com/v.html',
      'http://localhost.example.com/', 'ftp://example.com/', 'https://user:pw@example.com/', '//example.com/x', 'view.html', '', 'https://a/' + 'x'.repeat(2100)]) {
      expect([bad.slice(0, 40), why(() => checkLink(bad))]).toEqual([bad.slice(0, 40), 'link']);
    }
  });
  test('the address after #view=, escaped or not', () => {
    expect(linkFromHash('#view=https://a.example/v.html?dl=1&x=2')).toBe('https://a.example/v.html?dl=1&x=2');
    expect(linkFromHash('#view=https%3A%2F%2Fa.example%2Fv.html')).toBe('https://a.example/v.html');
    expect(linkFromHash('#other')).toBeNull();
    expect(why(() => checkLink(linkFromHash('#view=javascript%3Aalert(1)')!))).toBe('link');
  });
});

describe('the fetch', () => {
  const url = new URL('https://example.com/v/view.html');
  const answer = (body: string, init?: ResponseInit) => async () => new Response(body, init);
  test('without cookies or referrer, and never following', async () => {
    const seen: RequestInit[] = [];
    await fetchText(url, { fetch: async (_u, i) => { seen.push(i); return new Response('ok'); } });
    expect(seen).toHaveLength(1);
    expect([seen[0]!.credentials, seen[0]!.referrerPolicy, seen[0]!.redirect, seen[0]!.mode]).toEqual(['omit', 'no-referrer', 'manual', undefined]);
  });
  test('a redirect, a missing file, too much, too slow', async () => {
    expect(await whyLater(fetchText(url, { fetch: answer('', { status: 302, headers: { location: 'https://other.example/' } }) }))).toBe('redirect');
    expect(await whyLater(fetchText(url, { fetch: async () => ({ type: 'opaqueredirect', status: 0, ok: false }) as Response }))).toBe('redirect');
    expect(await whyLater(fetchText(url, { fetch: answer('no', { status: 404 }) }))).toBe('status');
    expect(await whyLater(fetchText(url, { fetch: answer('x'.repeat(20)), limit: 10 }))).toBe('large');
    expect(await whyLater(fetchText(url, { fetch: answer('x', { headers: { 'content-length': '999' } }), limit: 10 }))).toBe('large');
    // a body with no end is stopped at the limit
    let pulled = 0, cancelled = false;
    const endless = new ReadableStream({ pull(c) { pulled++; c.enqueue(new Uint8Array(100)); }, cancel() { cancelled = true; } });
    expect(await whyLater(fetchText(url, { fetch: async () => new Response(endless), limit: 1000 }))).toBe('large');
    expect(cancelled).toBe(true);
    expect(pulled).toBeLessThan(20);
    const never = (_u: string, i: RequestInit) => new Promise<Response>((_r, reject) => i.signal!.addEventListener('abort', () => reject(new DOMException('', 'AbortError'))));
    expect(await whyLater(fetchText(url, { fetch: never, ms: 20 }))).toBe('slow');
  });
  test('refused by the other site is told from not there', async () => {
    const cors = async (_u: string, i: RequestInit) => { if (i.mode === 'no-cors') return new Response(''); throw new TypeError('Failed to fetch'); };
    expect(await whyLater(fetchText(url, { fetch: cors }))).toBe('blocked');
    expect(await whyLater(fetchText(url, { fetch: async () => { throw new TypeError('Failed to fetch'); } }))).toBe('unreachable');
  });
  test('a single file, and a folder page whose house.js is next to it', async () => {
    const folder = folderFiles(villa(), '1'), asked: string[] = [];
    const get = async (u: string) => { asked.push(u); return new Response(folder.get(u.slice(u.lastIndexOf('/') + 1) || 'index.html')); };
    expect((await fetchShare(new URL('https://example.com/v/'), { fetch: get })).name).toBe(NAME);
    expect(asked).toEqual(['https://example.com/v/', 'https://example.com/v/house.js']);
    expect((await fetchShare(url, { fetch: answer(singleFile(villa(), '1')) })).name).toBe(NAME);
    // house.js that is again a page does not go round
    const loop = folder.get('index.html')!;
    expect(await whyLater(fetchShare(url, { fetch: answer(loop) }))).toBe('notshare');
  });
});

describe('the file', () => {
  test('not a share, or cut off', () => {
    const html = singleFile(villa(), '1'), js = folderFiles(villa(), '1').get('house.js')!;
    for (const s of ['', '<!doctype html><title>Hello</title>', '{"name":1}', 'alert(1)', 'window.SHARE_DATA=alert(1);',
      'window.SHARE_DATA={}; fetch("https://evil.example")', html.slice(0, html.length / 3), html.slice(0, html.indexOf('</script>') - 10), js.slice(0, js.length - 100)]) {
      expect(why(() => validateShare(extractData(s)))).toBe('notshare');
    }
  });
  test('names with </script> stay text', () => {
    const d = data();
    d.twin.floors.f1.name = d.views.push({ id: 'v9', name: NAME, camera: { position: [1, 2, 3], target: [0, 0, 0] } }) && NAME;
    const out = validateShare(d);
    expect((out.twin.floors as any).f1.name).toBe(NAME);
    const html = singleFile(out, '1');
    expect(html).not.toContain('<img src=x');
    expect(validateShare(extractData(html)).name).toBe(NAME);
  });
  test('unknown and __proto__ keys are dropped and pollute nothing', () => {
    const json = JSON.stringify(data())
      .replace('{"name":', '{"__proto__":{"polluted":1},"sv":{"View only":"evil"},"leftOut":["evil"],"onload":"evil","name":')
      .replaceAll('"floors":{', '"floors":{"__proto__":{"name":"evil","z":0},"constructor":{"name":"evil","z":0},')
      .replaceAll('"walls":{', '"walls":{"__proto__":[],')
      .replace('"site":{', '"site":{"context":{"url":"https://evil.example"},"geo":{"lat":1},')
      .replace('"rooms":[{', '"rooms":[{"entity_id":"light.x","__proto__":{"polluted":2},');
    const out = validateShare(JSON.parse(json));
    expect(({} as any).polluted).toBeUndefined();
    expect(Object.keys(out)).toEqual(['name', 'twin', 'views', 'glb', 'security']);
    expect(JSON.stringify(out.twin)).not.toMatch(/evil|polluted|entity_id|__proto__/);
    expect(Object.getPrototypeOf(out.twin.floors)).toBe(Object.prototype);
  });
  test('NaN, strings and huge numbers instead of numbers; huge arrays; long texts', () => {
    const spoil: [string, (d: any) => void][] = [
      ['floor height', (d) => { d.twin.floors.f1.z = 'NaN'; }],
      ['floor height inf', (d) => { d.twin.floors.f1.z = Infinity; }],
      ['1e308', (d) => { d.twin.floors.f1.z = 1e308; }],
      ['wall', (d) => { (Object.values(d.twin.walls)[0] as any)[0].rect = ['0', '1']; }],
      ['deep', (d) => { d.twin.site.center = [[[[[[1]]]]]]; }],
      ['object', (d) => { d.twin.site.grade = { toString: 1 }; }],
      ['terrain size', (d) => { d.twin.site.terrain = { x0: 0, y0: 0, step: 1, nx: 1e9, ny: 1e9, h: [], slope: {} }; }],
      ['terrain grid', (d) => { d.twin.site.terrain = { x0: 0, y0: 0, step: 1, nx: 3000, ny: 3000, h: [1, 2], slope: {} }; }],
      ['rooms', (d) => { d.twin.rooms = Array.from({ length: 3000 }, () => d.twin.rooms[0]); }],
      ['views', (d) => { d.views = Array.from({ length: 1000 }, () => ({})); }],
      ['camera', (d) => { d.views = [{ id: 'v1', name: 'a', camera: { position: [1, 2], target: [0, 0, 0] } }]; }],
      ['long name', (d) => { d.name = 'x'.repeat(100_000); }],
      ['name not text', (d) => { d.name = { length: 1 }; }],
      ['name missing', (d) => { delete d.name; }],
      ['floor id', (d) => { d.twin.rooms[0].floor = '"><img>'; }],
      ['build id', (d) => { d.twin.build.id = '<b>'; }],
      ['glb not text', (d) => { d.glb = [1, 2, 3]; }],
      ['glb not base64', (d) => { d.glb = '!!!!'; }],
    ];
    for (const [label, change] of spoil) {
      const d = data();
      change(d);
      expect([label, why(() => validateShare(d))]).toEqual([label, 'notshare']);
    }
  });
});

describe('the model inside', () => {
  const parts = () => {
    const glb = villa().glb, view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength), end = 20 + view.getUint32(12, true);
    return { json: JSON.parse(JSON.stringify(glbJson(glb))) as any, bin: glb.slice(end + 8) };
  };
  const pack = (json: unknown, bin: Uint8Array) => packGlb(new TextEncoder().encode(JSON.stringify(json)), bin);

  test('an address inside it is refused: it could make the page ask for it', () => {
    for (const change of [
      (j: any) => { j.buffers[0].uri = 'https://evil.example/a.bin'; },
      (j: any) => { j.buffers[0].uri = 'data:application/octet-stream;base64,AAAA'; },
      (j: any) => { j.buffers.push({ byteLength: 4, uri: 'https://evil.example/b.bin' }); },
      (j: any) => { j.images = [{ uri: 'https://evil.example/pixel.png' }]; },
      (j: any) => { j.images = [{ uri: 'pixel.png' }]; },
    ]) {
      const { json, bin } = parts();
      change(json);
      expect(why(() => cleanGlb(pack(json, bin)))).toBe('notshare');
    }
  });
  test('textures, extensions and unknown extras are not carried over', () => {
    const { json, bin } = parts();
    json.textures = [{ source: 0 }];
    json.extensionsRequired = ['KHR_draco_mesh_compression'];
    json.nodes[0].extras.entity_id = 'light.evil';
    json.nodes[0].extras.navigate = '/evil';
    json.nodes[0].extras.label = '<img onerror=1>';
    json.materials[0].pbrMetallicRoughness.baseColorTexture = { index: 0 };
    expect(JSON.stringify(glbJson(cleanGlb(pack(json, bin))))).not.toMatch(/evil|texture|KHR_|onerror/);
  });
  test('broken: magic, lengths, references, circles', () => {
    const good = villa().glb;
    const bad = good.slice();
    bad[0] = 0;
    for (const b of [bad, good.slice(0, 100), new Uint8Array(10), new TextEncoder().encode('<svg onload=alert(1)>'.repeat(5))]) expect(why(() => cleanGlb(b))).toBe('notshare');
    for (const change of [
      (j: any) => { j.accessors[0].count = 1e7; },
      (j: any) => { j.bufferViews[0].byteLength = 1e9; },
      (j: any) => { j.meshes[0].primitives[0].indices = 1e6; },
      (j: any) => { j.meshes[0].primitives[0].material = -1; },
      (j: any) => { const at = j.meshes[0].primitives[0].attributes.POSITION; j.accessors[at].count = 3; j.accessors[j.meshes[0].primitives[0].attributes.NORMAL].count = 3; },
      (j: any) => { j.nodes[0].children = [0]; },
      (j: any) => { j.scenes[0].nodes.push(j.scenes[0].nodes[0]); },
      (j: any) => { j.nodes[0].translation = [1, 'x', 2]; },
    ]) {
      const { json, bin } = parts();
      change(json);
      expect([String(change), why(() => cleanGlb(pack(json, bin)))]).toEqual([String(change), 'notshare']);
    }
  });
});
