// home-studio film: a saved walkthrough or the tour of the views as a film (#936): frames by the photo renderer (or a quick
// look by the ordinary 3D view), kept in a folder so that it can be stopped and continued, and joined with what the computer has.
import { createHash } from 'node:crypto';
import { link, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { build } from '../build.ts';
import { loadHouse } from '../core/index.ts';
import { doorsOnTheWay, openDoors } from '../film/doors.ts';
import { byHand, findFfmpeg, JoinError, withChrome, withFfmpeg } from '../film/join.ts';
import { FolderError, Pictures } from '../film/pictures.ts';
import { stagesOf } from '../film/lights.ts';
import { filmSeconds, framesOf, INDOORS, lightOf, pathMoments, roomNames, scenesOf, spell, tourMoments, viewNames, workOf, type Words } from '../film/plan.ts';
import { goesThrough, throughText } from '../film/through.ts';
import { lay, wordsSvg } from '../film/words.ts';
import { pathOf } from '../geom/furniture-library.ts';
import { LIGHTS, type Lights } from '../photo/lights.ts';
import { notReady, PhotoError, ready, unsupported } from '../photo/setup.ts';
import { goodSun } from '../photo/shot.ts';
import { QUALITIES, type Quality } from '../photo/wish.ts';
import { exists, modelReader, needModels } from './model-files.ts';
import { alternative, numbers, sunThen, Wrong } from './photo.ts';
import { findFont, rasterise } from './render-plan.ts';

const HELP = `usage: home-studio film <house.yaml> --out film.mp4 [--path ID | --tour] [--quick] [--dry-run] [--alt NAME]
                         [--seconds N] [--fps N] [--size WxH] [--quality draft|normal|high] [--date YYYY-MM-DD --time HH:MM] [--fov DEG]
                         [--title TEXT] [--text TEXT] [--card] [--captions rooms|views] [--frames DIR] [--join ffmpeg|browser|none] [--ffmpeg FILE]
A film of the house: along a saved walkthrough (paths:), or through the saved views (views:) as the editor's tour. Rendered as
\`home-studio photo\` does (Apple silicon, after \`photo setup\`); with --quick, by the ordinary 3D view in Chrome, to try it out.
  --dry-run: says how long the film is, how many pictures it takes and about how long that is. Do this first. Draws nothing.
  Where the camera goes through a stair, a wall or furniture, it warns with the time in the film; the film is made all the same.
  --path: a walkthrough's id or name (may be left out when the house has one and no --tour is asked for)
  A walkthrough through views goes at one even speed; --seconds makes it longer or shorter. The tour has the views' own times.
  Doors the camera goes through stand open. The house file is not changed.
  --size (default 1280x720)   --fps (default 30)   --quality (default draft: clean enough in motion; normal takes about three times as long)
  --date, --time: the sun as it is then. Without them: a good sun for where the film starts.   --brightness: 1 is normal
  --lights auto|on|off: auto (the default) lights the rooms the camera comes to and those seen from them, by their lamps and a soft
  light, the same through a whole scene; on: when the film stays outside too; off: daylight only
  --indoors N: how much more light is taken in inside the house (default 1, as outdoors; with --lights off ${INDOORS})
  --title, --text: a first card with a title and a line of text; --card: the same with the house's and the walkthrough's names
  --card-seconds (default 3)   --captions: the name of each room, or view, as the camera comes to it
  --frames: the folder the pictures wait in (default: film.frames beside film.mp4). Stop with Ctrl+C and give the same command to go
  on: finished pictures are used again if the house, the way and the settings are the same. It may be deleted when the film is done.
  --join: ffmpeg, or the browser (it plays the film through once), or none: numbered pictures. Without it, the first of these that is there.
Nothing about the house leaves this computer. Prints one JSON line.`;

/** The longest film: 20 minutes at 30 frames a second. */
const MOST = 36_000;

export async function runFilm(args: string[]): Promise<number> {
  const stop = new AbortController(), halt = () => { if (stop.signal.aborted) process.exit(130); console.error('film: stopping (once more to leave at once)'); stop.abort(); };
  for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, halt);
  try { return await run(args, stop.signal); }
  catch (e) {
    if (stop.signal.aborted) { console.error('film: stopped'); return 130; }
    if (e instanceof Wrong || e instanceof PhotoError || e instanceof FolderError || e instanceof JoinError || (e as { code?: string })?.code?.startsWith('ERR_PARSE_ARGS')) { console.error(`film: ${(e as Error).message}`); return 2; }
    throw e;
  } finally { for (const s of ['SIGINT', 'SIGTERM'] as const) process.off(s, halt); }
}

