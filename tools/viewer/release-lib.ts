// Pure helpers for `bun run release:viewer` (tools/viewer/release.ts), kept apart so tests can import them.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/** The `version` constant in src/viewer/index.ts source text. */
export function sourceVersion(indexTs: string): string | undefined {
  return /export const version = '([^']+)'/.exec(indexTs)?.[1];
}
/** `VIEWER_API` (a number) in src/viewer/contract.ts source text. */
export function sourceApiVersion(contractTs: string): number | undefined {
  const m = /export const VIEWER_API\s*=\s*(\d+)/.exec(contractTs);
  return m ? Number(m[1]) : undefined;
}
/** The contract's latest version: the line `**Current version: X.Y.Z** (API N)` in docs/viewer-contract.md. */
export function contractVersion(doc: string): { version: string; api: number } | undefined {
  const m = /\*\*Current version: (\d+\.\d+\.\d+)\*\* \(API (\d+)\)/.exec(doc);
  return m ? { version: m[1], api: Number(m[2]) } : undefined;
}
/** Problems that stop a release (empty when the source and the contract agree). */
export function versionProblems(indexTs: string, contractTs: string, doc: string): string[] {
  const v = sourceVersion(indexTs), api = sourceApiVersion(contractTs), c = contractVersion(doc);
  const out: string[] = [];
  if (!v) out.push("src/viewer/index.ts has no `export const version = '…'`");
  if (api === undefined) out.push('src/viewer/contract.ts has no `export const VIEWER_API = N`');
  if (!c) out.push('docs/viewer-contract.md has no "**Current version: X.Y.Z** (API N)" line');
  if (v && c && v !== c.version) out.push(`viewer version ${v} (src/viewer/index.ts) != contract version ${c.version} (docs/viewer-contract.md)`);
  if (api !== undefined && c && api !== c.api) out.push(`apiVersion ${api} (src/viewer/contract.ts) != contract API ${c.api} (docs/viewer-contract.md)`);
  return out;
}

export function listFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d).sort()) {
      const p = join(d, e);
      statSync(p).isDirectory() ? walk(p) : out.push(relative(dir, p).split('\\').join('/'));
    }
  };
  walk(dir);
  return out;
}
/** sha256 of every file under dir (relative posix path → hex), except manifest.json. */
export function hashFiles(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  for (const f of listFiles(dir)) if (f !== 'manifest.json') files[f] = createHash('sha256').update(readFileSync(join(dir, f))).digest('hex');
  return files;
}
