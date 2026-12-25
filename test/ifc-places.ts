// Reads an IFC file's shapes back into world coordinates: per class, how many things and the middle of their points.
// Only what src/export/ifc.ts writes: local placements, extruded profiles and triangulated face sets.
type V3 = [number, number, number];
type Arg = string | number | null | Arg[];
interface Ent { type: string; args: Arg[] }

function parse(text: string): Map<string, Ent> {
  const out = new Map<string, Ent>();
  for (const m of text.matchAll(/^(#\d+)\s*=\s*([A-Z0-9]+)\((.*)\);$/gm)) {
    let i = 0; const src = m[3]! + ')';
    const list = (): Arg[] => {
      const a: Arg[] = [];
      for (;;) {
        const c = src[i]!;
        if (c === ')') { i++; return a; }
        if (c === ',' || c === ' ') { i++; continue; }
        if (c === '(') { i++; a.push(list()); continue; }
        if (c === "'") { let j = i + 1; while (src[j] !== "'" || src[j + 1] === "'") j += src[j] === "'" ? 2 : 1; a.push(src.slice(i + 1, j)); i = j + 1; continue; }
        const w = /^[^,()]+/.exec(src.slice(i))![0]; i += w.length;
        a.push(/^-?[\d.]/.test(w) ? Number(w) : w === '$' ? null : w);
      }
    };
    out.set(m[1]!, { type: m[2]!, args: list() });
  }
  return out;
}

export function ifcPlaces(text: string): Record<string, number[]> {
  const E = parse(text), get = (r: Arg) => E.get(r as string)!, nums = (r: Arg) => get(r).args[0] as number[];
  const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const axes = (r: Arg) => {
    const [loc, z, x] = get(r).args, Z = (z ? nums(z) : [0, 0, 1]) as V3, X = (x ? nums(x) : [1, 0, 0]) as V3, Y = cross(Z, X), o = nums(loc!);
    return (p: number[]): V3 => [0, 1, 2].map((i) => o[i]! + X[i]! * p[0]! + Y[i]! * p[1]! + Z[i]! * (p[2] ?? 0)) as V3;
  };
  const place = (r: Arg): (p: number[]) => V3 => { const [rel, ax] = get(r).args, own = axes(ax!), up = rel ? place(rel) : null; return (p) => (up ? up(own(p)) : own(p)); };
  const profile = (r: Arg): number[][] => {
    const e = get(r);
    if (e.type === 'IFCARBITRARYCLOSEDPROFILEDEF') return (get(e.args[2]!).args[0] as Arg[]).slice(0, -1).map(nums);
    const [cx, cy] = nums(get(e.args[2]!).args[0]!), w = (e.args[3] as number) / 2, h = (e.args[4] as number) / 2;
    return [[cx! - w, cy! - h], [cx! + w, cy! - h], [cx! + w, cy! + h], [cx! - w, cy! + h]];
  };
  const points = (item: Arg): number[][] => {
    const e = get(item);
    if (e.type === 'IFCTRIANGULATEDFACESET') return nums(e.args[0]!) as unknown as number[][];
    const at = axes(e.args[1]!), depth = e.args[3] as number;
    return profile(e.args[0]!).flatMap((p) => [at([...p, 0]), at([...p, depth])]);
  };
  const sum: Record<string, number[]> = {};
  for (const e of E.values()) {
    const placed = e.args[5], shape = e.args[6];
    if (typeof shape !== 'string' || E.get(shape)?.type !== 'IFCPRODUCTDEFINITIONSHAPE') continue;
    const to = place(placed!), all = (get(shape).args[2] as Arg[]).flatMap((s) => (get(s).args[3] as Arg[]).flatMap(points)).map(to);
    const lo = [0, 1, 2].map((i) => Math.min(...all.map((p) => p[i]!))), hi = [0, 1, 2].map((i) => Math.max(...all.map((p) => p[i]!)));
    const s = (sum[e.type] ??= [0, 0, 0, 0]);
    s[0]!++; for (let i = 0; i < 3; i++) s[i + 1]! += (lo[i]! + hi[i]!) / 2;
  }
  return Object.fromEntries(Object.entries(sum).sort().map(([k, s]) => [k, s.map((v) => Math.round(v * 10 + 0.137) / 10 + 0)]));
}
