// `home-studio constraints <house.yaml> [--json]` (A2, #213): the relationships the house keeps while geometry
// moves (`constraints:` in the house file, core/constraints.ts), whether each holds now, and any conflict or
// loop. Add and release them with the edit ops constraint.add / constraint.remove (edit --help).
import { lenRaw } from '../core/display-units.ts';
import { readFile } from 'node:fs/promises';
import { HouseDocument } from '../core/document.ts';
import { listConstraints } from '../core/constraints.ts';

export const constraintsHelp = `home-studio constraints <house.yaml> [--json]
  Also: two parallel walls a clear distance apart, a stair by a wall or over a stair, and a room's wanted
  area (reported only; edit op room.reach-area moves one wall to reach it).
  Lists the house's constraints: a window or door centred on its wall or a room's side, a gap two items
  keep, a terrace's top held at an offset from a floor's level. Each edit (home-studio edit, MCP edit)
  fixes up what they drive in the same batch. Add with {"op":"constraint.add",...}, release with
  {"op":"constraint.remove","id":"c1"} (edit --help). Conflicts and gap loops are listed as problems.
Exit codes: 0 ok (problems are listed, not an error), 1 read failure, 2 invalid input.`;

export async function runConstraints(args: string[]): Promise<number> {
  if (args.includes('--help')) { console.log(constraintsHelp); return 0; }
  const json = args.includes('--json');
  const rest = args.filter((a) => a !== '--json');
  if (rest.length !== 1 || rest[0].startsWith('-')) { console.error('expected a house file. See constraints --help'); return 2; }
  let text: string;
  try { text = await readFile(rest[0], 'utf8'); } catch (e) { console.error((e as Error).message); return 1; }
  let out;
  try { out = listConstraints(HouseDocument.parse(text)); } catch (e) { console.error((e as Error).message); return 2; }
  if (json) { console.log(JSON.stringify({ version: 1, ...out })); return 0; }
  if (!out.constraints.length) { console.log('no constraints'); return 0; }
  for (const c of out.constraints) console.log(`${c.id}  ${c.kind.padEnd(6)}  ${c.text}  ${c.holds ? 'holds' : c.off !== undefined ? (c.kind === 'area' ? `now ${c.off > 0 ? '+' : ''}${c.off} m² from it` : `off by ${lenRaw(c.off)}`) : 'cannot be read'}`);
  for (const p of out.problems) console.log(`! ${p.code}: ${p.message}`);
  return 0;
}
