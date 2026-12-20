import { expect, test } from 'bun:test';
import { DiskConflict, readHouse, save } from '../src/app/files.ts';

function mockFile() {
  let text = 'house: A';
  const handle = {
    name: 'house.yaml',
    getFile: async () => ({ text: async () => text }),
    isSameEntry: async (other: any) => other.getFile === handle.getFile,
    createWritable: async () => {
      let staged: string;
      return { write: async (value: string) => { staged = value; }, close: async () => { text = staged; } };
    },
  } as unknown as FileSystemFileHandle;
  return { source: { handle, name: handle.name, label: handle.name, readFile: async () => new Uint8Array() },
    edit: (value: string) => { text = value; }, get: () => text };
}

test('external change requires approval for the exact disk version, including during Save As', async () => {
  const { source, edit, get } = mockFile();
  await readHouse(source.handle);
  edit('house: B');
  await expect(save(source, 'local')).rejects.toBeInstanceOf(DiskConflict);
  await expect(save(source, 'local', true, { pick: async () => ({ ...source.handle }), download() {} })).rejects.toBeInstanceOf(DiskConflict);
  expect(get()).toBe('house: B');
  edit('house: C');
  await expect(save(source, 'local', false, { overwriteVersion: 'house: B', download() {} })).rejects.toBeInstanceOf(DiskConflict);
  expect(get()).toBe('house: C');
  await save(source, 'local', false, { overwriteVersion: 'house: C', download() {} });
  await save(source, 'local2');
  expect(get()).toBe('local2');
});

test('save copy leaves original untouched and a rejected reload keeps conflict active', async () => {
  const { source, edit, get } = mockFile();
  const copy = mockFile();
  await readHouse(source.handle);
  edit('outside change');
  await readHouse(source.handle, () => false);
  await expect(save(source, 'local')).rejects.toBeInstanceOf(DiskConflict);
  await save(source, 'local', true, { pick: async () => copy.source.handle, download() {} });
  expect(copy.get()).toBe('local');
  expect(get()).toBe('outside change');
  expect(await readHouse(source.handle, () => true)).toBe('outside change');
  await save(source, 'merged');
  expect(get()).toBe('merged');
});
