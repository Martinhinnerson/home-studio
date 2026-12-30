// The house's radio map over HTTP (#968, src/io/mesh-store.ts), development server only.
//   GET    /api/mesh?house=<name>          → {mesh: map or null}
//   PUT    /api/mesh?house=<name>  (a map)  → {mesh}   checked here as strictly as a file, whoever sends it
//   DELETE /api/mesh?house=<name>          → {mesh: null}
// The page reads the person's file itself (core/mesh.ts). The same access checks as the library routes: this computer,
// this page, JSON; the house is one of the server's by name. Nothing here goes to Home Assistant, Zigbee2MQTT or ZHA.
import { keptMesh, MESH_LIMITS } from '../core/mesh.ts';
import { readMesh, writeMesh } from '../io/mesh-store.ts';
import { refuse } from './agent-api.ts';

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const fail = (status: number, error: string) => json({ error }, status);

export async function handleMesh(req: Request, srv: Parameters<typeof refuse>[1], houseDir: string | undefined): Promise<Response> {
  const why = refuse(req, srv);
  if (why) return fail(403, why);
  if (!houseDir) return fail(404, 'no such house');
  try {
    if (req.method === 'GET') return json({ mesh: readMesh(houseDir) });
    if (req.method === 'DELETE') { writeMesh(houseDir, null); return json({ mesh: null }); }
    if (req.method !== 'PUT') return fail(405, 'use GET, PUT or DELETE');
    if (!(req.headers.get('content-type') ?? '').startsWith('application/json')) return fail(415, 'send application/json');
    if (Number(req.headers.get('content-length') ?? 0) > MESH_LIMITS.bytes) return fail(413, 'the map is too large');
    const text = await req.text();
    if (text.length > MESH_LIMITS.bytes) return fail(413, 'the map is too large');
    let body: unknown;
    try { body = JSON.parse(text); } catch { return fail(400, 'body is not JSON'); }
    const map = keptMesh(body);
    if (!map) return fail(400, 'not a radio map');
    writeMesh(houseDir, map);
    return json({ mesh: map });
  } catch {
    return fail(500, 'could not read or write the radio map');   // the message could name a path
  }
}
