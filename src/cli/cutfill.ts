// home-studio cutfill <from.yaml> <to.yaml> [--boundary "x,y;x,y;..."] [--step M] [--json]   (#250, F5)
import { areaText, lenRaw, volText, imperial } from '../core/display-units.ts';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { loadHouse, problemText } from '../core/index.ts';
import type { P2, Site } from '../core/spec.ts';
import { boundaryRegion, cutFillAreas, siteBreaks, siteSurface, zonesOf, type CutFill, type CutFillOptions } from '../geom/cut-fill.ts';

const HELP = `usage: home-studio cutfill <from.yaml> <to.yaml> [options]
       home-studio cutfill <house.yaml> --from git:<rev> [options]
Earth moved to turn the first ground into the second's, inside a boundary. Read-only. Both use their solved terrain
(flat at grade when there is none); retaining walls are breaklines the estimate refines along.
  --boundary B   "x,y;x,y;..." | plot (default: the second house's plot) | lawn | feature:<id|name> (a site feature's outline,
                 a line at its width)
  --from git:REV the first ground is <house.yaml> as committed at git revision REV (git show); the second is the file now.
                 Stored inspect revisions keep summaries, not text, so only git revisions can be compared.
  --step M       grid cell size (default 0.25); cells refine adaptively near steps and the cut/fill line
  --depth N      deepest refinement (default 4; 0 = plain grid)
  --zones        also split the result by site feature type: terraces, paving, decks, pools and water, beds, paths, lawn, rest
  --swell F --shrink F   loose volume per bank volume, compacted per bank (default 1): reports bank, loose and compacted
                 volumes and the net haul (export/import) quantity
  --json`;

export function parseBoundary(s: string): P2[] {
  const pts = s.split(';').map((p) => p.split(',').map(Number));
  if (pts.length < 3 || pts.some((p) => p.length !== 2 || p.some((n) => !Number.isFinite(n)))) throw new Error('--boundary wants at least 3 points: "x,y;x,y;x,y"');
  return pts as P2[];
}

/** A volume without its unit word in metres (the column heads say it), with it in feet. */
const vn = (v: number) => (imperial() ? volText(v) : v.toFixed(2));
const fmt = (r: CutFill) => `cut ${volText(r.cut, 2)}  fill ${volText(r.fill, 2)}  net ${volText(r.net, 2)}  area ${areaText(r.area, 1)}  step ${lenRaw(r.resolution)}  ±${volText(r.errorEstimate, 3)}`;

function loadSite(text: string, dir: string, label: string): Site {
  const l = loadHouse(text, { dir, lenient: true });
  if (l.problems.length) throw new Error(`${label}: ${problemText(l.problems)}`);
  return l.house.site;
}

/** The house file's text at a git revision (`git show REV:./file`, run in the file's folder). */
function gitText(path: string, rev: string): string {
  try { return execFileSync('git', ['-C', dirname(path), 'show', `${rev}:./${basename(path)}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 }); }
  catch (e) { throw new Error(`cannot read ${basename(path)} at git revision '${rev}': ${String((e as { stderr?: string }).stderr || e).trim()}`); }
}

export interface Report extends CutFill { boundary: P2[] | P2[][]; zones?: (CutFill & { name: string; features: string[] })[] }

/** The whole computation from CLI-style arguments, without printing. */
export function cutFillReport(argv: string[]): Report {
  const pos: string[] = []; const opt: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json' || a === '--zones') opt[a.slice(2)] = '1';
    else if (['--boundary', '--step', '--from', '--swell', '--shrink', '--depth'].includes(a)) opt[a.slice(2)] = argv[++i] ?? '';
    else pos.push(a);
  }
  let from: Site, to: Site;
  if (opt.from !== undefined) {
    if (pos.length !== 1) throw new Error('--from REV takes one house file: cutfill <house.yaml> --from git:<rev>');
    if (!opt.from.startsWith('git:')) throw new Error(`--from ${opt.from}: only git revisions can be compared (use git:<rev>); inspect's stored revisions keep summaries, not the house text`);
    const path = resolve(pos[0]);
    from = loadSite(gitText(path, opt.from.slice(4)), dirname(path), `${pos[0]}@${opt.from}`);
    to = loadSite(readFileSync(path, 'utf8'), dirname(path), pos[0]);
  } else {
    if (pos.length !== 2) throw new Error('usage');
    [from, to] = pos.map((p) => { const path = resolve(p); return loadSite(readFileSync(path, 'utf8'), dirname(path), p); });
  }
  const num = (k: string, d: number) => opt[k] === undefined ? d : Number(opt[k]);
  const step = num('step', 0.25);
  const opts: CutFillOptions = { swell: num('swell', 1), shrink: num('shrink', 1), maxDepth: num('depth', 4), breaks: [...siteBreaks(from), ...siteBreaks(to)] };
  const b = opt.boundary ?? 'plot';
  const polys = b.includes(',') ? [parseBoundary(b)] : boundaryRegion(to, b);
  const fromS = siteSurface(from), toS = siteSurface(to);
  const r = cutFillAreas(fromS, toS, polys, step, opts);
  const rep: Report = { ...r, boundary: polys.length === 1 ? polys[0] : polys };
  if (opt.zones) rep.zones = zonesOf(to, polys).map((z) => ({ name: z.name, features: z.features, ...cutFillAreas(fromS, toS, z.polys, step, opts) }));
  return rep;
}

export function runCutFill(argv: string[]): number {
  if (argv.includes('--help') || argv.includes('-h')) { console.log(HELP); return 0; }
  try {
    const r = cutFillReport(argv);
    if (argv.includes('--json')) { console.log(JSON.stringify(r, null, 2)); return 0; }
    console.log(fmt(r));
    if (r.swell !== 1 || r.shrink !== 1) {
      const v = r.volumes;
      console.log(`bank cut ${vn(v.cutBank)}  loose cut ${vn(v.cutLoose)}  compacted fill ${vn(v.fillCompacted)}  fill from bank ${volText(v.fillBank, 2)}  ->  net haul ${volText(Math.abs(r.haul.loose), 2)} loose (${r.haul.direction}; ${volText(Math.abs(r.haul.bank), 2)} bank)`);
    } else if (r.haul.direction !== 'balanced') console.log(`net haul ${volText(Math.abs(r.haul.bank), 2)} (${r.haul.direction})`);
    for (const z of r.zones ?? []) console.log(`  ${z.name.padEnd(16)} area ${imperial() ? areaText(z.area, 1).padStart(10) : `${z.area.toFixed(1).padStart(7)} m²`}  cut ${vn(z.cut).padStart(8)}  fill ${vn(z.fill).padStart(8)}  net ${vn(z.net).padStart(8)}`);
    return 0;
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    if (m === 'usage') { console.error(HELP); return 1; }
    console.error(m); return 2;
  }
}
