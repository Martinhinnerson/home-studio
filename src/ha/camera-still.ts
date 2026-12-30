// One still of one camera from Home Assistant (#969): GET <url>/api/camera_proxy/<entity id>, and no other address. The
// caller has checked that the open house binds the camera (src/app/ha-camera-api.ts). The address is made from the
// checked id, a redirect is not followed (the token would go along), the answer must be a picture within the limit.
// Nothing is kept or logged, and no error carries the token, the address or anything Home Assistant said.
import { isCameraId, MAX_STILL, readPicture, StillError } from '../core/still.ts';
import type { HaConfig } from './config.ts';

export type StillRefusal = 'invalid' | 'connect' | 'auth' | 'redirect' | 'no-picture' | 'not-picture' | 'too-large';
const WORDS: Record<StillRefusal, string> = {
  invalid: 'name one camera, e.g. camera.front_door', connect: 'Home Assistant did not answer', auth: 'Home Assistant refused the token',
  redirect: 'Home Assistant answered with another address, which is not followed', 'no-picture': 'the camera gives no picture right now',
  'not-picture': 'the camera\'s answer is not a picture', 'too-large': 'the camera\'s picture is too large',
};
export class CameraStillError extends Error {
  constructor(readonly code: StillRefusal) { super(WORDS[code]); }
}

export async function cameraStill(ha: Pick<HaConfig, 'url' | 'token'>, entity: string,
                                  o: { fetch?: typeof fetch; timeoutMs?: number; signal?: AbortSignal; max?: number } = {}): Promise<{ type: string; bytes: Uint8Array<ArrayBuffer> }> {
  if (!isCameraId(entity)) throw new CameraStillError('invalid');
  const limit = AbortSignal.timeout(o.timeoutMs ?? 10_000);
  let r: Response;
  try {
    r = await (o.fetch ?? fetch)(`${ha.url}/api/camera_proxy/${entity}`, { method: 'GET', redirect: 'manual', cache: 'no-store',
      signal: o.signal ? AbortSignal.any([o.signal, limit]) : limit, headers: { authorization: `Bearer ${ha.token}`, accept: 'image/*' } });
  } catch { throw new CameraStillError('connect'); }
  if (!r.ok) {
    void r.body?.cancel().catch(() => {});
    throw new CameraStillError(r.status >= 300 && r.status < 400 || r.type === 'opaqueredirect' ? 'redirect' : r.status === 401 || r.status === 403 ? 'auth' : 'no-picture');
  }
  try { return await readPicture(r, o.max ?? MAX_STILL); } catch (e) { throw new CameraStillError(e instanceof StillError ? e.code : 'connect'); }
}
