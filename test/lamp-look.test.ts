// A lamp keeps its light, entity and place whatever it is drawn as (#493), and the light goes where its model goes.
import { describe, expect, test } from 'bun:test';
import { applyCommands, stageCommands } from '../src/app/commands.ts';
import { HouseDocument } from '../src/app/document.ts';
import { LIBRARY_MODELS } from '../src/app/catalogue.ts';
import { lampLooks, LOOKS, type Look } from '../src/core/device-looks.ts';
import { uidKey, uids } from '../src/core/normalize.ts';
import { changeLampLook } from '../src/core/ops/place-guide.ts';
import { lampPairs, restCommands, standingOn } from '../src/core/ops/rest.ts';
import { loadHouse } from '../src/core/index.ts';

const HOUSE = `house: Lamps # kept
floors:
  - id: g
    z: 0
    walls: [[0, 0, 8, 0], [8, 0, 8, 5], [8, 5, 0, 5], [0, 5, 0, 0]]
    rooms: [{key: a, rects: [[0, 0, 8, 5]]}]
    furniture:
      - {id: table, type: table, at: [6, 2]}
    lamps:
      - {id: one, kind: floor, entity: light.one, name: Corner, at: [2, 2], lumens: 800, kelvin: 2700} # mine
`;
const MODELS = LIBRARY_MODELS.filter((m) => m.category === 'Lamps').map((m): Look => ({ id: m.model, type: 'box', model: m.model, size: m.size, z: 0 }));
const run = (text: string, id: string, look: Look) => {
  const raw = stageCommands(text, [{ op: 'house.set', name: 'Lamps' }] as any).document.raw();
  const c = changeLampLook(raw, raw.floors[0], id, look), r = stageCommands(text, c.commands as any);
  loadHouse(r.document.toString());
  return { text: r.document.toString(), floor: r.document.raw().floors[0], id: String((r.changes[c.at] as any).id), raw: r.document.raw() };
};

describe('changing the look of a lamp', () => {
  test('from every kind to a model and back to every kind', () => {
    expect(MODELS.length).toBeGreaterThan(3);
    for (const look of lampLooks()) {
      const first = run(HOUSE, 'one', look), model = run(first.text, first.id, MODELS[0]!), l = model.floor.lamps[0], f = model.floor.furniture[1];
      expect(l).toMatchObject({ id: 'one', entity: 'light.one', name: 'Corner', mesh: false, lumens: 800, kelvin: 2700 });
      expect(l.kind).toBeUndefined();
      expect(f).toMatchObject({ model: MODELS[0]!.model, lamp: 'light.one', at: [2, 2] });
      expect(lampPairs(model.raw).get(model.id)?.lampId).toBe('one');
      const back = run(model.text, model.id, look);
      expect(back.floor.furniture.length).toBe(1);
      expect(back.floor.lamps[0]).toMatchObject({ id: 'one', kind: look.lamp, entity: 'light.one', lumens: 800 });
      expect(back.floor.lamps[0].mesh).toBeUndefined();
      expect(back.id).toBe('one');
      expect(back.text).toContain('# mine');
    }
  });
  test('from one model to another, asked of the model or of its light; one that no light is bound to', () => {
    const a = run(HOUSE, 'one', MODELS[0]!);
    for (const id of [a.id, 'one']) {
      const b = run(a.text, id, MODELS[1]!);
      expect(b.floor.furniture.map((x: any) => x.model)).toEqual([undefined, MODELS[1]!.model]);
      expect(b.floor.lamps.length).toBe(1);
      expect(lampPairs(b.raw).get(b.id)?.lampId).toBe('one');
    }
    const free = run(HOUSE.replace(', entity: light.one, name: Corner', ''), 'one', MODELS[0]!);
    expect(lampPairs(free.raw).get(free.id)?.lampId).toBe('one');
    expect(run(free.text, free.id, LOOKS['lamp:pendant']!).floor.lamps[0]).toMatchObject({ kind: 'pendant', at: [2, 2] });
  });
});

test('the light goes along when its model is moved, and up when that is put on a table', () => {
  const m = run(HOUSE, 'one', MODELS.find((x) => /table/.test(x.model!)) ?? MODELS[0]!), z = m.floor.lamps[0].points[0][2];
  expect(standingOn(m.raw, [m.id])).toEqual(['one']);
  expect(standingOn(m.raw, ['one'])).toEqual([]);
  const on = stageCommands(m.text, [{ op: 'item.set', id: m.id, at: [6, 2], z: 0.75 }, { op: 'lamp.set', id: 'one', points: [[6, 2, z + 0.75]] }] as any).document;
  // the table takes both along; moved on the table it settles on the top (0.74 m), and its light with it
  const raw = on.raw();
  expect(standingOn(raw, ['table']).sort()).toEqual([m.id, 'one'].sort());
  expect(restCommands(raw, [{ id: m.id, at: [6.1, 2] }, { id: 'one', at: [6.1, 2] }])).toEqual([
    { op: 'item.set', id: m.id, z: 0.74 }, { op: 'lamp.set', id: 'one', points: [[6.1, 2, Math.round((z + 0.74) * 1000) / 1000]] }]);
  expect(uids(raw).get(uidKey('g', 'lamps', 0))).toBe('one');
});

test('a lamp drawn as a model is copied and deleted with its light (#545)', () => {
  const text = `house: Lamps
floors:
  - id: f
    z: 0
    height: 2.5
    walls: [[0, 0, 6, 0], [6, 0, 6, 5], [6, 5, 0, 5], [0, 5, 0, 0]]
    furniture:
      - {id: m, type: box, name: Floor lamp, model: "lib:lamp-globe", at: [2, 2], size: [0.2, 0.2, 0.25], lamp: light.a}
    lamps:
      - {id: l, name: Floor lamp, mesh: false, points: [[2, 2, 0.2]], entity: light.a, lumens: 700}   # keep
`;
  const run = (cmds: any[]) => { const d = HouseDocument.parse(text); applyCommands(d, cmds); return d; };
  for (const cmd of [{ op: 'item.copy', id: 'm', by: [1, 0], drop_refs: true }, { op: 'group.copy', refs: ['m'], floor: 'f', by: [1, 0] }]) {
    const d = run([cmd]), f = d.raw().floors[0];
    expect([f.furniture.length, f.lamps.length]).toEqual([2, 2]);
    expect(f.lamps[1]).toMatchObject({ name: 'Floor lamp', mesh: false, points: [[3, 2, 0.2]], lumens: 700 });
    expect([f.lamps[1].entity, f.furniture[1].lamp]).toEqual([undefined, undefined]);
    expect(lampPairs(d.raw()).size).toBe(4);
    expect(d.toString()).toContain('# keep');
  }
  const both = run([{ op: 'group.copy', refs: ['m', 'l'], floor: 'f', by: [1, 0] }]).raw().floors[0];
  expect(both.lamps.length).toBe(2);
  const gone = run([{ op: 'group.delete', refs: ['m'], drop_refs: true }]).raw().floors[0];
  expect([gone.furniture?.length ?? 0, gone.lamps?.length ?? 0]).toEqual([0, 0]);
  const moved = run([{ op: 'group.move', refs: ['m'], by: [1, 0] }]).raw().floors[0];
  expect(moved.lamps[0].points).toEqual([[3, 2, 0.2]]);
});
