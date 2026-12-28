// IFC export (src/export/ifc.ts): the file parsed back with a small STEP reader; entity counts against
// the house, references, GlobalIds and the header. With the examples from ha-home-studio when they exist.
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { build } from '../src/build.ts';
import { globalId, stepString, writeIfc } from '../src/export/ifc.ts';

const LIB = resolve(import.meta.dir, '../library');
const reader = (dir: string) => async (p: string) =>
  new Uint8Array(readFileSync(p.startsWith('library:') ? join(LIB, p.slice(8)) : resolve(dir, p)));

interface Ent { id: number; type: string; args: string; }

/** Minimal STEP reader: header text and the DATA entities as {id, TYPE, raw args}. */
function parse(text: string) {
  expect(text.startsWith('ISO-10303-21;')).toBe(true);
  expect(text.trimEnd().endsWith('END-ISO-10303-21;')).toBe(true);
  const d0 = text.indexOf('DATA;'), d1 = text.lastIndexOf('ENDSEC;');
  const header = text.slice(0, d0);
  const ents = new Map<number, Ent>();
  for (const line of text.slice(d0 + 5, d1).split('\n')) {
    if (!line.trim()) continue;
    const m = /^#(\d+)=([A-Z0-9_]+)\((.*)\);$/.exec(line);
    expect(m).not.toBeNull();
    const id = Number(m![1]);
    expect(ents.has(id)).toBe(false);
    ents.set(id, { id, type: m![2], args: m![3] });
  }
  return { header, ents };
}

const refs = (args: string) => [...args.replace(/'(?:[^']|'')*'/g, "''").matchAll(/#(\d+)/g)].map((m) => Number(m[1]));
const count = (ents: Map<number, Ent>, t: string) => [...ents.values()].filter((e) => e.type === t).length;

async function exportHouse(path: string) {
  const { house } = loadHouse(readFileSync(path, 'utf8'), { dir: dirname(path), lenient: true });
  const r = await build(house, { readFile: reader(dirname(path)) });
  const ifc = writeIfc(house, r, { name: 'test', now: new Date('2026-01-01T00:00:00Z') });
  return { house, r, ifc };
}

function check(house: Awaited<ReturnType<typeof exportHouse>>['house'], r: Awaited<ReturnType<typeof exportHouse>>['r'], ifc: string) {
  const { header, ents } = parse(ifc);
  expect(header).toContain("FILE_SCHEMA(('IFC4'));");
  expect(header).toContain('FILE_DESCRIPTION(');
  expect(header).toContain('FILE_NAME(');
  // every reference resolves
  for (const e of ents.values()) for (const id of refs(e.args)) expect(ents.has(id)).toBe(true);
  // GlobalIds: 22 characters, none twice
  const gids: string[] = [];
  for (const e of ents.values()) {
    const m = /^'([0-9A-Za-z_$]{22})',/.exec(e.args);
    if (m && e.type !== 'IFCCARTESIANPOINT') gids.push(m[1]);
  }
  expect(gids.length).toBeGreaterThan(10);
  expect(new Set(gids).size).toBe(gids.length);
  // counts against the building data
  const floors = Object.values((r.building as any).floors) as any[];
  const straight = floors.flatMap((f) => f.walls).filter((w: any) => w.kind === 'wall');
  const ops = (k: string) => straight.reduce((n: number, w: any) => n + w.ops.filter((o: any) => o[2] === k).length, 0);
  expect(count(ents, 'IFCBUILDINGSTOREY')).toBe(house.floors.length);
  expect(count(ents, 'IFCWALL')).toBe(straight.length);
  expect(count(ents, 'IFCWINDOW')).toBe(ops('window'));
  expect(count(ents, 'IFCDOOR')).toBe(ops('door'));
  expect(count(ents, 'IFCSPACE')).toBe(floors.reduce((n, f) => n + f.rooms.length, 0));
  expect(count(ents, 'IFCSLAB')).toBe(floors.filter((f) => f.rooms.length || f.walls.some((w: any) => w.kind !== 'skin')).length);
  expect(count(ents, 'IFCSTAIR')).toBe(floors.reduce((n, f) => n + (f.stairs?.length ?? 0), 0));
  expect(count(ents, 'IFCPROJECT')).toBe(1);
  // every window and door fills an opening that voids a wall
  expect(count(ents, 'IFCRELFILLSELEMENT')).toBe(count(ents, 'IFCWINDOW') + count(ents, 'IFCDOOR'));
  expect(count(ents, 'IFCRELVOIDSELEMENT')).toBe(count(ents, 'IFCOPENINGELEMENT'));
  // storeys sit at their elevations
  const elev = [...ents.values()].filter((e) => e.type === 'IFCBUILDINGSTOREY').map((e) => Number(e.args.split(',').pop()!.replace(')', '')));
  expect(elev.sort()).toEqual(house.floors.map((f) => f.z).sort());
}

