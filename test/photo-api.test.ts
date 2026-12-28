// #823: rendering from the editor. The renderer is a small stand-in: what is tested is who may ask, one job at a time,
// stopping, the time limit, and that no request reaches a file of this computer.
import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PhotoApiOptions, PhotoState } from '../src/app/photo-api.ts';
import { serveEditor } from '../src/app/server.ts';
import { readWish, shapeOf } from '../src/photo/wish.ts';

const root = mkdtempSync(join(tmpdir(), 'hs-photo-api-')), seen = join(root, 'seen.json'), fake = join(root, 'fake.ts');
// notes its folder, environment and job; then does what the house's name says
writeFileSync(fake, `import { existsSync, readFileSync, writeFileSync } from 'node:fs';
const dir = process.argv[2], job = JSON.parse(readFileSync(dir + '/job.json', 'utf8')), house = job.setup ? 'setup' : readFileSync(dir + '/house.yaml', 'utf8');
writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ dir, pid: process.pid, env: Object.keys(process.env), job, own: existsSync(dir + '/own-0') ? readFileSync(dir + '/own-0', 'utf8') : null }));
console.log(JSON.stringify({ step: 'render' }));
if (house.includes('slow')) await new Promise((r) => setTimeout(r, 60000));
if (house.includes('dark')) { console.log(JSON.stringify({ error: 'sun', code: 'sun' })); process.exit(1); }
if (house.includes('broken')) { console.log(JSON.stringify({ error: 'no good in ' + dir, code: 'failed' })); process.exit(1); }
if (!job.setup) writeFileSync(dir + '/photo.png', 'PICTURE');
console.log(JSON.stringify({ done: true }));`);
spyOn(console, 'warn').mockImplementation(() => {});
const servers: ReturnType<typeof serveEditor>[] = [];
afterEach(async () => { for (const s of servers.splice(0)) await s.stop(true); });
function start(state: PhotoState = 'ready', more: PhotoApiOptions = {}, dev = true) {
  const s = serveEditor(() => new Map(), 0, dev, undefined, false, { photo: { program: [process.execPath, fake], state: async () => state, ...more } });
  servers.push(s);
  const at = `http://127.0.0.1:${s.port}`;
  const json = async (r: Response) => ({ status: r.status, body: await r.json().catch(() => null) as any });
  const post = async (path: string, body: object, h: Record<string, string> = {}) => json(await fetch(`${at}/api/photo${path}`, { method: 'POST', headers: { origin: at, 'content-type': 'application/json', ...h }, body: JSON.stringify(body) }));
  const send = async (house: string, wish: object = shapeOf('quick', 1.5), files: Record<string, string> = {}, h: Record<string, string> = {}) => {
    const form = new FormData();
    form.set('wish', JSON.stringify(wish)); form.set('house', house);
    for (const [p, v] of Object.entries(files)) form.set(`file:${p}`, new Blob([v]), 'model');
    return json(await fetch(`${at}/api/photo`, { method: 'POST', headers: { origin: at, ...h }, body: form }));
  };
  const now = async () => (await json(await fetch(`${at}/api/photo`))).body;
  const until = async (ok: (job: any) => boolean) => { for (let i = 0; i < 400; i++) { const { job } = await now(); if (ok(job)) return job; await Bun.sleep(25); } throw new Error('it did not come'); };
  return { at, post, send, now, until, over: () => until((j) => j.status !== 'running') };
}
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

