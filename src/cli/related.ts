// `home-studio related <house> <id|name> [--snapshot f]... [--links f] [--now ISO] [--json]`: what is connected to a
// room, thing, entity, device or area (O1). Reads files only; never contacts Home Assistant and never writes.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { loadHouse, problemText } from '../core/index.ts';
import { related, relatedText, RelatedError } from '../core/related.ts';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { readDraft, NAME_RE, type Draft } from '../core/automation-draft.ts';
import { defaultLinksFile, openProject } from '../io/project.ts';
import { buildHouseGraph } from './graph-query.ts';

const HELP = `usage: home-studio related <house.yaml> <id|name> [--snapshot ha.json]... [--links links.json] [--now ISO] [--json]
Physical (floor, rooms next door via wall or door, openings, what stands in a room), logical (lamp -> HA entity -> device -> area)
and automations for a room, item, opening, HA entity, device, area or automation. <id> is a model id (ground/living, a uid), an
HA entity id or a unique name. Follow a result by passing its id again. Exit 4 when nothing matches.`;

/** The project's automation drafts (private/automations); none when the folder is absent; unreadable files are skipped. */
export function loadDrafts(house: string): Draft[] {
  let dir: string;
  try { dir = openProject(house).paths.automations; } catch { return []; }
  if (!existsSync(dir)) return [];
  const out: Draft[] = [];
  for (const f of readdirSync(dir).sort()) {
    if (!f.endsWith('.yaml') || f.endsWith('.ha.yaml') || !NAME_RE.test(f.slice(0, -5))) continue;
    try { out.push(readDraft(parse(readFileSync(join(dir, f), 'utf8')), f.slice(0, -5)).draft); } catch { /* skip */ }
  }
  return out;
}

export async function runRelated(argv: string[]): Promise<number> {
  const pos: string[] = [], snapshots: string[] = [], o: Record<string, string> = {}; let json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') json = true;
    else if (a === '--help') { console.log(HELP); return 0; }
    else if (a === '--snapshot') snapshots.push(argv[++i] ?? '');
    else if (a === '--links' || a === '--now') o[a.slice(2)] = argv[++i] ?? '';
    else if (a.startsWith('--')) { console.error(`related: unknown flag ${a}\n${HELP}`); return 1; }
    else pos.push(a);
  }
  if (pos.length !== 2 || snapshots.some(s => !s) || Object.values(o).some(v => !v)) { console.error(HELP); return 1; }
  try {
    const file = resolve(pos[0]), bytes = await readFile(file);
    const loaded = loadHouse(bytes.toString('utf8'), { dir: dirname(file), lenient: true });
    if (loaded.problems.length) { console.error(`${file}: ${problemText(loaded.problems)}`); return 2; }
    const revision = createHash('sha256').update(bytes).digest('base64url');
    const g = await buildHouseGraph(loaded.house, loaded.document.raw(), revision, { snapshots, links: o.links || defaultLinksFile(file), now: o.now });
    const r = related(g, pos[1], loadDrafts(file));
    console.log(json ? JSON.stringify({ version: 1, revision, result: r }, null, 1) : relatedText(r));
    return 0;
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    return e instanceof RelatedError ? 4 : (e as any)?.status ?? 1;
  }
}
