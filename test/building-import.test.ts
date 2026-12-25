// #602: building.import brings a building from a template or another house file.
import { describe, expect, test } from 'bun:test';
import { stageCommands } from '../src/app/commands.ts';
import { History } from '../src/app/history.ts';
import { HouseDocument } from '../src/core/document.ts';
import { normalize } from '../src/core/normalize.ts';
import { makeHouse } from '../src/core/templates.ts';
import { importBuilding, previewImport } from '../src/core/ops/building-import.ts';
import { floorBox, highestGround } from '../src/geom/settle.ts';
import { houseChecks } from '../src/core/house-checks.ts';
import { structureErrors } from '../src/build.ts';
import { boxOnSite } from '../src/core/frame.ts';

const HILL = makeHouse('hillside', { plot_width: 60, plot_depth: 50 });
const stage = (cmds: unknown[], text = HILL) => stageCommands(text, cmds as any);
const cottage = (name: string, more: Record<string, unknown> = {}) => ({ op: 'building.import', template: 'cottage', name, ...more });
const fails = (cmds: unknown[], re: RegExp, text = HILL) => {
  let err: any;
  try { stage(cmds, text); } catch (e) { err = e; }
  expect(err).toBeDefined();
  expect(String(err.message)).toMatch(re);
};
/** every id and room key in the house, with how often */
function dupes(raw: any): string[] {
  const seen = new Map<string, number>();
  const walk = (v: any) => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (!v || typeof v !== 'object') return;
    for (const k of ['id', 'key']) if (typeof v[k] === 'string') seen.set(v[k], (seen.get(v[k]) ?? 0) + 1);
    Object.values(v).forEach(walk);
  };
  walk(raw.floors);
  return [...seen].filter(([, n]) => n > 1).map(([k]) => k);
}

