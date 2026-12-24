// home-studio renovation <house.yaml> --alt NAME [--json]   (B8, #231)
// What an alternative demolishes and builds against the house as it stands: walls (length and gross area by material
// and thickness), openings removed and added, floor area per room, with totals. Logic: core/renovation.ts.
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { mergeAlt } from '../core/alternatives.ts';
import { renovation, renovationJson, renovationText, type Renovation } from '../core/renovation.ts';
import { altText, loadAlt } from './alt.ts';

const HELP = `usage: home-studio renovation <house.yaml> --alt NAME [--json]
The renovation an alternative makes: the house file as it stands is the existing state; the alternative taken onto it
(as 'alt adopt' would, nothing written) is the proposed one. Lists the walls demolished and new (length and gross area
at floor height, by material and thickness), openings removed and added, rooms whose floor area changes, and totals.
A changed wall counts as demolished and built new; a moved or resized opening as removed and added.
Drawings of the phases: home-studio drawing <house.yaml> --phase demolition|proposed --alt NAME --out FILE.`;

/** The existing house text (the file) and the proposed one (alternative `name` merged onto it). */
export async function phaseTexts(house: string, name: string): Promise<{ existing: string; proposed: string }> {
  const existing = await readFile(house, 'utf8'), a = await loadAlt(house, name);
  const m = mergeAlt(a.base.text, altText(a), existing);
  if (m.mode === 'conflict' || m.text == null) throw Error(`alternative '${name}' conflicts with the house as it stands (${m.conflicts.map((c) => c.key).join(', ')}); see alt apply-preview`);
  return { existing, proposed: m.text };
}

export async function renovationFor(house: string, name: string): Promise<Renovation> {
  const t = await phaseTexts(house, name);
  return renovation(t.existing, t.proposed, { dir: dirname(house) });
}

export async function runRenovation(argv: string[]): Promise<number> {
  const pos: string[] = [], opt: Record<string, string> = {};
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { console.log(HELP); return 0; }
    if (a === '--json') json = true;
    else if (a.startsWith('--')) opt[a.slice(2)] = argv[++i] ?? '';
    else pos.push(a);
  }
  if (!pos[0] || !opt.alt) { console.error(HELP); return 1; }
  let r: Renovation;
  try { r = await renovationFor(resolve(pos[0]), opt.alt); }
  catch (e) { console.error((e as Error).message); return 2; }
  console.log(json ? JSON.stringify(renovationJson(r), null, 2) : renovationText(r));
  return 0;
}