async function run(args: string[], signal: AbortSignal): Promise<number> {
  const text = { type: 'string' } as const, flag = { type: 'boolean' } as const;
  const { values: v, positionals } = parseArgs({ args, allowPositionals: true, options: {
    out: text, path: text, tour: flag, quick: flag, 'dry-run': flag, alt: text, seconds: text, fps: text, size: text, quality: text, date: text, time: text, fov: text, brightness: text, indoors: text, lights: text,
    title: text, text, card: flag, 'card-seconds': text, captions: text, frames: text, join: text, ffmpeg: text, help: flag,
  } });
  if (v.help) { console.log(HELP); return 0; }
  if (positionals.length !== 1 || (!v.out && !v['dry-run'])) { console.log(HELP); return 1; }
  const num = (key: 'seconds' | 'fps' | 'fov' | 'brightness' | 'indoors' | 'card-seconds', lo: number, hi: number, usual: number) => {
    const n = v[key] === undefined ? usual : numbers(v[key], 1, `--${key}`)[0]!;
    if (v[key] !== undefined && (n < lo || n > hi)) throw new Wrong(`--${key} is ${lo} to ${hi}`);
    return n;
  };
  if (v.out && !/\.mp4$/i.test(v.out)) throw new Wrong('--out is a .mp4 file');
  if (v.path !== undefined && v.tour) throw new Wrong('use one of --path and --tour');
  if (v.tour && v.seconds !== undefined) throw new Wrong('--seconds is for a walkthrough: the tour has the times of its views (travel and hold)');
  if (!!v.date !== !!v.time) throw new Wrong('--date and --time go together');
  if (v.quality !== undefined && !Object.hasOwn(QUALITIES, v.quality)) throw new Wrong('--quality is draft, normal or high');
  const photoOnly = (['quality', 'date', 'brightness', 'indoors', 'lights'] as const).find((k) => v[k] !== undefined);
  if (v.quick && photoOnly) throw new Wrong(`--quick takes no --${photoOnly}`);
  if (v.lights !== undefined && !LIGHTS.includes(v.lights as Lights)) throw new Wrong(`--lights is ${LIGHTS.join(', ')}`);
  if (v.captions !== undefined && v.captions !== 'rooms' && v.captions !== 'views') throw new Wrong('--captions is rooms or views');
  if (v.join !== undefined && !['ffmpeg', 'browser', 'none'].includes(v.join)) throw new Wrong('--join is ffmpeg, browser or none');
  if (v.ffmpeg !== undefined && v.join !== undefined && v.join !== 'ffmpeg') throw new Wrong(`--ffmpeg does not go with --join ${v.join}`);
  const size = /^(\d{2,4})x(\d{2,4})$/.exec(v.size ?? '1280x720'), width = Number(size?.[1]) & ~1, height = Number(size?.[2]) & ~1;
  if (!size || width < 64 || height < 64 || width * height > 8_400_000) throw new Wrong('--size is WIDTHxHEIGHT in pixels, at most 3840x2160');
  const fps = num('fps', 1, 60, 30), seconds = num('seconds', 0.1, 3600, 0), fov = num('fov', 5, 100, 0), brightness = num('brightness', 0.1, 10, 1), want: Lights = v.quick ? 'off' : (v.lights as Lights | undefined) ?? 'auto', indoors = num('indoors', 0.1, 20, want === 'off' ? INDOORS : 1), cardSeconds = num('card-seconds', 0.5, 20, 3);
  const samples = QUALITIES[(v.quality ?? 'draft') as Quality], out = v.out ? resolve(v.out) : null;
  if (out && await exists(out)) throw new Wrong(`file already exists: ${v.out}`);

  const file = resolve(positionals[0]!), dir = dirname(file), source = v.alt === undefined ? await readFile(file, 'utf8') : await alternative(file, v.alt), { house } = loadHouse(source, { dir, lenient: true });
  const views = house.views ?? [], paths = house.paths ?? [], known = paths.map((p) => p.id).join(', ');
  const path = v.tour ? null : v.path !== undefined ? paths.find((p) => p.id === v.path || p.name === v.path) : paths.length === 1 ? paths[0] : undefined;
  if (path === undefined) throw new Wrong(v.path !== undefined ? `no walkthrough '${v.path}'${known ? `: ${known}` : ': this house has none (paths:)'}` : paths.length ? `which walkthrough? --path ${known}, or --tour` : 'this house has no walkthrough (paths:): use --tour for its saved views');
  if (!path && !views.length) throw new Wrong('this house has no saved views to tour (views:)');
  let moments = path ? pathMoments(house, path, fps, seconds || path.duration) : tourMoments(house, fps);
  if (moments.length > MOST) throw new Wrong(`that is ${moments.length} frames: at most ${MOST}`);
  if (fov) moments = moments.map((m) => ({ ...m, camera: { ...m.camera, fov } }));
  const doors = doorsOnTheWay(house, moments), rooms = roomNames(house, moments), light = lightOf(house, moments, rooms, indoors), scenes = scenesOf(house, moments);
  const card = v.card || v.title !== undefined || v.text !== undefined ? { title: v.title ?? house.name, text: v.text ?? (v.card ? path?.name ?? '' : ''), seconds: cardSeconds } : undefined;
  const frames = framesOf(moments.length, fps, { card, ...(v.captions ? { names: v.captions === 'rooms' ? rooms : viewNames(views, path, moments) } : {}) });
  const font = findFont();
  if (!font && frames.some((f) => f.words)) throw new Wrong('no font for the words (set HOME_STUDIO_FONT)');

  const folder = v.frames !== undefined ? resolve(v.frames) : out ? out.replace(/\.mp4$/i, '') + '.frames' : null, log = (s: string) => console.error(`film: ${s}`);
  await needModels(house.floors, dir);
  const { nodes } = await build(house, { readFile: modelReader(dir), lenient: true, modelOnly: true }), stages = stagesOf(house, openDoors(nodes, doors), scenes, moments, want), lights = stages.map((s) => s.lights.length);
  const start = (frames.length - moments.length) / fps, through = goesThrough(house, stages, scenes, moments);
  for (const t of through) log(`warning: ${throughText(t, start)}`);
  const into = folder ? new Pictures(folder, log) : null, kind = `${v.quick ? 'quick' : `photo ${samples}`} ${width}x${height}${lights.some(Boolean) ? ` lights ${lights.join()}` : ''}`, work = workOf(scenes, moments, light, lights), guess = filmSeconds(work, width, height, samples, !!v.quick, await into?.paceOf(kind));
  const about = { way: path ? path.id : 'tour', frames: frames.length, seconds: Math.round((frames.length / fps) * 100) / 100, fps, width, height, pictures: work.pictures, scenes: v.quick ? 1 : work.scenes, doors: doors.map((d) => d.name), ...(v.quick ? {} : { lights }), through: through.map((t) => ({ seconds: Math.round((t.from + start) * 10) / 10, what: t.what })) };
  if (v['dry-run']) { console.log(JSON.stringify({ ...about, estimate: spell(guess), estimateSeconds: Math.round(guess) })); return 0; }
  if (!v.quick) {
    const no = unsupported(); if (no) throw new PhotoError(`${no} (or film --quick)`);
    if (!await ready()) throw new PhotoError(`${await notReady()} (or try film --quick)`);
  }
  const ffmpeg = v.join === undefined || v.join === 'ffmpeg' ? findFfmpeg(v.ffmpeg) : null;
  if (v.join === 'ffmpeg' && !ffmpeg) throw new JoinError('there is no ffmpeg here: say where it is with --ffmpeg, or use --join browser');
  log(`${about.frames} frames, ${about.seconds} s of film, ${work.pictures} different pictures: about ${spell(guess)}, less what is there already`);

  const started = performance.now(), sun = v.date ? sunThen(v.date, v.time!, house) : goodSun(moments[0]!.camera);
  await into!.open();
  let names: string[];
  if (v.quick) {
    const made = createHash('sha256').update(source), read = modelReader(dir);
    for (const m of new Set(house.floors.flatMap((f) => [...f.furniture, ...f.devices]).flatMap((i) => (i.model && !i.model.startsWith('house:') ? [pathOf(i.model).glb] : []))) ) made.update(m).update(await read(m));
    const { drawQuick } = await import('../film/quick.ts');
    names = await drawQuick(house, source, dir, made.digest('hex'), doors, moments, { width, height }, into!, signal);
  } else {
    const { drawFilm } = await import('../film/draw.ts');
    names = await drawFilm(stages, scenes, moments, light, { width, height, samples, brightness, sun }, into!, signal);
  }
  await into!.keepPace(kind);
  if (signal.aborted) { log(`stopped: ${into!.drawn} pictures drawn now are kept in ${folder}. The same command goes on from there`); return 130; }

  // the frames as they are in the film, words and all; a frame that stands still is put together once
  const drawn = new Map<string, Promise<Uint8Array>>();
  const said = (w: Words) => { const key = JSON.stringify([w.card, w.caption]); let p = drawn.get(key); if (!p) drawn.set(key, p = rasterise(wordsSvg({ ...w, alpha: 1 }, width, height, font!.family), width, font)); return p; };
  let last: { key: string; png: Uint8Array } | null = null;
  const frame = async (i: number): Promise<Uint8Array> => {
    const { moment, words } = frames[i]!, name = moment === null ? null : names[moment]!, key = JSON.stringify([name, words]);
    if (last?.key === key) return last.png;
    const picture = name && new Uint8Array(await readFile(into!.path(name))), png = words ? lay(picture || null, await said(words), words.alpha) : picture as Uint8Array;
    last = { key, png };
    return png;
  };
  const report = (o: object) => console.log(JSON.stringify({ ...o, ...about, drawn: into!.drawn, kept: into!.kept, pictureFolder: folder, ms: Math.round(performance.now() - started) }));
  const numbered = async (why?: string) => {
    for (const f of await readdir(folder!)) if (/^frame-\d{5}\.png$/.test(f)) await rm(join(folder!, f));
    for (const [i, f] of frames.entries()) { const to = join(folder!, `frame-${String(i + 1).padStart(5, '0')}.png`); if (!f.words && f.moment !== null) await link(into!.path(names[f.moment]!), to).catch(async () => writeFile(to, await frame(i))); else await writeFile(to, await frame(i)); }
    log(`${why ? `${why}. ` : ''}The frames are in ${folder}. To join them: ${byHand(folder!, fps, out!)}`);
    await into!.tidy(new Set(names));
    report({ file: null, joined: 'none' });
    return 0;
  };
  if (v.join === 'none') return numbered();
  let made = out!;
  if (ffmpeg) { log('joining with ffmpeg'); await withFfmpeg(ffmpeg, frames.length, fps, frame, out!, signal); }
  else {
    log(`joining with the browser: about ${spell(frames.length / fps + 5)}`);
    try { made = await withChrome(frames.length, fps, { width, height }, frame, out!, signal); }
    catch (e) { if (signal.aborted || v.join === 'browser') throw e; return numbered(`there is no ffmpeg, and the browser could not join the frames (${(e as Error).message.split('\n')[0]})`); }
  }
  if (signal.aborted) { log(`stopped while joining: the pictures are kept in ${folder}. The same command goes on from there`); return 130; }
  await into!.tidy(new Set(names));
  report({ file: made, joined: ffmpeg ? 'ffmpeg' : 'browser' });
  return 0;
}
