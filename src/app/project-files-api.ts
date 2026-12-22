// GET /api/project-files?house=<name>: the files of a served house's project folders (palettes/, references/, views/,
// textures/, models/) as relative paths, for the .hstudio export (N1, #304). Names only; credentials are left out.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PROJECT_DIRS, isCredentialPath } from '../io/project-deps.ts';

export function listProjectFiles(houseDir: string): string[] {
  const out: string[] = [];
  const walk = (rel: string, depth: number) => {
    let entries;
    try { entries = readdirSync(join(houseDir, rel), { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const r = `${rel}/${e.name}`;
      if (e.isDirectory() && depth < 6) walk(r, depth + 1);
      else if (e.isFile() && !isCredentialPath(r)) out.push(r);
    }
  };
  for (const d of PROJECT_DIRS) walk(d, 0);
  return out.sort();
}

export function handleProjectFiles(req: Request, houseDir: string | undefined): Response {
  if (req.method !== 'GET') return new Response('read only', { status: 405 });
  return houseDir ? Response.json(listProjectFiles(houseDir), { headers: { 'cache-control': 'no-store' } }) : new Response('not found', { status: 404 });
}
