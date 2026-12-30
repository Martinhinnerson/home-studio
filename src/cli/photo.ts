// home-studio photo: a realistic still picture of a house (#823), by the Bloodshot renderer on this Mac. Optional: nothing
// else needs what `photo setup` fetches.
import { parseArgs } from 'node:util';
import { dirname, resolve } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { build } from '../build.ts';
import { loadHouse } from '../core/index.ts';
import type { House } from '../core/spec.ts';
import type { V3 } from '../geom/mesh.ts';
import { downloadSize, notReady, photoDir, PhotoError, ready, setup, unsupported } from '../photo/setup.ts';
import { gather, type Box } from '../photo/scene.ts';
import { findView, goodSun, LOWEST, realSun, type Camera, type Sun } from '../photo/shot.ts';
import { QUALITIES, type Quality } from '../photo/wish.ts';
import { stuckText } from '../geom/camera-place.ts';
import { LIGHTS, litScene, type Lights } from '../photo/lights.ts';
import { stuckInPhoto, withContext } from '../photo/stand.ts';
import { photoContext } from '../photo/context.ts';
import { exists, modelReader, needModels } from './model-files.ts';

const HELP = `usage: home-studio photo <house.yaml> --out picture.png [--view ID | --camera x,y,z --target x,y,z [--fov DEG]] [--building NAME] [--alt NAME]
                         [--date YYYY-MM-DD --time HH:MM] [--size WxH] [--quality draft|normal|high] [--fast] [--brightness N] [--lights auto|on|off] [--anyway]
       home-studio photo setup [--yes]     fetch and build what photos are made with, once (about 500 MB down)
A realistic still picture of the house and its garden, rendered on this Mac (Apple silicon; ${unsupported() ? 'not this computer' : 'this one will do'}).
  With no view, it stands where the house shows best. --view: a saved view of the house file (views:).
  --building: frame one detached building (its name or floor id).
  --alt: the house as in this alternative (alt list) instead of as it is.
  --camera, --target: where to stand and look, in house metres (use --camera=-3,2,1 when x is negative); --fov: up and down (default 38)
    A camera inside a building, a plant or the ground is refused before anything is rendered (exit code 2); in a room is fine. --anyway: render it all the same.
  --date, --time: the sun as it is then at the house's place, by local time (daytime only). Without them: a good sun for the view.
  --size (default 1920x1080, at most 3840x2160)   --quality: draft is about three times as fast as normal, high three times as slow
  --fast: small and coarse, to try a view   --brightness: 1 is normal, 1.3 brighter
  --lights: auto (default) lights the rooms when the camera is in one: the house's lamps on, and a plain soft light where they are few.
    From outside nothing is added; on: lamps and rooms are lit from outside too; off: daylight only
Trees, ground, water and sky are look-alikes: real trees of the same kind, height and width stand where the house's do.
Nothing about the house leaves this computer. Prints one JSON line.`;

export class Wrong extends Error {}
export const numbers = (s: string, n: number, what: string): number[] => {
  const v = s.split(',').map(Number);
  if (v.length !== n || !v.every(Number.isFinite) || s.split(',').some((x) => !x.trim())) throw new Wrong(`${what} is ${n === 3 ? 'x,y,z in metres' : 'a number'}`);
  return v;
};

export async function runPhoto(args: string[], signal?: AbortSignal): Promise<number> {
  try { return await run(args, signal); }
  catch (e) {
    if (e instanceof Wrong || e instanceof PhotoError || (e as { code?: string })?.code?.startsWith('ERR_PARSE_ARGS')) { console.error(`photo: ${(e as Error).message}`); return 2; }
    throw e;
  }
}

export async function alternative(file: string, name: string): Promise<string> {
  const { altText, loadAlt } = await import('./alt.ts');
  try { return altText(await loadAlt(file, name)); } catch (e) { if ((e as Error).name === 'AltError' || (e as { code?: string }).code) throw new Wrong((e as Error).message); throw e; }
}

/** The sun at a date and time by the house's own clock and place. */
export function sunThen(date: string, time: string, house: House): Sun {
  const clock = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(time), { latitude, longitude } = house.site;
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || Number.isNaN(Date.parse(date)) || !clock) throw new Wrong('--date is YYYY-MM-DD and --time is HH:MM');
  if (latitude == null || longitude == null) throw new Wrong('the house has no place on the map (site.geo), so the sun is not known: leave out --date and --time');
  const sun = realSun(date, Number(clock[1]) * 60 + Number(clock[2]), { latitude, longitude, north: house.site.geo?.north ?? 0, zone: Intl.DateTimeFormat().resolvedOptions().timeZone });
  if (sun.elevation < LOWEST) throw new Wrong(`the sun is ${sun.elevation < 0 ? 'down' : 'too low'} then: photos are of daytime`);
  return sun;
}

