// The viewer data (src/export/twin.ts, src/export/elements.ts) against what the Blender builder
// wrote for ha-home-studio's two example houses (test/fixtures/twin-*.json: the normalized house, each
// floor's building data and viewer data as Blender recorded them, and Blender's twin.json and
// building.json).
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'fs';
import type { House } from '../src/core/spec.ts';
import type { FloorBuild, SceneNode } from '../src/geom/scene.ts';
import { Mesh, type V3 } from '../src/geom/mesh.ts';
import type { Material } from '../src/geom/materials.ts';
import { buildId, floorRoots, makeBuilding, makeTwin, rainRoof, sha1Hex } from '../src/export/twin.ts';
import { makeElements, makeWalls, pyRound, slug } from '../src/export/elements.ts';

const MAT: Material = { key: 'stairs', name: 'Stairs', color: '#888888', rough: 0.8, metal: 0, alpha: 1, extras: {} };

interface Fixture {
  house: House;
  floors: { key: string; z: number; bim: FloorBuild['bim']; boxOut: FloorBuild['boxOut']; twin: FloorBuild['twin'];
            devices: Record<string, string>[]; stairs: { name: string; mesh: { v: V3[]; f: number[][] } }[] }[];
  expected: { twin: Record<string, any>; building: Record<string, any> };
}

function load(name: string) {
  const fx = JSON.parse(readFileSync(new URL(`./fixtures/twin-${name}.json`, import.meta.url), 'utf8')) as Fixture;
  const floors: FloorBuild[] = fx.floors.map((f) => {
    const objects: SceneNode[] = f.devices.map((d) => ({
      name: d.object, extras: { entity_id: d.entity, kind: d.kind, ...(d.uid ? { uid: d.uid } : {}), ...(d.presence ? { presence: d.presence } : {}) },
    }));
    for (const s of f.stairs) {                // the stairs' mesh as Blender had it, z relative to the floor
      const m = new Mesh();
      for (const poly of s.mesh.f) m.face(poly.map((i) => s.mesh.v[i]), MAT);
      objects.push({ name: s.name, mesh: m, loc: [0, 0, f.z], extras: { role: 'stairs' } });
    }
    objects.push({ name: 'Sofa', extras: { role: 'furniture', uid: 'x' }, children: [{ name: 'Lamp', extras: { entity_id: 'light.x' } }] });
    return { key: f.key, z: f.z, objects, exterior: [], bim: f.bim, twin: f.twin, boxOut: f.boxOut, knee: null, ceil: null };
  });
  return { fx, floors };
}

const BUILD = { id: 'abc', at: '2026-01-01T00:00:00+01:00' };
const round = (v: unknown): unknown =>          // JSON from Python and from here compared to 1e-9
  typeof v === 'number' ? pyRound(v, 9) : Array.isArray(v) ? v.map(round) :
  v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, round(x)])) : v;

for (const name of ['small-villa', 'bungalow']) {
  describe(name, () => {
    const { fx, floors } = load(name);
    const twin = makeTwin(fx.house, floors, { build: BUILD }) as Record<string, any>;
    const exp = fx.expected.twin;

    test('twin.json has the keys run.py writes, in its order', () => {
      expect(Object.keys(twin)).toEqual(['name', 'build', ...Object.keys(exp).filter((k) => k !== 'name')]);
      expect(twin.build).toEqual(BUILD);
    });
    test('elements match', () => expect(round(twin.elements)).toEqual(round(exp.elements)));
    test('walls match', () => expect(round(twin.walls)).toEqual(round(exp.walls)));
    test('floors, rooms, lamps, motion, leaks, power, grid, car match', () => {
      for (const k of ['name', 'floors', 'rooms', 'lamps', 'motion', 'leaks', 'power', 'grid', 'car'])
        expect(round(twin[k])).toEqual(round(exp[k]));
    });
    test('devices come from the scene nodes', () => expect(twin.devices).toEqual(exp.devices));
    test('site matches, with the roof for rain worked out from the house', () => {
      const { outdoor_center, ...site } = twin.site;
      expect(round(site)).toEqual(round(exp.site));
      // the outside view's centre: on the plot, round the house
      const p = fx.house.site.plot, fp = fx.house.site.footprint;
      expect(outdoor_center[0]).toBeGreaterThanOrEqual(p[0]);
      expect(outdoor_center[0]).toBeLessThanOrEqual(p[2]);
      expect(outdoor_center[1]).toBeGreaterThanOrEqual(p[1]);
      expect(outdoor_center[1]).toBeLessThanOrEqual(p[3]);
      expect(Math.abs(outdoor_center[0] - (fp[0] + fp[2]) / 2)).toBeLessThan(15);
    });
    test('building.json: floors with names and stairs', () => {
      const b = makeBuilding(fx.house, floors) as Record<string, any>;
      const e = fx.expected.building;
      expect(b.name).toBe(e.name);
      expect(Object.keys(b.floors)).toEqual(Object.keys(e.floors));
      for (const k of Object.keys(e.floors)) {
        const { stairs, ...rest } = b.floors[k], { stairs: es, ...erest } = e.floors[k];
        expect(round(rest)).toEqual(round(erest));
        expect(stairs.length).toBe(es.length);
        for (let i = 0; i < es.length; i++) {
          expect(stairs[i].name).toBe(es[i].name);
          const key = (t: any) => JSON.stringify([t.z, [...t.pts.map((p: number[]) => p.join(','))].sort()]);
          expect(stairs[i].treads.map(key).sort()).toEqual(es[i].treads.map(key).sort());
          const vs = (m: any) => [...new Set(m.v.map((p: number[]) => p.join(',')))].sort();
          expect(vs(stairs[i].mesh)).toEqual(vs(es[i].mesh));
          expect(stairs[i].mesh.f.length).toBe(es[i].mesh.f.length);
        }
      }
    });
  });
}

