// `home-studio dimensions <house.yaml> [--json]` (B3, #227): each floor's saved associative dimensions
// (`dimensions.linked`, core/linked-dims.ts), measured on the model as it is now, and the broken ones (a
// wall, opening or room they name is gone) with why. Add, change and remove them with the edit ops
// dimension.add / dimension.set / dimension.remove (edit --help).
import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { loadHouse } from '../core/index.ts';
import { refText } from '../core/linked-dims.ts';

export const dimensionsHelp = `home-studio dimensions <house.yaml> [--json]
  Lists the saved dimensions on each floor: what they measure (walls, openings and rooms by id) and the
  figure now. A dimension whose wall, opening or room is gone is listed as BROKEN, kept in the file and
  drawn dashed in red with "?" until it is fixed (dimension.set) or removed (dimension.remove).
Exit codes: 0 ok (broken ones are listed, not an error), 1 read failure, 2 invalid input.`;

export async function runDimensions(args: string[]): Promise<number> {
  if (args.includes('--help')) { console.log(dimensionsHelp); return 0; }
  const json = args.includes('--json');
  const rest = args.filter((a) => a !== '--json');
  if (rest.length !== 1 || rest[0].startsWith('-')) { console.error('expected a house file. See dimensions --help'); return 2; }
  let text: string;
  try { text = await readFile(rest[0], 'utf8'); } catch (e) { console.error((e as Error).message); return 1; }
  let house;
  try { house = loadHouse(text, { dir: dirname(rest[0]), lenient: true }).house; } catch (e) { console.error((e as Error).message); return 2; }
  const rows = house.floors.flatMap((f) => (f.dimensions?.linked ?? []).map((d) => ({
    floor: f.id, id: d.id, a: d.a, b: d.b, offset: d.offset, ...(d.text !== undefined ? { text: d.text } : {}),
    value: d.value, ...(d.broken ? { broken: d.broken } : {}),
  })));
  if (json) { console.log(JSON.stringify({ version: 1, dimensions: rows })); return 0; }
  if (!rows.length) { console.log('no saved dimensions'); return 0; }
  for (const r of rows) {
    const fig = r.value === null ? `BROKEN (${r.broken})` : `${Math.round(r.value * 1000)} mm`;
    console.log(`${r.floor}  ${r.id}  ${refText(r.a)} -> ${refText(r.b)}  ${fig}${r.text ? `  "${r.text}"` : ''}`);
  }
  return 0;
}
