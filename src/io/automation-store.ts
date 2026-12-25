// The files automation drafts are kept in (K9, #286): <automations folder>/<name>.yaml, where ProjectPaths.automations
// says. The CLI, the MCP tool and the editor's server route all read and write them through here. Private files; a
// linked folder or file is refused, and nothing here knows Home Assistant.
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { draftYaml, NAME_RE, readDraft, type Draft } from '../core/automation-draft.ts';

export type StoreCode = 'invalid_input' | 'path_refused' | 'not_found' | 'exists' | 'changed' | 'invalid_draft';
export class DraftStoreError extends Error {
  constructor(readonly code: StoreCode, message: string) { super(message); }
}
const isLink = (p: string) => { try { return lstatSync(p).isSymbolicLink(); } catch { return false; } };

/** The drafts folder, refusing a link anywhere in it (it is private and written to). */
function folder(dir: string, create = false): string {
  if (isLink(dir) || (basename(dirname(dir)) === 'private' && isLink(dirname(dir)))) throw new DraftStoreError('path_refused', 'the automations folder is a symlink');
  if (create) mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}
export function checkName(name: unknown): string {
  if (typeof name !== 'string' || !NAME_RE.test(name)) throw new DraftStoreError('invalid_input', 'a draft name is lower case letters, digits and -, up to 64 characters (hall-motion-lights)');
  return name;
}
function draftFile(dir: string, name: string, create = false): string {
  const f = join(folder(dir, create), `${checkName(name)}.yaml`);
  if (isLink(f)) throw new DraftStoreError('path_refused', `draft '${name}' is a symlink`);
  return f;
}

/** The names of the stored drafts, sorted (an installed rule's `<name>.ha.yaml` is not one). */
export function storedNames(dir: string): string[] {
  if (!existsSync(folder(dir))) return [];
  return readdirSync(dir).filter((f) => f.endsWith('.yaml') && !f.endsWith('.ha.yaml') && NAME_RE.test(f.slice(0, -5))).map((f) => f.slice(0, -5)).sort();
}

export function readStoredText(dir: string, name: string): string {
  const f = draftFile(dir, name);
  if (!existsSync(f)) throw new DraftStoreError('not_found', `no draft '${name}'. automation <house> list shows them`);
  return readFileSync(f, 'utf8');
}

/** `base` undefined: whatever is there; null: nothing may be there; a text: exactly that. */
function expect(file: string, name: string, base: string | null | undefined): void {
  if (base === undefined) return;
  const now = existsSync(file) ? readFileSync(file, 'utf8') : null;
  if (now === base) return;
  if (base === null) throw new DraftStoreError('exists', `draft '${name}' exists; --force replaces it`);
  throw new DraftStoreError('changed', `draft '${name}' was changed or removed since it was read`);
}

/** Write a draft; `base` is what the file must hold now (see expect). */
export function writeDraft(dir: string, draft: Draft, base: string | null | undefined): string {
  const { problems } = readDraft(draft, draft.name);
  if (problems.length) throw new DraftStoreError('invalid_draft', problems.map((p) => `${p.at}: ${p.message}`).join('; ').slice(0, 1200));
  const file = draftFile(dir, draft.name, true);
  expect(file, draft.name, base);
  const tmp = `${file}.${process.pid}.tmp`;
  try { writeFileSync(tmp, draftYaml(draft), { mode: 0o600 }); renameSync(tmp, file); } finally { rmSync(tmp, { force: true }); }
  return file;
}

export function removeDraft(dir: string, name: string, base: string): void {
  const file = draftFile(dir, name);
  expect(file, name, base);
  rmSync(file);
}
