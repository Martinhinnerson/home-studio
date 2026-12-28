// Who built a published house: which Home Studio, and from where. It is stored with the published version in Home
// Assistant and shown there and in the editor. Never a user name, a computer name or a path.

export interface BuiltBy { app: string; version: string; commit: string; where: string }

const MAX = 40;
const text = (v: unknown): string | null =>
  typeof v === 'string' && v.length <= MAX && /^[\x20-\x7e]*$/.test(v) ? v.trim() : null;

/** What came from outside, checked: four short printable strings and nothing else; null when it is not that. */
export function cleanBuiltBy(v: unknown): BuiltBy | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const app = text(o.app), version = text(o.version), commit = text(o.commit ?? ''), where = text(o.where);
  if (!app || !version || commit === null || !where) return null;
  return { app, version, commit, where };
}