describe('building.import (#602)', () => {
  test('the cottage template on a sloped plot sits on the ground beside the house and passes check', () => {
    const r = stage([cottage('Cottage 1')]);
    const c = r.changes[0] as any;
    expect(c.building).toBe('Cottage 1');
    expect(c.roofs).toBe(1);
    const house = normalize(r.document.raw());
    expect(house.site.terrain).toBeTruthy();
    const f = house.floors.find((x) => x.building === 'Cottage 1')!;
    const box = floorBox(f)!;
    // the template's floor is 0.3 m above its garden: so it is here, above the highest ground under it
    expect(f.z).toBeCloseTo(highestGround(house.site, box, f.frame) + 0.3, 3);
    // beside the house, on the plot, clear of it
    const main = floorBox(house.floors.find((x) => x.id === 'ground')!)!;
    const plot = house.site.plot;
    expect(box[0] >= plot[0] && box[1] >= plot[1] && box[2] <= plot[2] && box[3] <= plot[3]).toBe(true);
    expect(box[2] <= main[0] || box[0] >= main[2] || box[3] <= main[1] || box[1] >= main[3]).toBe(true);
    expect(c.rect).toEqual(box);
    expect(structureErrors(house)).toEqual([]);
    expect(houseChecks(house).map((x) => x.message)).toEqual(houseChecks(normalize(HouseDocument.parse(HILL).raw())).map((x) => x.message));
    // it brings what its walls and roof use
    expect(r.document.raw().materials.cottage_red).toBeTruthy();
    expect(c.dropped.site).toContain('plot');
  });

  test('importing the same file twice gives no id clashes, and building.copy still works on it', () => {
    const r = stage([cottage('A', { at: [30, 0] }), cottage('B', { at: [30, 12] }), { op: 'building.copy', building: 'A', name: 'C', by: [0, -12] }]);
    const raw = r.document.raw();
    expect(dupes(raw)).toEqual([]);
    const a = r.changes[0] as any, b = r.changes[1] as any;
    expect(a.floors[0]).not.toBe(b.floors[0]);
    expect(Object.keys(b.ids).length).toBeGreaterThan(Object.keys(a.ids).length);
    expect(new Set(raw.floors.at(-1).roofs.map((x: any) => x.name)).size).toBe(raw.floors.at(-1).roofs.length);
    expect(() => normalize(raw)).not.toThrow();
  });

  test('at is the middle of the footprint; rot goes into buildings:, not into the walls', () => {
    const straight = stage([cottage('S', { at: [30, 5] })]);
    const s = normalize(straight.document.raw()).floors.find((x) => x.building === 'S')!;
    const box = floorBox(s)!;
    expect([(box[0] + box[2]) / 2, (box[1] + box[3]) / 2]).toEqual([30, 5]);
    const turned = stage([cottage('T', { at: [30, 5], rot: 30 })]);
    const raw = turned.document.raw();
    const fl = raw.floors.find((x: any) => x.building === 'T');
    expect(fl.walls[0].from).toEqual([0, 0]);                 // as the template writes it
    expect(raw.buildings).toEqual([expect.objectContaining({ name: 'T', rot: 30 })]);
    const t = normalize(raw).floors.find((x) => x.building === 'T')!;
    const site = boxOnSite(t.frame, floorBox(t)!);
    expect((site[0] + site[2]) / 2).toBeCloseTo(30, 2);
    expect((site[1] + site[3]) / 2).toBeCloseTo(5, 2);
  });

  test('is one undo step', () => {
    const h = new History();
    h.push(HILL);
    const after = stage([cottage('Cottage 1')]).document.toString();
    expect(after).not.toBe(HILL);
    expect(h.undo(after)).toBe(HILL);
    expect(h.redo(HILL)).toBe(after);
  });

  test('from another house file: its main house or one of its buildings; entities stay behind unless asked', () => {
    const other = stage([cottage('Shed', { at: [30, 0] })], makeHouse('villa')).document.toString()
      .replace('name: Living room', 'name: Living room, area: living_room')
      .replace('{type: sofa,', '{type: sofa, entity: media_player.sofa,');
    const main = stage([{ op: 'building.import', text: other, name: 'Villa 2', at: [-30, 0] }]);
    const c = main.changes[0] as any;
    expect(c.floors).toEqual(['villa-2']);
    expect(c.dropped.buildings).toEqual(['Shed']);
    expect(c.dropped.entities).toEqual(['media_player.sofa']);
    expect(c.dropped.areas).toEqual(['living_room']);
    expect(main.document.toString()).not.toContain('media_player.sofa');
    const kept = stage([{ op: 'building.import', text: other, name: 'Villa 2', at: [-30, 0], keep_entities: true }]);
    expect(kept.document.toString()).toContain('media_player.sofa');
    expect((kept.changes[0] as any).dropped.entities).toBeUndefined();
    const shed = stage([{ op: 'building.import', text: other, building: 'Shed', name: 'Shed 2', at: [-30, 0], id_prefix: 'p-' }]);
    const sc = shed.changes[0] as any;
    expect(sc.dropped.buildings).toEqual(['the house']);
    const fl = shed.document.raw().floors.find((x: any) => x.building === 'Shed 2');
    expect(fl.walls.every((w: any) => !w.id || w.id.startsWith('p-'))).toBe(true);
    expect(fl.rooms.every((r: any) => r.key.startsWith('p-'))).toBe(true);
  });

  test('model files named by a relative path are listed in needs', () => {
    const other = makeHouse('cottage').replace('model: tableCoffee', 'model: models/table.glb');
    const c = stage([{ op: 'building.import', text: other, name: 'C', at: [30, 0] }]).changes[0] as any;
    expect(c.needs).toEqual(['models/table.glb']);
  });

  test('a refusal changes nothing', () => {
    fails([cottage('X'), cottage('X')], /already a building 'X'/);
    fails([{ op: 'building.import', file: 'other.yaml', name: 'X' }], /reads no files/);
    fails([{ op: 'building.import', template: 'cottage', text: 'house: a', name: 'X' }], /one of template/);
    fails([cottage('X', { params: { width: 99 } })], /width/);
    fails([{ op: 'building.import', text: 'house: Empty\nfloors:\n  - {id: g, z: 0}\n', name: 'X' }], /empty.*nothing to import/);
    fails([{ op: 'building.import', template: 'empty', name: 'X' }], /empty|nothing to import/);
    fails([{ op: 'building.import', text: 'house: [', name: 'X' }], /not a house file/);
    const doc = HouseDocument.parse(HILL);
    expect(() => importBuilding(doc, { op: 'building.import', template: 'nope', name: 'X' })).toThrow(/no template/);
    expect(doc.toString()).toBe(HILL);
  });

  test('previewImport gives the footprint without changing anything', () => {
    const doc = HouseDocument.parse(HILL);
    const raw = doc.raw(), before = JSON.stringify(raw);
    const p = previewImport(raw, cottage('Cottage 1', { at: [30, 5] }));
    expect(JSON.stringify(raw)).toBe(before);
    expect(p.rect).toEqual([25.35, 1.25, 34.65, 8.75]);        // the outer faces, 9.3 × 7.5 m round [30, 5]
    expect(p.floors).toEqual(['cottage-1']);
    expect(p.rect).toEqual((stage([cottage('Cottage 1', { at: [30, 5] })]).changes[0] as any).rect);
  });
});
