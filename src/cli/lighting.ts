// home-studio lighting <house.yaml> [--floor F] [--room R] [--plane 0.8] [--json]   (G2, #257, first slice). Read-only.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { LightingError, lightingReport, lightingText, loadForLighting } from '../core/lighting.ts';

const HELP = `usage: home-studio lighting <house.yaml> [--floor F] [--room R] [--plane 0.8] [--step 0.2] [--json]
Per room: lux min/avg/max and uniformity (min/avg) on a horizontal plane (--plane metres above the floor, default 0.8 = the work plane; 0 = floor),
total lumens, W/m² when lamps give watts, and an advisory flag (ok|low|high|no-target) against typical targets
(kitchen 300-500, bathroom 200-300, office 300-500, living 100-150, dining 150-200, bedroom 100-150, hallway 100-150, utility 100-200 lx).
Counts lamps with lumens (spots: per spot; beam, profile), lm_m (strip), or watts (90 lm/W). Direct light plus reflected light as a room average (ceiling 0.7, walls 0.5, floor 0.2); walls block the direct part, windows pass it between sill and head, open passages and doors drawn open (open > 0) pass it, closed doors do not. Exit 0, 2 bad input, 4 not found.`;

export async function runLighting(argv: string[]): Promise<number> {
  const pos: string[] = [], o: Record<string, string> = {}; let json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') json = true;
    else if (a === '--help' || a === '-h') { console.log(HELP); return 0; }
    else if (a.startsWith('--')) o[a.slice(2)] = argv[++i] ?? '';
    else pos.push(a);
  }
  try {
    if (!pos[0]) { console.error(HELP); return 2; }
    const num = (k: string) => { if (o[k] === undefined) return undefined; const v = Number(o[k]); if (o[k] === '' || !Number.isFinite(v) || v < 0) throw new LightingError('invalid_input', `--${k} must be a number of metres`); return v; };
    const house = loadForLighting(await readFile(resolve(pos[0]), 'utf8'));
    const r = lightingReport(house, { floor: o.floor, room: o.room, plane: num('plane'), step: num('step') });
    if (o.room && !r.rooms.length) throw new LightingError('not_found', `no room '${o.room}'`);
    console.log(json ? JSON.stringify(r) : lightingText(r));
    return 0;
  } catch (e) {
    if (e instanceof LightingError) { console.error(`lighting: ${e.message}`); return e.code === 'not_found' ? 4 : 2; }
    console.error(e instanceof Error ? e.message : e);
    return 1;
  }
}
