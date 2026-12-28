// Viewer compatibility fixtures: ha-home-studio's public example houses (copied here as house.yaml), built
// on demand. The built house.glb files are about 1.9 MB (bungalow) and 2.5 MB (small-villa), too large to
// commit, so tests build them in memory (about 0.1-0.2 s each).
//
//   bun test/fixtures/viewer/build.ts [out dir]   writes <out>/<house>/{house.glb,twin.json}
//                                                 (default out/viewer-fixtures, ignored by git)

import { join } from 'node:path';
import { loadHouse } from '../../../src/core/index.ts';
import { build, writeHouseGlb } from '../../../src/build.ts';
import type { Twin } from '../../../src/viewer/contract.ts';

export const VIEWER_HOUSES = ['bungalow', 'small-villa'] as const;
export type ViewerHouse = typeof VIEWER_HOUSES[number];

const DIR = import.meta.dir;
const ROOT = join(DIR, '../../..');
const AT = new Date('2026-01-01T12:00:00Z');   // a fixed build time: the same bytes every run

function reader(dir: string) {
  return async (p: string): Promise<Uint8Array> => {
    const f = Bun.file(p.startsWith('library:') ? join(ROOT, 'library', p.slice(8)) : join(dir, p));
    if (!(await f.exists())) throw new Error(`no file ${p}`);
    return new Uint8Array(await f.arrayBuffer());
  };
}

export interface ViewerFixture { name: ViewerHouse; glb: Uint8Array; twin: Twin }

const cache = new Map<string, Promise<ViewerFixture>>();

/** house.glb (bytes) and twin.json (parsed) of one example, built once per process. */
export function viewerFixture(name: ViewerHouse): Promise<ViewerFixture> {
  let p = cache.get(name);
  if (!p) {
    p = (async () => {
      const dir = join(DIR, name);
      const { house } = loadHouse(await Bun.file(join(dir, 'house.yaml')).text(), { dir, lenient: true });
      const r = await build(house, { readFile: reader(dir), now: AT });
      return { name, glb: writeHouseGlb(r), twin: JSON.parse(JSON.stringify(r.twin)) as Twin };
    })();
    cache.set(name, p);
  }
  return p;
}

if (import.meta.main) {
  const out = process.argv[2] ?? join(ROOT, 'out/viewer-fixtures');
  for (const h of VIEWER_HOUSES) {
    const f = await viewerFixture(h);
    await Bun.write(join(out, h, 'house.glb'), f.glb);
    await Bun.write(join(out, h, 'twin.json'), JSON.stringify(f.twin, null, 1));
    console.log(`${h}: house.glb ${Math.round(f.glb.byteLength / 1024)} kB, twin.json build ${f.twin.build?.id} -> ${join(out, h)}`);
  }
}
