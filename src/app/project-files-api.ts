// GET /api/project-files?house=<name>: the files of a served house's project folders (palettes/, references/, views/,
// textures/, models/) as relative paths, for the .hstudio export (N1, #304). Names only; credentials are left out.
// With &alts=1: the design alternative files instead (#436).
import { readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { openProject } from '../io/project.ts';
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

/** The house's design alternative files (#436), as paths below its folder. */
export function listAlternativeFiles(houseDir: string): string[] {
  try {
    const dir = openProject(houseDir).paths.alts, rel = relative(houseDir, dir).split(sep).join('/');
    return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && !e.name.startsWith('.') && /\.ya?ml$/i.test(e.name)).map((e) => `${rel}/${e.name}`).sort();
  } catch { return []; }
}

export function handleProjectFiles(req: Request, houseDir: string | undefined): Response {
  if (req.method !== 'GET') return new Response('read only', { status: 405 });
  const alts = new URL(req.url).searchParams.has('alts');
  return houseDir ? Response.json((alts ? listAlternativeFiles : listProjectFiles)(houseDir), { headers: { 'cache-control': 'no-store' } }) : new Response('not found', { status: 404 });
}
