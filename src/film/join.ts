// From pictures to a film file (#936), with what the computer has: ffmpeg, else the project's own Chrome (which records them
// in real time), else the numbered pictures stay and one line says how to join them. Nothing is installed or fetched.
import { existsSync } from 'node:fs';
import { rename, rm, stat, writeFile } from 'node:fs/promises';
import { videoType } from '../app/film-plan.ts';

export class JoinError extends Error {}
const PLACES = ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/usr/bin/ffmpeg'];
export function findFfmpeg(given?: string, which: (n: string) => string | null = Bun.which, there: (p: string) => boolean = existsSync): string | null {
  if (given !== undefined) { if (!there(given)) throw new JoinError(`no ffmpeg at ${given}`); return given; }
  return which('ffmpeg') ?? PLACES.find(there) ?? null;
}

/** The best H.264 encoder a build of ffmpeg has, from what `ffmpeg -encoders` prints; null: none. */
export function encoderIn(list: string): string[] | null {
  const has = (n: string) => new RegExp(`^\\s*V\\S*\\s+${n}\\s`, 'm').test(list);
  return has('libx264') ? ['-c:v', 'libx264', '-crf', '18', '-preset', 'medium'] : has('h264_videotoolbox') ? ['-c:v', 'h264_videotoolbox', '-q:v', '65'] : has('libopenh264') ? ['-c:v', 'libopenh264', '-b:v', '12M'] : null;
}
/** Pictures come in one after the other as PNG. Colours are said to be what screens expect, so that no player guesses. */
export const ffmpegArgs = (fps: number, encoder: readonly string[], out: string): string[] => ['-hide_banner', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'png', '-i', 'pipe:0',
  '-vf', 'scale=out_color_matrix=bt709:out_range=tv', ...encoder, '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart', '-f', 'mp4', '-y', out];
/** How to join numbered pictures by hand. */
export const byHand = (folder: string, fps: number, out: string): string => { const q = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`; return `ffmpeg -framerate ${fps} -i ${q(`${folder}/frame-%05d.png`)} -c:v libx264 -crf 18 -pix_fmt yuv420p ${q(out)}`; };

const env = () => ({ PATH: '/usr/bin:/bin', HOME: process.env.HOME ?? '/' });
export async function withFfmpeg(program: string, frames: number, fps: number, frame: (i: number) => Promise<Uint8Array>, out: string, signal?: AbortSignal): Promise<void> {
  const ask = Bun.spawn([program, '-hide_banner', '-encoders'], { stdin: 'ignore', stdout: 'pipe', stderr: 'ignore', env: env() }), encoder = encoderIn(await new Response(ask.stdout).text());
  await ask.exited;
  if (!encoder) throw new JoinError(`${program} cannot make H.264 films`);
  const part = `${out}.part`, p = Bun.spawn([program, ...ffmpegArgs(fps, encoder, part)], { stdin: 'pipe', stdout: 'ignore', stderr: 'pipe', signal, env: env() }), said = new Response(p.stderr).text();
  try {
    try { for (let i = 0; i < frames && !signal?.aborted && p.exitCode === null; i++) { p.stdin.write(await frame(i)); await p.stdin.flush(); } await p.stdin.end(); } catch (e) { if (p.exitCode === null && (e as { code?: string }).code !== 'EPIPE') { p.kill(); throw e; } }
    const code = await p.exited;
    if (signal?.aborted) return;
    if (code !== 0) throw new JoinError(`ffmpeg failed: ${(await said).trim().slice(-500)}`);
    await rename(part, out);
  } finally { await rm(part, { force: true }); }
}

const PAGE = `<!doctype html><meta charset="utf-8"><canvas></canvas>`;
/** Records the pictures in headless Chrome. Takes as long as the film is. Gives the file's type: Chrome may only have WebM. */
export async function withChrome(frames: number, fps: number, size: { width: number; height: number }, frame: (i: number) => Promise<Uint8Array>, out: string, signal?: AbortSignal): Promise<string> {
  const { launchChrome, closeChrome } = await import('../cli/chrome.ts'), part = `${out}.part`;
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', idleTimeout: 120, maxRequestBodySize: 2 ** 31, async fetch(req) {
    const at = new URL(req.url).pathname, n = /^\/frame\/(\d+)$/.exec(at);
    if (at === '/') return new Response(PAGE, { headers: { 'content-type': 'text/html' } });
    if (n && Number(n[1]) < frames) return new Response(await frame(Number(n[1])) as BodyInit, { headers: { 'content-type': 'image/png' } });
    if (at === '/film' && req.method === 'POST') { await writeFile(part, new Uint8Array(await req.arrayBuffer())); return new Response('ok'); }
    return new Response('', { status: 404 });
  } });
  try {
    const browser = await launchChrome({ handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false });
    let closing: Promise<void> | undefined;
    const close = () => (closing ??= closeChrome(browser));
    signal?.addEventListener('abort', close, { once: true });
    try {
      signal?.throwIfAborted();
      const page = await browser.newPage({ viewport: { width: 320, height: 200 } });
      await page.goto(server.url.href);
      const can = await page.evaluate((types) => types.filter((x) => MediaRecorder.isTypeSupported(x)), TYPES), type = videoType((x) => can.includes(x));
      if (!type) throw new JoinError('this Chrome cannot record');
      await page.evaluate(async ({ frames, fps, size, type }) => {
        const c = document.querySelector('canvas')!, g = c.getContext('2d')!;
        c.width = size.width; c.height = size.height;
        // a few pictures are always unpacked ahead, so that each is shown on time
        const next: Promise<ImageBitmap>[] = [], ahead = Math.min(frames, 12);
        const get = (i: number) => fetch('/frame/' + i).then((r) => r.blob()).then((b) => createImageBitmap(b));
        for (let i = 0; i < ahead; i++) next.push(get(i));
        await Promise.all(next);
        const stream = c.captureStream(0), track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack, chunks: Blob[] = [];
        const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: size.height >= 1080 ? 16_000_000 : 10_000_000 }), stopped = new Promise((r) => { recorder.onstop = r; });
        recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
        g.drawImage(await next[0]!, 0, 0);
        recorder.start();
        let due = performance.now();
        for (let i = 0; i < frames; i++, due += 1000 / fps) {
          const picture = await next.shift()!;
          if (i + ahead < frames) next.push(get(i + ahead));
          const left = due - performance.now();
          if (left > 0) await new Promise((r) => setTimeout(r, left)); else due -= left;      // late: the rest waits as well
          g.drawImage(picture, 0, 0); track.requestFrame(); picture.close();
        }
        await new Promise((r) => setTimeout(r, 1000 / fps));
        recorder.stop(); await stopped;
        const r = await fetch('/film', { method: 'POST', body: new Blob(chunks) });
        if (!r.ok) throw Error('the film could not be handed over');
      }, { frames, fps, size, type });
      if (!(await stat(part)).size) throw new JoinError('Chrome recorded nothing');
      const mp4 = type.startsWith('video/mp4'), to = mp4 ? out : out.replace(/\.mp4$/i, '.webm');
      if (!mp4 && existsSync(to)) throw new JoinError(`file already exists: ${to}`);
      await rename(part, to);
      return to;
    } finally { signal?.removeEventListener('abort', close); await close(); }
  } finally { server.stop(true); await rm(part, { force: true }); }
}
const TYPES: string[] = [];
videoType((x) => { TYPES.push(x); return false; });
