// What an archive holds and what stays out of it (#819), told by unpacking it: the editor's Export and `pack`.
import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parse, stringify } from 'yaml';
import { revisionOf } from '../src/core/sha256.ts';
import { archiveSource, DraftQueue, type Autosave, type Source } from '../src/app/files.ts';
import { exportArchive } from '../src/app/project-export.ts';
import { gatherProject, newProjectFiles, projectPath } from '../src/app/save-project.ts';
import { packArchive, unpackArchive } from '../src/io/archive.ts';
import { leftKinds } from '../src/io/archive-share.ts';
import { runArchive } from '../src/cli/archive.ts';

const enc = new TextEncoder(), dec = new TextDecoder('latin1');

// made up: a place in the sea, an address that is nowhere
const LAT = 58.123456, LON = 19.654321;
const SECRET = 'hunter2-letmein', TOKEN = 'eyJhbGciOiJIUzI1NiJ9.eyJpc3MiOiJtYWRlLXVwIn0.c2lnbmF0dXJlLW1hZGUtdXA';
const PLACE = ['58.1234', '19.6543', '58.1235', 'Hittepågatan', 'sweref-number', '6444001', '987654'];
const PRIVATE = ['measured-by-hand', 'a-private-remark', 'old-version-text', 'neighbour-roof', '/Users/someone', 'C:\\Users', 'near-the-ferry', 'Camera of Someone', 'other-house-here', 'my-invoice', 'pixels-of-the-map'];
const NEVER = [SECRET, TOKEN];

const HOUSE = `# Hittepågatan 7, near-the-ferry
format: 1
house: Example house
address: Hittepågatan 7
password: ${SECRET}
site:
  geo: {lat: ${LAT}, lon: ${LON}}
  context: near.context.geojson
  registration: {crs: sweref-number, controls: [{local: [0, 0], survey: [6444001.5, 987654.25]}]}
  plot: [0, 0, 30, 20]
buildings:
  - {id: shed, name: Shed, source: /Users/someone/plans/shed.yaml}
floors:
  - id: ground
    name: Ground
    underlay: {image: references/plan.jpg}
    rooms:
      - {id: hall, name: Hall, info: {private: true, notes: a-private-remark}}
      - id: kitchen
        name: Kitchen
        info:
          properties: {spot: [${LAT}, ${LON}], other: 3}
          remarks: ["Jetty at 58.1235, 19.6549 or so"]
          notes: "Seen from ${LAT}, ${LON}. Drawings are in /Users/someone/plans/k.pdf and C:\\\\Users\\\\someone\\\\k.pdf"
          links: ["https://maps.example/?q=${LAT},${LON}", "http://me:${SECRET}@cam.example/live", "https://cam.example/x?token=${TOKEN}"]
    items:
      - {id: chair, model: models/chair.glb}
`;
const alternative = () => stringify({ name: 'wider', created: '2026-01-01T00:00:00Z', base: { revision: revisionOf(HOUSE), text: HOUSE }, text: HOUSE,
  ops: [{ op: 'site.set', geo: { lat: LAT, lon: LON } }, { op: 'building.import', file: '/Users/someone/plans/x.yaml', text: HOUSE }, { op: 'terrain.import', file: 'h.asc', datum: 987654.5 }] });
