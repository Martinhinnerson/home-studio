// One photo, start to end (#823): the scene written to a folder of its own, the renderer run on it, the PNG handed back.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toGltf } from '../export/glb.ts';
import type { V3 } from '../geom/mesh.ts';
import { GROUNDS, type GroundName, type TreeName } from './assets.ts';
import type { Light } from './lights.ts';
import { renderLive } from './live.ts';
import { writeScene, type Gathered, type PhotoAssets } from './scene.ts';
import { assetDir, denoiserPath, notReady, photoDir, PhotoError, ready, rendererPath, treesReady, unsupported } from './setup.ts';
import { inTheWay, sunlight, turnSky, type Camera, type Sun } from './shot.ts';
import { readHdr, writeHdr } from './sky.ts';
import { unpackTree } from './tree-file.ts';

/** How bright the sky was photographed, as a camera's exposure. */
const EXPOSURE = 2.38;
/** The sky was photographed through thin cloud; a clear sun is this much stronger. */
const SUNNY = 1.6;
export interface Shot { camera: Camera; sun: Sun; width: number; height: number; /** light paths per pixel */ samples: number; brightness?: number; /** lit lamps and the plain light in the rooms (lights.ts) */ lights?: readonly Light[] }
export interface Photo { png: Uint8Array; triangles: number; leftOut: number; ms: { scene: number; render: number } }

async function assets(dir: string, kinds: Set<TreeName>): Promise<PhotoAssets & { sky: { sunTurn: number; beam: number[]; sunHeight: number } }> {
  const at = assetDir(dir), bytes = async (n: string) => new Uint8Array(await readFile(join(at, n)));
  const { means = {}, ...sky } = JSON.parse(await readFile(join(at, 'sky.json'), 'utf8')), names = Object.keys(GROUNDS) as GroundName[];
  const grounds = Object.fromEntries(await Promise.all(names.map(async (n) => [n, { color: await bytes(`${n}.jpg`), normal: await bytes(`${n}-normal.jpg`), mean: means[n] ?? JSON.parse(await readFile(join(at, `${n}.json`), 'utf8')).mean }]))) as PhotoAssets['grounds'];
  const trees = Object.fromEntries(await Promise.all(treesReady(dir).filter((k) => kinds.has(k)).map(async (k) => [k, unpackTree(await bytes(`${k}.tree`))])));
  return { grounds, trees, sky };
}

/** `look`: is given the picture on the way (live.ts), when the renderer can; without it, or when that fails, it is rendered in one go. */
export async function takePhoto(g: Gathered, shot: Shot, signal?: AbortSignal, dir = photoDir(), rendering?: () => void, look?: (png: Uint8Array) => Promise<void> | void,
  /** draws from the scene itself, many times over (film/draw.ts): then there is no picture to hand back */ film?: (program: string, run: { cwd: string; env: Record<string, string> }) => Promise<void>): Promise<Photo> {
  const why = unsupported(); if (why) throw new PhotoError(why);
  if (!await ready(dir)) throw new PhotoError(await notReady(dir));
  const t0 = performance.now(), { camera, sun } = shot, a = await assets(dir, new Set<TreeName>([...g.trees.map((t) => t.kind), 'spruce', 'leafy'])), without = inTheWay(g, camera.position), { glb, triangles } = writeScene(g, a, { without, eye: { ...camera, aspect: shot.width / shot.height } });
  const work = await mkdtemp(join(tmpdir(), 'home-studio-photo-'));
  try {
    const up = (v: V3) => toGltf(v), s = up(sun.towards), dome = turnSky(readHdr(new Uint8Array(await readFile(join(assetDir(dir), 'dome.hdr')))), Math.atan2(s[0], s[2]) - a.sky.sunTurn);
    const light = sunlight(a.sky.beam, a.sky.sunHeight, sun.elevation).map((v) => v * SUNNY), dim = Math.max(0.35, Math.min(1, sun.elevation / 30));
    const numbers = [...up(camera.position), ...up(camera.target), camera.fov, 0.85 * EXPOSURE * (shot.brightness ?? 1) / Math.sqrt(dim), ...s, ...light, dim,
      // the picture is lighter when the sun is low, so the rooms' own light is as much weaker
      ...(shot.lights ?? []).flatMap((l) => [...up(l.at), ...l.power.map((v) => v * Math.sqrt(dim)), ...up(l.aim), l.inner, l.outer, l.soft, l.shine])];
    await Promise.all([writeFile(join(work, 'scene.glb'), glb), writeFile(join(work, 'dome.hdr'), writeHdr(dome)), writeFile(join(work, 'shot.bin'), new Uint8Array(Float32Array.from(numbers).buffer))]);
    const t1 = performance.now(), out = join(work, 'photo.png');
    rendering?.();
    const program = await rendererPath(dir), env = { PATH: '/usr/bin:/bin', HOME: process.env.HOME ?? work, TMPDIR: work, HOME_STUDIO_PHOTO_SCENE: work, BLOODSHOT_DENOISE: 'oidn', BLOODSHOT_OIDN_LIB: denoiserPath(dir), BLOODSHOT_BOUNCES: '4' };
    const done = (png: Uint8Array): Photo => ({ png, triangles, leftOut: without.size, ms: { scene: Math.round(t1 - t0), render: Math.round(performance.now() - t1) } });
    if (film) { await film(program, { cwd: work, env }); return done(new Uint8Array()); }
    const live = look && await renderLive(program, { cwd: work, env }, shot, look, signal);
    if (signal?.aborted) throw new PhotoError('the photo was stopped');
    if (live) return done(live);
    const p = Bun.spawn([program, '--size', `${shot.width}x${shot.height}`, '--scale', '1', '--still', out], {
      cwd: work, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', signal, env: { ...env, BLOODSHOT_SPP: String(shot.samples) },
    });
    const [said, wrong, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    if (signal?.aborted) throw new PhotoError('the photo was stopped');
    if (code !== 0) throw new PhotoError(`the renderer failed: ${(wrong || said).trim().replaceAll(work, '').slice(-600)}`);
    return done(new Uint8Array(await readFile(out)));
  } finally { await rm(work, { recursive: true, force: true }); }
}
