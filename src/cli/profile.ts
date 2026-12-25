// home-studio profile <house.yaml> --from x,y --to x,y [-o FILE.svg|.png] [--exaggeration N] [--step M] [--json]   (F2, #247)
import { showLength } from '../core/display-units.ts';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, extname, resolve } from 'node:path';
import { loadHouse, problemText } from '../core/index.ts';
import { terrainProfile } from '../geom/terrain-profile.ts';
import { profileSvg } from '../export/terrain-profile-svg.ts';
import { findFont, rasterise } from './render-plan.ts';

const mt = (m: number) => showLength(m, (x) => `${x} m`), zv = (m: number) => showLength(m, String);

const HELP = `usage: home-studio profile <house.yaml> --from x,y --to x,y [options]
Ground height by distance along a line: natural and finished ground, paths, ramps, retaining walls, buildings,
and the spot heights and contours near it (move one with terrain.set-height {handle, z}).
  -o FILE.svg|.png   chart (default: print the table)   --exaggeration N (2)   --step M (0.5)
  --tolerance M      handles within M of the line (1.5)  --json`;

export async function runProfile(argv: string[]): Promise<number> {
  if (argv.includes('--help') || argv.includes('-h')) { console.log(HELP); return 0; }
  const pos: string[] = [], opt: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') opt.json = 'on';
    else if (a === '-o') opt.out = argv[++i] ?? '';
    else if (a.startsWith('--')) opt[a.slice(2)] = argv[++i] ?? '';
    else pos.push(a);
  }
  const file = pos[0];
  if (!file) { console.error(HELP); return 2; }
  const xy = (s: string | undefined, what: string): [number, number] => {
    const v = (s ?? '').split(',').map(Number);
    if (v.length !== 2 || !v.every(Number.isFinite)) throw Error(`--${what}: x,y in metres`);
    return [v[0], v[1]];
  };
  const num = (k: string, d: number) => { const v = opt[k] === undefined ? d : Number(opt[k]); if (!(v > 0)) throw Error(`--${k}: a positive number`); return v; };
  try {
    const loaded = loadHouse(await readFile(file, 'utf8'), { dir: dirname(file), lenient: true });
    if (loaded.problems.length) throw Error(`${file}: ${problemText(loaded.problems)}`);
    const prof = terrainProfile(loaded.house, [xy(opt.from, 'from'), xy(opt.to, 'to')], { step: num('step', 0.5), tolerance: num('tolerance', 1.5) });
    if (opt.out) {
      const out = resolve(opt.out), ext = extname(out).toLowerCase(), svg = profileSvg(prof, { exaggeration: num('exaggeration', 2), title: `${loaded.house.name ?? 'House'} terrain profile` });
      if (ext === '.svg') await writeFile(out, svg);
      else if (ext === '.png') await writeFile(out, await rasterise(svg, 1400, findFont()));
      else throw Error(`-o: a .svg or .png file, not '${ext || out}'`);
      console.log(`profile ${mt(prof.length)}, ${prof.crossings.length} crossings, ${prof.handles.length} handles -> ${out}`);
    }
    if (opt.json) console.log(JSON.stringify(prof));
    else if (!opt.out) {
      console.log(`profile ${mt(prof.length)}  z ${zv(prof.zMin)}..${zv(prof.zMax)}`);
      for (const c of prof.crossings) console.log(`  ${c.kind} ${c.name} (${c.id}) ${zv(c.from)}..${mt(c.to)}  z ${zv(c.z0)}${c.z1 !== c.z0 ? '→' + zv(c.z1) : ''}${c.bottom !== undefined ? '  bottom ' + zv(c.bottom) : ''}`);
      for (const h of prof.handles) console.log(`  handle ${h.kind} ${h.id} at ${mt(h.distance)}  z ${zv(h.z)}${h.offset ? `  (${mt(h.offset)} off)` : ''}`);
      console.log('  s      natural  finished');
      for (const s of prof.samples.filter((_, i) => i % Math.max(1, Math.round(2 / prof.step)) === 0)) console.log(`  ${zv(s.s).padEnd(6)} ${zv(s.natural).padEnd(8)} ${zv(s.finished)}`);
    }
    return 0;
  } catch (e) { console.error((e as Error).message); return 2; }
}
