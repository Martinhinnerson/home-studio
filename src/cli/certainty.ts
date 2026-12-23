// home-studio certainty <house.yaml> [--floor F] [--json]          how sure the house is of its measurements (#362)
// home-studio confirm|guess|unmark <house.yaml> <id> <q,q|all> [--dry-run]   mark quantities (an edit, like `edit`)
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { HouseDocument } from '../core/document.ts';
import { certaintyReport, LEGEND, type FloorReport } from '../core/certainty.ts';
import { QUANTITIES } from '../core/certainty-format.ts';
import { editHouse } from './edit.ts';
import { CliFailure } from './failure.ts';

const TABLE = Object.entries(QUANTITIES).map(([k, qs]) => `  ${k.padEnd(8)} ${qs.join(', ')}`).join('\n');

export const CERTAINTY_HELP = `home-studio certainty <house.yaml> [--floor F] [--json]
  Per floor (and the site): how many quantities are confirmed (a person measured them), guessed (rough
  estimates) and unmarked, and the key dimensions still guessed or unmarked (wall lengths, opening sizes,
  floor heights): what to measure next (measure start ranks them).
home-studio confirm <house.yaml> <id> <q,q|all> [--dry-run]
home-studio guess   <house.yaml> <id> <q,q|all> [--dry-run]
home-studio unmark  <house.yaml> <id> <q,q|all> [--dry-run] [--unlock]
  Writes the mark (the edit ops confirm, guess, unmark). <id> is a wall, opening, floor, item or garden
  feature. confirm is for what the owner measured or confirmed. Taking the mark off a confirmed quantity
  (guess, unmark) needs --unlock. Quantities:
${TABLE}`;

function report(reps: FloorReport[]): string {
  const out: string[] = [LEGEND];
  for (const r of reps) {
    const total = r.confirmed + r.guessed + r.unmarked;
    out.push(`${r.floor}: ${r.confirmed} confirmed, ${r.guessed} guessed, ${r.unmarked} unmarked (of ${total} quantities)`);
    if (r.guessedKey.length) out.push(`  guessed (measure first):`, ...r.guessedKey.map((x) => `    ${x.id} ${x.quantity} ${x.value}~`));
    if (r.unmarkedKey.length) {
      out.push(`  unmarked:`, ...r.unmarkedKey.slice(0, 40).map((x) => `    ${x.id} ${x.quantity} ${x.value}`));
      if (r.unmarkedKey.length > 40) out.push(`    … +${r.unmarkedKey.length - 40} more (--json for all)`);
    }
  }
  return out.join('\n');
}

export async function runCertainty(args: string[]): Promise<number> {
  if (args.includes('--help') || !args.length) { console.log(CERTAINTY_HELP); return args.length ? 0 : 1; }
  let file: string | undefined, floor: string | undefined, json = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--json') json = true;
    else if (a === '--floor' && args[i + 1]) floor = args[++i];
    else if (!a.startsWith('-') && !file) file = a;
    else { console.error(`certainty: unexpected ${a}\n${CERTAINTY_HELP}`); return 2; }
  }
  try {
    const doc = HouseDocument.parse(await readFile(file!, 'utf8'));
    const reps = certaintyReport(doc.raw(), floor);
    if (floor !== undefined && !reps.length) { console.error(`certainty: there is no floor '${floor}'`); return 2; }
    console.log(json ? JSON.stringify({ version: 1, floors: reps }) : report(reps));
    return 0;
  } catch (e) {
    console.error(`certainty: ${(e as Error).message}`);
    return 1;
  }
}

export async function runMark(op: 'confirm' | 'guess' | 'unmark', args: string[]): Promise<number> {
  if (args.includes('--help')) { console.log(CERTAINTY_HELP); return 0; }
  const pos = args.filter((a) => !a.startsWith('--'));
  const dry = args.includes('--dry-run'), unlock = args.includes('--unlock');
  const bad = args.find((a) => a.startsWith('--') && !['--dry-run', '--unlock', '--json'].includes(a));
  if (pos.length !== 3 || bad) { console.error(`${op}: expected <house.yaml> <id> <q,q|all>${bad ? ` (unknown ${bad})` : ''}\n${CERTAINTY_HELP}`); return 2; }
  const [file, id, qs] = pos;
  const quantities = qs === 'all' ? 'all' : qs.split(',').map((q) => q.trim()).filter(Boolean);
  try {
    const bytes = await readFile(file);
    const revision = createHash('sha256').update(bytes).digest('base64url');
    const r = await editHouse({ file, expected: revision, write: !dry, batch: async () => [{ op, id, quantities }],
      ...(unlock ? { unlock: [`${id}:${qs === 'all' ? 'all' : quantities[0]}`, ...(Array.isArray(quantities) ? quantities.slice(1).map((q) => `${id}:${q}`) : [])] } : {}) });
    console.log(JSON.stringify(r));
    return 0;
  } catch (e) {
    if (e instanceof CliFailure) { console.log(JSON.stringify(e.body)); return e.status; }
    console.error(`${op}: ${(e as Error).message}`);
    return 1;
  }
}
