// home-studio inventory due <house> [--within 90d] [--today DATE] [--json]   (#391)
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import { dueList } from '../core/inventory.ts';
import { openProject } from '../io/project.ts';
import { parseRecords, RecordsError } from '../core/records.ts';

const HELP = `usage: home-studio inventory due <house> [--within 90d] [--today YYYY-MM-DD] [--json]
Warranties ending and services due (record keys warranty_until, service_every), soonest first; overdue services first.`;

export async function runInventory(argv: string[]): Promise<number> {
  const opt: Record<string, string> = {}, pos: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--json') opt.json = '1';
    else if (argv[i].startsWith('--')) opt[argv[i].slice(2)] = argv[++i] ?? '';
    else pos.push(argv[i]);
  }
  if (opt.help !== undefined || pos[0] !== 'due' || !pos[1]) { console.log(HELP); return opt.help !== undefined ? 0 : 1; }
  try {
    const project = openProject(resolve(pos[1]));
    const raw = parse(await readFile(project.housePath, 'utf8')) ?? {};
    const records = existsSync(project.paths.records) ? parseRecords(await readFile(project.paths.records, 'utf8')).records : {};
    const today = opt.today ?? new Date().toISOString().slice(0, 10);
    const due = dueList(records, today, opt.within ?? '90d', raw);
    if (opt.json) console.log(JSON.stringify(due, null, 2));
    else console.log(due.map((d) => `${d.date}  ${d.days < 0 ? `${-d.days}d overdue` : d.days === 0 ? 'today' : `in ${d.days}d`}  ${d.name} (${d.id})  ${d.what}`).join('\n') || `nothing due within ${opt.within ?? '90d'}`);
    return 0;
  } catch (e) { console.error(`inventory: ${e instanceof Error ? e.message : e}`); return e instanceof RecordsError ? 1 : 2; }
}
