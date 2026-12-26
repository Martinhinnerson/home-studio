// #256: the material catalogue (search, favourites, usage), material.replace and real-scale swatches.
import { describe, expect, test } from 'bun:test';
import { applyCommands, stageCommands } from '../src/app/commands.ts';
import { Editor } from '../src/app/editor.ts';
import type { Viewport } from '../src/app/viewport.ts';
import { patternDef } from '../src/app/patterns.ts';
import { HouseDocument } from '../src/core/document.ts';
import { catalogue, materialUsage, searchCatalogue } from '../src/core/material-catalogue.ts';
import { swatchSvg } from '../src/core/material-swatch.ts';

// two rooms side by side, a partition between; two paints named White with different codes
const HOUSE = `house: Two rooms
materials:
  white_j: {name: White, color: "#f4f4f0", paint: {vendor: jotun, code: "1001"}}
  white_k: {name: White, color: "#f4f4f0", paint: {vendor: jotun, code: "1624"}}
  sage: {name: Sage, color: "#8fae9c", paint: {vendor: beckers, code: "G 12"}, tags: [green]}
floors:
  - id: g
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, finish: {n: white_j}}
      - {from: [8, 0], to: [8, 4], outer: true, finish: {w: white_j}}
      - {from: [8, 4], to: [0, 4], outer: true}
      - {from: [0, 4], to: [0, 0], outer: true, finish: {e: white_k}}
      - {from: [4, 0], to: [4, 4], material: white_j, openings: [{type: door, offset: 1, width: 0.9}]}
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0, 0, 4, 4]], floor: floor_tiles}
      - {key: living, name: Living, rects: [[4, 0, 8, 4]], floor: wood_floor}
`;
const doc = () => HouseDocument.parse(HOUSE);
const stage = (cmds: unknown[], text = HOUSE) => stageCommands(text, cmds as any);

describe('catalogue', () => {
  const list = catalogue(doc().raw());
  test('search by words, kind, vendor, code, colour, tag and use', () => {
    expect(searchCatalogue(list, { q: 'white', kind: 'paint', source: 'house' }).map((e) => e.id)).toEqual(['white_j', 'white_k']);
    expect(searchCatalogue(list, { vendor: 'jotun', code: '1624' }).map((e) => e.id)).toEqual(['white_k']);
    expect(searchCatalogue(list, { q: 'beckers' }).map((e) => e.id)).toEqual(['sage']);
    expect(searchCatalogue(list, { tag: 'green' }).map((e) => e.id)).toEqual(['sage']);
    expect(searchCatalogue(list, { color: '#8fae9d', near: 0.02 })[0].id).toBe('sage');
    expect(searchCatalogue(list, { kind: 'tile' }).map((e) => e.id)).toContain('floor_tiles');
    const used = searchCatalogue(list, { used: true }).map((e) => e.id).sort();
    expect(used).toEqual(['floor_tiles', 'white_j', 'white_k', 'wood_floor']);
  });
  test('usage: rooms with floor and wall areas', () => {
    const d = doc(), u = materialUsage(d.raw(), d.house(), 'white_j');
    const by = Object.fromEntries(u.rooms.map((r) => [r.room, r]));
    // the partition's both faces (minus the door) plus the south wall's inner face in each room, the east wall in Living
    expect(by.Kitchen.wallArea).toBeGreaterThan(15);
    expect(by.Living.wallArea).toBeGreaterThan(by.Kitchen.wallArea);
    expect(u.floorArea).toBe(0);
    expect(u.places).toContain('floors.0.walls.4.material');
    expect(materialUsage(d.raw(), d.house(), 'floor_tiles')).toMatchObject({ floorArea: 14.02, rooms: [{ room: 'Kitchen', floorArea: 14.02 }] });   // 3.79 x 3.7 m inside the walls
  });
});

describe('favourites', () => {
  test('persist in the house file and come back in the catalogue', () => {
    const r = stage([{ op: 'material.favourite', id: 'oak' }, { op: 'material.favourite', id: 'sage' }]);
    expect(r.document.raw().material_favourites).toEqual(['oak', 'sage']);
    const again = catalogue(HouseDocument.parse(r.document.toString()).raw());
    expect(searchCatalogue(again, { favourites: true }).map((e) => e.id).sort()).toEqual(['oak', 'sage']);
    const off = stage([{ op: 'material.favourite', id: 'oak', on: false }, { op: 'material.favourite', id: 'sage', on: false }], r.document.toString());
    expect(off.document.raw().material_favourites).toBeUndefined();
    expect(() => stage([{ op: 'material.favourite', id: 'nope' }])).toThrow(/no material 'nope'/);
  });
  test('deleting a starred material unstars it', () => {
    const r = stage([{ op: 'material.add', id: 'x1', color: '#123456' }, { op: 'material.favourite', id: 'x1' }, { op: 'material.delete', id: 'x1' }]);
    expect(r.document.raw().material_favourites).toBeUndefined();
  });
});

