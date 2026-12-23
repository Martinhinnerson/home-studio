// The pure project format (#398 step 3a): projectFiles makes the same folder in the editor and the CLI.
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseManifest, ProjectError, projectFiles, relinkAssets } from '../src/io/project-format.ts';
import { createProject } from '../src/io/project.ts';

const HOUSE = `# my house
house: Demo
floors:
  - id: ground
    z: 0
    items:
      - {type: model, model: models/chair.glb}   # the chair
      - {type: model, model: lib:sofa}
      - {type: model, model: models/missing.glb}
`;
const td = new TextDecoder();

describe('project format', () => {
  test('the module has no node imports', () => {
    expect(readFileSync(join(import.meta.dir, '../src/io/project-format.ts'), 'utf8')).not.toMatch(/from 'node:/);
  });
  test('manifest errors carry a stable code and field', () => {
    const code = (t: string) => { try { parseManifest(t); } catch (e) { return e instanceof ProjectError ? [e.code, e.field, e.value] : e; } };
    expect(code('format: home-studio-project\nversion: 3\nid: x\n')).toEqual(['newer', 'version', 3]);
    expect(code('format: home-studio-project\nversion: 1\n')).toEqual(['no-id', 'id', undefined]);
    expect(code(': [')).toEqual(['not-yaml', undefined, undefined]);
  });
  test('projectFiles: manifest with a uuid, folders, assets under assets/, given references relinked, comments kept', () => {
    const files = projectFiles({ name: 'Demo', houseText: HOUSE, assets: new Map([['models/chair.glb', new Uint8Array([1, 2])]]) });
    expect(files.map((f) => f.path)).toEqual(['alts/', 'assets/', 'private/', 'history/', 'project.yaml', '.gitignore', 'assets/models/chair.glb', 'house.yaml']);
    const m = parseManifest(td.decode(files[4].bytes)).manifest;
    expect(m.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(m.name).toBe('Demo');
    const house = td.decode(files.at(-1)!.bytes);
    expect(house).toContain('model: assets/models/chair.glb}   # the chair');
    expect(house).toContain('model: models/missing.glb');      // not given: left alone
    expect(house).toContain('model: lib:sofa');
    expect(td.decode(files[5].bytes)).toContain('private/\nhistory/\n');
    expect(relinkAssets(house, 'out').text).toBe(HOUSE);
  });
  test('createProject writes those files; an empty lot by default; refuses a non-empty folder', async () => {
    const d = join(realpathSync(mkdtempSync(join(tmpdir(), 'hs-projfmt-'))), 'New.hstudio');
    const p = await createProject(d, { name: 'New' });
    expect(p.kind).toBe('folder');
    expect(readdirSync(d).sort()).toEqual(['.gitignore', 'alts', 'assets', 'history', 'house.yaml', 'private', 'project.yaml']);
    expect(readFileSync(join(d, 'house.yaml'), 'utf8')).toContain('plot: [-12, -10, 12, 10]');
    await expect(createProject(d, { name: 'New' })).rejects.toThrow(/not empty/);
  });
});