/** A picture with the camera's own notes: one pixel, and an Exif block that is only words. */
const photo = (() => {
  const jpeg = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AN//Z', 'base64');
  const words = Buffer.from(`Exif\0\0Camera of Someone ${LAT} ${LON}`), head = Buffer.from([0xff, 0xe1, 0, words.length + 2]);
  return new Uint8Array(Buffer.concat([jpeg.subarray(0, 2), head, words, jpeg.subarray(2)]));
})();
const files = (stem: string): Record<string, string | Uint8Array> => ({
  'near.context.geojson': `{"type":"FeatureCollection","neighbour-roof":[${LON},${LAT}]}`,
  'heights.asc': `xllcorner 987654\nyllcorner 6444001\n`, 'map.json': `{"type":"Feature","geometry":{"coordinates":[${LON},${LAT}]}}`,
  'references/plan.jpg': photo, 'references/site.tif': 'pixels-of-the-map', 'references/logo.svg': '<svg xmlns="http://www.w3.org/2000/svg"><!-- /Users/someone/logo --><metadata>Hittepågatan</metadata><path d="M0 0"/></svg>',
  'models/chair.glb': 'glTF-chair', 'models/chair.json': `{"made":"/Users/someone/chair.blend","api_key":"${SECRET}","name":"Chair"}`,
  [`${stem}.records.yaml`]: 'records: measured-by-hand\n', [`${stem}.measure.yaml`]: `m: measured-by-hand\n`, 'register.json': '{"wish":"a-private-remark"}',
  [`${stem}.ha-draft.json`]: '{"url":"http://ha.example"}', [`${stem}.alts/wider.yaml`]: alternative(), [`${stem}.history/index.json`]: '{"old-version-text":1}',
  'neighbour.yaml': `house: other-house-here\nsite: {geo: {lat: ${LAT}, lon: ${LON}}}\n`, 'invoice.txt': 'my-invoice', 'secrets.yaml': `ha: ${SECRET}\n`, '.env': `P=${SECRET}\n`,
});

/** A folder as the browser gives it, that counts what is read. */
function folder(tree: Record<string, string | Uint8Array>, read: string[]): FileSystemDirectoryHandle {
  const at = (prefix: string): any => ({
    kind: 'directory', name: prefix.split('/').at(-2) ?? 'House',
    async *entries() {
      const seen = new Set<string>();
      for (const p of Object.keys(tree)) {
        if (!p.startsWith(prefix)) continue;
        const [name, more] = p.slice(prefix.length).split('/');
        if (seen.has(name!)) continue;
        seen.add(name!);
        yield [name, more === undefined ? { kind: 'file', name } : at(`${prefix}${name}/`)];
      }
    },
    getDirectoryHandle: async (name: string) => at(`${prefix}${name}/`),
    getFileHandle: async (name: string) => {
      const v = tree[prefix + name];
      if (v === undefined) throw Object.assign(new Error(name), { name: 'NotFoundError' });
      return { getFile: async () => { read.push(prefix + name); return new Blob([v as BlobPart]); } };
    },
  });
  return at('');
}
const loose = (read: string[] = []): Source => {
  const dir = folder({ 'house.yaml': HOUSE, ...files('house') }, read);
  return { name: 'house.yaml', label: 'House/house.yaml', handle: null, dir, readFile: async (p) => new Uint8Array(await (await (await (async () => {
    let d = dir;
    for (const s of p.split('/').slice(0, -1)) d = await d.getDirectoryHandle(s);
    return d.getFileHandle(p.split('/').at(-1)!);
  })()).getFile()).arrayBuffer()) };
};
/** Every place in the archive (names of files too) that holds one of these words. */
function found(got: Map<string, Uint8Array>, words: string[]): string[] {
  return [...got].flatMap(([path, bytes]) => words.filter((w) => { const s = Buffer.from(w).toString('latin1'); return dec.decode(bytes).includes(s) || path.includes(w); }).map((w) => `${path}: ${w}`));
}