describe('material.replace', () => {
  test('rooms scope, walls: a face of its own in the room; shared faces and lookalike codes are skipped', () => {
    const r = stage([{ op: 'material.replace', from: 'white_j', to: 'sage', scope: { rooms: ['kitchen'] }, surfaces: 'walls' }]);
    const raw = r.document.raw(), res = r.changes[0] as any;
    expect(raw.floors[0].walls[4].material).toBe('white_j');                 // Living still sees it
    expect(raw.floors[0].walls[4].finish).toEqual({ w: 'sage' });          // the kitchen side gets its own
    expect(raw.floors[0].walls[0].finish).toEqual({ n: 'white_j' });       // faces both rooms: skipped
    expect(raw.floors[0].walls[3].finish).toEqual({ e: 'white_k' });       // another code: never merged
    expect(res.changed).toBe(1);
    const reasons = res.skipped.map((s: any) => `${s.path} ${s.reason}`).join('\n');
    expect(reasons).toMatch(/walls\.0\.finish\.n .*also faces Living/);
    expect(reasons).toMatch(/walls\.3\.finish\.e .*jotun 1624, not jotun 1001.*never merged/);
    expect(raw.floors[0].rooms[0].floor).toBe('floor_tiles');
  });
  test('house scope changes every exact match on walls and floors, nothing else', () => {
    const r = stage([{ op: 'material.replace', from: 'white_j', to: 'sage' }]);
    const w = r.document.raw().floors[0].walls;
    expect([w[0].finish.n, w[1].finish.w, w[4].material, w[3].finish.e]).toEqual(['sage', 'sage', 'sage', 'white_k']);
    expect((r.changes[0] as any).changed).toBe(3);
  });
  test('floors surface and floor scope', () => {
    const r = stage([{ op: 'material.replace', from: 'floor_tiles', to: 'stone_tiles', scope: 'floor:g', surfaces: ['floors'] }]);
    expect(r.document.raw().floors[0].rooms.map((x: any) => x.floor)).toEqual(['stone_tiles', 'wood_floor']);
    expect((r.changes[0] as any).changes[0]).toMatchObject({ surface: 'floor', rooms: ['Kitchen'], area: 14.02 });
  });
  test('a paint picked by {vendor, code} matches only that code', () => {
    const r = stage([{ op: 'material.replace', from: { vendor: 'jotun', code: '1624' }, to: 'sage' }]);
    expect(r.document.raw().floors[0].walls[3].finish.e).toBe('sage');
    expect(r.document.raw().floors[0].walls[0].finish.n).toBe('white_j');
  });
  test('preview lists the changes and writes nothing; a name is not an id', () => {
    const r = stage([{ op: 'material.replace', from: 'white_j', to: 'sage', preview: true }]);
    expect(r.document.toString()).toBe(HOUSE);
    expect((r.changes[0] as any)).toMatchObject({ preview: true, changed: 3 });
    expect(() => stage([{ op: 'material.replace', from: 'White', to: 'sage' }])).toThrow(/named so: white_j \(jotun 1001\), white_k \(jotun 1624\)/);
    expect(() => stage([{ op: 'material.replace', from: 'white_j', to: 'sage', scope: { rooms: ['attic'] } }])).toThrow(/no room 'attic'/);
  });
  test('is one editor undo step', () => {
    const prev = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => ({}) } });
    try {
      const ed = new Editor({ el: { appendChild() {} }, clearModel() {}, reframe() {} } as unknown as Viewport);
      ed.drawSelection = ed.rebuild = () => {};
      ed.load(HOUSE, null);
      expect(ed.edit((d) => { applyCommands(d, [{ op: 'material.replace', from: 'white_j', to: 'sage' } as any]); })).toBe(true);
      expect(ed.doc!.toString()).not.toContain('white_j}');
      ed.undo();
      expect(ed.doc!.toString()).toBe(HOUSE);
    } finally {
      if (prev) Object.defineProperty(globalThis, 'document', prev); else Reflect.deleteProperty(globalThis, 'document');
    }
  });
});

describe('swatch', () => {
  test('tiles at real size: the count follows the piece and the tile size', () => {
    const p = patternDef('floor_tiles')!;
    const a = swatchSvg({ color: '#d7dcdf', pattern: p, width: 0.9, height: 0.6, pxPerM: 400 });
    expect(a.tiles).toBe(6);                                   // 0.3 m tiles: 3 × 2
    expect(a.widthPx).toBe(360);
    const b = swatchSvg({ color: '#d7dcdf', pattern: p, tile: [0.25, 0.25], grout: { width: 0.01, color: '#000000' }, pxPerM: 400 });
    expect(b.tiles).toBe(16);
    expect(b.svg).toContain('width="96"');                     // (0.25 - 0.01) m × 400 px/m
    expect(b.svg).toContain('fill="#000000"');
    expect(swatchSvg({ color: '#d7dcdf', pattern: p, scale: 2, pxPerM: 100 }).tiles).toBe(4);   // scale 2: 0.6 m tiles
  });
  test('grain direction turns the drawing; sheen follows roughness', () => {
    const p = patternDef('wood_floor')!;
    const s = swatchSvg({ color: '#c99b6a', pattern: p, angle: 90, rough: 0.2 });
    expect(s.svg).toContain('rotate(-90');
    expect(s.tileSize![1]).toBeCloseTo(0.14, 3);                  // plank width
    const matt = swatchSvg({ color: '#c99b6a', rough: 1 }), gloss = swatchSvg({ color: '#c99b6a', rough: 0 });
    expect(matt.svg).toContain('stop-opacity="0"/><stop offset="0.5"');
    expect(gloss.svg).toContain('stop-opacity="0.35"');
  });
});
