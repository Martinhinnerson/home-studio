// Lantmäteriet's orthophoto through the dev server (#692), against a fake upstream: the credentials are saved on this
// computer, added to the tile request, and never come back to the browser. Nothing leaves the machine.
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { latLonToTile, latLonToTm } from '../src/core/geo.ts';
import { handleLm, lmFile, lmTileUrl, LM_DEFAULT_URL } from '../src/app/map-lm-api.ts';

const dir = mkdtempSync(join(tmpdir(), 'lm-'));
const SECRET = 'pw-very-secret-123';
const seen: { url: string; auth: string | null }[] = [];
let answer: 'ok' | 'denied' | 'html' = 'ok';
const upstream = Bun.serve({
  port: 0, hostname: '127.0.0.1',
  fetch(req) {
    seen.push({ url: req.url, auth: req.headers.get('authorization') });
    if (answer === 'denied') return new Response(`denied for ${req.url} ${req.headers.get('authorization')}`, { status: 401 });
    if (answer === 'html') return new Response(`<html>${req.url}</html>`, { headers: { 'content-type': 'text/html' } });
    return new Response(new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]), { headers: { 'content-type': 'image/jpeg' } });
  },
});
afterAll(() => upstream.stop(true));
const base = `http://127.0.0.1:${upstream.port}`;
const req = (path: string, init: RequestInit & { json?: unknown } = {}) => new Request(`http://localhost:5173/api/map/lm/${path}`, {
  ...init, headers: { host: 'localhost:5173', ...(init.json !== undefined && { 'content-type': 'application/json', origin: 'http://localhost:5173' }), ...init.headers as any },
  ...(init.json !== undefined && { method: 'POST', body: JSON.stringify(init.json) }),
});
const call = (path: string, init: RequestInit & { json?: unknown } = {}) => handleLm(req(path, init), { dir });

describe('Lantmäteriet proxy', () => {
  test('not configured: status says so, tiles are not found', async () => {
    expect(await (await call('status')).json()).toMatchObject({ configured: false, passwordSaved: false, defaultUrl: LM_DEFAULT_URL });
    expect((await call('15/18000/9000')).status).toBe(404);
    expect(seen).toEqual([]);
  });

  test('saves the credentials in a 0600 file and never answers with the password', async () => {
    const r = await call('settings', { json: { username: 'owner', password: SECRET, url: `${base}/wms?bbox={bbox3857}&srs=EPSG:3857` } });
    expect(r.status).toBe(200);
    expect(await r.text()).not.toContain(SECRET);
    expect(statSync(lmFile({ dir })).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(lmFile({ dir }), 'utf8')).password).toBe(SECRET);
    const st = await (await call('status')).text();
    expect(st).not.toContain(SECRET);
    expect(JSON.parse(st)).toMatchObject({ configured: true, username: 'owner', passwordSaved: true });
    // no password: the saved one is kept
    await call('settings', { json: { username: 'owner2' } });
    expect(JSON.parse(readFileSync(lmFile({ dir }), 'utf8'))).toMatchObject({ username: 'owner2', password: SECRET });
  });

  test('a tile: the key is added upstream, only the picture comes back', async () => {
    seen.length = 0;
    const r = await call('17/72000/37000');
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('image/jpeg');
    expect([...new Uint8Array(await r.arrayBuffer())]).toEqual([0xff, 0xd8, 0xff, 1, 2, 3]);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.auth).toBe('Basic ' + Buffer.from(`owner2:${SECRET}`).toString('base64'));
    expect(seen[0]!.url).toMatch(/bbox=[\d.]+,[\d.]+,[\d.]+,[\d.]+&/);
    for (const [k, v] of r.headers) expect(`${k}: ${v}`).not.toContain(SECRET);
  });

  test('a key in the address is filled in there, and upstream errors are not passed on', async () => {
    await call('settings', { json: { url: `${base}/wmts/{key}/{z}/{y}/{x}.jpeg` } });
    seen.length = 0;
    expect((await call('15/18000/9000')).status).toBe(200);
    expect(seen[0]!.url).toBe(`${base}/wmts/${SECRET}/15/9000/18000.jpeg`);
    expect(seen[0]!.auth).toBeNull();
    for (const a of ['denied', 'html'] as const) {
      answer = a;
      const r = await call('15/18000/9000');
      expect(r.status).toBe(502);
      const text = await r.text();
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain(base);
    }
    answer = 'ok';
  });

  test('other origins, other hosts and bad tiles are refused', async () => {
    expect((await call('status', { headers: { origin: 'https://evil.example' } })).status).toBe(403);
    expect((await handleLm(new Request('http://evil.example/api/map/lm/status', { headers: { host: 'evil.example' } }), { dir })).status).toBe(403);
    expect((await call('settings', { json: { password: SECRET }, headers: { origin: 'https://evil.example' } })).status).toBe(403);
    expect((await call('3/9/1')).status).toBe(400);
    expect((await call('settings', { json: { url: 'https://user:pw@example.org/{z}/{x}/{y}' } })).status).toBe(400);
  });

  test('the boxes of a tile', () => {
    const u = lmTileUrl('{bbox3857}|{bbox3006}|{bbox3006ne}|{bbox4326}', 1, 1, 0);
    const [m, s, ne, ll] = u.split('|').map((p) => p.split(',').map(Number));
    expect(m![0]).toBeCloseTo(0, 3); expect(m![2]).toBeCloseTo(20037508.343, 2); expect(m![3]).toBeCloseTo(20037508.343, 2);
    expect(ll).toEqual([0, 0, 180, 85.05112878]);
    expect(ne).toEqual([s![1], s![0], s![3], s![2]]);
    // the tile over a public square in Stockholm holds it in SWEREF 99 TM, about 675 km east and 6580 km north
    const t = latLonToTile(59.32507, 18.07078, 17);
    const [e0, n0, e1, n1] = lmTileUrl('{bbox3006}', 17, Math.floor(t.x), Math.floor(t.y)).split(',').map(Number);
    const [e, n] = latLonToTm(59.32507, 18.07078, { lon0: 15, k0: 0.9996, fe: 500000, fn: 0 });
    expect(e).toBeGreaterThan(e0!); expect(e).toBeLessThan(e1!); expect(n).toBeGreaterThan(n0!); expect(n).toBeLessThan(n1!);
    expect(Math.round(e / 1000)).toBe(675); expect(Math.round(n / 1000)).toBe(6580);
  });
});
