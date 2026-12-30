import { cardFrontend } from '../src/app/designer-api.ts';
import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { isOwnHost } from '../src/app/host-check.ts';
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

test('the dashboard designer takes the open house from this server\'s own page only, and keeps the last few (#946)', async () => {
  const server = serveEditor(() => new Map(), 0, true), own = server.url.origin;
  const give = (origin: string | null, twin = '{}') => {
    const body = new FormData(); body.set('glb', new Blob(['glb'])); body.set('twin', new Blob([twin]));
    return fetch(new URL('/designer/open', server.url), { method: 'POST', body, headers: origin ? { origin } : {} });
  };
  try {
    for (const o of ['https://evil.example', null]) expect((await give(o)).status).toBe(403);
    expect((await fetch(new URL('/designer/open', server.url), { method: 'POST', body: 'x', headers: { origin: own } })).status).toBe(400);
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push(((await (await give(own, `{"n":${i}}`)).json()) as { house: string }).house);
    if (!cardFrontend()) return;
    const twin = (id: string) => fetch(new URL(`/card/${id}/twin.json`, server.url));
    expect((await twin(ids[0]!)).status).toBe(404);
    expect(await (await twin(ids[4]!)).json()).toEqual({ n: 4 });
  } finally { await server.stop(true); }
});

test('a request for another name than this computer\'s is refused on every route (#565)', async () => {
  const root = mkdtempSync(join(tmpdir(), 'hs-host-'));
  writeFileSync(join(root, 'house.yaml'), 'house: Made up\nfloors: []\n');
  const routes = ['/examples/made-up/house.yaml', '/api/examples', '/api/palettes?house=made-up', '/api/palettes/template.csv', '/api/project-files?house=made-up',
    '/api/features', '/build-worker.js', '/library/none.glb', '/card/none.js', '/designer/none.js', '/api/tasks', '/api/annotations?house=made-up', '/api/wishes?house=made-up', '/api/ha/settings',
    '/api/agent', '/api/library/models', '/api/records?house=made-up', '/api/mesh?house=made-up', '/api/automations?house=made-up', '/api/alternatives?house=made-up', '/api/alternatives/none?house=made-up', '/api/versions?house=made-up', '/api/place-guide/none'];
  try {
    for (const dev of [false, true]) {
      const server = serveEditor(() => new Map([['made-up', root]]), 0, dev, root, false, { agent: { codex: false, claude: { bin: '/nonexistent/claude' } } });
      const ask = (path: string, host: string) => fetch(new URL(path, server.url), { headers: { host } });
      try {
        for (const path of routes) for (const host of ['evil.example', `evil.example:${server.port}`, `localhost.evil.example:${server.port}`, `192.168.1.10:${server.port}`]) {
          const r = await ask(path, host);
          expect([dev, path, host, r.status]).toEqual([dev, path, host, 403]);
          expect(await r.text()).toContain('not served here');
        }
        for (const path of routes.slice(0, 6)) for (const host of ['localhost', '127.0.0.1', '[::1]'].map((h) => `${h}:${server.port}`)) expect([dev, path, host, (await ask(path, host)).status]).toEqual([dev, path, host, 200]);
        expect(await (await ask(routes[0]!, `localhost:${server.port}`)).text()).toContain('Made up');
        expect((await fetch(new URL('/api/palettes/import?house=made-up&file=a.csv', server.url), { method: 'POST', body: 'x', headers: { host: 'evil.example', 'x-home-studio': '1' } })).status).toBe(403);
      } finally { await server.stop(true); }
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('which names are this server\'s own: more only when it listens beyond this computer', () => {
  const own = (host: string | null, listen: string) => isOwnHost(host, listen, 'Studio-Mac.local');
  for (const listen of ['127.0.0.1', 'localhost', '::1', '0.0.0.0', '::', '192.168.1.10', 'studio.example']) {
    for (const host of ['localhost', 'LOCALHOST:5173', 'localhost:9999', '127.0.0.1:5173', '127.0.0.2', '[::1]:5173', '[::1]']) expect([listen, host, own(host, listen)]).toEqual([listen, host, true]);
    for (const host of [null, '', 'evil.example', 'evil.example:5173', 'localhost.evil.example', '127.0.0.1.evil.example', 'x@localhost', 'localhost/x', 'studio-mac.evil.example', '[::1'])
      expect([listen, host, own(host, listen)]).toEqual([listen, host, false]);
  }
  const lan = ['192.168.1.10:5173', '[fd00::5]:5173', '0.0.0.0:5173', 'studio-mac.local:5173', 'Studio-Mac:5173'];
  for (const host of lan) expect([host, own(host, '127.0.0.1'), own(host, '0.0.0.0'), own(host, '::')]).toEqual([host, false, true, true]);
  expect([own('studio.example:5173', 'studio.example'), own('studio.example:5173', '0.0.0.0')]).toEqual([true, false]);
});
