// The pictures of a film, by the photo renderer (#936). Each scene is built and written once; then only the camera moves.
// A picture's name is made from everything that is in it (the written scene with its house, doors, lights and sun, the camera, the
// size and the light paths), so one that is there already is the right one, and anything that changed is drawn anew.
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { takePhoto } from '../photo/render.ts';
import { inTheWay, type Sun } from '../photo/shot.ts';
import type { Stage } from './lights.ts';
import { baseOf, shotsOf, type Moment, type Scene, type Shot, type Start } from './plan.ts';
import type { Pictures } from './pictures.ts';
import { drawAll } from './worker.ts';

/** Where shot.bin has the lens and the exposure (photo.blood, photo/render.ts). */
const LENS = 6, EXPOSURE = 7;
export interface Look { width: number; height: number; samples: number; brightness: number; sun: Sun }

/** Draws what is missing and gives the picture's name for each moment. `stages`: the scenes, built, with their lights and with the doors as they stand in the film. */
export async function drawFilm(stages: readonly Stage[], scenes: readonly Scene[], moments: readonly Moment[], light: readonly number[], look: Look, into: Pictures, signal?: AbortSignal): Promise<string[]> {
  const names: string[] = Array(moments.length).fill('');
  for (const [k, s] of scenes.entries()) {
    if (signal?.aborted) break;
    const { g, lights } = stages[k]!, base = baseOf(s), way = new Set(s.moments.flatMap((i) => [...inTheWay(g, moments[i]!.camera.position)]));
    const { width, height, samples } = look;
    into.scene(k + 1, scenes.length);
    await takePhoto({ ...g, trees: g.trees.filter((t) => !way.has(t)) }, { camera: base, sun: look.sun, width, height, samples, brightness: look.brightness, lights }, signal, undefined, undefined, undefined, async (program, run) => {
      const hash = createHash('sha256').update(basename(program));
      for (const f of ['scene.glb', 'shot.bin', 'dome.hdr']) hash.update(await readFile(join(run.cwd, f)));
      const scene = hash.digest('hex'), shots = shotsOf(s, moments, light, width, height), starts = new Map<string, { start: Start; todo: Map<string, Shot> }>();
      let missing = 0;
      for (const [i, x] of shots) {
        const key = JSON.stringify(x.start), name = names[i] = into.name([scene, width, height, samples, x]);
        if (await into.has(name)) continue;
        const at = starts.get(key) ?? starts.set(key, { start: x.start, todo: new Map() }).get(key)!;
        if (!at.todo.has(name)) { at.todo.set(name, x); missing++; }
      }
      into.expect(missing, new Set(s.moments.map((i) => names[i])).size - missing);
      const shot = new Float32Array(new Uint8Array(await readFile(join(run.cwd, 'shot.bin'))).buffer), usual = shot[EXPOSURE]!;
      for (const { start, todo } of starts.values()) {
        const list = [...todo];
        shot[EXPOSURE] = usual * start.light; shot[LENS] = start.fov;
        await writeFile(join(run.cwd, 'shot.bin'), new Uint8Array(shot.buffer));
        into.pause();
        await drawAll(program, run, list.map(([, x]) => x), { width, height, samples }, (i, png) => into.put(list[i]![0], png), signal);
      }
    });
  }
  return names;
}