describe('pieces', () => {
  test('sha1', () => {
    expect(sha1Hex(new TextEncoder().encode(''))).toBe('da39a3ee5e6b4b0d3255bfef95601890afd80709');
    expect(sha1Hex(new TextEncoder().encode('abc'))).toBe('a9993e364706816aba3e25717850c26c9cd0d89d');
    expect(sha1Hex(new TextEncoder().encode('a'.repeat(1000)))).toBe('291e9a6c66994949b57ba5e650361e98fc36b1ba');
  });
  test('buildId: stable, 12 hex, key order does not matter, changes with the house', () => {
    const { fx } = load('small-villa');
    const id = buildId(fx.house);
    expect(id).toMatch(/^[0-9a-f]{12}$/);
    const shuffled = Object.fromEntries(Object.entries(fx.house).reverse()) as unknown as House;
    expect(buildId(shuffled)).toBe(id);
    expect(buildId({ ...fx.house, name: 'Other' })).not.toBe(id);
  });
  test('Python-style round and slug', () => {
    expect(pyRound(0.125, 2)).toBe(0.12);
    expect(pyRound(0.375, 2)).toBe(0.38);
    expect(pyRound(2.675, 2)).toBe(2.67);
    expect(pyRound(-0.0001, 3)).toBe(0);
    expect(slug('Dörr Källare/Tvätt ')).toBe('dorr-kallare-tvatt');
  });
  test('floorRoots: one root per floor, the exterior under it', () => {
    const { floors } = load('bungalow');
    floors[1].exterior = [{ name: 'Roof', extras: { role: 'roof' } }];
    const roots = floorRoots(floors);
    expect(roots.map((r) => r.extras)).toEqual([{ floor: 'basement', floor_z: -2.6 }, { floor: 'ground', floor_z: 0 }]);
    expect(roots[0].children!.some((c) => c.extras?.exterior)).toBe(false);
    const ext = roots[1].children!.at(-1)!;
    expect(ext).toMatchObject({ name: 'exterior_ground', extras: { exterior: 'ground' } });
    expect(ext.children!.map((c) => c.name)).toEqual(['Roof']);
  });
  test('devices: nested nodes, turned nodes, uid and presence', () => {
    const { fx, floors } = load('bungalow');
    floors[1].exterior = [{ name: 'Carport', loc: [1, 2, 0], rot: 90, children: [{ name: 'Car', extras: { entity_id: 'sensor.car', kind: 'car', uid: 'site:car', presence: 'device_tracker.car' } }] }];
    const t = makeTwin(fx.house, floors, { build: BUILD, rain: null }) as Record<string, any>;
    expect(t.devices.at(-1)).toEqual({ entity: 'sensor.car', kind: 'car', floor: 'ground', object: 'Car', uid: 'site:car', presence: 'device_tracker.car' });
    expect(t.site.roof).toBeUndefined();
  });
  test('the roof for rain: given wins, several roofs give low', () => {
    const { fx, floors } = load('small-villa');
    const given = { axis: 'y', ridge: 1, half: 2, eave: 3, slope: 0.5 };
    expect((makeTwin(fx.house, floors, { build: BUILD, rain: given }) as any).site.roof).toEqual(given);
    const main = fx.house.site.roofs[0];
    const house = { ...fx.house, site: { ...fx.house.site, roofs: [
      { ...main, name: 'Porch', rect: [3.8, 8.15, 6.4, 9.6], floor: 'ground', eave: 2.6, type: 'shed' as const, low: 'n' as const },
      main,
    ] } } as House;
    const r = rainRoof(house, floors)!;
    expect(r).toMatchObject({ axis: 'x', ridge: 4, half: 4.6, eave: 4.785, slope: 0.7, low: 2.6 });
    const flat = { ...fx.house, site: { ...fx.house.site, roofs: [{ ...main, type: 'flat' as const }] } } as House;
    expect(rainRoof(flat, floors)).toBeNull();
  });
  test('stairs from a turned, offset node: world coordinates, z from the floor, treads', () => {
    const m = new Mesh();
    for (let i = 0; i < 3; i++) m.box(0, i * 0.25, 1, (i + 1) * 0.25, 0, (i + 1) * 0.18, MAT);
    const f: FloorBuild = { key: 'up', z: 2.7, objects: [{ name: 'Stairs', mesh: m, loc: [5, 1, 2.7], rot: 90, extras: { role: 'stairs' } }],
      exterior: [], bim: { z: 2.7, ceiling: 2.4, sloped: false, sill: 0.9, head: 2.1, door_h: 2.05, walls: [], doors: [], rooms: [] },
      twin: { rooms: [], motion: [], leaks: [], lamps: [], power: [] } };
    const house = { name: 'T', floors: [{ id: 'up', name: 'Up' }] } as unknown as House;
    const st = (makeBuilding(house, [f]) as any).floors.up.stairs[0];
    expect(st.mesh.f.every((p: number[]) => p.length === 4)).toBe(true);           // boxes: quads again
    expect(st.mesh.f.length).toBe(16);                                     // the three undersides are one face
    expect(st.treads.map((t: any) => t.z)).toEqual([0.18, 0.36, 0.54]);
    const xs = st.treads[0].pts.map((p: number[]) => p[0]), ys = st.treads[0].pts.map((p: number[]) => p[1]);
    expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]).toEqual([4.75, 5, 1, 2]);
  });
  test('headroom under a sloping ceiling', () => {
    const wall = (rect: [number, number, number, number], horiz: boolean) => ({ rect, horiz, mat: 'Wall', kind: 'wall' as const, ops: [], src: '' });
    const f: FloorBuild = { key: 'attic', z: 2.7, objects: [], exterior: [],
      bim: { z: 2.7, ceiling: 2.4, sloped: true, sill: 0.9, head: 2.1, door_h: 2.05,
             walls: [wall([0, 0, 4, 0.1], true), wall([0, 2.9, 4, 3], true)],
             doors: [], rooms: [{ key: 'room', label: 'Room', rects: [[0, 0, 4, 3]], src: 'attic.rooms[0]' }] },
      twin: { rooms: [], motion: [], leaks: [], lamps: [], power: [] },
      ceil: (_x, y) => Math.min(2.4, 1 + y * 0.7) };   // 1.9 m at y = 9/7
    const house = { name: 'T', floors: [{ id: 'attic', name: 'Attic' }] } as unknown as House;
    const b = (makeBuilding(house, [f]) as any).floors.attic;
    expect(b.name).toBe('Attic');
    expect(b.rooms[0].area_190).toBe(6.8);
    expect(f.bim.rooms[0]).not.toHaveProperty('area_190');                           // the input stays as it was
    expect(b.headroom).toMatchObject({ h: 1.9, x0: 0, y0: 0, step: 0.05 });
    expect(b.headroom.grid.length).toBe(61);
    expect(b.headroom.grid[0].length).toBe(81);
    expect(b.headroom.grid[0][0]).toBe(1);
    expect(b.headroom.grid[60][0]).toBe(2.4);
  });
  test('elements: Swedish words, a window with rooms on both sides, duplicate doors', () => {
    const bim = { g: { z: 0, ceiling: 2.5, sloped: false, sill: 0.9, head: 2.1, door_h: 2.05,
      walls: [{ rect: [0, 3, 4, 3.12] as [number, number, number, number], horiz: true, mat: 'Wall', kind: 'wall' as const, ops: [[1, 2, 'window']] as [number, number, string][], src: 'g.walls[0]' }],
      doors: [{ name: 'Dörr Kök', object: 'Dörr Kök', hinge: [1, 1] as [number, number], width: 0.9, height: 2.05, closed: 0, dir: 1, outer: false, src: 'g.walls[0]' }],
      rooms: [{ key: 'kok', label: 'Kök', rects: [[0, 0, 4, 3]] as [number, number, number, number][], src: 'g.rooms[0]' },
              { key: 'hall', label: 'Hall', rects: [[0, 3.12, 4, 6]] as [number, number, number, number][], src: 'g.rooms[1]' }] } };
    const els = makeElements(bim, 'sv') as any[];
    expect(els.map((e) => e.id)).toEqual(['window:g:kok:n1', 'door:kok', 'floor:g:kok', 'floor:g:hall']);
    expect(els[0].name).toBe('Fönster Kök norr');
    expect(els[3]).toMatchObject({ name: 'Golv Hall', size: { area: 11.52 } });
    bim.g.doors.push({ ...bim.g.doors[0] });
    expect(() => makeElements(bim, 'sv')).toThrow(/door:kok/);
    const w = makeWalls(bim).g[0];
    expect(w).toMatchObject({ rect: [0, 3, 4, 3.12], outer: true, out: 'n', z: 0, h: 2.5, horiz: true, src: 'g.walls[0]' });
  });
});
