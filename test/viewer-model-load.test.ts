// Why a house model did not load (#664): loadPair (src/viewer/model-load.ts) says network, http (with the status), file
// or pair in ViewerError.detail, and the cache-buster goes on both URLs (#663: a reload's version).
import { afterAll, describe, expect, test } from 'bun:test';
import { bust, loadPair } from '../src/viewer/model-load.ts';
import type { ViewerError } from '../src/viewer/contract.ts';

/** A minimal glTF binary: one node on floor `ground`, the build id in asset.extras. */
function glb(build: string | null): Uint8Array {
  const json = { asset: { version: '2.0', ...(build && { extras: { build: { id: build } } }) }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'Ground', extras: { floor: 'ground' } }] };
  let text = JSON.stringify(json);
  while (text.length % 4) text += ' ';
  const body = new TextEncoder().encode(text), out = new Uint8Array(20 + body.length), dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, out.length, true);
  dv.setUint32(12, body.length, true); dv.setUint32(16, 0x4e4f534a, true);
  out.set(body, 20);
  return out;
}
const twin = (build: string) => ({ build: { id: build }, floors: { ground: {} } });

const seen: string[] = [];
const server = Bun.serve({
  port: 0, hostname: '127.0.0.1',
  fetch(req) {
    const u = new URL(req.url);
    seen.push(u.pathname + u.search);
    switch (u.pathname) {
      case '/ok.glb': return new Response(glb('aaaaaaaaaaaa') as BlobPart);
      case '/ok.json': return Response.json(twin('aaaaaaaaaaaa'));
      case '/other.json': return Response.json(twin('bbbbbbbbbbbb'));
      case '/busy.glb': return new Response('restarting', { status: 503 });
      case '/bad.json': return new Response('{ not json');
      case '/bad.glb': return new Response('<html>login</html>');
      case '/nofloors.json': return Response.json({ name: 'x' });
      default: return new Response('not found', { status: 404 });
    }
  },
});
afterAll(() => server.stop(true));
const at = (p: string) => `http://127.0.0.1:${server.port}${p}`;
async function why(glbUrl: string, twinUrl: string): Promise<{ code: string; detail: unknown }> {
  try { await loadPair({ glbUrl: at(glbUrl), twinUrl: at(twinUrl) }, '1', false); } catch (e) {
    return { code: (e as ViewerError).code, detail: (e as ViewerError).detail };
  }
  throw new Error('it loaded');
}

describe('loadPair', () => {
  test('a matching pair loads, both URLs carry the version', async () => {
    seen.length = 0;
    const p = await loadPair({ glbUrl: at('/ok.glb'), twinUrl: at('/ok.json?x=1') }, '7-v20261225', true);
    expect(p.pair.buildId).toBe('aaaaaaaaaaaa');
    expect(seen.sort()).toEqual(['/ok.glb?v=7-v20261225', '/ok.json?x=1&v=7-v20261225']);
    expect(bust('blob:abc', '2')).toBe('blob:abc');
  });
  test('an HTTP status, a missing file', async () => {
    expect(await why('/busy.glb', '/ok.json')).toEqual({ code: 'load', detail: { reason: 'http', status: 503, file: 'house.glb' } });
    expect(await why('/ok.glb', '/gone.json')).toEqual({ code: 'load', detail: { reason: 'http', status: 404, file: 'twin.json' } });
  });
  test('no connection', async () => {
    const dead = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('') }), port = dead.port;
    dead.stop(true);
    let d: unknown;
    try { await loadPair({ glbUrl: `http://127.0.0.1:${port}/house.glb`, twinUrl: at('/ok.json') }, '1', false); } catch (e) { d = (e as ViewerError).detail; }
    expect(d).toEqual({ reason: 'network', file: 'house.glb' });
  });
  test('files that are no house model', async () => {
    expect(await why('/ok.glb', '/bad.json')).toEqual({ code: 'load', detail: { reason: 'file', file: 'twin.json' } });
    expect(await why('/bad.glb', '/ok.json')).toEqual({ code: 'load', detail: { reason: 'file', file: 'house.glb' } });
    expect(await why('/ok.glb', '/nofloors.json')).toEqual({ code: 'pair', detail: { reason: 'file', file: 'twin.json' } });
  });
  test('two builds: a pair error (a publish switching them)', async () => {
    expect(await why('/ok.glb', '/other.json')).toEqual({ code: 'pair', detail: { reason: 'pair' } });
  });
});
