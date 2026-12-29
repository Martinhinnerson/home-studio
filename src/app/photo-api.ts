// Rendering pictures from the editor (#823): the page sends the house as it is shown, and the renderer that
// `home-studio photo` uses draws it on this Mac. Only this server's own page, on this computer (`refuse`, and checkHost
// around every route). No request names a place on the disk: the house's own models come with it.
//   GET  /api/photo            → { state: 'ready' | 'setup' | 'no', megabytes, job }: whether it can, and what it is doing
//   POST /api/photo            form: wish (JSON), house (YAML), file:<path in the house> … → { job }, or 409 { code: 'busy', job }
//   POST /api/photo/setup      {}   → { job }: fetches what pictures are made with, once; asked for by a button that says how much
//   POST /api/photo/stop       {id} → { job }
//   GET  /api/photo/<id>.png   the last picture
//   GET  /api/photo/<id>-look.png   the picture so far, while it is being rendered: `look` in the job counts them (#867)
// One job at a time, with a time limit. The house and its models are in a temporary folder while the job runs, and the
// picture is kept in memory until the next one.
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { JobLine } from '../photo/job.ts';
import { downloadSize, ready, unsupported } from '../photo/setup.ts';
import { limitMinutes, readWish } from '../photo/wish.ts';
import { refuse } from './agent-api.ts';

const MAX_HOUSE = 4 * 1024 * 1024, MAX_BODY = 120 * 1024 * 1024, MAX_FILES = 500;
const SETUP_MINUTES = 60;
const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
export type PhotoState = 'ready' | 'setup' | 'no';
export interface PhotoJob { id: string; kind: 'photo' | 'setup'; status: 'running' | 'done' | 'failed' | 'stopped'; step: string; what?: string; /** how many looks at the picture so far there have been */ look?: number; seconds: number; code?: string; error?: string }
export interface PhotoApiOptions { /** the program that does a job, given its folder */ program?: string[]; state?: () => Promise<PhotoState>; minutes?: { photo?: number; setup?: number } }

const answer = (v: object, status = 200) => Response.json(v, { status, headers });
const no = (status: number, code: string, more: object = {}) => answer({ code, ...more }, status);

