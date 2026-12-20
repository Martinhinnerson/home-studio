// The editor's development server: `bun --hot src/app/server.ts`. Serves the app (Bun bundles
// index.html and its TypeScript) and, in development, the example houses from ha-house3d:
// GET /api/examples lists them; /examples/<name>/<file> serves a house file and its models.
// The app itself needs no server once bundled.

import { readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, normalize, resolve, sep } from 'node:path';
import index from './index.html';

const LIBRARY = resolve(import.meta.dir, '../../library');
const EXAMPLES = resolve(process.env.HOME_STUDIO_EXAMPLES ?? join(homedir(), 'Projects', 'ha-house3d', 'examples'));
const PORT = Number(process.env.PORT ?? 5173);

export function listExamples(dir = EXAMPLES): string[] {
  try {
    return readdirSync(dir).filter((n) => {
      try { return statSync(join(dir, n, 'house.yaml')).isFile(); } catch { return false; }
    }).sort();
  } catch {
    return [];
  }
}

/** A file under the examples folder, or null when the path leaves it. */
export function exampleFile(rel: string, dir = EXAMPLES): string | null {
  const p = normalize(join(dir, decodeURIComponent(rel)));
  return p.startsWith(dir + sep) ? p : null;
}

if (import.meta.main) {
  const server = Bun.serve({
    port: PORT,
    development: process.env.NODE_ENV !== 'production',
    routes: {
      '/': index,
      '/api/examples': () => Response.json(listExamples()),
      '/library/*': async (req) => {          // the model library (furniture kit, own models)
        const rel = new URL(req.url).pathname.slice('/library/'.length);
        const p = exampleFile(rel, LIBRARY);
        if (!p) return new Response('not found', { status: 404 });
        const f = Bun.file(p);
        return (await f.exists()) ? new Response(f) : new Response('not found', { status: 404 });
      },
      '/examples/*': async (req) => {
        const rel = new URL(req.url).pathname.slice('/examples/'.length);
        const p = exampleFile(rel);
        if (!p) return new Response('not found', { status: 404 });
        const f = Bun.file(p);
        return (await f.exists()) ? new Response(f) : new Response('not found', { status: 404 });
      },
    },
  });
  console.log(`home-studio editor: ${server.url}`);
}
