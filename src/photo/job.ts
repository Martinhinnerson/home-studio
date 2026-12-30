// One picture (or the setup) for the editor's Render (#823), as a program of its own: the server stays quick, and stopping
// it stops everything it started. `bun src/photo/job.ts <folder>` reads job.json, house.yaml and the house's own models from
// the folder and writes photo.png there. Each line it prints is JSON: { step } on the way, { done } or { error } at the end.
// While it renders, look.png is the picture so far (#867), and `look` counts them.
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withoutModels } from '../app/home-logic.ts';
import { build } from '../build.ts';
import { modelReader } from '../cli/model-files.ts';
import { loadHouse } from '../core/index.ts';
import { cleanPath } from '../io/project-deps.ts';
import type { V3 } from '../geom/mesh.ts';
import type { PhotoWish } from './wish.ts';
import { takePhoto } from './render.ts';
import { gather } from './scene.ts';
import { litScene } from './lights.ts';
import { stuckInPhoto, withContext } from './stand.ts';
import { photoContext } from './context.ts';
import { asShown } from './shown.ts';
import { PhotoError, setup } from './setup.ts';
import { findView, goodSun, LOWEST, realSun } from './shot.ts';

export type JobLine = { step: 'house' | 'scene' | 'render' | 'setup'; what?: string; look?: number } | { done: true } | { error: string; code: 'empty' | 'sun' | 'place' | 'failed' };
class Wrong extends Error { constructor(readonly code: 'empty' | 'sun' | 'place') { super(code); } }
const say = (l: JobLine) => console.log(JSON.stringify(l));

async function picture(dir: string, wish: PhotoWish, files: Record<string, string>, signal: AbortSignal): Promise<void> {
  say({ step: 'house' });
  const { house } = loadHouse(await readFile(join(dir, 'house.yaml'), 'utf8'), { dir, lenient: true }), library = modelReader(dir), gone = new Set<string>();
  // only the library is read from the disk: the house's own models came with the job, and one that did not is left out
  const own = async (p: string) => { const f = files[cleanPath(p)]; if (!f) throw new Error(`no file ${p}`); return new Uint8Array(await readFile(join(dir, f))); };
  JSON.stringify(house, (k, v) => { if (k === 'model' && typeof v === 'string' && /\.(glb|gltf)$/i.test(v) && !v.startsWith('library:') && !files[cleanPath(v)]) gone.add(cleanPath(v)); return v; });
  const inLibrary = (p: string) => { if (p.split(/[\\/]/).includes('..')) throw new Error(`no file ${p}`); return library(p); };
  const read = async (p: string) => (p.startsWith('library:') ? inLibrary(p) : own(p));
  const seen = asShown(house, wish.shown), nodes = (await build(gone.size ? withoutModels(seen.house, gone) : seen.house, { readFile: read, lenient: true, modelOnly: true })).nodes;
  const shown = seen.view(nodes), ctx = await photoContext(seen.house, read, wish.shown), g = withContext(seen.house, gather(shown), ctx);
  if (!g.pieces.length) throw new Wrong('empty');
  const camera = wish.camera ? { position: wish.camera.position as V3, target: wish.camera.target as V3, fov: wish.camera.fov } : findView(g, wish.width / wish.height, undefined, ((stuck) => (eye) => !!stuck(eye))(stuckInPhoto(house, shown, g, ctx)));
  let sun = goodSun(camera);
  if (wish.sun) {
    const { latitude, longitude } = house.site;
    if (latitude == null || longitude == null) throw new Wrong('place');
    sun = realSun(wish.sun.date, wish.sun.minutes, { latitude, longitude, north: house.site.geo?.north ?? 0, zone: Intl.DateTimeFormat().resolvedOptions().timeZone });
    if (sun.elevation < LOWEST) throw new Wrong('sun');
  }
  say({ step: 'scene' });
  const put = async (name: string, png: Uint8Array) => { const at = join(dir, name); await writeFile(at + '.part', png); await rename(at + '.part', at); };
  let looks = 0;
  const room = litScene(seen.house, shown, g, camera.position, { whole: !wish.shown || wish.shown.outside }), p = await takePhoto(room.g, { camera, lights: room.lights, sun, width: wish.width, height: wish.height, samples: wish.samples }, signal, undefined, () => say({ step: 'render' }),
    async (png) => { await put('look.png', png); say({ step: 'render', look: ++looks }); });
  await put('photo.png', p.png);
}

if (import.meta.main) {
  const stop = new AbortController();
  for (const s of ['SIGTERM', 'SIGINT'] as const) process.on(s, () => stop.abort());
  const dir = process.argv[2]!, parent = process.ppid;
  let alone = false;
  try {
    const job = JSON.parse(await readFile(join(dir, 'job.json'), 'utf8')) as { setup: true } | { wish: PhotoWish; files: Record<string, string> };
    if ('setup' in job) await setup((what) => say({ step: 'setup', what }), undefined, stop.signal);
    else {
      // the server is gone, however it ended: nobody waits for the picture
      setInterval(() => { if (process.ppid !== parent) { alone = true; stop.abort(); } }, 1000).unref();
      await picture(dir, job.wish, job.files, stop.signal);
    }
    say({ done: true });
  } catch (e) {
    say({ error: e instanceof PhotoError || e instanceof Wrong ? e.message : String((e as Error)?.message ?? e), code: e instanceof Wrong ? e.code : 'failed' });
    process.exitCode = 1;
  } finally { if (alone) await rm(dir, { recursive: true, force: true }); }
}
