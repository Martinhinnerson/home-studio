import { expect, test } from 'bun:test';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { contractVersion, hashFiles, sourceApiVersion, sourceVersion, versionProblems } from '../tools/viewer/release-lib';

const ct = "export const VIEWER_API = 1 as const;";
const src = "export const apiVersion = VIEWER_API;\nexport const version = '1.8.0';   // 1.2: x";
const doc = '## 3. Versioning\n- **Current version: 1.8.0** (API 1). text';

test('reads versions from source and contract', () => {
  expect(sourceVersion(src)).toBe('1.8.0');
  expect(sourceApiVersion(ct)).toBe(1);
  expect(contractVersion(doc)).toEqual({ version: '1.8.0', api: 1 });
});
test('agreeing source and contract pass', () => expect(versionProblems(src, ct, doc)).toEqual([]));
test('a drifted version, a drifted API or a missing line fails', () => {
  expect(versionProblems(src.replace('1.8.0', '1.9.0'), ct, doc)[0]).toContain('1.9.0');
  expect(versionProblems(src, ct.replace('= 1', '= 2'), doc)[0]).toContain('apiVersion 2');
  expect(versionProblems(src, ct, 'nothing')[0]).toContain('no "**Current version');
});
test('the real source and contract agree', async () => {
  const f = (p: string) => Bun.file(join(import.meta.dir, '..', p)).text();
  expect(versionProblems(await f('src/viewer/index.ts'), await f('src/viewer/contract.ts'), await f('docs/viewer-contract.md'))).toEqual([]);
});
test('hashFiles covers nested files and skips manifest.json', () => {
  const d = mkdtempSync(join(tmpdir(), 'rel-'));
  mkdirSync(join(d, 'a'));
  writeFileSync(join(d, 'a/x.js'), 'x'); writeFileSync(join(d, 'manifest.json'), '{}');
  const h = hashFiles(d);
  expect(Object.keys(h)).toEqual(['a/x.js']);
  expect(h['a/x.js']).toBe('2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881');
});
