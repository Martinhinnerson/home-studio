import { describe, expect, test } from 'bun:test';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ArchiveError, MANIFEST, crc32, packArchive, unpackArchive, zipEntries } from '../src/io/archive.ts';
import { dependencyPaths, isCredentialPath, referencedFiles, safeRelativePath } from '../src/io/project-deps.ts';
import { runArchive } from '../src/cli/archive.ts';

const te = new TextEncoder();
const YAML = '# keep this comment\nformat: 1\nitems:\n  - model: models/chair.glb\n  - model: lib:sofa\n  - map: ../outside.png\n';
const project = () => new Map<string, Uint8Array>([
  ['house.yaml', te.encode(YAML)],
  ['models/chair.glb', new Uint8Array([103, 108, 84, 70, 0, 1, 2, 3, ...new Array(500).fill(7)])],
  ['textures/oak.png', new Uint8Array(300).map((_, i) => i % 251)],
  ['palettes/acme.json', te.encode('{"vendor":"acme"}')],
  ['references/plan.png', new Uint8Array(0)],
  ['views/south.json', te.encode('{}')],
  ['.env', te.encode('TOKEN=x')],
  ['ha-token.txt', te.encode('x')],
]);

describe('project deps', () => {
  test('paths', () => {
    expect(safeRelativePath('a/b.glb')).toBe(true);
    for (const p of ['../a', 'a/../b', '/a', 'a\\b', 'C:/x', 'a//b', './a', '', 'a/\u0000']) expect(safeRelativePath(p)).toBe(false);
    expect(isCredentialPath('.env')).toBe(true);
    expect(isCredentialPath('x/ha-token.txt')).toBe(true);
    expect(isCredentialPath('models/tokenizer.glb')).toBe(false);
  });
  test('referenced files', () => {
    const raw = { items: [{ model: './models/chair.glb' }, { model: 'lib:x.glb' }, { map: '../outside.png' }] };
    expect(dependencyPaths(raw)).toEqual(['models/chair.glb']);
    expect(referencedFiles(raw).find((d) => d.path === '../outside.png')?.safe).toBe(false);
  });
});