async function run(args: string[], signal?: AbortSignal): Promise<number> {
  const { values: v, positionals } = parseArgs({ args, allowPositionals: true, options: {
    out: { type: 'string' }, view: { type: 'string' }, camera: { type: 'string' }, target: { type: 'string' }, fov: { type: 'string' }, building: { type: 'string' }, alt: { type: 'string' },
    date: { type: 'string' }, time: { type: 'string' }, size: { type: 'string' }, quality: { type: 'string' }, fast: { type: 'boolean' }, brightness: { type: 'string' }, anyway: { type: 'boolean' }, lights: { type: 'string' }, yes: { type: 'boolean' }, help: { type: 'boolean' },
  } });
  if (v.help) { console.log(HELP); return 0; }
  if (positionals[0] === 'setup' && positionals.length === 1) {
    const no = unsupported(); if (no) throw new PhotoError(no);
    if (await ready()) { console.log('photos are set up'); return 0; }
    if (!v.yes) { console.log(`This fetches about ${await downloadSize()} MB (the Bloodshot renderer and its compiler, Intel's denoiser, and trees, ground and sky from Poly Haven)\nand keeps about 700 MB in ${photoDir()}. Delete that folder to undo it. To go on: home-studio photo setup --yes`); return 1; }
    await setup((s) => console.error(`photo setup: ${s}`), undefined, signal);
    console.log('photos are set up');
    return 0;
  }
  if (positionals.length !== 1 || !v.out) { console.log(HELP); return 1; }
  if (!/\.png$/i.test(v.out)) throw new Wrong('--out is a .png file');
  if (await exists(resolve(v.out))) throw new Wrong(`file already exists: ${v.out}`);
  if ([v.view, v.camera, v.building].filter((x) => x !== undefined).length > 1) throw new Wrong('use one of --view, --camera and --building');
  if (!!v.camera !== !!v.target) throw new Wrong('--camera and --target go together');
  if (!!v.date !== !!v.time) throw new Wrong('--date and --time go together');
  if (v.quality !== undefined && !Object.hasOwn(QUALITIES, v.quality)) throw new Wrong('--quality is draft, normal or high');
  if (v.quality !== undefined && v.fast) throw new Wrong('use one of --quality and --fast');
  if (v.lights !== undefined && !LIGHTS.includes(v.lights as Lights)) throw new Wrong(`--lights is ${LIGHTS.join(', ')}`);
  const samples = v.fast ? 16 : QUALITIES[(v.quality ?? 'normal') as Quality];
  const size = /^(\d{2,4})x(\d{2,4})$/.exec(v.size ?? (v.fast ? '960x540' : '1920x1080'));
  if (!size || Number(size[1]) < 64 || Number(size[2]) < 64 || Number(size[1]) * Number(size[2]) > 8_400_000) throw new Wrong('--size is WIDTHxHEIGHT in pixels, at most 3840x2160');
  const width = Number(size[1]) & ~1, height = Number(size[2]) & ~1, fov = v.fov === undefined ? undefined : numbers(v.fov, 1, '--fov')[0]!, brightness = v.brightness === undefined ? 1 : numbers(v.brightness, 1, '--brightness')[0]!;
  if (fov !== undefined && (fov < 5 || fov > 100)) throw new Wrong('--fov is 5 to 100 degrees');
  if (brightness < 0.1 || brightness > 10) throw new Wrong('--brightness is 0.1 to 10');
  const no = unsupported(); if (no) throw new PhotoError(no);
  if (!await ready()) throw new PhotoError(await notReady());

  const file = resolve(positionals[0]!), dir = dirname(file), { house } = loadHouse(v.alt === undefined ? await readFile(file, 'utf8') : await alternative(file, v.alt), { dir, lenient: true });
  await needModels(house.floors, dir);
  const { nodes } = await build(house, { readFile: modelReader(dir), lenient: true, modelOnly: true }), ctx = await photoContext(house, modelReader(dir));
  const g = withContext(house, gather(nodes), ctx), stuck = stuckInPhoto(house, nodes, g, ctx);
  if (!g.pieces.length) throw new Wrong('there is nothing in this house to photograph');
  let camera: Camera;
  if (v.camera) {
    const position = numbers(v.camera, 3, '--camera') as V3, target = numbers(v.target!, 3, '--target') as V3;
    if (Math.hypot(position[0] - target[0], position[1] - target[1]) < 0.01) throw new Wrong('--camera and --target must not be straight above each other');
    camera = { position, target, fov: fov ?? 38 };
  } else if (v.view) {
    const views = house.views ?? [], s = views.find((x) => x.id === v.view || x.name === v.view);
    if (!s) throw new Wrong(views.length ? `no saved view '${v.view}': ${views.map((x) => x.id).join(', ')}` : 'this house has no saved views');
    camera = { position: s.camera.position as V3, target: s.camera.target as V3, fov: fov ?? s.camera.fov ?? 38 };
  } else {
    let box: Box | undefined;
    if (v.building) {
      const all = [...g.floors].filter(([, f]) => Number.isFinite(f.min[0])), mine = all.filter(([id, f]) => id === v.building || f.building === v.building).map(([, f]) => f);
      if (!mine.length) throw new Wrong(`no building '${v.building}': ${[...new Set(all.map(([id, f]) => f.building ?? id))].join(', ')}`);
      box = { min: [0, 1, 2].map((c) => Math.min(...mine.map((f) => f.min[c]!))) as V3, max: [0, 1, 2].map((c) => Math.max(...mine.map((f) => f.max[c]!))) as V3 };
    }
    camera = { ...findView(g, width / height, box, (eye) => !!stuck(eye)), ...(fov ? { fov } : {}) };
  }
  const caught = v.anyway ? null : stuck(camera.position);
  if (caught) throw new Wrong(stuckText(camera.position, caught));
  const sun = v.date ? sunThen(v.date, v.time!, house) : goodSun(camera);
  const room = litScene(house, nodes, g, camera.position, { want: v.lights as Lights | undefined });
  const { takePhoto } = await import('../photo/render.ts');
  const p = await takePhoto(room.g, { camera, sun, width, height, samples, brightness, lights: room.lights }, signal);
  await writeFile(resolve(v.out), p.png, { flag: 'wx' });
  const r = (a: readonly number[]) => a.map((x) => Math.round(x * 100) / 100);
  console.log(JSON.stringify({ file: v.out, width, height, camera: { position: r(camera.position), target: r(camera.target), fov: camera.fov }, sun: { elevation: Math.round(sun.elevation) }, lights: room.lights.length, triangles: p.triangles, trees: g.trees.length - p.leftOut, treesLeftOut: p.leftOut, ms: p.ms }));
  return 0;
}
