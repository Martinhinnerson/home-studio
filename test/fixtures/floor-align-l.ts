// A made-up L-shaped house for lining floors up (#774): twelve joined outer walls, with two notches, two inner walls
// and three rooms. Each basement wall stands `OUT[i]` metres outside the main floor's wall above it.
export const OUT = [0.05, 0.2, 0.25, 0.3, 0.22, 0.42, 0.28, 0.12, 0.24, 0.35, 0.18, 0.27];

type P = [number, number];
// anticlockwise, so the outside is to the right of each side
const OUTLINE: P[] = [[0, 0], [4, 0], [4, 0.8], [6, 0.8], [6, 0], [10, 0], [10, 4], [6, 4], [6, 8], [3, 8], [3, 7], [0, 7]];
const r = (v: number) => Math.round(v * 1000) / 1000;

/** The outline with side i moved `by[i]` outwards: the corners are where the moved sides meet. */
function moved(by: number[]): P[] {
  const n = OUTLINE.length;
  const side = (i: number) => {
    const [a, b] = [OUTLINE[i]!, OUTLINE[(i + 1) % n]!], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return { flat: a[1] === b[1], at: a[1] === b[1] ? a[1] - (b[0] - a[0]) / L * by[i]! : a[0] + (b[1] - a[1]) / L * by[i]! };
  };
  return OUTLINE.map((_, i) => {
    const s = side((i + n - 1) % n), t = side(i);
    return s.flat ? [r(t.at), r(s.at)] as P : [r(s.at), r(t.at)] as P;
  });
}

/** `out`: how far each basement side's outer face stands outside; the walls are 0.3 thick under 0.2. */
export function lHouse(out: number[] = OUT): string {
  const walls = (pts: P[], t: number) => pts.map((p, i) => `      - {from: [${p}], to: [${pts[(i + 1) % pts.length]}], thickness: ${t}, outer: true}`).join('\n');
  const low = moved(out.map((d) => d - 0.05)), inner = moved(out.map((d) => d - 0.2)), x = (i: number) => low[i]![0], y = (i: number) => low[i]![1], n = (i: number) => inner[i]!;
  // inner walls: one right across at y = 2.5, one from it up to the north wall
  const across = `      - {from: [${x(11)}, 2.5], to: [${x(5)}, 2.5], thickness: 0.12}`;
  const up = `      - {from: [4.5, 2.5], to: [4.5, ${y(8)}], thickness: 0.12}`;
  const poly = (pts: (P | number[])[]) => pts.map((p) => `[${p}]`).join(', ');
  const south = poly([n(0), n(1), n(2), n(3), n(4), n(5), [n(5)[0], 2.44], [n(0)[0], 2.44]]);
  const west = poly([[n(11)[0], 2.56], [4.44, 2.56], [4.44, n(9)[1]], n(9), n(10), n(11)]);
  const east = poly([[4.56, 2.56], [n(6)[0], 2.56], n(6), n(7), n(8), [4.56, n(8)[1]]]);
  return `# made up
house: Ell
floors:
  - id: low
    name: Basement
    z: 0
    walls:
${walls(low, 0.3)}
${across}
${up}
    rooms:
      - {key: south, name: South, points: [${south}]}
      - {key: west, name: West, points: [${west}]}
      - {key: east, name: East, points: [${east}]}
  - id: up
    name: Main floor
    z: 2.7
    walls:
${walls(OUTLINE, 0.2)}
`;
}
