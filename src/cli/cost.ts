// home-studio cost <house.yaml|house.glb> [--profile P] [--compare] [--json] [--frame]   (#309, roadmap N6)
// What the published house costs to draw on a dashboard device, against the budgets in src/export/device-profiles.json.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadHouse, problemText } from '../core/index.ts';
import { build, writeHouseGlb } from '../build.ts';
import { exportReader } from '../io/project.ts';
import { DEVICE_PROFILES, glbCost, glbParts, namedIn, verdict, type CostReport, type Verdict } from '../export/cost.ts';
import { optimizeScene, type OptimizeReport } from '../export/optimize.ts';
import type { BuildResult } from '../geom/scene.ts';

const HELP = `usage: home-studio cost <house.yaml|house.glb> [--profile phone|tablet|desktop] [--compare] [--json] [--frame]
Draw calls (meshes × materials), triangles, materials, textures by resolution and repeated geometry of the built house.glb,
in total, per floor and per category; a verdict per device profile with the five worst offenders and their fixes.
  --profile P  only that profile's verdict (default: all three)
  --compare    also build with --profile P (default tablet) and show before and after; checks that every node twin.json and
               building.json name is still there
  --frame      render the house in the dashboard viewer in headless Chrome (software GL) and report the median frame time;
               slow (~1 min), and only comparable between runs on the same machine
  --json       machine-readable
A built house.glb (with twin.json and building.json beside it) can be given instead of the house file.`;

const LIBRARY = resolve(dirname(fileURLToPath(import.meta.url)), '../../library');
const reader = (dir: string) => async (p: string) => new Uint8Array(await readFile(p.startsWith('library:') ? join(LIBRARY, p.slice(8)) : resolve(dir, p)));

export interface Built { result: BuildResult; glb: Uint8Array; named: Set<string> }

/** Builds a house file the way `home-studio build` does, optionally for a profile. */
export async function buildFor(file: string, profile?: string): Promise<Built & { optimized?: OptimizeReport }> {
  const loaded = loadHouse(await readFile(file, 'utf8'), { dir: dirname(file), lenient: true });
  if (loaded.problems.length) throw new Error(`${file}: ${problemText(loaded.problems)}`);
  let result = await build(loaded.house, { readFile: exportReader(file, reader(dirname(file))) });
  const named = namedIn(result.twin, result.building);
  let optimized: OptimizeReport | undefined;
  if (profile) {
    const p = DEVICE_PROFILES[profile];
    if (!p) throw new Error(`unknown profile "${profile}" (${Object.keys(DEVICE_PROFILES).join(', ')})`);
    const o = optimizeScene(result.nodes, p, named);
    result = { ...result, nodes: o.nodes };
    optimized = o.report;
  }
  return { result, glb: writeHouseGlb(result), named, optimized };
}

/** Names twin.json / building.json refer to that are node names in `before` but missing from `after`. */
export function lostIds(before: Uint8Array, after: Uint8Array, named: Set<string>): string[] {
  const names = (b: Uint8Array) => new Set<string>((glbParts(b).json.nodes ?? []).map((n: any) => String(n.name)));
  const a = names(before), b = names(after);
  return [...named].filter((n) => a.has(n) && !b.has(n)).sort();
}

const MB = 1024 * 1024;
const kfmt = (n: number) => n >= 10000 ? `${Math.round(n / 1000)}k` : String(n);

function printReport(r: CostReport, title: string) {
  const t = r.totals;
  console.log(`${title}: ${t.drawCalls} draw calls, ${kfmt(t.triangles)} triangles, ${t.nodes} meshes, ${t.materials} materials, ` +
    `${t.textures} textures (${(t.textureBytes / MB).toFixed(1)} MB), ${Math.round(r.bytes / 1024)} kB`);
  const row = (k: string, v: { drawCalls: number; triangles: number; nodes: number }) =>
    console.log(`  ${k.padEnd(12)} ${String(v.drawCalls).padStart(5)} calls ${kfmt(v.triangles).padStart(7)} tris ${String(v.nodes).padStart(5)} meshes`);
  console.log(' per floor');
  for (const [k, v] of Object.entries(r.byFloor)) row(k, v);
  console.log(' per category');
  for (const [k, v] of Object.entries(r.byCategory).sort((a, b) => b[1].drawCalls - a[1].drawCalls)) row(k, v);
  if (Object.keys(r.byResolution).length) {
    console.log(' textures by resolution');
    for (const [k, v] of Object.entries(r.byResolution)) console.log(`  ${k.padEnd(12)} ${v.count} × = ${(v.bytes / MB).toFixed(1)} MB`);
  }
  if (r.repeats.length) {
    const calls = r.repeats.reduce((s, g) => s + g.drawCalls, 0);
    console.log(` repeated geometry: ${r.repeats.length} groups, ${calls} draw calls (instancing would leave ${r.repeats.reduce((s, g) => s + g.drawCalls / g.count, 0)})`);
    for (const g of r.repeats.slice(0, 5)) console.log(`  ${g.name} ×${g.count}: ${g.drawCalls} calls, ${kfmt(g.triangles)} tris`);
  }
}

