// Project resolver (#398): loose parity, folder layout, manifest checks, isPrivatePath, pack's private listing.
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { houseArg, isPrivatePath, manifestText, openProject, parseManifest, ProjectError } from '../src/io/project.ts';
import { sidecarPath as recordsPath } from '../src/io/records-path.ts';
import { sidecarPath as measurePath } from '../src/core/measure.ts';
import { altDir } from '../src/core/alternatives.ts';
import { photosDir } from '../src/core/measure-photos.ts';
import { housePalettesDir } from '../src/cli/palette.ts';
import { proposalDir } from '../src/cli/proposal-store.ts';
import { runArchive } from '../src/cli/archive.ts';
import { unpackArchive } from '../src/io/archive.ts';

const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'hs-project-')));
const MANIFEST = 'format: home-studio-project\nversion: 1\nid: 0b6f1c1e-demo\nname: Demo\n';
const folder = () => {
  const root = join(tmp(), 'Demo.hstudio');
  mkdirSync(join(root, 'private'), { recursive: true });
  writeFileSync(join(root, 'project.yaml'), MANIFEST);
  writeFileSync(join(root, 'house.yaml'), 'floors: []\n');
  return root;
};

describe('openProject', () => {
  test('loose houses keep every sidecar path as before', () => {
    const p = openProject('/a/b.yml');
    expect(p.kind).toBe('loose');
    expect([p.paths.records, p.paths.alts, p.paths.measure, p.paths.photos, p.paths.palettes, p.paths.proposals])
      .toEqual(['/a/b.records.yaml', '/a/b.alts', '/a/b.measure.yaml', '/a/b.measure/photos', '/a/palettes', '/a/.home-studio/proposals']);
    expect(recordsPath('x/house.yaml')).toBe('x/house.records.yaml');   // relative stays relative
    expect([measurePath('/a/h.yaml'), altDir('/a/h.yaml'), photosDir('/a/h.yaml'), housePalettesDir('/a/h.yaml')])
      .toEqual(['/a/h.measure.yaml', '/a/h.alts', '/a/h.measure/photos', '/a/palettes']);
  });
  test('a folder, or a file inside it, gives the folder layout', () => {
    const root = folder();
    const p = openProject(root);
    expect(p.kind).toBe('folder');
    expect(p.housePath).toBe(join(root, 'house.yaml'));
    expect(p.manifest!.name).toBe('Demo');
    expect([p.paths.records, p.paths.alts, p.paths.photos, p.paths.palettes]).toEqual([
      join(root, 'private/records.yaml'), join(root, 'alts'), join(root, 'private/measure/photos'), join(root, 'assets/palettes')]);
    mkdirSync(join(root, 'alts'));
    expect(openProject(join(root, 'alts', 'x.yaml')).root).toBe(root);
    expect(recordsPath(join(root, 'house.yaml'))).toBe(join(root, 'private/records.yaml'));
    expect(proposalDir(join(root, 'house.yaml'))).toBe(join(root, '.home-studio/proposals'));
    expect(houseArg(root)).toBe(join(root, 'house.yaml'));
  });
  test('manifest: required keys, newer version refused, unknown keys kept with a warning', () => {
    expect(() => parseManifest('format: other\nversion: 1\nid: x\n')).toThrow(ProjectError);
    expect(() => parseManifest('format: home-studio-project\nversion: 1\n')).toThrow(/id is required/);
    expect(() => parseManifest('format: home-studio-project\nversion: 2\nid: x\n')).toThrow(/version 2/);
    expect(() => parseManifest(MANIFEST + 'house: ../x.yaml\n')).toThrow(/inside the folder/);
    const { manifest, warnings } = parseManifest(MANIFEST + 'location: {lat: 1}\nlater: 3\n');
    expect(manifest.house).toBe('house.yaml');
    expect(manifest.later).toBe(3);
    expect(warnings).toHaveLength(2);
    expect(parseManifest(manifestText(manifest)).manifest).toEqual(manifest);
  });
});

