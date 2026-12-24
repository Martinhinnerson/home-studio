// Installation history on the command line (#319): replace a device in a fixture's place, confirm it, list the history.
//   home-studio replace <house.yaml> <element> --entity light.new [--date 2026-03-02] [--note "..."] [--device D] [--dry-run] [--json]
//   home-studio confirm <house.yaml> <element> [--dry-run] [--json]     (with no quantities: confirm the replacement)
//   home-studio history <house.yaml> <element> [--json]
// <element> is a uid (ground:lamp:hall) or a place in the file (ground.lamps[0], ground.walls[2].openings[0]).
import { readFile } from 'node:fs/promises';
import { HouseDocument, normalize } from '../core/index.ts';
import { InstallError } from '../core/installs.ts';
import { confirmInstall, historyText, installHistory, replaceInstall } from '../core/ops/install.ts';
import { commitHouse } from './commit.ts';

export const INSTALL_HELP = `usage:
  home-studio replace <house.yaml> <element> --entity light.new [--date YYYY-MM-DD] [--note TEXT] [--device D] [--dry-run] [--json]
      a new device in the element's place: the current install is closed (to: date, default today) and the new entity
      is added unconfirmed. Until it is confirmed nothing is bound there: the twin, live states and live controls skip it.
  home-studio confirm <house.yaml> <element> [--dry-run] [--json]
      confirm the waiting replacement: it becomes the binding.
  home-studio history <house.yaml> <element> [--json]
      the installs with their dates, the current binding and any waiting replacement.
<element>: a uid (ground:lamp:hall, inspect shows them) or a place in the file (ground.lamps[0], ground.walls[2].openings[0], ground.motion[1]).`;

function parse(argv: string[]) {
  const pos: string[] = [], opt: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run' || a === '--json' || a === '--help') opt[a.slice(2)] = '';
    else if (a.startsWith('--')) opt[a.slice(2)] = argv[++i] ?? '';
    else pos.push(a);
  }
  return { pos, opt };
}

export async function runInstall(cmd: 'replace' | 'confirm' | 'history', argv: string[]): Promise<number> {
  const { pos, opt } = parse(argv);
  if ('help' in opt) { console.log(INSTALL_HELP); return 0; }
  const known = cmd === 'replace' ? ['entity', 'date', 'note', 'device', 'dry-run', 'json'] : cmd === 'confirm' ? ['dry-run', 'json'] : ['json'];
  const bad = Object.keys(opt).find((k) => !known.includes(k));
  if (pos.length !== 2 || bad || (cmd === 'replace' && !opt.entity)) {
    console.error(`${cmd}: expected <house.yaml> <element>${cmd === 'replace' ? ' --entity <id>' : ''}${bad ? ` (unknown --${bad})` : ''}\n${INSTALL_HELP}`);
    return 2;
  }
  const [file, ref] = pos;
  try {
    const bytes = await readFile(file);
    const doc = HouseDocument.parse(bytes.toString('utf8'));
    if (cmd === 'history') {
      const r = installHistory(doc, ref);
      console.log('json' in opt ? JSON.stringify(r, null, 1) : historyText(r));
      return 0;
    }
    const change = cmd === 'replace'
      ? replaceInstall(doc, ref, { entity: opt.entity, ...(opt.date ? { date: opt.date } : {}), ...(opt.note ? { note: opt.note } : {}), ...(opt.device ? { device: opt.device } : {}) })
      : confirmInstall(doc, ref);
    normalize(doc.raw());   // the house still loads
    const dry = 'dry-run' in opt;
    if (!dry) await commitHouse(file, bytes, doc.toString());
    if ('json' in opt) console.log(JSON.stringify({ dryRun: dry, change }));
    else if (cmd === 'replace') {
      const c = change as ReturnType<typeof replaceInstall>;
      console.log(`${dry ? '(dry run) ' : ''}${c.element}: ${c.closed ? `${c.closed} removed ${c.date}; ` : ''}${c.pending} installed ${c.date}, unconfirmed: nothing is bound there until \`home-studio confirm ${file} ${c.element}\``);
    } else {
      const c = change as ReturnType<typeof confirmInstall>;
      console.log(`${dry ? '(dry run) ' : ''}${c.element}: bound to ${c.entity}${c.from ? ` (installed ${c.from})` : ''}`);
    }
    return 0;
  } catch (e) {
    console.error(`${cmd}: ${e instanceof InstallError ? e.message : (e as Error).message}`);
    return e instanceof InstallError ? 2 : 1;
  }
}
