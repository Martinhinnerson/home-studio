// home-studio confidence <house.yaml> [--floor F] [--top N] [--json]   how much of the house is checked (#317)
import { areaRaw, lenRaw } from '../core/display-units.ts';
import { readFile } from 'node:fs/promises';
import { HouseDocument } from '../core/document.ts';
import { confidenceReport, type Metric } from '../core/confidence.ts';

export const CONFIDENCE_HELP = `home-studio confidence <house.yaml> [--floor F] [--top N] [--json]
  Per floor and overall: the share of wall lengths, wall heights and opening widths/heights that are confirmed or
  measured (verified), imported/specified/live (sourced) or estimated, each with its denominator spelled out; then
  the most uncertain geometry: the longest walls whose length or height is not verified, and the rooms whose
  boundary runs along such walls (their area is only as good as those walls). Provenance of a value: measured,
  imported, specified, estimated, calculated, confirmed, live (docs/format.md, "provenance").`;

const line = (m: Metric) => {
  const kinds = Object.entries(m.byKind).map(([k, n]) => `${n} ${k}`).join(', ');
  return `  ${m.label.padEnd(15)} ${m.percent === null ? 'n/a' : `${m.percent}%`.padStart(4)}  ${m.denominator}${m.total ? ` (${kinds})` : ''}`;
};

export async function runConfidence(args: string[]): Promise<number> {
  if (args.includes('--help') || !args.length) { console.log(CONFIDENCE_HELP); return args.length ? 0 : 1; }
  let file: string | undefined, floor: string | undefined, json = false, top = 8;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--json') json = true;
    else if (a === '--floor' && args[i + 1]) floor = args[++i];
    else if (a === '--top' && Number(args[i + 1]) > 0) top = Math.floor(Number(args[++i]));
    else if (!a.startsWith('-') && !file) file = a;
    else { console.error(`confidence: unexpected ${a}\n${CONFIDENCE_HELP}`); return 2; }
  }
  try {
    const doc = HouseDocument.parse(await readFile(file!, 'utf8'));
    const rep = confidenceReport(doc.raw(), { floor });
    if (floor !== undefined && !rep.floors.length) { console.error(`confidence: there is no floor '${floor}'`); return 2; }
    if (json) { console.log(JSON.stringify(rep)); return 0; }
    const out = [rep.legend, '', floor === undefined ? 'overall' : `floor ${floor}`, ...rep.overall.map(line)];
    for (const f of rep.floors) {
      if (rep.floors.length > 1) out.push('', f.floor, ...f.metrics.map(line));
      if (f.walls.length) {
        out.push(`  least certain walls on ${f.floor} (longest first, ${f.walls.length} not fully verified):`);
        out.push(...f.walls.slice(0, top).map((w) => `    ${w.id}  ${lenRaw(w.length)} long, ${lenRaw(w.height)} high: length ${w.lengthKind}, height ${w.heightKind}`));
        if (f.walls.length > top) out.push(`    … +${f.walls.length - top} more (--top N or --json)`);
      }
      if (f.rooms.length) {
        out.push(`  rooms whose area rests on unverified walls on ${f.floor} (most boundary first):`);
        out.push(...f.rooms.slice(0, top).map((r) => `    ${r.id}${r.name ? ` (${r.name})` : ''}  ${areaRaw(r.area)} (${r.areaKind}): ${r.why}`));
        if (f.rooms.length > top) out.push(`    … +${f.rooms.length - top} more`);
      }
    }
    console.log(out.join('\n'));
    return 0;
  } catch (e) {
    console.error(`confidence: ${(e as Error).message}`);
    return 1;
  }
}
