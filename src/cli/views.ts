// home-studio views <house.yaml> list|export-path <id> [--fps 30] [--json]   (G3, #258, first slice)
// Read-only. Lists the house file's saved views and walkthrough paths; exports a path as sampled camera keyframes.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { loadHouse } from '../core/index.ts';
import { resolvePath } from '../core/views.ts';
import { samplePath } from '../viewer/view-tween.ts';

const HELP = `usage: home-studio views <house.yaml> list [--json]
       home-studio views <house.yaml> export-path <path id> [--fps 30] [--json]
list: the project's saved views (id, name, floor, cutaway, layers, building) and walkthrough paths (id, duration, views or keyframes).
export-path: the walkthrough sampled at --fps (default 30, up to 240) as JSON {path, fps, duration, frames, keyframes:[{frame, t, camera:{position,target,fov?},
  floor?, cutaway?, layers?, building?, view}]}, house coordinates (x east, y north, z up, metres), for a renderer. Always JSON; --json is accepted.
Never writes. Exit 0 ok, 2 bad input, 4 unknown path.`;

export async function runViews(argv: string[]): Promise<number> {
  const pos: string[] = [], o: Record<string, string> = {}; let json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') json = true;
    else if (a === '--help' || a === '-h') { console.log(HELP); return 0; }
    else if (a.startsWith('--')) o[a.slice(2)] = argv[++i] ?? '';
    else pos.push(a);
  }
  const [file, sub, id] = pos;
  if (!file || (sub !== 'list' && sub !== 'export-path')) { console.error(HELP); return 2; }
  let house;
  try { house = loadHouse(await readFile(resolve(file), 'utf8')).house; } catch (e) { console.error((e as Error).message); return 2; }
  const views = house.views ?? [], paths = house.paths ?? [];
  if (sub === 'list') {
    if (json) { console.log(JSON.stringify({ views, paths })); return 0; }
    if (!views.length && !paths.length) console.log('no saved views or paths');
    for (const v of views) console.log(`view ${v.id}${v.name ? ` "${v.name}"` : ''}  floor=${v.floor ?? '-'} cutaway=${v.cutaway ?? '-'} layers=${v.layers ? v.layers.join(',') || 'none' : '-'}${v.building ? ` building=${v.building}` : ''}`);
    for (const p of paths) console.log(`path ${p.id}${p.name !== p.id ? ` "${p.name}"` : ''}  ${p.duration}s  ${p.views ? `views: ${p.views.join(' > ')}` : `${p.keyframes!.length} keyframes`}`);
    return 0;
  }
  const path = paths.find((p) => p.id === id);
  if (!id || !path) { console.error(`no path '${id ?? ''}' (paths: ${paths.map((p) => p.id).join(', ') || 'none'})`); return 4; }
  const fps = o.fps === undefined ? 30 : Number(o.fps);
  if (!Number.isFinite(fps) || fps <= 0 || fps > 240) { console.error('--fps must be a number from 0 to 240'); return 2; }
  const keyframes = samplePath(resolvePath(path, views), fps).map((s) => ({ frame: s.frame, t: Math.round(s.t * 1e4) / 1e4, camera: round(s.camera), ...(s.floor !== undefined ? { floor: s.floor } : {}),
    ...(s.cutaway !== undefined ? { cutaway: s.cutaway } : {}), ...(s.layers ? { layers: s.layers } : {}), ...(s.building ? { building: s.building } : {}), view: s.view }));
  console.log(JSON.stringify({ path: path.id, fps, duration: path.duration, frames: keyframes.length, keyframes }));
  return 0;
}

const r4 = (n: number) => Math.round(n * 1e4) / 1e4;
function round(c: { position: number[]; target: number[]; fov?: number; ortho?: number }) {
  return { ...c, position: c.position.map(r4), target: c.target.map(r4), ...(c.fov !== undefined ? { fov: r4(c.fov) } : {}), ...(c.ortho !== undefined ? { ortho: r4(c.ortho) } : {}) };
}
