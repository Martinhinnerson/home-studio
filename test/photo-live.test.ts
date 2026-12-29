// #867: the picture while it is being rendered. The renderer is a small stand-in that speaks the viewer worker's lines, or
// does not: what is tested is the looks on the way, falling back to rendering in one go, and that no renderer is left running.
import { afterAll, afterEach, describe, expect, spyOn, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { serveEditor } from '../src/app/server.ts';
import { readPng } from '../src/io/png-read.ts';
import { GROUNDS, TREES } from '../src/photo/assets.ts';
import { writePng } from '../src/photo/image.ts';
import { firstLooks, renderLive } from '../src/photo/live.ts';
import { assetDir, denoiserPath, rendererPath, unsupported } from '../src/photo/setup.ts';
import { writeHdr } from '../src/photo/sky.ts';
import { packTree } from '../src/photo/tree-file.ts';
import { limitMinutes, QUALITIES, SIZES } from '../src/photo/wish.ts';

const root = mkdtempSync(join(tmpdir(), 'hs-photo-live-')), log = join(root, 'log'), how = join(root, 'how');
afterAll(() => rmSync(root, { recursive: true, force: true }));
/** What it was asked, one JSON each: { pid, args, spp } when it starts, then every line it got. */
const asked = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
const pids = () => asked().flatMap((a) => (a.pid ? [a.pid as number] : []));
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (ok: () => boolean | Promise<boolean>) => { for (let i = 0; i < 800; i++) { if (await ok()) return; await Bun.sleep(25); } throw new Error('it did not come'); };
/** `mode`: what goes wrong with the worker. Every rendering is one colour: its number of light paths. */
const be = (mode: string) => { rmSync(log, { force: true }); writeFileSync(how, mode); };
const FAKE = `#!${process.execPath}
import { appendFileSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { writePng } from ${JSON.stringify(join(import.meta.dir, '../src/photo/image.ts'))};
const args = process.argv.slice(2), mode = readFileSync(${JSON.stringify(how)}, 'utf8'), note = (o) => appendFileSync(${JSON.stringify(log)}, JSON.stringify(o) + '\\n');
note({ pid: process.pid, args, spp: process.env.BLOODSHOT_SPP ?? null });
const hang = () => new Promise(() => setInterval(() => {}, 1000));
if (args[0] !== '--view-worker') {
  if (mode === 'all slow') await hang();
  const [w, h] = args[args.indexOf('--size') + 1].split('x').map(Number);
  writeFileSync(args[args.indexOf('--still') + 1], writePng(w, h, new Uint8Array(w * h * 3).fill(200)));
  process.exit(0);
}
if (mode === 'old') { console.error('unknown argument'); process.exit(2); }
let n = 0;
for await (const line of console) {
  const q = JSON.parse(line); note(q); n++;
  if (mode === 'mute' || (mode === 'slow' && q.spp === 8)) await hang();
  if (mode === 'dies' && n === 2) process.exit(1);
  if (mode === 'refuses' && n === 2) { console.log(JSON.stringify({ ok: false, error: 'no' })); continue; }
  if (mode === 'babbles') { console.log('hello'); continue; }
  const raw = new Uint8Array(q.w * q.h * 4 - (mode === 'short' ? 4 : 0)).fill(255);
  for (let i = 0; i < raw.length; i += 4) { raw[i] = 1; raw[i + 1] = 2; raw[i + 2] = q.spp; }
  writeFileSync(args[2] + '.t', raw); renameSync(args[2] + '.t', args[2]);
  if (mode === 'steps') await Bun.sleep(1200);
  console.log(JSON.stringify({ ok: true, w: q.w, h: q.h, bytes: raw.length, accum_spp: 0 }));
}`;
const program = join(root, 'renderer');
writeFileSync(program, FAKE); chmodSync(program, 0o755);
const run = { cwd: root, env: { PATH: '/usr/bin:/bin', HOME: root } }, picture = { width: 1920, height: 1080, samples: 32 };

describe('looks on the way', () => {
  test('cheap ones first: a twentieth more light, a tenth where there is only one, and small enough for the panel', () => {
    for (const [w, h] of Object.values(SIZES)) for (const n of Object.values(QUALITIES)) {
      const looks = firstLooks(w, h, n);
      expect(looks.length).toBeGreaterThan(0);
      expect(looks.reduce((s, l) => s + l.width * l.height * l.samples, 0)).toBeLessThanOrEqual((looks.length > 1 ? 0.05 : 0.1) * w * h * n);
      for (const l of looks) { expect(Math.max(l.width, l.height)).toBeLessThanOrEqual(960); expect(Math.abs(l.width / l.height - w / h)).toBeLessThan(0.01); expect([l.width % 2, l.height % 2]).toEqual([0, 0]); }
    }
    expect(firstLooks(...SIZES.large, QUALITIES.high).map((l) => l.samples)).toEqual([1, 2, 4, 8, 16, 32]);
    expect(firstLooks(3840, 64, 32)[0]).toEqual({ width: 960, height: 16, samples: 1 });
    expect(firstLooks(640, 360, 1)).toEqual([]);
  });

  test('each look, then the picture itself, in full and with its own colours', async () => {
    be('');
    const seen: Uint8Array[] = [], png = (await renderLive(program, run, picture, (b) => { seen.push(b); }))!, got = readPng(png);
    expect([got.width, got.height, ...got.rgba.slice(0, 4)]).toEqual([1920, 1080, 32, 2, 1, 255]);
    expect(seen.map((b) => { const p = readPng(b); return [p.width, p.height, p.rgba[0]]; })).toEqual([[960, 540, 1], [960, 540, 2]]);
    const [first, ...lines] = asked();
    expect(first).toMatchObject({ args: ['--view-worker', '960x540', join(root, 'live.bgra')], spp: null });
    expect(lines.at(-1)).toEqual({ op: 'render', accum: 'off', w: 1920, h: 1080, spp: 32 });       // as --still renders it: whole and smoothed
    expect(alive(pids()[0]!)).toBe(false);
  });

  test('a look that cannot be shown does not cost the picture', async () => {
    be('');
    expect(await renderLive(program, run, picture, () => { throw new Error('full disk'); })).not.toBe(null);
  });

  test('a renderer that cannot: null, and it has ended', async () => {
    for (const mode of ['old', 'mute', 'dies', 'refuses', 'babbles', 'short']) {
      be(mode);
      expect([mode, await renderLive(program, run, picture, () => {}, undefined, mode === 'mute' ? 1500 : 20_000)]).toEqual([mode, null]);
      for (const pid of pids()) expect([mode, alive(pid)]).toEqual([mode, false]);
    }
    expect(await renderLive(join(root, 'nothing'), run, picture, () => {})).toBe(null);
  });

  test('stopping in the middle of the picture ends it', async () => {
    be('slow');
    const stop = new AbortController(), going = renderLive(program, run, { ...picture, samples: 8 }, () => {}, stop.signal);
    await until(() => asked().some((a) => a.spp === 8));
    stop.abort();
    expect(await going).toBe(null);
    expect(alive(pids()[0]!)).toBe(false);
  });
});

// the whole way, through the server and the job's own program: only where a renderer can be set up at all
describe.skipIf(!!unsupported())('from the editor', async () => {
  spyOn(console, 'warn').mockImplementation(() => {});
  const photo = join(root, 'photo'), at = assetDir(photo), dot = writePng(1, 1, Uint8Array.of(90, 120, 60)), put = (p: string, b: Uint8Array | string) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, b); };
  const part = { leaf: false, color: dot, normal: dot, pos: Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0), nrm: new Float32Array(9).fill(1), uv: new Float32Array(6), idx: Uint32Array.of(0, 1, 2) };
  put(await rendererPath(photo), FAKE); chmodSync(await rendererPath(photo), 0o755);
  put(denoiserPath(photo), '');
  put(join(at, 'sky.json'), JSON.stringify({ sunTurn: 0, beam: [1, 1, 1], sunHeight: 48 }));
  put(join(at, 'dome.hdr'), writeHdr({ width: 8, height: 4, rgb: new Float32Array(96).fill(0.5) }));
  for (const k of Object.keys(GROUNDS)) { put(join(at, `${k}.jpg`), dot); put(join(at, `${k}-normal.jpg`), dot); put(join(at, `${k}.json`), '{"mean":[0.2,0.2,0.1]}'); }
  for (const k of Object.keys(TREES)) put(join(at, `${k}.tree`), packTree({ parts: [part, { ...part, leaf: true }] }));

  const house = 'house: Little house\nsite: {ground: false}\nfloors:\n  - {id: main, z: 0, walls: [{from: [0, 0], to: [8, 0]}, {from: [8, 0], to: [8, 4]}, {from: [8, 4], to: [0, 4]}, {from: [0, 4], to: [0, 0]}], rooms: [{key: living, name: Living room, rects: [[0, 0, 8, 4]]}]}\n';
  const servers: ReturnType<typeof serveEditor>[] = [];
  afterEach(async () => { for (const s of servers.splice(0)) await s.stop(true); });
  function start() {
    const old = process.env.HOME_STUDIO_PHOTO;
    process.env.HOME_STUDIO_PHOTO = photo;
    const s = serveEditor(() => new Map(), 0, true, undefined, false, { photo: { state: async () => 'ready' } });
    servers.push(s);
    const url = `http://127.0.0.1:${s.port}`, api = `${url}/api/photo`, now = async () => ((await (await fetch(api)).json()) as any).job;
    return { s, now, get: (name: string) => fetch(`${api}/${name}`), stop: (id: string) => fetch(`${api}/stop`, { method: 'POST', headers: { origin: url, 'content-type': 'application/json' }, body: JSON.stringify({ id }) }).then((r) => r.json()) as Promise<any>,
      async send() {
        const form = new FormData();
        form.set('wish', JSON.stringify({ width: 640, height: 360, samples: 32 })); form.set('house', house);
        const r = await fetch(api, { method: 'POST', headers: { origin: url }, body: form });
        if (old === undefined) delete process.env.HOME_STUDIO_PHOTO; else process.env.HOME_STUDIO_PHOTO = old;      // the job has its own copy
        return ((await r.json()) as any).job;
      } };
  }
  const over = (s: ReturnType<typeof start>) => until(async () => (await s.now()).status !== 'running');

  test('the panel can fetch the picture so far, and then the finished one', async () => {
    be('steps');
    const s = start(), { id } = await s.send();
    expect((await s.get(`${id}-look.png`)).status).toBe(404);
    await until(async () => (await s.now()).look >= 1);
    const r = await s.get(`${id}-look.png`);
    expect([r.status, r.headers.get('content-type'), readPng(new Uint8Array(await r.arrayBuffer())).width]).toEqual([200, 'image/png', 640]);
    expect((await s.get(`${id}.png`)).status).toBe(404);
    await over(s);
    expect(await s.now()).toMatchObject({ status: 'done' });
    expect(readPng(new Uint8Array(await (await s.get(`${id}.png`)).arrayBuffer())).rgba[0]).toBe(32);
    expect((await s.get(`${id}-look.png`)).status).toBe(404);
  }, 60_000);

  test('a renderer without the worker, or one that ends: rendered in one go as before', async () => {
    for (const mode of ['old', 'dies']) {
      be(mode);
      const s = start(), { id } = await s.send();
      await over(s);
      expect([mode, (await s.now()).status]).toEqual([mode, 'done']);
      expect(readPng(new Uint8Array(await (await s.get(`${id}.png`)).arrayBuffer())).rgba[0]).toBe(200);
      expect(asked().filter((a) => a.pid).map((a) => [a.args[0], a.spp])).toEqual([['--view-worker', null], ['--size', '32']]);
    }
  }, 60_000);

  test('stopping, and the server closing, end the worker', async () => {
    for (const end of ['stop', 'close'] as const) {
      be('mute');
      const s = start(), { id } = await s.send();
      await until(() => asked().length > 1);
      if (end === 'stop') expect((await s.stop(id)).job.status).toBe('stopped'); else await s.s.stop(true);
      expect(pids().map((p) => [end, alive(p)])).toEqual([[end, false]]);         // and it was not begun again in one go
    }
  }, 60_000);

  test('a server that is gone without a word: the job stops itself and takes its folder with it', async () => {
    be('mute');
    const dir = mkdtempSync(join(root, 'job-')), parent = join(root, 'parent.ts');
    writeFileSync(join(dir, 'job.json'), JSON.stringify({ wish: { width: 640, height: 360, samples: 32 }, files: {} })); writeFileSync(join(dir, 'house.yaml'), house);
    writeFileSync(parent, `Bun.spawn([process.execPath, ${JSON.stringify(join(import.meta.dir, '../src/photo/job.ts'))}, ${JSON.stringify(dir)}], { detached: true, stdin: 'ignore', stdout: 'ignore', stderr: 'ignore', env: { ...process.env, HOME_STUDIO_PHOTO: ${JSON.stringify(photo)} } }); setInterval(() => {}, 1000);`);
    const p = Bun.spawn([process.execPath, parent], { stdout: 'ignore', stderr: 'ignore' });
    await until(() => asked().length > 1);
    p.kill('SIGKILL');
    await until(() => !alive(pids()[0]!) && !existsSync(dir));
    expect(pids().length).toBe(1);
  }, 60_000);

  test('nothing of it stays in the temporary folder it was given', () => { expect(readdirSync(root).filter((n) => n.startsWith('job-'))).toEqual([]); });
});