describe('archive', () => {
  test('round trip keeps bytes and drops credentials', async () => {
    const { bytes, skipped, manifest } = await packArchive({ house: 'house.yaml', files: project() });
    expect(skipped.sort()).toEqual(['.env', 'ha-token.txt']);
    expect(manifest.version).toBe(1);
    const out = await unpackArchive(bytes);
    expect(new TextDecoder().decode(out.files.get('house.yaml'))).toBe(YAML);
    expect([...out.files.keys()].sort()).toEqual(['house.yaml', MANIFEST, 'models/chair.glb', 'palettes/acme.json', 'references/plan.png', 'textures/oak.png', 'views/south.json']);
    expect(out.files.get('textures/oak.png')).toEqual(project().get('textures/oak.png')!);
    expect(await packArchive({ house: 'house.yaml', files: project() }).then((r) => r.bytes)).toEqual(bytes);   // deterministic
  });

  const build = async () => (await packArchive({ house: 'house.yaml', files: project() })).bytes;
  const rejects = async (b: Uint8Array, re: RegExp, limits = {}) => {
    const e = await unpackArchive(b, limits).then(() => null, (x) => x);
    expect(e).toBeInstanceOf(ArchiveError);
    expect(e.message).toMatch(re);
  };

  test('refuses junk and truncation', async () => {
    await rejects(te.encode('hello'), /not a .hstudio/);
    await rejects((await build()).slice(0, 100), /not a .hstudio/);
  });
  test('refuses a corrupted entry (checksum)', async () => {
    const b = await build();
    const i = new TextDecoder('latin1').decode(b).indexOf('# keep this');   // stored: yaml is tiny and may deflate; flip any byte of entry data region
    const c = b.slice();
    c[i >= 0 ? i + 2 : 60] ^= 0xff;
    const e = await unpackArchive(c).then(() => null, (x) => x);
    expect(e).toBeInstanceOf(ArchiveError);
  });
  test('refuses unsafe paths', async () => {
    // build by hand: pack refuses, so patch the name of a same-length entry in both headers
    const b = await build();
    const text = new TextDecoder('latin1').decode(b);
    const c = b.slice();
    for (let at = text.indexOf('views/south.json'); at >= 0; at = text.indexOf('views/south.json', at + 1)) c.set(te.encode('../../etc/passwd'), at);
    await rejects(c, /unsafe path/);
    const e = await packArchive({ house: 'house.yaml', files: new Map([['house.yaml', te.encode('a')], ['../x', te.encode('b')]]) }).then(() => null, (x) => x);
    expect(e).toBeInstanceOf(ArchiveError);
  });
  test('refuses oversized expansion', async () => {
    const big = new Map(project()); big.set('textures/zeros.bin', new Uint8Array(2_000_000));
    const { bytes } = await packArchive({ house: 'house.yaml', files: big });
    await rejects(bytes, /over the|ratio/, { maxFileBytes: 1_000_000, maxRatio: 1e9 });
    await rejects(bytes, /ratio/);
    await rejects(bytes, /expands past/, { maxTotalBytes: 1_000_000, maxRatio: 1e9 });
    await rejects(bytes, /too many/, { maxEntries: 3 });
  });
  test('lying about the declared size does not inflate more', async () => {
    const files = new Map([['house.yaml', te.encode('x')], ['z.bin', new Uint8Array(500_000)]]);
    const { bytes } = await packArchive({ house: 'house.yaml', files });
    const dv = new DataView(bytes.buffer);
    // shrink the declared uncompressed size in every header that carries z.bin's 500000
    for (let i = 0; i + 4 <= bytes.length; i++) if (dv.getUint32(i, true) === 500_000) dv.setUint32(i, 100, true);
    await rejects(bytes, /declared size/, { maxRatio: 1e9 });
  });
  test('refuses missing required entries', async () => {
    // an archive without the manifest
    const { bytes } = await packArchive({ house: 'house.yaml', files: project() });
    const t = new TextDecoder('latin1').decode(bytes);
    const c = bytes.slice();
    for (let at = t.indexOf(MANIFEST); at >= 0; at = t.indexOf(MANIFEST, at + 1)) c.set(te.encode('hstudio.bak'), at);
    await rejects(c, /missing hstudio.json/);
    expect(crc32(te.encode('123456789'))).toBe(0xcbf43926);
  });
  test('refuses a newer version, a missing house and a missing listed file', async () => {
    const mk = (m: object) => zipEntries([[MANIFEST, te.encode(JSON.stringify(m))], ['house.yaml', te.encode('a')]]);
    const ok = { format: 'hstudio', version: 1, house: 'house.yaml', files: [] };
    await unpackArchive(await mk(ok));
    await rejects(await mk({ ...ok, version: 2 }), /newer/);
    await rejects(await mk({ ...ok, house: 'nope.yaml' }), /missing required entry/);
    await rejects(await mk({ ...ok, files: [{ path: 'models/a.glb', size: 1 }] }), /missing required entry: models/);
    await rejects(await mk({ ...ok, format: 'zip' }), /not a hstudio/);
    await rejects(await zipEntries([['house.yaml', te.encode('a')], ['.env', te.encode('x')]]), /credentials/);
  });
});

describe('cli pack / unpack', () => {
  test('folder round trip, credentials left out, nothing written on failure', async () => {
    const root = mkdtempSync(join(tmpdir(), 'hs-arch-'));
    const src = join(root, 'proj');
    for (const [p, d] of project()) { mkdirSync(join(src, p, '..'), { recursive: true }); writeFileSync(join(src, p), d); }
    const file = join(root, 'proj.hstudio');
    const log = console.log, warn = console.warn; console.log = () => {}; console.warn = () => {};
    try {
      expect(await runArchive('pack', [src, '--out', file])).toBe(0);
      const dst = join(root, 'out');
      expect(await runArchive('unpack', [file, '--out', dst])).toBe(0);
      // for someone else, as nobody asked for more: no comments, and no path out of the folder (#819)
      expect(readFileSync(join(dst, 'house.yaml'), 'utf8')).toBe('format: 1\nitems:\n  - model: models/chair.glb\n  - model: lib:sofa\n  - map: outside.png\n');
      expect(await runArchive('pack', [src, '--out', file, '--for', 'myself'])).toBe(0);
      expect(await runArchive('unpack', [file, '--out', join(root, 'mine')])).toBe(0);
      expect(readFileSync(join(root, 'mine', 'house.yaml'), 'utf8')).toBe(YAML);
      expect(existsSync(join(root, 'mine', '.env'))).toBe(false);
      expect(existsSync(join(dst, '.env'))).toBe(false);
      expect(readFileSync(join(dst, 'palettes/acme.json'), 'utf8')).toBe('{"vendor":"acme"}');
      // a bad archive writes nothing
      writeFileSync(join(root, 'bad.hstudio'), 'nope');
      const err = console.error; console.error = () => {};
      expect(await runArchive('unpack', [join(root, 'bad.hstudio'), '--out', join(root, 'bad')])).toBe(2);
      console.error = err;
      expect(existsSync(join(root, 'bad'))).toBe(false);
    } finally { console.log = log; console.warn = warn; }
  });
});

