// #904: at an inner corner the façade layer of each wall stops at the other wall, instead of going on 4 cm past its
// inner face into the room. Outer corners still close.
import { expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { build } from '../src/build.ts';

type P = [number, number];
// An L with its notch at the north east: the inner corner is at (3, 3)
const L: P[] = [[0, 0], [10, 0], [10, 3], [3, 3], [3, 8], [0, 8]];

async function skins(pts: P[], turn = (p: P): P => p) {
  const walls = pts.map((p, i) => `      - {from: [${turn(p)}], to: [${turn(pts[(i + 1) % pts.length]!)}], outer: true}`).join('\n');
  const { house } = loadHouse(`house: T
floors:
  - id: main
    z: 0
    facade: render
    walls:
${walls}
    rooms: []
`, { lenient: true });
  const built = await build(house, { lenient: true } as never);
  return (Object.values(built.building.floors as object) as any[]).flatMap((f) => f.walls ?? []).filter((w: any) => w.kind === 'skin') as { side: string; rect: number[] }[];
}

/** Whether a layer reaches into the rect (x0, y0, x1, y1). */
const into = (s: { rect: number[] }, [x0, y0, x1, y1]: number[]) => s.rect[0]! < x1! && s.rect[2]! > x0! && s.rect[1]! < y1! && s.rect[3]! > y0!;

// the four turns of the L, so each compass side meets an inner corner at either end
for (const quarter of [0, 1, 2, 3]) {
  const turn = ([x, y]: P): P => ([[x, y], [-y, x], [-x, -y], [y, -x]] as P[])[quarter]!;
  test(`the L turned ${quarter * 90}°: no façade past the walls at the inner corner, outer corners closed`, async () => {
    const list = await skins(L, turn);
    expect(list.length).toBe(6);
    // inside the house, just beyond the inner faces of the two walls of the notch
    const box = (a: P, b: P) => { const [p, q] = [turn(a), turn(b)]; return [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])]; };
    for (const r of [box([2.75, 3.151], [2.85, 3.25]), box([3.151, 2.75], [3.25, 2.85])]) expect(list.filter((s) => into(s, r))).toEqual([]);
    // the notch's two faces are still covered to the corner
    for (const at of [box([3.16, 3.16], [3.17, 3.17])]) expect(list.filter((s) => into(s, at)).length).toBe(2);
    // and an outer corner keeps its 4 cm square
    expect(list.filter((s) => into(s, box([-0.18, -0.18], [-0.17, -0.17]))).length).toBe(2);
  });
}
