// The 1½-storey template (#891) across its sizes: the check finds nothing, it builds, nothing upstairs stands up
// into the sloping ceiling, and there is room to stand on the stair's far landing under the roof.
import { expect, test } from 'bun:test';
import { join, resolve } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { planHouse } from '../src/core/templates.ts';
import { inspectHouse } from '../src/core/inspect/index.ts';
import { build } from '../src/build.ts';
import { CATALOGUE } from '../src/app/catalogue.ts';

const LIBRARY = resolve(import.meta.dir, '../library');
const readFile = async (p: string) => new Uint8Array(await Bun.file(p.startsWith('library:') ? join(LIBRARY, p.slice(8)) : p).arrayBuffer());
const nominal = (type: string) => CATALOGUE.find((c) => c.type === type)?.size;
/** How high the things the template puts upstairs stand, where the file does not say. */
const TALL: Record<string, number> = { bed: 0.9, desk: 0.76, chair: 1.0, bathtub: 0.6, toilet: 0.85, washbasin: 0.95, shower: 2.0 };

const SIZES = [
  { width: 10.5, depth: 7.6, storey_height: 2.4, knee: 1, pitch: 38 },
  { width: 10.5, depth: 7.6, storey_height: 2.7, knee: 1.2, pitch: 45 },
  { width: 11, depth: 8, storey_height: 2.5, knee: 1.1, pitch: 40 },
  { width: 13, depth: 9.5, storey_height: 2.4, knee: 1, pitch: 45 },
  { width: 13, depth: 7.6, storey_height: 2.7, knee: 1.2, pitch: 38 },
  { width: 10.5, depth: 9.5, storey_height: 2.7, knee: 1, pitch: 38 },
];

for (const size of SIZES) {
  test(`1½-storey ${JSON.stringify(size)}`, async () => {
    const loaded = loadHouse(planHouse('one-and-a-half', size).text);
    expect(loaded.warnings).toEqual([]);
    expect(inspectHouse(loaded.house, { nominal }).findings.map((f) => `${f.reason} [${f.ref}]`)).toEqual([]);
    await build(loaded.house, { readFile });   // a dormer or roof window that does not fit is a build error

    const { depth: D, knee, pitch, storey_height: h } = size;
    /** The ceiling upstairs over y: along the roof from both knee walls, flat above the storey's height. */
    const ceiling = (y: number) => Math.min(h, knee + Math.max(0, Math.min(y, D - y)) * Math.tan((pitch * Math.PI) / 180));
    const raw = loaded.document.raw(), [ground, upper] = raw.floors as any[];
    for (const t of upper.furniture) {
      const [w, d, z] = t.size ?? nominal(t.type) ?? [0.6, 0.6], turned = Math.abs(t.rot ?? 0) === 90, half = (turned ? w : d) / 2;
      const room = Math.min(ceiling(t.at[1] - half), ceiling(t.at[1] + half));
      expect([t.name, (z ?? TALL[t.type]) <= room + 1e-9]).toEqual([t.name, true]);
    }

    // the stair: allowed steps, and 2 m clear over the far landing (BBR's free height in a stair)
    const stair = ground.stairs[0], rise = stair.rise as number, [, y0, , y1] = stair.rect;
    const steps = Math.ceil(rise / 0.18 - 1e-9), flight = Math.ceil((steps - 1) / 2);
    expect(rise / steps).toBeLessThanOrEqual(0.2);
    expect(Math.round(((y1 - y0 - stair.landing) / flight) * 1000)).toBeGreaterThanOrEqual(250);
    const landing = (rise * (flight + 1)) / steps;
    expect(rise + ceiling(y1) - landing).toBeGreaterThanOrEqual(2);
    expect(ceiling(y0)).toBeGreaterThanOrEqual(2);        // stepping off at the top
  });
}
