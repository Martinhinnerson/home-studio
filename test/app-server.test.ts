import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { exampleFile, listExamples, serveEditor } from '../src/app/server.ts';

const dir = join(import.meta.dir, '..', 'src');
test('examples are folders with a house.yaml; paths stay inside', () => {
  expect(Array.isArray(listExamples('/nonexistent'))).toBe(true);
  expect(exampleFile('app/main.ts', dir)).toBe(join(dir, 'app/main.ts'));
  expect(exampleFile('../package.json', dir)).toBeNull();
  expect(exampleFile('app/%2e%2e/%2e%2e/package.json', dir)).toBeNull();
});

test('a house folder is served without its private files, hidden files, credentials and links that leave it (#398)', async () => {
  const root = mkdtempSync(join(tmpdir(), 'hs-served-')), loose = join(root, 'loose'), folder = join(root, 'Villa.hstudio');
  const put = (p: string) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, p.endsWith('house.yaml') ? 'house: Made up\nfloors: []\n' : 'x'); };
  const open = ['house.yaml', 'models/chair.glb'];
  const shut = {
    loose: ['house.records.yaml', 'house.measure.yaml', 'house.links.json', 'house.measure/photos/a.jpg', 'house.history/1.yaml', '.env', '.git/config', 'secrets.yaml', 'models/server.key'],
    folder: ['private/records.yaml', 'PRIVATE/records.yaml', 'private/measure/photos/a.jpg', 'history/1.yaml', '.env'],
  };
  for (const f of [...open, ...shut.loose]) put(join(loose, f));
  for (const f of [...open, ...shut.folder.filter((f) => !f.startsWith('PRIVATE'))]) put(join(folder, f));
  writeFileSync(join(folder, 'project.yaml'), 'format: home-studio-project\nversion: 1\nid: made-up\n');
  put(join(root, 'outside.txt'));
  symlinkSync(join(root, 'outside.txt'), join(loose, 'models/outside.glb'));
  symlinkSync(join(loose, '.env'), join(loose, 'models/env.glb'));
  const server = serveEditor(() => new Map([['loose', loose], ['folder', folder]]));
  const status = async (p: string) => (await fetch(new URL(`/examples/${p}`, server.url))).status;
  try {
    for (const house of ['loose', 'folder'] as const) {
      for (const f of open) expect([house, f, await status(`${house}/${f}`)]).toEqual([house, f, 200]);
      for (const f of shut[house]) expect([house, f, await status(`${house}/${f}`)]).toEqual([house, f, 404]);
    }
    for (const f of ['models/outside.glb', 'models/env.glb', 'house%2erecords.yaml', '%2eenv']) expect([f, await status(`loose/${f}`)]).toEqual([f, 404]);
  } finally { await server.stop(true); rmSync(root, { recursive: true, force: true }); }
});
