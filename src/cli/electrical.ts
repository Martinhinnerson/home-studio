// home-studio electrical <house.yaml> [--max-points N] [--json]   (B9, #232). Read-only.
// Each circuit with its points, lamps and switch links, and the warnings: a mains point on no circuit, a circuit with
// more than N points, an outdoor outlet without an RCD, references to points or lamps that are not in the house.
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { loadHouse, problemText } from '../core/index.ts';
import { allPoints, circuitReport, MAX_POINTS, type ElectricalReport } from '../core/electrical.ts';

const HELP = `usage: home-studio electrical <house.yaml> [--max-points ${MAX_POINTS}] [--json]
Per circuit: fuse, RCD, phase, its points by type, lamps and which switch works which lamps; then the points on no circuit
and the warnings (no_circuit, too_many_points, outdoor_no_rcd, unknown_point, unknown_lamp, two_circuits, not_a_switch).
Points are a wall's \`electrical:\` list, circuits the top-level \`circuits:\` (docs/format.md, Electrical).
Draw the plan with: home-studio drawing <house.yaml> --electrical --floor F --out plan.svg|.png|.pdf
Exit 0 (also with warnings), 2 bad input.`;

export function electricalText(r: ElectricalReport, points: number): string {
  const out: string[] = [`${points} point${points === 1 ? '' : 's'}, ${r.circuits.length} circuit${r.circuits.length === 1 ? '' : 's'}`];
  for (const c of r.circuits) {
    const counts = Object.entries(c.counts).map(([t, n]) => `${n} ${t}`).join(', ') || 'no points';
    out.push(`${c.id}  ${c.name}${c.fuse ? `  ${c.fuse} A` : ''}${c.rcd ? '  RCD' : ''}${c.phase ? `  ${c.phase}` : ''}: ${counts}; ${c.lamps.length} lamp${c.lamps.length === 1 ? '' : 's'}`);
    if (c.points.length) out.push(`    points: ${c.points.map((p) => p.id).join(', ')}`);
    if (c.lamps.length) out.push(`    lamps: ${c.lamps.map((l) => l.uid ?? `${l.ref}?`).join(', ')}`);
    for (const [sw, ls] of Object.entries(c.switches)) out.push(`    ${sw} -> ${ls.join(', ')}`);
  }
  if (r.unassigned.length) out.push(`on no circuit: ${r.unassigned.map((p) => `${p.id} (${p.type})`).join(', ')}`);
  if (r.lowVoltage.length) out.push(`low voltage: ${r.lowVoltage.map((p) => `${p.id} (${p.type})`).join(', ')}`);
  out.push(r.warnings.length ? `${r.warnings.length} warning${r.warnings.length === 1 ? '' : 's'}:` : 'no warnings');
  for (const w of r.warnings) out.push(`  ${w.code}: ${w.message}`);
  return out.join('\n');
}

export async function runElectrical(argv: string[]): Promise<number> {
  const pos: string[] = [], o: Record<string, string> = {};
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') json = true;
    else if (a === '--help' || a === '-h') { console.log(HELP); return 0; }
    else if (a.startsWith('--')) o[a.slice(2)] = argv[++i] ?? '';
    else pos.push(a);
  }
  if (!pos[0]) { console.error(HELP); return 2; }
  const max = o['max-points'] === undefined ? undefined : Number(o['max-points']);
  if (max !== undefined && !(Number.isInteger(max) && max > 0)) { console.error('--max-points: a whole number above 0'); return 2; }
  const file = resolve(pos[0]);
  let loaded;
  try { loaded = loadHouse(await readFile(file, 'utf8'), { dir: dirname(file), lenient: true }); }
  catch (e) { console.error(`${file}: ${(e as Error).message}`); return 2; }
  if (loaded.problems.length) { console.error(`${file}: ${problemText(loaded.problems)}`); return 2; }
  const r = circuitReport(loaded.house, { maxPoints: max });
  const { circuitOf: _c, ...rest } = r;
  console.log(json ? JSON.stringify(rest) : electricalText(r, allPoints(loaded.house).length));
  return 0;
}
