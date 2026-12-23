// home-studio runoff <house.yaml> [--step M] [--json]   (#251, F6)
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { loadHouse, problemText } from '../core/index.ts';
import { siteSurface } from '../geom/cut-fill.ts';
import { exteriorDoors, runoff } from '../geom/runoff.ts';
import { compass } from '../core/sun-study.ts';

const HELP = `usage: home-studio runoff <house.yaml> [--step M] [--json]
Slope, approximate downhill flow, depressions and water draining towards exterior doors, from the solved ground over the
plot (grid --step, default 0.5 m). Read-only. Assumes no drains, an impermeable surface and uniform rainfall; the list is printed.`;

export function runRunoff(argv: string[]): number {
  const pos: string[] = []; let step = 0.5, json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') json = true;
    else if (a === '--help' || a === '-h') { console.log(HELP); return 0; }
    else if (a === '--step') step = Number(argv[++i]);
    else pos.push(a);
  }
  if (pos.length !== 1) { console.error(HELP); return 1; }
  if (!(step > 0)) { console.error('--step must be a positive number of metres'); return 1; }
  try {
    const path = resolve(pos[0]);
    const l = loadHouse(readFileSync(path, 'utf8'), { dir: dirname(path), lenient: true });
    if (l.problems.length) throw new Error(`${pos[0]}: ${problemText(l.problems)}`);
    const r = runoff(siteSurface(l.house.site), l.house.site.plot, { step, doors: exteriorDoors(l.house) });
    if (json) {
      const { height, slopePct, slopeDeg, aspect, flowDir, accumulation, ...rest } = r;
      let maxAcc = 0; for (const v of accumulation) maxAcc = Math.max(maxAcc, v);
      console.log(JSON.stringify({ ...rest, maxAccumulationArea: maxAcc * r.step * r.step }, null, 2));
      return 0;
    }
    console.log(`runoff on a ${r.step} m grid (${r.nx}×${r.ny}); max slope ${r.maxSlopePct.toFixed(1)}% (${r.maxSlopeDeg.toFixed(1)}°), mean ${r.meanSlopePct.toFixed(1)}%`);
    console.log(r.depressions.length ? `depressions (${r.depressions.length}):` : 'no depressions');
    for (const d of r.depressions.slice(0, 10)) console.log(`  at ${d.x.toFixed(1)}, ${d.y.toFixed(1)}  depth ${(d.depth * 100).toFixed(1)} cm  area ${d.area.toFixed(1)} m²`);
    console.log(r.doors.length ? `exterior doors (${r.doors.length}):` : 'no exterior doors');
    for (const d of r.doors) console.log(`  ${d.atRisk ? 'AT RISK' : 'ok     '} ${d.id} facing ${compass(d.facing)}  ${d.reason}`);
    console.log('assumptions:'); for (const a of r.assumptions) console.log(`  - ${a}`);
    return 0;
  } catch (e) { console.error(e instanceof Error ? e.message : String(e)); return 2; }
}
