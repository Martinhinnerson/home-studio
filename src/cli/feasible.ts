// home-studio feasible <house.yaml> island|widen-door ...   (H7, #266, first slice)
// Read-only. Answers fit questions with evidence and PROPOSED edit ops (never applied). Logic: core/feasibility.ts.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { checkIsland, checkWidenDoor, FeasibilityError, FEASIBILITY_EXIT, INFEASIBLE_EXIT, islandText, widenText } from '../core/feasibility.ts';

const HELP = `usage: home-studio feasible <house.yaml> island --room <key|floor/key|name> --size 2.0x0.9 [--clearance 1.1] [--end-clearance M] [--floor ID] [--grid M] [--limit N] [--json]
       home-studio feasible <house.yaml> widen-door <opening id> --width 1.0 [--jamb 0.1] [--json]
island: searches positions and both orientations on a grid in the room's free floor (less walls, furniture, door swings) and keeps those with
  --clearance m along the long sides and --end-clearance m past the ends. Feasible: placements ranked by margin, nearest obstacles with gaps,
  a proposed item.add. Infeasible: free width/depth against the need, the limiting element, the best clearance still possible.
widen-door: checks the wall's room (ends, corners, T-junctions, other openings) for the wider opening, proposes the least shift and reports
  wall removed, infill and lintel quantities. Infeasible: names the limiting element and the widest that fits.
Never writes. Proposed ops are plain edit ops (stage them with 'do'/'edit'). Exit 0 feasible, 6 infeasible, 2 bad input, 4 not found, 5 ambiguous.`;

export async function runFeasible(argv: string[]): Promise<number> {
  const pos: string[] = [], o: Record<string, string> = {}; let json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') json = true;
    else if (a === '--help' || a === '-h') { console.log(HELP); return 0; }
    else if (a.startsWith('--')) { o[a.slice(2)] = argv[++i] ?? ''; }
    else pos.push(a);
  }
  const num = (k: string): number | undefined => { if (o[k] === undefined) return undefined; const v = Number(o[k]); if (o[k] === '' || !Number.isFinite(v)) throw new FeasibilityError('invalid_input', `--${k} must be a number`); return v; };
  try {
    const [file, sub, target] = pos;
    if (!file || (sub !== 'island' && sub !== 'widen-door')) { console.error(HELP); return 2; }
    const source = await readFile(resolve(file), 'utf8');
    if (sub === 'island') {
      const m = /^(\d*\.?\d+)\s*[x,]\s*(\d*\.?\d+)$/i.exec(o.size ?? '');
      if (!o.room || !m) throw new FeasibilityError('invalid_input', 'island needs --room <id|name> and --size WxD (e.g. 2.0x0.9)');
      const r = checkIsland(source, { room: o.room, floor: o.floor, size: [+m[1], +m[2]], clearance: num('clearance'), endClearance: num('end-clearance'), grid: num('grid'), limit: num('limit') });
      console.log(json ? JSON.stringify(r) : islandText(r));
      return r.feasible ? 0 : INFEASIBLE_EXIT;
    }
    const width = num('width');
    if (!target || width === undefined) throw new FeasibilityError('invalid_input', 'widen-door needs an opening id and --width M');
    const r = checkWidenDoor(source, { opening: target, width, jamb: num('jamb') });
    console.log(json ? JSON.stringify(r) : widenText(r));
    return r.feasible ? 0 : INFEASIBLE_EXIT;
  } catch (e) {
    if (e instanceof FeasibilityError) {
      if (json) console.log(JSON.stringify({ error: e.code, message: e.message, candidates: e.candidates }));
      else console.error(`feasible: ${e.message}`);
      return FEASIBILITY_EXIT[e.code];
    }
    console.error(e instanceof Error ? e.message : e);
    return 1;
  }
}