describe('rendering from the editor', () => {
  test('a picture: made, fetched, and its folder gone', async () => {
    process.env.HS_TEST_SECRET = 'key';
    const s = start(), r = await s.send('house: a', undefined, { 'models/../../x.glb': 'GLB' });
    delete process.env.HS_TEST_SECRET;
    expect([r.status, r.body.job.status]).toEqual([202, 'running']);
    const job = await s.over(), saw = JSON.parse(readFileSync(seen, 'utf8'));
    expect(job).toMatchObject({ status: 'done', kind: 'photo' });
    expect(await (await fetch(`${s.at}/api/photo/${job.id}.png`)).text()).toBe('PICTURE');
    expect((await fetch(`${s.at}/api/photo/other.png`)).status).toBe(404);
    expect(saw.own).toBe('GLB');                                      // under a name of the server's
    expect(saw.job.files).toEqual({ 'models/../../x.glb': 'own-0' });
    expect(saw.env).not.toContain('HS_TEST_SECRET');
    expect(existsSync(saw.dir)).toBe(false);
  });

  test('one at a time; stopping ends the renderer', async () => {
    const s = start(), { body: { job } } = await s.send('slow');
    await s.until((j) => j.step === 'render');
    expect((await s.send('house: b')).body).toMatchObject({ code: 'busy', job: { id: job.id } });
    expect((await s.post('/stop', { id: 'another' })).status).toBe(404);
    expect((await s.post('/stop', { id: job.id })).body.job.status).toBe('stopped');
    expect(alive(JSON.parse(readFileSync(seen, 'utf8')).pid)).toBe(false);
    expect((await s.send('house: b')).status).toBe(202);
    expect((await s.over()).status).toBe('done');
  });

  test('two asked for at once: one is made', async () => {
    const s = start(), got = await Promise.all([s.send('house: a'), s.send('house: b')]);
    expect(got.map((r) => r.status).sort()).toEqual([202, 409]);
    await s.over();
  });

  test('the time limit, and what went wrong', async () => {
    const late = start('ready', { minutes: { photo: 0.01 } });
    await late.send('slow');
    expect(await late.over()).toMatchObject({ status: 'failed', code: 'late' });
    const s = start();
    await s.send('dark');
    expect(await s.over()).toMatchObject({ status: 'failed', code: 'sun' });
    await s.send('broken');
    expect((await s.over()).error).not.toContain(JSON.parse(readFileSync(seen, 'utf8')).dir);
  });

  test('setup only when it is needed and asked for', async () => {
    const s = start('setup');
    expect(await s.now()).toMatchObject({ state: 'setup', job: null });
    expect((await s.send('house: a')).body.code).toBe('setup');
    expect((await s.now()).job).toBe(null);                           // asking for a picture does not start it
    expect((await s.post('/setup', {})).status).toBe(202);
    expect(await s.over()).toMatchObject({ kind: 'setup', status: 'done' });
    expect((await start().post('/setup', {})).status).toBe(409);
    const none = start('no');
    expect((await none.post('/setup', {})).status).toBe(409);
    expect((await (await fetch(`${none.at}/api/features`)).json()).pictures).toBe(false);
  });

  test('only this server\'s own page, on this computer', async () => {
    const s = start();
    expect((await s.send('house: a', undefined, {}, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await fetch(`${s.at}/api/photo`, { headers: { host: 'evil.example' } })).status).toBe(403);
    expect((await s.post('/setup', {}, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await s.post('/setup', {}, { 'content-type': 'text/plain' })).status).toBe(415);
    expect((await s.now()).job).toBe(null);
    expect((await fetch(`${start('ready', {}, false).at}/api/photo`)).status).toBe(404);      // not in a production run
  });

  test('what may be asked for', async () => {
    const ok = { ...shapeOf('full', 1.6), camera: { position: [0, -9, 2], target: [0, 0, 1], fov: 40 }, sun: { date: '2026-06-21', minutes: 900 } };
    expect(readWish({ ...ok, more: 1 })).toEqual(ok as any);
    for (const bad of [null, {}, { ...ok, width: 90000 }, { ...ok, samples: 1e6 }, { ...ok, camera: { ...ok.camera, position: ['a', 0, 0] } }, { ...ok, camera: { ...ok.camera, target: [0, -9, 0] } }, { ...ok, sun: { date: 'x', minutes: 1 } }, { ...ok, sun: { date: '2026-06-21', minutes: 1e4 } }]) expect(readWish(bad)).toBe(null);
    const s = start();
    expect((await s.send('house: a', { width: 1 })).status).toBe(400);
    for (const a of [0.1, 0.7, 1.5, 9, NaN]) expect(readWish(shapeOf('full', a))).not.toBe(null);
  });
});
