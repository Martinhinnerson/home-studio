import { expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { drawingDxf } from '../src/export/dxf.ts';

const YAML = `house: Test cottage
site: {plot: [-10, -10, 15, 14], parcel: {outline: [[-8, -8], [12, -8], [12, 12], [-8, 12]], setbacks: {default: 3}}}
floors:
  - id: main
    z: 0
    walls:
      - {from: [1, 2], to: [6, 2], openings: [{type: door, offset: 1, width: 0.9}]}
      - {from: [6, 2], to: [6, 6]}
      - {from: [6, 6], to: [1, 6], openings: [{type: window, offset: 2, width: 1.2}]}
      - {from: [1, 6], to: [1, 2]}
    rooms:
      - {key: a, name: "Kök", rects: [[1, 2, 6, 6]]}
    furniture:
      - {id: cabinet, type: box, name: Cabinet, at: [3, 4], size: [1, 0.6, 0.8]}
`;
const house = () => loadHouse(YAML, { lenient: true }).house;

interface Ent { type: string; layer: string; codes: [number, string][] }
/** A tiny DXF reader: group-code pairs, sections, the layer table, and the entities. */
function parse(dxf: string) {
  const lines = dxf.split('\n'); if (lines.at(-1) === '') lines.pop();
  expect(lines.length % 2).toBe(0);
  const pairs: [number, string][] = [];
  for (let i = 0; i < lines.length; i += 2) pairs.push([Number(lines[i]), lines[i + 1]]);
  expect(pairs.at(-1)).toEqual([0, 'EOF']);
  const sections: Record<string, [number, string][]> = {};
  for (let i = 0; i < pairs.length; i++) {
    if (pairs[i][0] === 0 && pairs[i][1] === 'SECTION') {
      const name = pairs[i + 1][1], from = i + 2;
      let j = from; while (!(pairs[j][0] === 0 && pairs[j][1] === 'ENDSEC')) j++;
      sections[name] = pairs.slice(from, j); i = j;
    }
  }
  const header = new Map<string, string>();
  sections.HEADER.forEach(([c, v], i) => { if (c === 9) header.set(v, sections.HEADER[i + 1][1]); });
  const layerTable: string[] = [];
  sections.TABLES.forEach(([c, v], i, a) => { if (c === 0 && v === 'LAYER') layerTable.push(a[i + 1][1]); });
  const ents: Ent[] = [];
  for (const p of sections.ENTITIES) {
    if (p[0] === 0) ents.push({ type: p[1], layer: '', codes: [] }); else { const e = ents.at(-1)!; e.codes.push(p); if (p[0] === 8) e.layer = p[1]; }
  }
  const real = ents.filter((e) => e.type !== 'VERTEX' && e.type !== 'SEQEND');
  const count = (layer: string, type?: string) => real.filter((e) => e.layer === layer && (!type || e.type === type)).length;
  const verts = (layer: string) => {
    const out: [number, number][][] = []; let cur: [number, number][] = [];
    ents.filter((e) => e.layer === layer).forEach((e) => {
      if (e.type === 'POLYLINE') out.push(cur = []);
      if (e.type === 'VERTEX') cur.push([Number(e.codes.find((c) => c[0] === 10)![1]), Number(e.codes.find((c) => c[0] === 20)![1])]);
    });
    return out;
  };
  return { sections, header, layerTable, real, count, verts };
}

test('a floor as DXF: sections, units, layer table, entities per layer', () => {
  const r = drawingDxf(house(), { floor: 'main' }), d = parse(r.dxf);
  expect(Object.keys(d.sections)).toEqual(['HEADER', 'TABLES', 'ENTITIES']);
  expect(d.header.get('$INSUNITS')).toBe('6');           // metres
  for (const l of ['WALLS', 'DOORS', 'WINDOWS', 'ROOMS', 'ROOM-LABELS', 'FURNITURE', 'DIMENSIONS', 'OPENINGS']) expect(d.layerTable).toContain(l);
  expect(d.layerTable).toContain('0');
  expect(d.count('ROOMS', 'POLYLINE')).toBe(1);
  expect(d.count('FURNITURE', 'POLYLINE')).toBe(1);
  expect(d.count('WINDOWS', 'LINE')).toBe(4);                      // two jambs and two glass lines
  expect(d.count('ROOM-LABELS', 'TEXT')).toBe(2);                  // name and area
  expect(d.sections.ENTITIES.some(([c, v]) => c === 1 && v === 'K\\U+00F6k')).toBe(true);
  expect(d.sections.ENTITIES.some(([c, v]) => c === 1 && v === '20.0 m\\U+00B2')).toBe(true);
  // the layer counts the writer reports are what the reader finds
  for (const [layer, n] of Object.entries(r.layers)) expect(d.real.filter((e) => e.layer === layer).length).toBe(n);
  // every entity is on a layer of the table
  for (const e of d.real) expect(d.layerTable).toContain(e.layer);
});

test('coordinates are the house metres: a wall corner at its real x, y', () => {
  const d = parse(drawingDxf(house(), { floor: 'main' }).dxf);
  const pts = d.verts('WALLS').flat();
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const rects = house().floors[0].walls.map((w) => w.rect);   // the model's own wall footprints
  expect(Math.min(...xs)).toBeCloseTo(Math.min(...rects.map((r) => r[0])), 4);
  expect(Math.max(...xs)).toBeCloseTo(Math.max(...rects.map((r) => r[2])), 4);
  const room = d.verts('ROOMS')[0];
  expect(room).toEqual([[1, 2], [6, 2], [6, 6], [1, 6]]);
  // the wall pieces on the south wall: before the door and after it
  const south = d.verts('WALLS').filter((p) => p.every((q) => q[1] < 2.2));
  expect(south.length).toBe(2);
  const door = d.real.filter((e) => e.layer === 'DOORS' && e.type === 'LINE').map((e) => Number(e.codes.find((c) => c[0] === 10)![1]));
  expect(door.some((x) => Math.abs(x - 2) < 1e-6)).toBe(true);    // the jamb 1 m from the wall's start (x = 2)
  expect(Math.max(...ys)).toBeCloseTo(Math.max(...rects.map((r) => r[3])), 4);
});

test('layer toggles drop their DXF layers', () => {
  const only = (layers: any[]) => Object.keys(drawingDxf(house(), { floor: 'main', layers }).layers);
  expect(only(['rooms'])).toEqual(['ROOMS']);
  expect(only(['walls'])).toEqual(expect.arrayContaining(['WALLS', 'DOORS', 'WINDOWS']));
  expect(only(['walls'])).not.toContain('ROOMS');
  expect(only(['furniture'])).toEqual(['FURNITURE']);
  expect(only(['dims'])).toEqual(['DIMENSIONS']);
  expect(only(['labels'])).toEqual(['ROOM-LABELS']);
  expect(only(['openings'])).toEqual([]);                           // widths come with the walls only
  expect(only(['walls', 'openings'])).toContain('OPENINGS');
  expect(only(['grid'])).toEqual(['GRID']);
});

test('door swings are arcs', () => {
  const y = YAML.replace('openings: [{type: door, offset: 1, width: 0.9}]', 'openings: [{type: door, offset: 1, width: 0.9, hinge: start, opens: n, name: Front}]');
  const h = loadHouse(y, { lenient: true }).house;
  const d = parse(drawingDxf(h, { floor: 'main' }).dxf);
  expect(h.floors[0].doors.length).toBe(1);
  expect(d.count('DOORS', 'ARC')).toBe(1);
  const arc = d.real.find((e) => e.type === 'ARC')!;
  expect(Number(arc.codes.find((c) => c[0] === 40)![1])).toBeCloseTo(.9, 3);
});

test('the site plan: plot, house, parcel and setback', () => {
  const r = drawingDxf(house(), { site: true }), d = parse(r.dxf);
  expect(d.verts('PLOT')[0]).toEqual([[-10, -10], [15, -10], [15, 14], [-10, 14]]);
  expect(d.count('PARCEL', 'POLYLINE')).toBe(1);
  expect(d.count('SETBACK', 'POLYLINE')).toBe(1);
  expect(d.verts('HOUSE').length).toBe(1);
  expect(Object.keys(drawingDxf(house(), { site: true, layers: ['rooms', 'walls'] }).layers)).toEqual(['PLOT', 'HOUSE']);
  expect(drawingDxf(house(), { floor: 'site' }).floor).toBe('site');
  expect(() => drawingDxf(house(), { floor: 'nope' })).toThrow(/No floor/);
});
