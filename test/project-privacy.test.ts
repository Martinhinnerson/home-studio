// Exports never include private files (#398 step 6): referencedFiles, the export reader, publish drafts.
import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { referencedFiles } from '../src/io/project-deps.ts';
import { exportReader } from '../src/io/project.ts';
import { makeDraft } from '../src/cli/publish.ts';
import { applyPlan, makePlan } from '../src/io/publish-flow.ts';
import { planHash } from '../src/core/publish-plan.ts';

const floor = (id: string, z: number, image: string) => `  - id: ${id}\n    z: ${z}\n    walls: [{from: [0, 0], to: [4, 0]}]\n    rooms: []\n    underlay: {image: ${image}, at: [0, 0], width: 5}\n`;
function project() {
  const root = join(realpathSync(mkdtempSync(join(tmpdir(), 'hs-priv-'))), 'Demo.hstudio');
  for (const d of ['private', 'assets/references']) mkdirSync(join(root, d), { recursive: true });
  writeFileSync(join(root, 'project.yaml'), 'format: home-studio-project\nversion: 1\nid: demo\n');
  writeFileSync(join(root, 'private', 'photo.png'), 'secret');
  writeFileSync(join(root, 'assets', 'references', 'plan.png'), 'plan');
  symlinkSync(join(root, 'private', 'photo.png'), join(root, 'assets', 'references', 'link.png'));
  writeFileSync(join(root, 'house.yaml'), 'house: Demo\nsite: {ground: false}\nfloors:\n' +
    floor('a', 0, 'assets/references/plan.png') + floor('b', 3, 'private/photo.png') + floor('c', 6, 'assets/references/link.png'));
  return root;
}

describe('exports leave private files out', () => {
  test('referencedFiles marks private paths unsafe', () => {
    const refs = referencedFiles({ a: 'private/x.png', b: 'Private/y.png', c: 'villa.measure/photos/p.jpg', d: 'history/z.json', e: 'models/m.glb' });
    expect(refs.map((r) => r.safe)).toEqual([false, false, false, false, true]);
  });
  test('the export reader refuses private files and links into private/', async () => {
    const root = project(), read = exportReader(join(root, 'house.yaml'), async () => new Uint8Array([1]));
    expect(await read('assets/references/plan.png')).toEqual(new Uint8Array([1]));
    await expect(read('private/photo.png')).rejects.toThrow(/private/);
    await expect(read('assets/references/link.png')).rejects.toThrow(/private/);
    await expect(read('../elsewhere.png')).rejects.toThrow(/outside/);
    expect(await read('library:models/x.glb')).toEqual(new Uint8Array([1]));
  });
  test('and does so for a loose house file, not in a project folder (#644)', async () => {
    const root = project();
    rmSync(join(root, 'project.yaml'));
    const read = exportReader(join(root, 'house.yaml'), async () => new Uint8Array([1]));
    expect(await read('assets/references/plan.png')).toEqual(new Uint8Array([1]));
    for (const p of ['private/photo.png', 'Private/photo.png', 'assets/references/link.png', 'history/a.glb']) await expect(read(p)).rejects.toThrow(/private/);
  });
  test('a publish draft holds no private file and strips the leading assets/', async () => {
    const root = project(), d = await makeDraft(root + '/house.yaml');
    const names = [...d.files.keys()];
    expect(names).toContain('assets/references/plan.png');
    expect(names.some((n) => n.includes('photo') || n.includes('link'))).toBe(false);
    expect(d.skipped).toEqual(['private/photo.png', 'assets/references/link.png']);
    for (const b of d.files.values()) expect(new TextDecoder().decode(b)).not.toBe('secret');
  });
  test('applyPlan refuses a draft that names a private file', async () => {
    const files = new Map([['assets/private/x.png', new Uint8Array([1])]]);
    const d = { manifest: { format: 'home-studio-publish', buildId: 'b', version: 'b-1', at: '', files: [{ path: 'assets/private/x.png', size: 1, sha256: 'x' }], bindings: [], requires: { apiVersion: 1, version: '1.0.0' } }, files } as never;
    const t = { readActive: async () => null, readManifest: async () => null, cleanStaging: async () => {}, stagedFiles: async () => [], putFile: async () => { throw new Error('uploaded'); } } as never;
    const plan = await makePlan(t, d);
    await expect(applyPlan(t, d, planHash(plan))).rejects.toThrow(/private file/);
  });
});