describe('IFC export', () => {
  test('GlobalId: 22 characters, stable, first character 0-3', () => {
    const g = globalId('door:front-door');
    expect(g).toMatch(/^[0-3][0-9A-Za-z_$]{21}$/);
    expect(globalId('door:front-door')).toBe(g);
    expect(globalId('door:back-door')).not.toBe(g);
  });

  test('STEP strings are escaped', () => {
    expect(stepString("it's")).toBe("'it''s'");
    expect(stepString('Fönster')).toBe("'F\\X2\\00F6\\X0\\nster'");
  });

  test('the editor fixture house', async () => {
    const { house, r, ifc } = await exportHouse(join(import.meta.dir, 'fixtures/editor/house.yaml'));
    check(house, r, ifc);
  });

  test('a re-export keeps every GlobalId', async () => {
    const p = join(import.meta.dir, 'fixtures/editor/house.yaml');
    const a = await exportHouse(p), b = await exportHouse(p);
    expect(b.ifc).toBe(a.ifc);
  });

  test('space areas: the net leaves out voids and hatches, the gross is the outline (#502)', async () => {
    const walls = `walls: [{from: [0, 0], to: [8, 0], outer: true}, {from: [8, 0], to: [8, 6], outer: true}, {from: [8, 6], to: [0, 6], outer: true}, {from: [0, 6], to: [0, 0], outer: true}]`;
    const { house } = loadHouse(`house: Void test
floors:
  - id: ground
    z: 0
    ${walls}
    rooms: [{key: living, rects: [[0, 0, 8, 6]]}]
  - id: upper
    z: 2.7
    ${walls}
    rooms: [{key: gallery, rects: [[0, 0, 8, 6]]}]
    voids: [{rect: [0, 0, 3, 4]}, {kind: hatch, rect: [6, 4, 7, 5]}]
`, { dir: '/', lenient: true });
    const r = await build(house, { readFile: reader('/'), now: new Date(0) });
    const { ents } = parse(writeIfc(house, r, { name: 'test', now: new Date(0) }));
    // the quantities of each space, through IfcRelDefinesByProperties -> IfcElementQuantity
    const areas = new Map<string, Record<string, number>>();
    for (const rel of ents.values()) {
      if (rel.type !== 'IFCRELDEFINESBYPROPERTIES') continue;
      const [owner, def] = refs(rel.args).slice(-2).map((id) => ents.get(id)!);
      if (owner.type !== 'IFCSPACE' || def.type !== 'IFCELEMENTQUANTITY') continue;
      expect(def.args).toContain("'Qto_SpaceBaseQuantities'");
      const q = refs(def.args).map((id) => ents.get(id)!).filter((e) => e.type === 'IFCQUANTITYAREA');
      areas.set(/'(gallery|living)'/i.exec(owner.args)![1].toLowerCase(),
        Object.fromEntries(q.map((e) => [e.args.split(',')[0].replace(/'/g, ''), Number(e.args.split(',')[3])])));
    }
    // net: 7.7 x 5.7 m inside the 0.3 m walls (#712), less the void's part inside them (2.85 x 3.85) and the 1 m² hatch
    expect(areas.get('gallery')).toEqual({ GrossFloorArea: 48, NetFloorArea: 31.92 });
    expect(areas.get('living')).toEqual({ GrossFloorArea: 48, NetFloorArea: 43.89 });
  });

  const ex = join(homedir(), 'Projects/ha-home-studio/examples');
  for (const name of ['small-villa', 'bungalow']) {
    const p = join(ex, name, 'house.yaml');
    test.skipIf(!existsSync(p))(`example ${name}`, async () => {
      const { house, r, ifc } = await exportHouse(p);
      check(house, r, ifc);
      expect(ifc).toContain('IFCFURNISHINGELEMENT');
      expect(ifc).toContain('IFCROOF');
    });
  }
});

test('a curved wall is written along its curve, its door and windows across their openings (#542)', async () => {
  const { ifc, house } = await exportHouse(join(import.meta.dir, 'fixtures/arc/house.yaml'));
  const { ents } = parse(ifc);
  const nums = (id: number) => ents.get(id)!.args.replace(/[()]/g, '').split(',').map(Number);
  const outlineOf = (e: Ent): [number, number][] => {                 // element → shape → body → solid → profile → polyline
    let ids = [refs(e.args).find((i) => ents.get(i)!.type === 'IFCPRODUCTDEFINITIONSHAPE')!];
    for (const t of ['IFCSHAPEREPRESENTATION', 'IFCEXTRUDEDAREASOLID', 'IFCARBITRARYCLOSEDPROFILEDEF', 'IFCPOLYLINE']) ids = refs(ents.get(ids[0])!.args).filter((i) => ents.get(i)!.type === t);
    return refs(ents.get(ids[0])!.args).map((i) => nums(i) as [number, number]);
  };
  const walls = [...ents.values()].filter((e) => e.type === 'IFCWALL');
  const curved = walls.filter((e) => { const sh = refs(e.args); return sh.some((i) => ents.get(i)!.type === 'IFCPRODUCTDEFINITIONSHAPE') && ifcProfile(e); });
  function ifcProfile(e: Ent): boolean { try { return outlineOf(e).length > 5; } catch { return false; } }
  const arcs = house.floors[0].walls.filter((w) => w.arc);
  expect(curved.length).toBe(arcs.length);
  // the round end: every corner of its outline 3.5 m ± half the wall from the middle of the half circle, or on its run-on
  const apse = curved.map(outlineOf).find((p) => p.some(([x]) => x < -3))!;
  for (const [x, y] of apse.filter(([x]) => x < -0.01)) expect(Math.abs(Math.abs(Math.hypot(x, y - 3.5) - 3.5) - 0.15)).toBeLessThan(0.002);
  // a window in the round end stands at the curve, not on the line between the wall's ends
  const at = [...ents.values()].filter((e) => e.type === 'IFCWINDOW').map((e) => {
    const place = ents.get(refs(e.args).find((i) => ents.get(i)!.type === 'IFCLOCALPLACEMENT')!)!;
    return nums(refs(ents.get(refs(place.args).at(-1)!)!.args)[0]);
  });
  expect(at.filter(([x]) => x < -2.5).length).toBe(2);
});
