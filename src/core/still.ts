// A camera's still (#969): what counts as one. The dev server checks Home Assistant's answer with this before a page
// gets it, and the page and the dashboard card check what they get. A picture is known by its first bytes, not by what
// the answer calls it, and it is read up to a limit. Nothing here is kept, logged or put in an error text.

/** The most a still may take, in bytes. */
export const MAX_STILL = 8 * 1024 * 1024;
/** The time between two stills while a camera's box is open (ms). */
export const STILL_EVERY = 10_000;

export type StillProblem = 'not-picture' | 'too-large';
export class StillError extends Error {
  constructor(readonly code: StillProblem) { super(code === 'too-large' ? 'the camera\'s picture is too large' : 'the camera\'s answer is not a picture'); }
}

/** A camera's entity id, and nothing else: one domain, one name, no slash, dot, space or capital. */
export const isCameraId = (v: unknown): v is string => typeof v === 'string' && v.length <= 255 && /^camera\.[a-z0-9_]+$/.test(v) && !v.endsWith('\n');

/** The kind of picture the bytes are, or null. No SVG: it can carry a program. */
export function pictureType(b: Uint8Array): string | null {
  const at = (i: number, ...v: number[]) => v.every((x, k) => b[i + k] === x);
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  return null;
}

/** Reads an answer that should be a still: it says it is an image, it is one, and it is within the limit. */
export async function readPicture(res: Response, max = MAX_STILL): Promise<{ type: string; bytes: Uint8Array<ArrayBuffer> }> {
  const drop = (code: StillProblem) => { void res.body?.cancel().catch(() => {}); return new StillError(code); };
  if (!/^image\//i.test(res.headers.get('content-type') ?? '')) throw drop('not-picture');
  if (Number(res.headers.get('content-length') ?? 0) > max) throw drop('too-large');
  const reader = res.body?.getReader(), parts: Uint8Array[] = [];
  let size = 0;
  if (reader) for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { void reader.cancel().catch(() => {}); throw new StillError('too-large'); }
    parts.push(value);
  }
  const bytes = new Uint8Array(size);
  let n = 0;
  for (const p of parts) { bytes.set(p, n); n += p.byteLength; }
  const type = pictureType(bytes);
  if (!type) throw new StillError('not-picture');
  return { type, bytes };
}
