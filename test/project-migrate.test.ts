// project new|info|migrate|unmigrate and folder archives (#398 steps 3-5).
import { describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unpackArchive } from '../src/io/archive.ts';

const MAIN = join(import.meta.dir, '../src/cli/main.ts');
const cli = (...a: string[]) => {
  const r = Bun.spawnSync([process.execPath, MAIN, ...a], { stdout: 'pipe', stderr: 'pipe' });
  return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
};
const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'hs-migrate-')));
const HOUSE = `# Villa: a loose house
house: Villa
site: {ground: false}
floors:
  - id: main
    z: 0
    walls: [{from: [0, 0], to: [4, 0]}]
    rooms: []
    underlay: {image: references/plan.png, at: [0, 0], width: 5}   # traced from the plan
`;
/** Every file under `dir`, relative, with its bytes as text. */
const tree = (dir: string, rel = ''): Record<string, string> => Object.assign({}, ...readdirSync(join(dir, rel), { withFileTypes: true }).map((e) => {
  const r = rel ? `${rel}/${e.name}` : e.name;
  return e.isDirectory() ? tree(dir, r) : { [r]: readFileSync(join(dir, r), 'utf8') };
}));
function loose() {
  const d = join(tmp(), 'v');
  mkdirSync(join(d, 'references'), { recursive: true });
  mkdirSync(join(d, 'villa.measure', 'photos'), { recursive: true });
  writeFileSync(join(d, 'villa.yaml'), HOUSE);
  writeFileSync(join(d, 'references', 'plan.png'), 'plan');
  writeFileSync(join(d, 'villa.records.yaml'), 'records: {}\n');
  writeFileSync(join(d, 'villa.measure', 'photos', 'a.jpg'), 'photo');
  return d;
}

describe('project migrate round trip', () => {
  test('migrate -> build -> pack -> unpack -> unmigrate gives the loose files back byte for byte', () => {
    const d = loose();
    expect(cli('alt', 'create', join(d, 'villa.yaml'), 'wider').code).toBe(0);
    const before = tree(d);
    const proj = join(d, 'Villa.hstudio');
    const m = cli('project', 'migrate', join(d, 'villa.yaml'), '--to', proj);
    expect(m.code).toBe(0);
    expect(readFileSync(join(proj, 'house.yaml'), 'utf8')).toBe(before['villa.yaml'].replace('references/plan.png', 'assets/references/plan.png'));
    expect(readFileSync(join(proj, 'private', 'records.yaml'), 'utf8')).toBe('records: {}\n');
    expect(readFileSync(join(proj, 'alts', 'wider.yaml'), 'utf8')).toContain('assets/references/plan.png');
    expect(cli('alt', 'list', proj).out).toContain('wider');
    expect(cli('alt', 'list', proj, '--json').out).not.toContain('"stale": true');
    expect(cli('build', proj).code).toBe(0);
    expect(existsSync(join(proj, 'out', 'house.glb'))).toBe(true);

    const zip = join(d, 'Villa-x.hstudio');
    expect(cli('pack', proj, '--out', zip).out).toContain('left out (private, --private packs it): private/');
    const back = join(tmp(), 'Villa.hstudio');
    expect(cli('unpack', zip, '--out', back).code).toBe(0);
    expect(existsSync(join(back, 'private'))).toBe(true);           // the folder layout, private/ empty
    expect(readdirSync(join(back, 'private'))).toEqual([]);
    expect(existsSync(join(back, 'out'))).toBe(false);

    const restored = join(tmp(), 'loose');
    const u = cli('project', 'unmigrate', proj, '--to', restored);
    expect(u.code).toBe(0);
    expect(tree(restored)).toEqual(Object.fromEntries(Object.entries(before)));
    // unmigrate into the original folder: the same bytes are there already, so nothing clashes
    const index = () => JSON.parse(readFileSync(join(d, 'villa.history', 'index.json'), 'utf8')).snapshots.map((s: any) => s.reason);
    expect(index()).toEqual(['before-command', 'before-migrate']);
    expect(cli('project', 'unmigrate', proj).code).toBe(0);
    expect(index()).toEqual(['before-command', 'before-migrate']);      // its own versions stay
    // a version only the project has comes along
    expect(cli('snapshot', proj, 'create', '--name', 'mine').code).toBe(0);
    expect(cli('project', 'unmigrate', proj).code).toBe(0);
    expect(index()).toEqual(['before-command', 'before-migrate', 'manual']);
  });
});

