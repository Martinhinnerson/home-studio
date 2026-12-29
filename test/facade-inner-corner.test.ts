// #904: at an inner corner the façade layer of each wall stops at the other wall, instead of going on 4 cm past its
// inner face into the room. Outer corners still close.
import { expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { build } from '../src/build.ts';
import { buildFloor, floorOptions } from '../src/geom/floor.ts';
import { Materials } from '../src/geom/materials.ts';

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

// Where the walls of an outer corner look different, no two of them have a face in the same plane: they flicker through
// each other there. The house is 10 by 8 m to the walls' centre lines, 0.3 thick, with 4 cm of façade.
for (const quarter of [0, 1, 2, 3]) for (const own of ['facade: boards', 'plinth: "#aa4411"', 'finish: {OUT: "#aa4411"}']) {
  const turn = ([x, y]: P): P => ([[x, y], [-y, x], [-x, -y], [y, -x]] as P[])[quarter]!;
  test(`a wall with ${own.split(':')[0]} of its own, turned ${quarter * 90}°: each outer face is one wall's alone`, () => {
    const pts: P[] = ([[0, 0], [10, 0], [10, 8], [0, 8]] as P[]).map(turn);
    const { house } = loadHouse(`house: T
site: {grade: -0.4}
floors:
  - id: main
    z: 0
    facade: render
    walls:
${pts.map((p, i) => `      - {from: [${p}], to: [${pts[(i + 1) % 4]}], outer: true${i ? '' : `, ${own.replace('OUT', 'senw'[quarter]!)}`}}`).join('\n')}
    rooms: []
`, { lenient: true });
    const f = buildFloor(house.floors[0]!, house, new Materials(house.materials), floorOptions(house, 0));
    const faces = f.objects.flatMap((n) => [...(n.mesh?.groups.values() ?? [])].flatMap((g) => Array.from({ length: g.pos.length / 9 }, (_, k) => ({ mat: g.material.name, p: [0, 3, 6].map((d) => g.pos.slice(k * 9 + d, k * 9 + d + 3)) }))));
    const seen: string[][] = [];
    for (const ax of [0, 1]) for (const end of [Math.min, Math.max]) {
      const at = end(...faces.flatMap((t) => t.p.map((p) => p[ax]!)));
      seen.push([...new Set(faces.filter((t) => t.p.every((p) => Math.abs(p[ax]! - at) < 1e-5)).map((t) => t.mat))].sort());
    }
    // three walls look alike, the fourth has a material the others have not: it stands on its own face only
    const usual = seen.map((m) => m.join()).sort((a, b) => seen.filter((m) => m.join() === b).length - seen.filter((m) => m.join() === a).length)[0]!;
    expect(seen.filter((m) => m.join() === usual).length).toBe(3);
    const other = seen.find((m) => m.join() !== usual)!, only = other.filter((m) => !usual.split(',').includes(m));
    expect(only.length).toBe(1);
    expect(other.length).toBe(2);   // the façade and the plinth, nothing of its neighbours
  });
}