test('for someone else: no place, address, private file, path or password in any file of it', async () => {
  const read: string[] = [];
  const out = await exportArchive(loose(read), HOUSE), { manifest, files: got } = await unpackArchive(out.bytes);
  expect(found(got, [...PLACE, ...PRIVATE, ...NEVER])).toEqual([]);
  expect(read.filter((p) => /records|measure|register|history|secret|env|ha-draft/.test(p))).toEqual([]);      // not even read
  expect([...got.keys()].sort()).toEqual(['house.alts/wider.yaml', 'house.yaml', 'hstudio.json', 'models/chair.glb', 'models/chair.json', 'references/logo.svg', 'references/plan.jpg']);
  // what is left still is the house
  const house = parse(Buffer.from(got.get('house.yaml')!).toString());
  expect([house.house, house.site.plot, house.floors[0].rooms[0], house.floors[0].items[0].model]).toEqual(['Example house', [0, 0, 30, 20], { id: 'hall', name: 'Hall' }, 'models/chair.glb']);
  expect(house.floors[0].rooms[1].info.notes).toContain('Drawings are in');
  expect(house.floors[0].rooms[1].info.properties).toEqual({ other: 3 });
  // the design is still one of this house
  const alt = parse(Buffer.from(got.get('house.alts/wider.yaml')!).toString());
  expect([alt.name, alt.base.revision, alt.ops.map((o: any) => o.op)]).toEqual(['wider', revisionOf(alt.base.text), ['site.set', 'building.import', 'terrain.import']]);
  // the archive says what kinds, and nothing of what they were
  expect(manifest.left_out).toEqual(['position', 'neighbours', 'maps', 'links', 'private', 'history', 'notes', 'comments', 'pictures', 'other']);
  expect(out.left.names('credentials')).toContain('secrets.yaml');
  expect(manifest.version).toBe(1);
});

test('for myself: everything but passwords and tokens', async () => {
  const source = loose(), out = await exportArchive(source, HOUSE, { who: 'me' }), { manifest, files: got } = await unpackArchive(out.bytes);
  expect(found(got, NEVER)).toEqual([]);
  const all = [...got.values()].map((b) => dec.decode(b)).join('\n');
  for (const w of [...PLACE, ...PRIVATE.filter((x) => x !== 'C:\\Users')]) expect([w, all.includes(Buffer.from(w).toString('latin1'))]).toEqual([w, true]);
  expect([...got.keys()].filter((p) => /env|secret|ha-draft/.test(p))).toEqual([]);
  expect(manifest).toMatchObject({ private: true, history: true });
  expect(manifest.left_out).toBeUndefined();
  expect(out.left.said).toEqual(['credentials']);
  // the house that is open is as it was
  expect(dec.decode(await source.readFile('house.records.yaml'))).toContain('measured-by-hand');
});