describe('project commands', () => {
  test('new makes an empty lot that checks; info lists it; .gitignore keeps private/ out', () => {
    const d = join(tmp(), 'Cabin.hstudio');
    expect(cli('project', 'new', d).code).toBe(0);
    expect(cli('check', d).code).toBe(0);
    const i = JSON.parse(cli('project', 'info', d, '--json').out);
    expect([i.kind, i.house, i.manifest.name, i.private.files, i.warnings]).toEqual(['folder', 'house.yaml', 'Cabin', 0, []]);
    expect(readFileSync(join(d, '.gitignore'), 'utf8')).toMatch(/^private\/$/m);
    writeFileSync(join(d, '.gitignore'), 'out/\n');
    expect(JSON.parse(cli('project', 'info', d, '--json').out).warnings).toEqual(['.gitignore does not list private/']);
    expect(cli('project', 'new', d).out).toContain('not empty');
  });
  test('migrate: dry run writes nothing; a symlink or a non-empty target is refused', () => {
    const d = loose();
    expect(cli('project', 'migrate', join(d, 'villa.yaml'), '--dry-run').out).toContain('villa.records.yaml -> private/records.yaml');
    expect(existsSync(join(d, 'villa.hstudio'))).toBe(false);
    mkdirSync(join(d, 'Busy.hstudio')); writeFileSync(join(d, 'Busy.hstudio', 'x'), '');
    expect(cli('project', 'migrate', join(d, 'villa.yaml'), '--to', join(d, 'Busy.hstudio')).out).toContain('not empty');
    symlinkSync(join(d, 'villa.records.yaml'), join(d, 'references', 'link.png'));
    const r = cli('project', 'migrate', join(d, 'villa.yaml'));
    expect([r.code, r.out]).toEqual([2, expect.stringContaining('symbolic link')]);
  });
  test('pack names the archive by date beside the folder, marks the manifest; unpack never writes over its archive', async () => {
    const d = join(tmp(), 'Shed.hstudio');
    cli('project', 'new', d);
    writeFileSync(join(d, 'history', 'snap.yaml'), 'x');
    const out = cli('pack', d, '--history');
    expect(out.code).toBe(0);
    const zip = join(d, '..', `Shed-${new Date().toISOString().slice(0, 10)}.hstudio`);
    const { manifest, files } = await unpackArchive(new Uint8Array(readFileSync(zip)));
    expect([manifest.project, manifest.history, manifest.private]).toEqual(['project.yaml', true, undefined]);
    expect(files.has('history/snap.yaml')).toBe(true);
    expect(cli('unpack', zip, '--out', zip, '--force').out).toContain('is the archive itself');
  });
  test('publish names a file outside the project folder', () => {
    const d = join(tmp(), 'Out.hstudio');
    cli('project', 'new', d);
    writeFileSync(join(d, '..', 'plan.png'), 'p');
    mkdirSync(join(d, 'assets', 'references'));
    symlinkSync(join(d, '..', 'plan.png'), join(d, 'assets', 'references', 'plan.png'));
    writeFileSync(join(d, 'house.yaml'), HOUSE.replace('references/plan.png', 'assets/references/plan.png'));
    expect(cli('publish', d, 'plan', '--target', `dir:${join(d, '..', 'ha')}`).out).toContain('left out of the draft: assets/references/plan.png is outside the project folder; move it into assets/');
  });

  test('site.context (#740): migrate copies it, pack leaves it out without --location, check and info warn when it is missing, unmigrate restores it', async () => {
    const d = loose();
    const house = HOUSE.replace('site: {ground: false}', 'site: {ground: false, geo: {lat: 59.3, lon: 18.0}, context: villa.context.geojson}');
    writeFileSync(join(d, 'villa.yaml'), house);
    // missing: check and info warn, migrate lists it as not found
    const miss = cli('check', join(d, 'villa.yaml'));
    expect(miss.out).toContain('site.context file villa.context.geojson is missing');
    expect(cli('project', 'info', join(d, 'villa.yaml')).out).toContain('site.context file villa.context.geojson is missing');
    writeFileSync(join(d, 'villa.context.geojson'), '{"type":"FeatureCollection","features":[]}');
    expect(cli('check', join(d, 'villa.yaml')).out).not.toContain('site.context file');
    const proj = join(d, 'Villa.hstudio');
    const m = cli('project', 'migrate', join(d, 'villa.yaml'), '--to', proj);
    expect(m.code).toBe(0);
    expect(m.out).toContain('villa.context.geojson -> villa.context.geojson');
    expect(readFileSync(join(proj, 'villa.context.geojson'), 'utf8')).toBe('{"type":"FeatureCollection","features":[]}');
    expect(readFileSync(join(proj, 'house.yaml'), 'utf8')).toContain('context: villa.context.geojson');
    expect(cli('project', 'info', proj).out).not.toContain('site.context file');
    const zip = join(d, 'p.hstudio');
    const p = cli('pack', proj, '--out', zip);
    expect(p.out).toContain('villa.context.geojson');
    expect(p.out).toContain('left out (location');
    expect([...(await unpackArchive(new Uint8Array(readFileSync(zip)))).files.keys()]).not.toContain('villa.context.geojson');
    expect(cli('pack', proj, '--out', join(d, 'q.hstudio'), '--location').code).toBe(0);
    expect([...(await unpackArchive(new Uint8Array(readFileSync(join(d, 'q.hstudio'))))).files.keys()]).toContain('villa.context.geojson');
    // unmigrate puts it back
    const back = join(tmp(), 'back');
    expect(cli('project', 'unmigrate', proj, '--to', back).code).toBe(0);
    expect(readFileSync(join(back, 'villa.context.geojson'), 'utf8')).toBe('{"type":"FeatureCollection","features":[]}');
  });
});