function printVerdict(v: Verdict) {
  const mark = { ok: 'ok  ', near: 'near', over: 'OVER' };
  console.log(`${v.profile} (${v.label}): ${mark[v.status].trim()}`);
  console.log('  ' + v.checks.map((c) => `${c.metric} ${c.value}/${c.budget} ${mark[c.status].trim()}`).join(' · '));
  for (const o of v.offenders) console.log(`  - ${o.name}${o.floor !== '*' ? ` [${o.floor}]` : ''} (${o.category}, ${o.drawCalls} calls, ${kfmt(o.triangles)} tris, ${o.share}% of budget): ${o.fix}`);
}

export async function runCost(argv: string[]): Promise<number> {
  const pos: string[] = [];
  let profile: string | undefined, compare = false, json = false, frame = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { console.log(HELP); return 0; }
    if (a === '--profile') profile = argv[++i];
    else if (a === '--compare') compare = true;
    else if (a === '--json') json = true;
    else if (a === '--frame') frame = true;
    else if (a.startsWith('--')) { console.error(`unknown option ${a}\n${HELP}`); return 1; }
    else pos.push(a);
  }
  if (!pos[0]) { console.error(HELP); return 1; }
  if (profile && !DEVICE_PROFILES[profile]) { console.error(`unknown profile "${profile}" (${Object.keys(DEVICE_PROFILES).join(', ')})`); return 1; }
  const file = resolve(pos[0]);
  let before: Built;
  if (file.endsWith('.glb')) {
    if (compare) { console.error('--compare needs the house file, not a built .glb'); return 1; }
    const side = (n: string) => existsSync(join(dirname(file), n)) ? readFile(join(dirname(file), n), 'utf8').then(JSON.parse) : Promise.resolve(null);
    const twin = await side('twin.json'), building = await side('building.json');
    before = { result: { nodes: [], twin, building, stats: { triangles: 0, objects: 0 } }, glb: new Uint8Array(await readFile(file)), named: namedIn(twin, building) };
  } else before = await buildFor(file);

  const report = glbCost(before.glb, { named: before.named });
  const profiles = profile ? [profile] : Object.keys(DEVICE_PROFILES);
  const verdicts = profiles.map((p) => verdict(report, p));
  let after: (Built & { optimized?: OptimizeReport; report: CostReport; verdict: Verdict; lost: string[] }) | undefined;
  if (compare) {
    const p = profile ?? 'tablet';
    const b = await buildFor(file, p);
    const r = glbCost(b.glb, { named: b.named });
    after = { ...b, report: r, verdict: verdict(r, p), lost: lostIds(before.glb, b.glb, before.named) };
  }
  let frames: { before: FrameStats; after?: FrameStats } | undefined;
  if (frame) {
    const { measureFrames } = await import('./cost-frame.ts');
    const m = await measureFrames([{ glb: before.glb, twin: before.result.twin }, ...(after ? [{ glb: after.glb, twin: after.result.twin }] : [])]);
    frames = { before: m[0], ...(m[1] ? { after: m[1] } : {}) };
  }

  const strip = (r: CostReport) => { const { nodes: _n, ...rest } = r; return rest; };
  if (json) {
    console.log(JSON.stringify({ file: pos[0], before: strip(report), verdicts,
      ...(after ? { profile: after.verdict.profile, after: strip(after.report), afterVerdict: after.verdict, optimized: after.optimized, lostIds: after.lost } : {}),
      ...(frames ? { frames } : {}) }, null, 1));
    return after?.lost.length ? 2 : 0;
  }
  printReport(report, 'as built');
  if (frames) console.log(` frame time (headless Chrome, software GL): median ${frames.before.median} ms, p90 ${frames.before.p90} ms over ${frames.before.frames} frames; the viewer drew ${frames.before.calls} calls, ${kfmt(frames.before.triangles ?? 0)} triangles per frame`);
  console.log('');
  for (const v of verdicts) printVerdict(v);
  if (after) {
    console.log('');
    printReport(after.report, `with --profile ${after.verdict.profile}`);
    const o = after.optimized!;
    console.log(` merged ${o.merged.parts} static parts into ${o.merged.into}; simplified ${o.simplified.nodes} trees and hedges ${kfmt(o.simplified.before)} → ${kfmt(o.simplified.after)} triangles`);
    if (frames?.after) console.log(` frame time: median ${frames.after.median} ms (was ${frames.before.median}), p90 ${frames.after.p90} ms; the viewer drew ${frames.after.calls} calls (was ${frames.before.calls}), ${kfmt(frames.after.triangles ?? 0)} triangles`);
    const d = (a: number, b: number) => `${a} → ${b} (${b <= a ? '-' : '+'}${Math.abs(Math.round((1 - b / Math.max(a, 1)) * 100))}%)`;
    console.log(` draw calls ${d(report.totals.drawCalls, after.report.totals.drawCalls)}, triangles ${d(report.totals.triangles, after.report.totals.triangles)}, meshes ${d(report.totals.nodes, after.report.totals.nodes)}`);
    console.log(after.lost.length ? ` LOST ids: ${after.lost.join(', ')}` : ` every node twin.json and building.json name is still there`);
    printVerdict(after.verdict);
    console.log(`Not done by --profile: GPU instancing of repeats (the viewer would need EXT_mesh_gpu_instancing support), texture downsizing
(house.glb carries no textures: model textures are dropped at import; the viewer draws its floor patterns itself).`);
  }
  return after?.lost.length ? 2 : 0;
}

export interface FrameStats { frames: number; median: number; p90: number; calls?: number; triangles?: number }
