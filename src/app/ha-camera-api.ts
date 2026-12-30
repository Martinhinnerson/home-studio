// GET /api/ha/camera?house=<id>&entity=camera.<name> (#969): one still of a camera that the open house binds, for the box
// that a tap on it opens in Live. The one read of the dev server that gives a picture. ha-api.ts has already checked that
// the request comes from this computer and this page (haOriginProblem). The page names a camera, never an address; what it
// names must stand as an `entity` in the house file as it is on disk now. Nothing is written, logged or cached.
import { isCameraId } from '../core/still.ts';
import { CameraStillError, cameraStill, type StillRefusal } from '../ha/camera-still.ts';
import type { HaConfig } from '../ha/config.ts';
import { usedEntities } from '../ha/match.ts';

const HEADERS = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin' };
const STATUS: Record<StillRefusal, number> = { invalid: 400, connect: 502, auth: 401, redirect: 502, 'no-picture': 502, 'not-picture': 502, 'too-large': 502 };
const refuse = (status: number, error: string, code: string) => Response.json({ error, code }, { status, headers: HEADERS });

/** The cameras a house binds: things of a floor or the garden whose own (current) `entity` is a camera. */
export function boundCameras(raw: unknown): Set<string> {
  return new Set([...usedEntities(raw)].filter(([id, paths]) => isCameraId(id) && paths.some((p) => p.at(-1) === 'entity' && (p[0] === 'floors' || p[0] === 'site'))).map(([id]) => id));
}

export interface CameraRoute { houseRaw?: (house: string) => unknown | null; config(): HaConfig | null; notConfigured: string; timeoutMs?: number; max?: number }

export async function cameraRoute(req: Request, url: URL, o: CameraRoute): Promise<Response> {
  if (req.method !== 'GET') return refuse(405, 'method not allowed', 'invalid');
  const entity = url.searchParams.get('entity'), house = url.searchParams.get('house') ?? '';
  if (!isCameraId(entity) || url.searchParams.getAll('entity').length !== 1) return refuse(400, 'name one camera, e.g. ?entity=camera.front_door', 'invalid');
  let raw: unknown = null;
  try { raw = house ? o.houseRaw?.(house) ?? null : null; } catch { /* unreadable: as if it were not open */ }
  if (!raw) return refuse(404, 'that house is not open on this server', 'no-house');
  if (!boundCameras(raw).has(entity)) return refuse(403, 'the saved house has no such camera', 'not-bound');
  const ha = o.config();
  if (!ha) return refuse(503, o.notConfigured, 'not-configured');
  try {
    const { type, bytes } = await cameraStill(ha, entity, { timeoutMs: o.timeoutMs, signal: req.signal, max: o.max });
    return new Response(bytes, { headers: { ...HEADERS, 'content-type': type, 'content-security-policy': "default-src 'none'; sandbox" } });
  } catch (e) {
    const code = e instanceof CameraStillError ? e.code : 'connect';
    return refuse(STATUS[code], e instanceof CameraStillError ? e.message : 'Home Assistant did not answer', code);
  }
}

/** Live's stream to the page without a camera's own picture address: it carries that camera's access token. */
export function withoutCameraAddress<T extends { event: string; data: any }>(e: T): T {
  const clean = (s: any) => {
    if (!String(s?.entity_id ?? '').startsWith('camera.') || !s.attributes?.entity_picture) return s;
    const { entity_picture: _, ...attributes } = s.attributes;
    return { ...s, attributes };
  };
  if (e.event === 'state') return { ...e, data: clean(e.data) };
  return e.event === 'snapshot' && Array.isArray(e.data?.entities) ? { ...e, data: { ...e.data, entities: e.data.entities.map(clean) } } : e;
}