describe('location privacy (#411)', () => {
  const house = '# plan for 1 Example Street\nsite:\n  # 1 Example Street, Town\n  geo: {lat: 59.3, lon: 18.0, north_deg: 12}   # exact spot\n  context: n.context.geojson\n  plot: [0, 0, 10, 10]\nname: x\n';
  test('survey control points say where the house is as well: they go, the outline in own metres stays (#384)', async () => {
    const { stripAnyLocation } = await import('../src/io/project-format.ts');
    const text = [
      'house: H', 'site:', '  parcel: {outline: [[0, 0], [30, 0], [30, 25], [0, 25]]}   # drawn',
      '  registration:', '    units: m', '    datum: 41.5', '    controls:',
      '      - {name: A, local: [0, 0], survey: [500100, 6500200]}', '      - {name: B, local: [30, 0], survey: [500130, 6500200]}',
      'floors: []', ''].join('\n');
    const r = stripAnyLocation(text);
    expect(r.removed).toEqual(['site.registration']);
    expect(r.text).not.toMatch(/500100|6500200|41\.5|survey/);
    expect((Bun.YAML.parse(r.text) as any).site).toEqual({ parcel: { outline: [[0, 0], [30, 0], [30, 25], [0, 25]] } });
    expect(r.text).toContain('# drawn');
  });
  test('stripLocation removes keys and their comments, reports the context file', async () => {
    const { stripLocation } = await import('../src/io/project-format.ts');
    const r = stripLocation(house);
    expect(r.removed).toEqual(['site.geo', 'site.context']);
    expect(r.contextFile).toBe('n.context.geojson');
    expect(r.text).toContain('plan for 1 Example Street');
    expect(r.text).toContain('plot');
    expect(r.text).not.toMatch(/59\.3|exact spot|Town|context/);
  });
  test('pack leaves coordinates out unless --location; build --share has none in twin.json', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'loc-'));
    const src = join(dir, 'house.yaml');
    writeFileSync(src, readFileSync('test/fixtures/editor/house.yaml', 'utf8').replace(/^site: \{/m, 'site: {geo: {lat: 59.3, lon: 18.0}, context: n.context.geojson, '));
    writeFileSync(join(dir, 'n.context.geojson'), '{"type":"FeatureCollection","features":[]}');
    mkdirSync(join(dir, 'house.alts'), { recursive: true });
    writeFileSync(join(dir, 'house.alts', 'b.yaml'), 'name: b\ncreated: x\nbase:\n  revision: r\n  text: "site: {latitude: 59.3, longitude: 18.0}\\n"\nops:\n  - {op: site.set, latitude: 59.3}\n');
    for (const [flag, has] of [[[], false], [['--location'], true]] as const) {
      const out = join(dir, `a${has}.hstudio`);
      expect(await runArchive('pack', [src, '--out', out, ...flag])).toBe(0);
      const u = await unpackArchive(new Uint8Array(readFileSync(out)));
      expect(new TextDecoder().decode(u.files.get('house.yaml')!).includes('59.3')).toBe(has);
      expect(u.files.has('n.context.geojson')).toBe(has);
      expect(new TextDecoder().decode(u.files.get('house.alts/b.yaml') ?? new Uint8Array()).includes('59.3')).toBe(has);
    }
    const { build } = await import('../src/build.ts');
    const { loadHouse } = await import('../src/core/index.ts');
    const { stripLocation } = await import('../src/io/project-format.ts');
    const text = readFileSync(src, 'utf8');
    const twinOf = async (t: string) => (await build(loadHouse(t, { dir, lenient: true }).house, { readFile: async () => new TextEncoder().encode('{"type":"FeatureCollection","features":[]}') })).twin as any;
    expect(JSON.stringify((await twinOf(text)).site.geo)).toContain('59.3');
    expect((await twinOf(stripLocation(text).text)).site.geo).toBeUndefined();
  });
});
