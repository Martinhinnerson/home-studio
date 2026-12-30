// library/paint-parts.json: the parts of every library and kit model that Paint can colour (#994), read from the models
// themselves. Written by `bun run library:build`; `bun tools/library/paint-parts.ts` writes only this file.
// A model's line is its parts, the main one first: `fabric frame`. `*` after the first: the model itself says it is what
// `material` paints (`main` in model.json). `=colour` after a part: what it has when that is not the part's usual material.
// A model that keeps its own colours is painted by `paint` in its model.json (#995, paint.ts): its parts are those, in that
// order, so what is offered and what is drawn cannot differ. A lamp that is all glow has an empty line.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readGlb } from '../../src/io/glb-read.ts';
import { LIB } from '../../src/geom/furniture.ts';
import { prepare, ROLE_DEFAULT, type ModelInfo } from '../../src/geom/furniture-library.ts';

const LIBRARY = resolve(dirname(fileURLToPath(import.meta.url)), '../../library');
const PLAIN = Object.keys(ROLE_DEFAULT);

/** The parts of one model and how much of its surface each has. */
function line(file: string, info: ModelInfo | null, main: string | undefined): string {
  const l = prepare(readGlb(new Uint8Array(readFileSync(file)), { name: file }), info), area = new Map<string, number>(), look = new Map<string, [number, string]>();
  const size = (pos: ArrayLike<number>) => {
    let sum = 0;
    for (let i = 0; i + 8 < pos.length; i += 9) {
      const p = (k: number, a: number) => (pos[i + k * 3 + a]! - pos[i + a]!) * l.ext[a]!;
      const [ux, uy, uz, vx, vy, vz] = [p(1, 0), p(1, 1), p(1, 2), p(2, 0), p(2, 1), p(2, 2)];
      sum += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
    }
    return sum;
  };
  for (const [m, g] of l.unit.groups) {
    const role = l.roles.get(m)!.replace(/_dark$/, '');
    if (PLAIN.includes(role)) area.set(role, (area.get(role) ?? 0) + size(g.pos));
  }
  for (const [name, m] of Object.entries((info?.materials ?? {}) as Record<string, { color?: string; role?: string }>)) {
    const role = String(m.role ?? '').replace(/_dark$/, ''), own = [...l.own.groups].find(([x]) => x.name === name);
    const a = own ? size(own[1].pos) : 0;
    if (m.color && a > (look.get(role)?.[0] ?? 0)) look.set(role, [a, m.color]);
  }
  const own = info?.keep_materials ? info.paint : undefined;
  if (own) return Object.entries(own).map(([key, names]) => {
    const most = names.map((n) => ({ n, a: size([...l.own.groups].find(([m]) => m.name === n)?.[1].pos ?? []) })).sort((a, b) => b.a - a.a)[0]!.n;
    const c = (info!.materials as Record<string, { color?: string }> | undefined)?.[most]?.color;
    return key + (key === info!.main ? '*' : '') + (c && c !== ROLE_DEFAULT[key] ? `=${c}` : '');
  }).join(' ');
  const of = (role: string) => (['glass', 'lamp'].includes(role) ? 0 : area.get(role)!);     // glass and light: only when there is nothing else
  const parts = [...area.keys()].sort((a, b) => of(b) - of(a) || area.get(b)! - area.get(a)!);
  const said = typeof info?.main === 'string' && parts.includes(info.main) ? info.main : null;
  const first = said ?? (main && parts.includes(main) ? main : parts[0]);
  const colour = (role: string) => {
    const c = info?.keep_materials ? look.get(role)?.[1] : info?.default_materials?.[role];
    return c && c !== ROLE_DEFAULT[role] ? `=${c}` : '';
  };
  return [first!, ...parts.filter((p) => p !== first)].filter(Boolean).map((p) => p + (p === said ? '*' : '') + colour(p)).join(' ');
}

export function paintPartsJson(): string {
  const kit = JSON.parse(readFileSync(join(LIBRARY, 'kenney/index.json'), 'utf8')) as { models: { name: string; main?: string }[] };
  const mains = new Map(kit.models.map((m) => [m.name.replace('kenney:', ''), m.main]));
  const types = new Map((JSON.parse(readFileSync(join(LIBRARY, 'models/index.json'), 'utf8')) as { models: { id: string; type?: string }[] }).models.map((m) => [m.id, m.type]));
  const out: Record<string, string> = {};
  for (const f of readdirSync(join(LIBRARY, 'kenney')).filter((x) => x.endsWith('.glb')).sort()) out[f.slice(0, -4)] = line(join(LIBRARY, 'kenney', f), null, mains.get(f.slice(0, -4)));
  for (const id of readdirSync(join(LIBRARY, 'models')).filter((x) => existsSync(join(LIBRARY, 'models', x, 'model.glb'))).sort()) {
    const info = JSON.parse(readFileSync(join(LIBRARY, 'models', id, 'model.json'), 'utf8')) as ModelInfo;
    out['lib:' + id] = line(join(LIBRARY, 'models', id, 'model.glb'), info, LIB[types.get(id) ?? '']?.[2]);
  }
  return JSON.stringify(out, null, 1) + '\n';
}
export const PAINT_PARTS_FILE = join(LIBRARY, 'paint-parts.json');
if (import.meta.main) writeFileSync(PAINT_PARTS_FILE, paintPartsJson());