describe('isPrivatePath', () => {
  test('folder: private/ and history/, any case; symlinks are followed', () => {
    const root = folder(), p = openProject(root), outside = tmp();
    writeFileSync(join(outside, 'secret.txt'), 'x');
    writeFileSync(join(root, 'private', 'records.yaml'), '{}');
    mkdirSync(join(root, 'assets'));
    symlinkSync(join(outside, 'secret.txt'), join(root, 'assets', 'out.txt'));
    symlinkSync(join(root, 'private'), join(root, 'assets', 'in'));
    expect(isPrivatePath(p, 'private/records.yaml')).toBe(true);
    expect(isPrivatePath(p, 'Private/Records.yaml')).toBe(true);
    expect(isPrivatePath(p, 'HISTORY/a.yaml')).toBe(true);
    expect(isPrivatePath(p, 'assets/out.txt')).toBe(true);           // leads out of the folder
    expect(isPrivatePath(p, 'assets/in/records.yaml')).toBe(true);   // leads into private/
    expect(isPrivatePath(p, '../x.glb')).toBe(true);
    expect(isPrivatePath(p, 'assets/models/a.glb')).toBe(false);
    expect(isPrivatePath(p, 'alts/a.yaml')).toBe(false);
  });
  test('loose: the private sidecars of any house in the folder', () => {
    const p = openProject(join(tmp(), 'villa.yaml'));
    for (const f of ['villa.records.yaml', 'villa.measure.yaml', 'villa.measure/photos/a.jpg', 'villa.links.json', 'Other.Records.yaml', 'villa.history/1.yaml'])
      expect(isPrivatePath(p, f)).toBe(true);
    for (const f of ['villa.yaml', 'villa.alts/a.yaml', 'models/a.glb']) expect(isPrivatePath(p, f)).toBe(false);
  });
});

describe('pack', () => {
  const run = async (src: string, out: string, ...extra: string[]) => {
    const log: string[] = [], orig = console.log;
    console.log = (...a: unknown[]) => { log.push(a.join(' ')); };
    try { expect(await runArchive('pack', [src, '--out', out, ...extra])).toBe(0); } finally { console.log = orig; }
    return { log: log.join('\n'), names: [...(await unpackArchive(new Uint8Array(readFileSync(out)))).files.keys()].sort() };
  };
  test('loose: leaves out records, measure log and photos, keeps alternatives, says what it left out', async () => {
    const dir = tmp();
    writeFileSync(join(dir, 'house.yaml'), 'floors: []\n');
    writeFileSync(join(dir, 'house.records.yaml'), '{}');
    writeFileSync(join(dir, 'house.measure.yaml'), '');
    mkdirSync(join(dir, 'house.measure', 'photos'), { recursive: true });
    writeFileSync(join(dir, 'house.measure', 'photos', 'a.jpg'), 'x');
    mkdirSync(join(dir, 'house.alts'));
    writeFileSync(join(dir, 'house.alts', 'b.yaml'), 'name: b\n');
    const { log, names } = await run(join(dir, 'house.yaml'), join(tmp(), 'a.hstudio'));
    expect(names).toEqual(['house.alts/b.yaml', 'house.yaml', 'hstudio.json']);
    expect(log).toContain('left out (private, --private packs it): house.records.yaml');
    expect(log).toContain('house.measure/ (1 file)');
    expect((await run(join(dir, 'house.yaml'), join(tmp(), 'b.hstudio'), '--private')).names).toContain('house.records.yaml');
  });
  test('folder: leaves out private/', async () => {
    const root = folder();
    writeFileSync(join(root, 'private', 'records.yaml'), '{}');
    const { log, names } = await run(root, join(tmp(), 'c.hstudio'));
    expect(names).toEqual(['house.yaml', 'hstudio.json', 'project.yaml']);
    expect(log).toContain('private/ (1 file)');
  });
});
