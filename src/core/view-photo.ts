// A saved view's reference photo (#934): `views[i].photo`, a picture in the house's own folder taken where the view
// stands. It shows somebody's home, so it is for this copy of the house only. The normalized house (viewsOf) never has
// it, `referencedFiles` does not name it, and texts that are sent go through `withoutViewPhotos` (view-photo-text.ts).
// Pure rules, no I/O.
import { cleanPath, isCredentialPath, safeRelativePath } from '../io/project-deps.ts';

const PHOTO_EXT = /\.(png|jpe?g|webp)$/i;

/** Why `path` cannot be a view's photo, or null. */
export function viewPhotoProblem(path: unknown): string | null {
  if (typeof path !== 'string' || !path) return 'photo is the path of a picture in the house\'s folder, like photos/south.jpg';
  if (/^[a-z][a-z0-9+.-]*:/i.test(path) || !safeRelativePath(path) || isCredentialPath(path)) return `photo must be a relative path inside the house's folder (got '${path.slice(0, 80)}')`;
  if (!PHOTO_EXT.test(path)) return `photo must be a JPEG, PNG or WebP file (got '${path.slice(0, 80)}')`;
  return null;
}

/** The photo of each saved view of a house as parsed, by view id; one that cannot be used is left out. */
export function viewPhotos(raw: any): Map<string, string> {
  const out = new Map<string, string>();
  for (const v of Array.isArray(raw?.views) ? raw.views : []) if (v?.id !== undefined && !viewPhotoProblem(v.photo)) out.set(String(v.id).trim(), v.photo);
  return out;
}

/** The files, once each: for what keeps the person's own copy whole (saving as a project, this browser, an archive for oneself). */
export const viewPhotoFiles = (raw: unknown): string[] => [...new Set([...viewPhotos(raw).values()].map(cleanPath))];
