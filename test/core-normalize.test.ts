// normalize() against ha-home-studio's Python normalize, on checked-in public fixtures.
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { normalize, slug, uids, HouseError, uidOfObject } from '../src/core/normalize.ts';

const HA = join(homedir(), 'Projects/ha-home-studio');
const FIXTURES = join(import.meta.dir, 'fixtures');
const PUBLIC_HOUSES = [
  ['floor-features.yaml', 'floor-features.normalized.json'],
  ['viewer/small-villa/house.yaml', 'floor-small-villa.normalized.json'],
  ['viewer/bungalow/house.yaml', 'floor-bungalow.normalized.json'],
] as const;
const ownerHouse = process.env.NORMALIZE_HOUSE;

const PY = `
import json, sys
from home_studio_ha import spec
out = {}
for p in sys.argv[1:]:
    raw = spec.load(p)
    h = spec.normalize(raw)
    out[p] = {"floors": [{k: f[k] for k in ("id", "walls", "doors", "rooms", "furniture", "devices", "lamps", "name", "z", "facade")} for f in h["floors"]],
              "outdoor": (h["site"].get("outdoor") or []), "footprint": h["site"]["footprint"], "plot": h["site"]["plot"],
              "uids": {"%s|%s|%d" % k: v for k, v in spec.uids(raw).items()}}
print(json.dumps(out))
`;

function python(paths: string[]): Record<string, any> | null {
  if (!existsSync(HA) || !Bun.which('uv')) return null;
  const r = Bun.spawnSync(['uv', 'run', '--quiet', 'python', '-c', PY, ...paths], { cwd: HA });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return JSON.parse(r.stdout.toString());
}

function close(a: unknown, b: unknown, where: string): void {
  if (typeof a === 'number' && typeof b === 'number') {
    if (Math.abs(a - b) > 1e-4) throw new Error(`${where}: ${a} != ${b}`);
    return;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) throw new Error(`${where}: length ${a.length} != ${b.length}`);
    a.forEach((v, i) => close(v, b[i], `${where}[${i}]`));
    return;
  }
  if (a !== b && !((a === null || a === undefined) && (b === null || b === undefined))) throw new Error(`${where}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
}

/** Python's ops [lo, hi, kind, {sill, head, frame}?] as our Opening */
const pyOp = (o: any[]) => ({ a: o[0], b: o[1], kind: o[2], ...(o[3] || {}) });

const inputs = PUBLIC_HOUSES.map(([file]) => join(FIXTURES, file));
if (ownerHouse) inputs.push(ownerHouse);

const py = ownerHouse ? python([ownerHouse]) : null;
if (ownerHouse && !py) throw new Error('NORMALIZE_HOUSE requires uv and the ha-home-studio checkout');
const cases = [
  ...PUBLIC_HOUSES.map(([file, snapshot]) => {
    const reference = JSON.parse(readFileSync(join(FIXTURES, snapshot), 'utf8'));
    return { path: join(FIXTURES, file), want: { ...reference.site, floors: reference.floors } };
  }),
  ...(ownerHouse ? [{ path: ownerHouse, want: py![ownerHouse] }] : []),
];

describe('normalize matches ha-home-studio', () => {
  for (const { path, want } of cases) {
    test(path.replace(homedir(), '~'), () => {
      const warnings: string[] = [];
      const h = normalize(parse(readFileSync(path, 'utf8')), { warnings });
      close(h.site.footprint, want.footprint, 'footprint');
      close(h.site.plot, want.plot, 'plot');
      expect(h.floors.length).toBe(want.floors.length);
      h.floors.forEach((f, k) => {
        const pf = want.floors[k];
        expect(f.id).toBe(pf.id);
        expect(f.name).toBe(pf.name);
        close(f.z, pf.z, `${f.id}.z`);
        expect(f.facade).toEqual(pf.facade ?? false);
        expect(f.walls.length).toBe(pf.walls.length);
        f.walls.forEach((w, i) => {
          const pw = pf.walls[i];
          const at = `${f.id}.walls[${i}]`;
          close(w.rect, pw.rect, `${at}.rect`);
          expect(w.horiz).toBe(pw.horiz);
          expect(w.outer).toBe(pw.outer);
          expect(w.src).toBe(pw.src);
          expect(w.material).toBe(pw.material);
          expect(w.facade ?? null).toEqual(pw.facade ?? null);
          expect(w.plinth ?? null).toEqual(pw.plinth ?? null);
          close(w.top ?? null, pw.top ?? null, `${at}.top`);
          expect(w.ops.length).toBe(pw.ops.length);
          w.ops.forEach((o, j) => {
            const po = pyOp(pw.ops[j]);
            close(o.a, po.a, `${at}.ops[${j}].a`);
            close(o.b, po.b, `${at}.ops[${j}].b`);
            expect(o.kind).toBe(po.kind);
            close(o.sill ?? null, po.sill ?? null, `${at}.ops[${j}].sill`);
            close(o.head ?? null, po.head ?? null, `${at}.ops[${j}].head`);
            expect(o.frame ?? null).toEqual(po.frame ?? null);
          });
          if (pw.line) close(w.line, pw.line, `${at}.line`);
          if (pw.finish) expect(w.finish).toEqual(pw.finish);
          expect(w.out ?? null).toEqual(pw.out ?? null);
          for (const k of ['angle', 'origin', 'length', 'thickness'] as const) if (k in pw) close(w[k], pw[k], `${at}.${k}`);
        });
        expect(f.doors.length).toBe(pf.doors.length);
        f.doors.forEach((d, i) => {
          const pd = pf.doors[i];
          const at = `${f.id}.doors[${i}]`;
          for (const k of ['name', 'opens', 'outer', 'material', 'src', 'entity'] as const) expect(d[k] ?? null).toEqual(pd[k] ?? null);
          for (const k of ['hinge', 'free', 'width', 'height', 'swing', 'open', 'opens_vec', 'glass'] as const) close(d[k] ?? null, pd[k] ?? null, `${at}.${k}`);
        });
        expect(f.rooms.length).toBe(pf.rooms.length);
        f.rooms.forEach((r, i) => {
          const pr = pf.rooms[i];
          expect([r.key, r.name, r.src, r.area ?? null, r.floor ?? null]).toEqual([pr.key, pr.name, pr.src, pr.area ?? null, pr.floor ?? null]);
          close(r.rects, pr.rects, `${f.id}.rooms[${i}].rects`);
          if (pr.points) close(r.points, pr.points, `${f.id}.rooms[${i}].points`);
        });
        for (const lst of ['furniture', 'devices', 'lamps'] as const) {
          expect(f[lst].map((e) => e.uid)).toEqual(pf[lst].map((e: any) => e.uid));
        }
      });
      expect(h.site.outdoor.map((e) => e.uid)).toEqual((want.outdoor ?? []).map((e: any) => e.uid));
      if (want.uids) expect(Object.fromEntries(uids(parse(readFileSync(path, 'utf8'))))).toEqual(want.uids);
    });
  }
});

describe('normalize', () => {
  test('public fixtures and any explicitly supplied house load without errors', () => {
    for (const path of inputs) {
      const warnings: string[] = [];
      const h = normalize(parse(readFileSync(path, 'utf8')), { warnings });
      expect(h.format).toBe(1);
      expect(h.floors.length).toBeGreaterThan(0);
    }
  });
});
