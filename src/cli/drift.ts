// home-studio drift <house.yaml> --snapshot f.json [--previous f.json] [--links f.json] [--target dir:<path> | --manifest m.json] [--json]   (K12, #289)
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { loadHouse, problemText } from '../core/index.ts';
import { drift, driftProposals, driftText, type DriftLink } from '../core/drift.ts';
import { modelFromHouse } from '../core/home-graph-model.ts';
import type { BuildManifest } from '../core/publish-plan.ts';
import { deployedManifest } from '../io/publish-flow.ts';
import { parseTarget } from '../io/publish-target.ts';
import { makeDraft } from './publish.ts';

import { defaultLinksFile } from '../io/project.ts';

const HELP = `usage: home-studio drift <house.yaml> --snapshot f.json [--previous f.json] [--links f.json] [--target dir:<path> | --manifest m.json] [--json]
Compares the house's bindings (and confirmed --links) with a Home Assistant snapshot, and the house with the deployed build.
HA side: ok, renamed (same registry id or unique_id, new entity_id; --previous gives the old identity), removed, new (unbound entity in
a bound device or room area), stale (unavailable or silent over 6 h) and temporarily-unavailable (under that). Model side: the house
builds a different version than the deployed one (unpublished change), with the files and bindings that differ. Each finding names
where to act: health, commission (--json lists rebind proposals as edit commands) or publish. Never writes. Exit 2 on warnings.`;

const readJson = async (f: string) => JSON.parse(await readFile(resolve(f), 'utf8'));

export async function runDrift(argv: string[]): Promise<number> {
  const pos: string[] = [], o: Record<string, string> = {}; let json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') json = true;
    else if (a === '--help') { console.log(HELP); return 0; }
    else if (['--snapshot', '--previous', '--links', '--target', '--manifest'].includes(a)) o[a.slice(2)] = argv[++i] ?? '';
    else if (a.startsWith('-')) { console.error(`drift: unknown flag ${a}\n${HELP}`); return 1; }
    else pos.push(a);
  }
  if (pos.length !== 1 || !o.snapshot || Object.values(o).some((v) => !v) || (o.target && o.manifest)) { console.error(HELP); return 1; }
  try {
    const file = resolve(pos[0]), bytes = await readFile(file);
    const loaded = loadHouse(bytes.toString('utf8'), { dir: dirname(file), lenient: true });
    if (loaded.problems.length) { console.error(`${file}: ${problemText(loaded.problems)}`); return 2; }
    const model = modelFromHouse(loaded.house, loaded.document.raw(), createHash('sha256').update(bytes).digest('base64url'));
    const linksFile = o.links || defaultLinksFile(file);
    const l = linksFile ? await readJson(linksFile) : [];
    const links: DriftLink[] = Array.isArray(l) ? l : l?.links ?? [];
    let deployed: BuildManifest | null | undefined, draft: BuildManifest | null | undefined;
    if (o.target) deployed = await deployedManifest(parseTarget(o.target));
    else if (o.manifest) deployed = await readJson(o.manifest);
    if (deployed !== undefined) draft = (await makeDraft(file)).manifest;
    const report = drift({ model, links, snapshot: await readJson(o.snapshot), ...(o.previous ? { previous: await readJson(o.previous) } : {}), draft, deployed });
    console.log(json ? JSON.stringify({ ...report, proposals: driftProposals(report, model) }, null, 1) : driftText(report));
    return report.findings.some((f) => f.severity === 'warning') ? 2 : 0;
  } catch (e) { console.error(e instanceof Error ? e.message : e); return 1; }
}