test('pack leaves out the same, and --for myself packs the same', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hs-share-'));
  try {
    for (const [p, v] of Object.entries({ 'house.yaml': HOUSE, ...files('house') })) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), v); }
    const pack = async (...more: string[]) => {
      expect(await runArchive('pack', [join(dir, 'house.yaml'), '--out', join(dir, 'x.hstudio'), ...more])).toBe(0);
      return unpackArchive(new Uint8Array(readFileSync(join(dir, 'x.hstudio'))));
    };
    for (const args of [[], ['--for', 'someone-else']]) {
      const u = await pack(...args);
      expect(found(u.files, [...PLACE, ...PRIVATE, ...NEVER])).toEqual([]);
      expect(u.manifest.left_out).toContain('position');
    }
    const mine = await pack('--for', 'myself');
    expect(found(mine.files, NEVER)).toEqual([]);
    expect(found(mine.files, ['58.1234', 'measured-by-hand', 'old-version-text', 'neighbour-roof']).length).toBeGreaterThanOrEqual(4);
    expect(mine.manifest.left_out).toBeUndefined();
    expect(await runArchive('pack', [join(dir, 'house.yaml'), '--out', join(dir, 'y.hstudio'), '--for', 'everyone'])).toBe(1);
    // a house that cannot be read cannot be looked through: only for oneself
    writeFileSync(join(dir, 'house.yaml'), 'house: [58.1234\n');
    expect(await runArchive('pack', [join(dir, 'house.yaml'), '--out', join(dir, 'z.hstudio')]).catch(() => 'refused')).not.toBe(0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('project.yaml: only what the format has, for someone else', async () => {
  const yaml = `# Hittepågatan\nformat: home-studio-project\nversion: 1\nid: abc\nname: Example\nunits: metric\nlocation: {lat: ${LAT}}\nowner: a-private-remark\n`;
  const source: Source = { name: 'house.yaml', label: 'Example', handle: null, readFile: async () => { throw new Error('none'); }, project: { id: 'abc', name: 'Example', house: 'house.yaml', text: yaml } };
  const text = async (who: 'me' | 'others') => dec.decode((await unpackArchive((await exportArchive(source, 'house: A\n', { who })).bytes)).files.get('project.yaml'));
  expect(parse(await text('others'))).toEqual({ format: 'home-studio-project', version: 1, id: 'abc', name: 'Example', units: 'metric' });
  expect(await text('others')).not.toContain('Hitte');
  expect(await text('me')).toContain('a-private-remark');
});

test('the list in an archive is only kinds that are known, and an older archive has none', async () => {
  expect(leftKinds(['position', 'Hittepågatan 7', 3, 'comments'])).toEqual(['position', 'comments']);
  expect([leftKinds(undefined), leftKinds('position')]).toEqual([[], []]);
  const pack = (leftOut?: string[]) => packArchive({ house: 'house.yaml', files: new Map([['house.yaml', enc.encode('house: A\n')]]), leftOut });
  expect((await archiveSource((await pack()).bytes, 'Old.hstudio')).source.archive).toEqual({ name: 'Old.hstudio', left: [] });
  expect((await archiveSource((await pack(['position', 'x'])).bytes, 'New.hstudio')).source.archive!.left).toEqual(['position']);
});

test('for myself, opened and saved as a folder: the place on the map and the private files are there', async () => {
  const { text, source } = await archiveSource((await exportArchive(loose(), HOUSE, { who: 'me' })).bytes, 'House.hstudio');
  expect((await source.list!()).some((p) => /records|register|history/.test(p))).toBe(false);      // the page does not see them
  const made = new Map(newProjectFiles('House', text, await gatherProject(source, text)).map((f) => [f.path, f.bytes]));
  const house = parse(Buffer.from(made.get('house.yaml')!).toString());
  expect(house.site).toMatchObject({ geo: { lat: LAT, lon: LON }, context: 'near.context.geojson' });
  for (const p of ['private/records.yaml', 'private/measure.yaml', 'private/register.json', 'history/index.json', 'alts/wider.yaml', 'near.context.geojson', 'heights.asc', 'assets/models/chair.glb']) expect([p, made.has(p)]).toEqual([p, true]);
  // the design names the files where they are now, and is still one of this house
  const alt = parse(Buffer.from(made.get('alts/wider.yaml')!).toString());
  expect(alt.base.text).toContain('assets/models/chair.glb');
  expect(alt.base.revision).toBe(revisionOf(alt.base.text));
  expect([...made.keys()].at(-1)).toBe('house.yaml');
  expect(projectPath('villa.measure/photos/a.jpg')).toBe('private/measure/photos/a.jpg');
});

test('a draft of a house from an archive holds what came in it, once, until the house has a place', async () => {
  const stored = new Map<string, Autosave>(), writes: string[] = [];
  const q = new DraftQueue({ async write(a) { writes.push(a.id); stored.set(a.id, a); }, async clear(id) { stored.delete(id); } });
  const { text, source } = await archiveSource((await exportArchive(loose(), HOUSE, { who: 'me' })).bytes, 'House.hstudio');
  q.open('d1');
  await q.hold(text, source, 'b', text);
  expect(stored.get('d1')).toMatchObject({ text, archive: { name: 'House.hstudio', left: [] } });
  expect(Object.keys(stored.get('files-d1')!.files!)).toContain('house.records.yaml');
  q.update(text + '# more\n', source, 'b', text);
  await q.flush();
  q.update(null, source, 'b', text);      // undone: it still lives nowhere
  await q.flush();
  expect(stored.get('d1')!.text).toBe(text);
  expect(writes.filter((id) => id === 'files-d1')).toHaveLength(1);
  q.update(null, { ...source, handle: {} as any }, 'b', text);
  await q.flush();
  expect(stored.has('d1')).toBe(false);
});
