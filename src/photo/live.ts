// The picture while it is being rendered (#867): the renderer kept running as Bloodshot's viewer worker (`--view-worker`), asked by a
// line of JSON for one rendering at a time. First a few small ones with few light paths, smoothed like every picture: they
// come within seconds. Then the picture itself, in full: the same dots as `--still` gives. (The worker can also add light
// paths to what it has, but it cannot smooth that sum, so such a picture would be grainier than the finished one is today.)
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writePng } from './image.ts';

export interface Look { width: number; height: number; samples: number }
/** The longest side of a first look: sharp in the panel, cheap beside the picture. */
const LOOK_SIDE = 960;
/** What the looks may cost of the picture's own light paths: the first one, and all together when there are more. */
const FIRST = 0.1, SHARE = 0.05;
/** An answer that takes longer than this is not coming; the picture itself has the job's own time limit. */
const PATIENCE = 120_000;

/** The looks before the picture: each has twice the light paths of the one before, as long as they stay cheap. */
export function firstLooks(width: number, height: number, samples: number): Look[] {
  const k = Math.min(1, LOOK_SIDE / Math.max(width, height)), side = (v: number) => (k === 1 ? v : Math.max(16, Math.round((v * k) / 2) * 2));
  const w = side(width), h = side(height), part = (w * h) / (width * height * samples), out: Look[] = [];
  for (let n = 1, sum = 1; sum * part <= (n === 1 ? FIRST : SHARE); n *= 2, sum += n) out.push({ width: w, height: h, samples: n });
  return out;
}

/** The worker's pixels (blue, green, red, opacity) as a PNG. */
export function pngOf(raw: Uint8Array, width: number, height: number): Uint8Array {
  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0, j = 0; j < rgb.length; i += 4) { rgb[j++] = raw[i + 2]!; rgb[j++] = raw[i + 1]!; rgb[j++] = raw[i]!; }
  return writePng(width, height, rgb, true);
}

/** Renders with looks on the way, or returns null when this renderer cannot: the caller then does it the plain way. The
 *  process has ended when this returns. `run`: the folder to work in and the environment, without a number of light paths. */
export async function renderLive(program: string, run: { cwd: string; env: Record<string, string> }, picture: Look, look: (png: Uint8Array) => Promise<void> | void, signal?: AbortSignal, patience = PATIENCE): Promise<Uint8Array | null> {
  const looks = firstLooks(picture.width, picture.height, picture.samples);
  if (!looks.length || signal?.aborted) return null;
  const out = join(run.cwd, 'live.bgra'), steps = [...looks, picture];
  let p: Bun.Subprocess<'pipe', 'pipe', 'ignore'>;
  try { p = Bun.spawn([program, '--view-worker', `${looks[0]!.width}x${looks[0]!.height}`, out], { ...run, stdin: 'pipe', stdout: 'pipe', stderr: 'ignore', signal }); } catch { return null; }
  const from = p.stdout.getReader(), text = new TextDecoder();
  let rest = '';
  const ask = (o: object) => { p.stdin.write(JSON.stringify(o) + '\n'); Promise.resolve(p.stdin.flush()).catch(() => { /* it has ended: so has the reading */ }); };
  const answer = async (limit: number): Promise<any> => {
    const late = limit ? setTimeout(() => p.kill('SIGKILL'), limit) : undefined;      // ends the reading below
    try {
      while (!rest.includes('\n')) { const r = await from.read(); if (r.done) throw new Error('the worker ended'); rest += text.decode(r.value, { stream: true }); }
      const at = rest.indexOf('\n'), line = rest.slice(0, at);
      rest = rest.slice(at + 1);
      const a = JSON.parse(line);
      if (a?.ok !== true) throw new Error('the worker refused');
      return a;
    } finally { clearTimeout(late); }
  };
  const draw = (s: Look) => ask({ op: 'render', accum: 'off', w: s.width, h: s.height, spp: s.samples });
  try {
    draw(steps[0]!);
    for (const [i, s] of steps.entries()) {
      const last = i === looks.length, a = await answer(last ? 0 : patience), raw = new Uint8Array(await readFile(out));
      if (a.w !== s.width || a.h !== s.height || raw.length !== s.width * s.height * 4) throw new Error('not the picture asked for');
      if (last) return pngOf(raw, s.width, s.height);
      draw(steps[i + 1]!);                                       // it works on while this look is packed
      try { await look(pngOf(raw, s.width, s.height)); } catch { /* the picture is what matters */ }
    }
    return null;
  } catch { return null; } finally { p.kill('SIGKILL'); await p.exited; }
}
