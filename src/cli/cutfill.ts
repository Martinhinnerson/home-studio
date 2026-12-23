// home-studio cutfill <from.yaml> <to.yaml> [--boundary "x,y;x,y;..."] [--step M] [--json]   (#250, F5)
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { loadHouse, problemText } from '../core/index.ts';
import type { P2 } from '../core/spec.ts';
import { cutFill, siteSurface } from '../geom/cut-fill.ts';

const HELP = `usage: home-studio cutfill <from.yaml> <to.yaml> [--boundary "x,y;x,y;..."] [--step M] [--json]
Earth moved to turn the first house's solved ground into the second's, inside a boundary (default: the second
house's plot). Reports excavation (cut) and fill separately in m³, plus net, area, grid resolution (--step, default
0.25 m) and an error estimate. Read-only. Both houses use their solved terrain (flat at grade when there is none).`;

export function parseBoundary(s: string): P2[] {
  const pts = s.split(';').map((p) => p.split(',').map(Number));
  if (pts.length < 3 || pts.some((p) => p.length !== 2 || p.some((n) => !Number.isFinite(n)))) throw new Error('--boundary wants at least 3 points: "x,y;x,y;x,y"');
  return pts as P2[];
}

export function runCutFill(argv: string[]): number {
  const pos: string[] = []; const opt: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') opt.json = '1';
    else if (a === '--help' || a === '-h') { console.log(HELP); return 0; }
    else if (a === '--boundary' || a === '--step') opt[a.slice(2)] = argv[++i] ?? '';
    else pos.push(a);
  }
  if (pos.length !== 2) { console.error(HELP); return 1; }
  try {
    const sites = pos.map((p) => {
      const path = resolve(p);
      const l = loadHouse(readFileSync(path, 'utf8'), { dir: dirname(path), lenient: true });
      if (l.problems.length) throw new Error(`${p}: ${problemText(l.problems)}`);
      return l.house.site;
    });
    const [x0, y0, x1, y1] = sites[1].plot;
    const boundary = opt.boundary ? parseBoundary(opt.boundary) : [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as P2[];
    const r = cutFill(siteSurface(sites[0]), siteSurface(sites[1]), boundary, opt.step ? Number(opt.step) : 0.25);
    if (opt.json) console.log(JSON.stringify({ ...r, boundary }, null, 2));
    else console.log(`cut ${r.cut.toFixed(2)} m³  fill ${r.fill.toFixed(2)} m³  net ${r.net.toFixed(2)} m³  area ${r.area.toFixed(1)} m²  step ${r.resolution} m  ±${r.errorEstimate.toFixed(3)} m³`);
    return 0;
  } catch (e) { console.error(e instanceof Error ? e.message : String(e)); return 2; }
}
