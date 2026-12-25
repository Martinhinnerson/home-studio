import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { CATALOGUE } from '../src/app/catalogue.ts';
import { thumbUrl } from '../src/app/thumbs.ts';
import { OUT, SIZE, chromeAvailable, entries, readIndex, renderAll, stale } from '../tools/thumbs/thumbs.ts';

const exists = (f: string) => Bun.file(join(OUT, f)).exists();

const hasChrome = await chromeAvailable();                             // starts and closes Chrome once

describe('thumbnails', () => {
  test('index.json has an image for every catalogue entry and kit model, and nothing else', async () => {
    const all = await entries(), index = await readIndex();
    expect(Object.keys(index.thumbs).sort()).toEqual(all.map(e => e.id).sort());
    for (const c of CATALOGUE) expect(index.thumbs[c.type]).toBeDefined();
    for (const [id, e] of Object.entries(index.thumbs)) {
      expect(await exists(e.file), id).toBe(true);
      expect(e.size).toBe(SIZE);
      expect(e.bytes).toBeGreaterThan(500);
      expect(Bun.file(join(OUT, e.file)).size).toBe(e.bytes);
    }
  });

  test('no stray image files', async () => {
    const index = await readIndex();
    const files = new Set(Object.values(index.thumbs).map(e => e.file));
    const { readdir } = await import('node:fs/promises');
    const found = (await readdir(OUT, { recursive: true })).filter(f => /\.(webp|png)$/.test(f));
    expect(found.filter(f => !files.has(f))).toEqual([]);
  });

  // The committed hashes follow the builder's source, which other work changes: so these build their own index.
  async function fresh() {
    const all = await entries(), index = await readIndex();
    const first = await stale(all, { version: 1, size: SIZE, thumbs: {} }, async () => true);
    for (const { entry, hash } of first) index.thumbs[entry.id] = { ...index.thumbs[entry.id], file: index.thumbs[entry.id].file, size: SIZE, bytes: 1, hash };
    return { all, index };
  }

  test('up to date: nothing is drawn again', async () => {
    const { all, index } = await fresh();
    expect((await stale(all, index, exists)).map(s => s.entry.id)).toEqual([]);
  });

  test('a changed input, or a missing image, makes an entry stale', async () => {
    const { all, index } = await fresh();
    const changed = structuredClone(index);
    changed.thumbs.sofa.hash = 'x';
    expect((await stale(all, changed, exists)).map(s => s.entry.id)).toEqual(['sofa']);
    const gone = async (f: string) => f !== index.thumbs.plant.file && exists(f);
    expect((await stale(all, index, gone)).map(s => s.entry.id)).toEqual(['plant']);
    expect((await stale([...all, { id: 'new', file: 'new', item: { type: 'box' } }], index, exists)).map(s => s.entry.id)).toEqual(['new']);
  });

  test('thumbUrl', () => {
    expect(thumbUrl('sofa')).toMatch(/^library\/thumbs\/sofa\.(webp|png)\?v=[0-9a-f]{8}$/);
    expect(thumbUrl('kenney:loungeSofa')).toMatch(/^library\/thumbs\/kenney\/loungeSofa\./);
    expect(thumbUrl('nope')).toBeNull();
    expect(thumbUrl('toString')).toBeNull();
  });

  test.skipIf(!hasChrome)('renders one entry in Chrome (needs Chrome)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'thumbs-'));
    try {
      const all = await entries(), index = { version: 1 as const, size: SIZE, thumbs: {} };
      await renderAll([{ entry: all.find(e => e.id === 'sofa')!, hash: 'h' }], index, () => {}, dir);
      const e = (index.thumbs as any).sofa, bytes = await Bun.file(join(dir, e.file)).bytes();
      expect(bytes.length).toBeGreaterThan(500);
      expect(Buffer.from(bytes.subarray(0, 4)).toString()).toBe('RIFF');
    } finally { await rm(dir, { recursive: true, force: true }); }
  }, 60000);
});
