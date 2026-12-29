// The photo renderer kept running with one scene, asked for picture after picture with only the camera moved (#936). It is
// Bloodshot's viewer worker (`--view-worker`), as in photo/live.ts: a line of JSON each way, and the pixels in a file.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { toLinear, toSrgb, writePng } from '../photo/image.ts';
import type { Look } from '../photo/live.ts';
import { PhotoError } from '../photo/setup.ts';
import type { Shot } from './plan.ts';

/** The middle of the worker's pixels (blue, green, red, opacity), with `gain` times the light, as a PNG. */
export function middle(raw: Uint8Array, w: number, h: number, width: number, height: number, gain = 1): Uint8Array {
  const rgb = new Uint8Array(width * height * 3), x0 = (w - width) >> 1, y0 = (h - height) >> 1, lit = Uint8Array.from({ length: 256 }, (_, v) => (gain === 1 ? v : Math.min(255, Math.round(toSrgb(Math.min(1, toLinear(v / 255) * gain)) * 255))));
  for (let y = 0, j = 0; y < height; y++) for (let x = 0, i = ((y + y0) * w + x0) * 4; x < width; x++, i += 4) { rgb[j++] = lit[raw[i + 2]!]!; rgb[j++] = lit[raw[i + 1]!]!; rgb[j++] = lit[raw[i]!]!; }
  return writePng(width, height, rgb, true);
}

/** Each picture is handed over as it is done. Throws when the renderer cannot; the process has ended when this returns. */
export async function drawAll(program: string, run: { cwd: string; env: Record<string, string> }, shots: readonly Shot[], size: Look, done: (i: number, png: Uint8Array) => Promise<void>, signal?: AbortSignal, patience = 20 * 60_000): Promise<void> {
  if (!shots.length || signal?.aborted) return;
  const out = join(run.cwd, 'film.bgra'), p = Bun.spawn([program, '--view-worker', `${shots[0]!.w}x${shots[0]!.h}`, out], { ...run, stdin: 'pipe', stdout: 'pipe', stderr: 'ignore' });
  const kill = () => p.kill('SIGKILL'), from = p.stdout.getReader(), text = new TextDecoder();
  signal?.addEventListener('abort', kill, { once: true });
  let rest = '';
  try {
    for (const [i, { ask, w, h, gain }] of shots.entries()) {
      p.stdin.write(JSON.stringify({ op: 'render', accum: 'off', w, h, spp: size.samples, ...ask }) + '\n');
      await p.stdin.flush();
      const late = setTimeout(kill, patience);
      try { while (!rest.includes('\n')) { const r = await from.read(); if (r.done) throw new PhotoError('the renderer ended before the picture was done'); rest += text.decode(r.value, { stream: true }); } } finally { clearTimeout(late); }
      const at = rest.indexOf('\n'), reply = JSON.parse(rest.slice(0, at));
      rest = rest.slice(at + 1);
      if (reply?.ok !== true) throw new PhotoError(`the renderer refused: ${String(reply?.error ?? 'no reason given').slice(0, 300)}`);
      const raw = new Uint8Array(await readFile(out));
      if (reply.w !== w || reply.h !== h || raw.length !== w * h * 4) throw new PhotoError('the renderer gave another picture than asked for');
      await done(i, middle(raw, w, h, size.width, size.height, gain));
    }
  } catch (e) { if (!signal?.aborted) throw e; } finally { signal?.removeEventListener('abort', kill); kill(); await p.exited; }
}