export function createPhotoApi(o: PhotoApiOptions = {}) {
  const program = o.program ?? [process.execPath, join(import.meta.dir, '../photo/job.ts')];
  const state = o.state ?? (async (): Promise<PhotoState> => (unsupported() ? 'no' : await ready() ? 'ready' : 'setup'));
  let job: (Omit<PhotoJob, 'seconds'> & { from: number; to?: number }) | null = null, png: Uint8Array | null = null, look: Uint8Array | null = null, halt: ((why: 'stopped' | 'late') => void) | null = null, over: Promise<void> = Promise.resolve();
  let taken = false;       // between a request and its job there is reading to do: another may not come in then
  const shown = (): PhotoJob | null => {
    if (!job) return null;
    const { from, to, ...rest } = job;
    return { ...rest, seconds: Math.round(((to ?? Date.now()) - from) / 1000) };
  };

  function start(kind: PhotoJob['kind'], dir: string, minutes: number): void {
    const mine = job = { id: randomUUID(), kind, status: 'running', step: kind === 'setup' ? 'setup' : 'house', from: Date.now() } as NonNullable<typeof job>;
    if (kind === 'photo') png = null;
    look = null;
    // a process group of its own, so that stopping it reaches the renderer or the compiler too; and none of this
    // server's environment, which may hold keys
    const p = Bun.spawn([...program, dir], { cwd: dir, detached: true, stdin: 'ignore', stdout: 'pipe', stderr: 'ignore',
      env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: homedir(), TMPDIR: dir, LANG: 'en_US.UTF-8', ...(process.env.HOME_STUDIO_PHOTO ? { HOME_STUDIO_PHOTO: process.env.HOME_STUDIO_PHOTO } : {}) } });
    const kill = (s: 'SIGTERM' | 'SIGKILL') => { try { process.kill(-p.pid, s); } catch { /* it has ended */ } };
    let why: 'stopped' | 'late' | null = null, last: ReturnType<typeof setTimeout> | undefined;
    halt = (w) => { if (why) return; why = w; kill('SIGTERM'); last = setTimeout(() => kill('SIGKILL'), 5000); };
    const limit = setTimeout(() => halt?.('late'), (o.minutes?.[kind] ?? minutes) * 60_000);
    over = (async () => {
      let end: JobLine | null = null, rest = '';
      const read = (line: string) => {
        let l: JobLine; try { l = JSON.parse(line); } catch { return; }
        if ('step' in l) { mine.step = l.step; mine.what = l.what; if (l.look) void soFar(l.look); } else end = l;
      };
      const soFar = async (n: number) => {
        const b = await readFile(join(dir, 'look.png')).catch(() => null);
        if (b && mine.status === 'running' && !why && n > (mine.look ?? 0)) { look = new Uint8Array(b); mine.look = n; }
      };
      try {
        const text = new TextDecoder();
        for await (const chunk of p.stdout) { const ls = (rest + text.decode(chunk, { stream: true })).split('\n'); rest = ls.pop()!; ls.forEach(read); }
        read(rest);
        await p.exited;
        const e = end as JobLine | null, done = !why && !!e && 'done' in e;
        if (done && kind === 'photo') png = new Uint8Array(await readFile(join(dir, 'photo.png')));
        if (!done) {
          mine.code = why === 'late' ? 'late' : e && 'error' in e ? e.code : 'failed';
          if (e && 'error' in e && !why) { mine.error = e.error.replaceAll(dir, '').replaceAll(homedir(), '~').slice(0, 600); console.warn('render:', mine.error); }
        }
        mine.to = Date.now(); mine.status = done ? 'done' : why === 'stopped' ? 'stopped' : 'failed';
      } catch (e) {
        console.warn('render:', e);
        mine.to = Date.now(); mine.code = 'failed'; mine.status = 'failed';
      } finally {
        clearTimeout(limit); clearTimeout(last); halt = look = null;
        kill('SIGKILL');                                     // anything of it that stayed behind
        await rm(dir, { recursive: true, force: true });
      }
    })();
  }
  /** Runs `fill` on a new folder and starts the job there, with the minutes it says; one at a time. */
  async function begin(kind: PhotoJob['kind'], fill: (dir: string) => Promise<Response | number>): Promise<Response> {
    if (taken || job?.status === 'running') return no(409, 'busy', { job: shown() });
    taken = true;
    let dir = '';
    try {
      await over;
      dir = await mkdtemp(join(tmpdir(), 'home-studio-render-'));
      const minutes = await fill(dir);
      if (typeof minutes !== 'number') { await rm(dir, { recursive: true, force: true }); return minutes; }
      start(kind, dir, minutes);
      return answer({ job: shown() }, 202);
    } catch (e) {
      console.warn('render:', e);
      if (dir) await rm(dir, { recursive: true, force: true });
      return no(500, 'failed');
    } finally { taken = false; }
  }

  async function take(req: Request, dir: string): Promise<Response | number> {
    let form: Awaited<ReturnType<Request['formData']>>;
    try { form = await req.formData(); } catch { return no(400, 'bad'); }
    let wish: ReturnType<typeof readWish> = null;
    try { wish = readWish(JSON.parse(String(form.get('wish')))); } catch { /* not JSON */ }
    const house = form.get('house');
    if (!wish || typeof house !== 'string' || !house) return no(400, 'bad');
    if (house.length > MAX_HOUSE) return no(413, 'large');
    const files: Record<string, string> = Object.create(null), sent = [...form].filter(([k]) => k.startsWith('file:'));
    if (sent.length > MAX_FILES) return no(413, 'large');
    for (const [i, [k, f]] of sent.entries()) {
      if (typeof f === 'string') return no(400, 'bad');
      await writeFile(join(dir, `own-${i}`), new Uint8Array(await f.arrayBuffer()));      // its own name is only ever looked up
      files[k.slice(5)] = `own-${i}`;
    }
    await writeFile(join(dir, 'house.yaml'), house);
    await writeFile(join(dir, 'job.json'), JSON.stringify({ wish, files }));
    return limitMinutes(wish.width, wish.height, wish.samples);
  }

  return {
    /** For /api/features. */
    offered: async (): Promise<boolean> => (await state()) !== 'no',
    async handle(req: Request, srv: Parameters<typeof refuse>[1]): Promise<Response> {
      if (refuse(req, srv)) return no(403, 'refused');
      const path = new URL(req.url).pathname.replace(/^\/api\/photo\/?/, '');
      if (req.method === 'GET') {
        if (!path) return answer({ state: await state(), megabytes: await downloadSize(), job: shown() });
        const got = !job ? null : path === `${job.id}.png` ? png : path === `${job.id}-look.png` ? look : null;
        return got ? new Response(new Uint8Array(got), { headers: { ...headers, 'content-type': 'image/png' } }) : no(404, 'gone');
      }
      if (req.method !== 'POST') return no(405, 'bad');
      const type = (req.headers.get('content-type') ?? '').toLowerCase();
      if (!type.startsWith(path ? 'application/json' : 'multipart/form-data')) return no(415, 'bad');
      const length = Number(req.headers.get('content-length') ?? NaN);
      if (!(length <= (path ? 4096 : MAX_BODY))) return no(413, 'large');
      if (path === 'stop') {
        const { id } = await req.json().catch(() => ({})) as { id?: unknown };
        if (!job || job.id !== id) return no(404, 'gone');
        halt?.('stopped');
        await over;
        return answer({ job: shown() });
      }
      if (path !== '' && path !== 'setup') return no(404, 'gone');
      const can = await state();
      if (path === 'setup') {
        if (can !== 'setup') return no(409, can);
        return begin('setup', async (dir) => { await writeFile(join(dir, 'job.json'), '{"setup":true}'); return SETUP_MINUTES; });
      }
      return can === 'ready' ? begin('photo', (dir) => take(req, dir)) : no(409, can);
    },
    async close(): Promise<void> { halt?.('stopped'); await over; },
  };
}
