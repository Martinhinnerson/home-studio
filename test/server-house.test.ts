// #804: only a house the local server says it writes gets the stand-in for a file handle. The published site and the Home
// Assistant panel ask for none of it. A draft goes back to the same folder only.
import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { baseHash } from '../src/app/draft-match.ts';
import { lastText, openExample, save, DiskConflict, type Autosave } from '../src/app/files.ts';
import { servedDraft, servedName, serverHandle } from '../src/app/server-house.ts';
import { buildSite } from '../tools/site.ts';

const HOUSE = 'house: Made up\nfloors:\n  - {id: g, z: 0}\n';
const real = { fetch: globalThis.fetch, location: (globalThis as any).location, log: console.warn, now: Date.now };
let ahead = 0;
afterEach(() => { globalThis.fetch = real.fetch; (globalThis as any).location = real.location; console.warn = real.log; Date.now = real.now; });

/** A page at `href` whose server answers like this; the requests it makes. */
function page(href: string, features: unknown, answers: Record<string, (body: any) => [number, object]> = {}): { asked: string[]; disk: { text: string } } {
  const asked: string[] = [], disk = { text: HOUSE };
  const at = ahead += 60000;                   // api/features is remembered for a moment: every page here is a new one
  Date.now = () => real.now() + at;
  console.warn = () => {};
  (globalThis as any).location = new URL(href);
  globalThis.fetch = (async (input: any, init?: RequestInit) => {
    const url = new URL(String(input), href), name = url.pathname.slice(url.pathname.indexOf('/', 1) > 0 && url.pathname.startsWith('/site/') ? 6 : 1);
    asked.push(name);
    if (name === 'api/features') return features ? Response.json(features) : new Response('', { status: 404 });
    if (name.endsWith('house.yaml')) return new Response(disk.text);
    const answer = answers[name]?.(JSON.parse(String(init?.body)));
    return answer ? Response.json(answer[1], { status: answer[0] }) : new Response('', { status: 404 });
  }) as unknown as typeof fetch;
  return { asked, disk };
}
const OPEN = { token: 'made-up', place: 'p1', folder: 'cottage', assets: '' };

test('the published site and the Home Assistant panel never ask for it', async () => {
  // what the published build really answers
  const out = mkdtempSync(join(tmpdir(), 'hs-site-save-'));
  let features: unknown;
  try { await buildSite(out, { offline: false }); features = await Bun.file(join(out, 'api/features')).json(); } finally { rmSync(out, { recursive: true, force: true }); }
  for (const [href, says] of [['http://site.example/site/?example=villa', features], ['http://ha.example/site/?host=ha', { saves: ['villa'] }], ['http://plain.example/site/', null]] as const) {
    const { asked } = page(href, says);
    const { source } = await openExample('villa');
    expect([source.handle, source.writeFile, source.home, source.label]).toEqual([null, undefined, undefined, 'example: villa']);
    expect(asked.filter((a) => a.includes('house-save'))).toEqual([]);
    expect(servedName(source)).toBe('villa');
  }
}, 120_000);   // a limit for a loaded machine, not for the work (#760, #943)

test('a house the server was started with has a home; an example beside it has none', async () => {
  page('http://localhost:5173/', { saves: ['cottage'] }, { 'api/house-save/open': () => [200, OPEN] });
  const { source } = await openExample('cottage');
  expect(source).toMatchObject({ label: 'cottage/house.yaml', home: { file: 'house.yaml', folder: 'cottage', kind: 'server' } });
  expect([serverHandle(source)!.place, servedName(source), lastText(source.handle!)]).toEqual(['p1', 'cottage', HOUSE]);
  expect((await openExample('villa')).source.handle).toBeNull();
});

test('a save sends the name, the text and the fingerprint of what was read; a change in between is a conflict', async () => {
  const sent: any[] = [];
  let answer: [number, object] = [200, { ok: true }];
  const { disk } = page('http://localhost:5173/', { saves: ['cottage'] }, { 'api/house-save/open': () => [200, OPEN], 'api/house-save': (b) => { sent.push(b); return answer; } });
  const { source } = await openExample('cottage');
  await save(source, HOUSE + '# mine\n');
  expect(sent).toEqual([{ house: 'cottage', place: 'p1', base: new Bun.CryptoHasher('sha256').update(HOUSE).digest('hex'), text: HOUSE + '# mine\n' }]);
  disk.text = HOUSE + '# mine\n';
  answer = [409, { code: 'changed', text: 'theirs' }];      // between the page's look and the server's
  const e = await save(source, HOUSE).catch((x) => x);
  expect([e instanceof DiskConflict, e.diskText]).toEqual([true, 'theirs']);
  disk.text = 'theirs';                                      // Overwrite of what the person has seen
  answer = [200, { ok: true }];
  await save(source, HOUSE, false, { download: () => {}, overwriteVersion: 'theirs' });
  expect(sent.at(-1)).toMatchObject({ replace: true, base: new Bun.CryptoHasher('sha256').update('theirs').digest('hex') });
});

test('after a restart the first save says so, the second asks for the new token; another folder of that name is refused', async () => {
  let token = 'made-up', place = 'p1', sent = 0;
  page('http://localhost:5173/', { saves: ['cottage'] }, { 'api/house-save/open': () => [200, { ...OPEN, token, place }], 'api/house-save': () => (sent++ ? [200, { ok: true }] : [403, { code: 'token' }]) });
  const { source } = await openExample('cottage');
  await expect(save(source, HOUSE + '#\n')).rejects.toThrow('Press Save once more to save in cottage/house.yaml');
  await save(source, HOUSE + '#\n');
  expect(sent).toBe(2);
  sent = 0; token = 'new'; place = 'p2';
  page('http://localhost:5173/', { saves: ['cottage'] }, { 'api/house-save/open': () => [200, { ...OPEN, place }], 'api/house-save': () => [403, { code: 'token' }] }).disk.text = HOUSE + '#\n';
  await expect(save(source, HOUSE)).rejects.toThrow('Press Save once more');
  await expect(save(source, HOUSE)).rejects.toThrow('no longer has this house');
});

test('a draft finds its house again, in the same folder only, and Save compares with what the draft started from', async () => {
  const { disk } = page('http://localhost:5173/', { saves: ['cottage'] }, { 'api/house-save/open': () => [200, OPEN] });
  const draft: Autosave = { id: 'd', text: HOUSE + '# draft\n', name: 'house.yaml', label: 'cottage/house.yaml', time: 1, base: baseHash(HOUSE), baseText: HOUSE, served: { house: 'cottage', place: 'p1' } };
  disk.text = HOUSE + '# changed since\n';
  const source = (await servedDraft(draft, openExample))!;
  expect(lastText(source.handle!)).toBe(HOUSE);
  expect(await save(source, draft.text).catch((x) => x)).toBeInstanceOf(DiskConflict);
  const { baseText: _, ...bare } = draft;                    // a full browser kept no text: still asked, never replaced
  expect(await save((await servedDraft(bare, openExample))!, draft.text).catch((x) => x)).toBeInstanceOf(DiskConflict);
  expect(await servedDraft({ ...draft, served: { house: 'cottage', place: 'p2' } }, openExample)).toBeNull();
  expect(await servedDraft({ ...draft, served: { house: 'villa', place: 'p1' } }, openExample)).toBeNull();
  expect(await servedDraft({ ...bare, served: undefined }, openExample)).toBeNull();
});
