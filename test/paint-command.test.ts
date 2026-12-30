// #1004: `paint`, one command for the colour of one part of anything, for this one, the room or all like it.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyCommands, COMMANDS, stageCommands, type EditCommand } from '../src/app/commands.ts';
import { HouseDocument } from '../src/core/document.ts';
import { clearFace, paint, partsAt, type PaintResult } from '../src/core/ops/paint.ts';

const RED = '#c0392b', BLUE = '#2b5fc0';
// two rooms side by side with a wall between, a third (Den) open to the first along one long wall
const HOUSE = `house: Paint test   # kept
components:
  cab: {type: box, model: kitchenCabinetUpper, size: [0.8, 0.35, 0.7], frame: white, metal: brass}
materials:
  sage: {name: Sage, color: "#9caf88"}
floors:
  - id: g
    name: Ground
    z: 0
    height: 2.5
    facade: brick
    rooms:
      - {key: a, name: A, rects: [[0, 0, 4, 4]], floor: oak}   # room a
      - {key: b, name: B, rects: [[4, 0, 8, 4]], floor: oak}
      - {key: den, name: Den, rects: [[8, 0, 10, 4]], floor: carpet}
    walls:
      - {from: [0, 0], to: [10, 0], outer: true}     # south
      - {from: [10, 0], to: [10, 4], outer: true}
      - {from: [10, 4], to: [0, 4], outer: true, plinth: concrete}
      - {from: [0, 4], to: [0, 0], outer: true}
      - from: [4, 0]          # the wall between
        to: [4, 4]
        openings:
          - {type: door, offset: 1, width: 0.9, door: {name: One}}   # a door
          - {type: open, offset: 2.5, width: 0.8}
    stairs:
      - {rect: [0.2, 2.8, 1.2, 3.8], rise: 1, railing: left}
    furniture:
      - {type: box, component: cab, at: [1, 0.3], z: 1.5, name: Cab 1}   # first cabinet
      - {type: box, component: cab, at: [2, 0.3], z: 1.5, name: Cab 2, frame: walnut}
      - {type: box, component: cab, at: [6, 0.3], z: 1.5, name: Cab 3}
      - {type: chair, at: [1, 2], name: Chair 1}
      - {type: chair, at: [2, 2], name: Chair 2, material: oak}
      - {type: chair, at: [6, 2], name: Chair 3}
      - {type: box, at: [3, 3], size: [1, 0.3, 0.02], name: Shelf 1}
      - {type: box, at: [3, 3.5], size: [1, 0.3, 0.02], name: Shelf 2}
      - {type: box, at: [2, 3.5], size: [1, 1, 1], name: Crate}
      - {type: tv, at: [3, 1], name: TV}
      - {type: kitchen_unit, unit: base_door, at: [5, 3.7], name: Base 1}
      - {type: kitchen_unit, unit: base_drawers, at: [5.6, 3.7], name: Base 2, material: sage}
      - {type: kitchen_unit, unit: wall_door, at: [5, 3.8], name: Wall unit 1}
      - {type: kitchen_unit, unit: wall_door, at: [5.6, 3.8], name: Wall unit 2, material: walnut}
    lamps:
      - {at: [2, 2], z: 2.4, id: lamp-1}
site:
  roofs:
    - {name: Main, type: gable, rect: [0, 0, 10, 4], ridge: x, pitch: 30, dormers: [{side: s, at: 5, width: 1.5}]}
  features:
    - {type: path, points: [[0, -3], [5, -3]], width: 1, name: Path 1}
    - {type: path, points: [[0, -6], [5, -6]], width: 1, name: Path 2}
    - {type: path, points: [[0, -9], [5, -9]], width: 1, name: Path 3, material: gravel}
    - {type: deck, points: [[0, 5], [3, 5], [3, 8], [0, 8]], name: Deck}
  outdoor:
    - {type: tree, at: [-5, 3], name: Oak}
    - {type: tree, at: [-5, 8], name: Pine, shape: pine}
`;
const run = (c: Record<string, unknown>, text = HOUSE) => {
  const { document, changes } = stageCommands(text, [{ op: 'paint', ...c } as EditCommand]);
  return { r: changes[0] as unknown as PaintResult, raw: document.raw(), text: document.toString() };
};
const refs = (r: PaintResult) => r.changes.map((c) => c.ref);
const named = (raw: any, name: string) => [...raw.floors[0].furniture, ...raw.site.features, ...raw.site.outdoor].find((x: any) => x.name === name);
const fails = (c: Record<string, unknown>, text = HOUSE) => { try { run(c, text); } catch (e) { return (e as Error).message; } return ''; };

describe('pieces', () => {
  test('this one: the key that colours the part, on the piece, never on the component; comments stay', () => {
    const { r, raw, text } = run({ target: 'Cab 1', material: RED });
    expect([r.part, r.changed, r.changes[0]]).toEqual(['frame', 1, { ref: 'g:box:cab-1', part: 'frame', from: 'white', to: RED }]);
    expect([named(raw, 'Cab 1').frame, named(raw, 'Cab 3').frame, raw.components.cab.frame]).toEqual([RED, undefined, 'white']);
    for (const c of ['# kept', '# first cabinet', '# a door', '# the wall between']) expect(text).toContain(c);
    expect(text.split('\n').filter((l, i) => l !== HOUSE.split('\n')[i]).length).toBe(1);
  });
  test('a part by its key or by what it is called', () => {
    for (const part of ['metal', 'handles', 'Handles']) expect(named(run({ target: 'Cab 1', part, material: 'sage' }).raw, 'Cab 1').metal).toBe('sage');
    expect(fails({ target: 'Cab 1', part: 'wheels', material: RED })).toMatch(/has no part 'wheels': its parts are frame \(Fronts\)/);
  });
  test('the room and the house: the same component', () => {
    expect(refs(run({ target: 'Cab 1', material: RED, reach: 'room' }).r)).toEqual(['g:box:cab-1', 'g:box:cab-2']);
    const { r, raw } = run({ target: 'Cab 1', material: RED, reach: 'house' });
    expect(r.changed).toBe(3);
    expect(raw.components.cab.frame).toBe('white');
    expect(named(raw, 'Shelf 1').material).toBeUndefined();
  });
  test('without a component: the same type and model; a plain box also the same size', () => {
    expect(refs(run({ target: 'Chair 1', material: RED, reach: 'room' }).r)).toEqual(['g:chair:chair-1', 'g:chair:chair-2']);
    expect(run({ target: 'Chair 1', material: RED, reach: 'house' }).r.changed).toBe(3);
    expect(refs(run({ target: 'Shelf 1', material: RED, reach: 'house' }).r)).toEqual(['g:box:shelf-1', 'g:box:shelf-2']);
    expect(run({ target: 'Oak', material: RED, reach: 'house' }).r.changed).toBe(1);      // the pine is another shape
  });
  test('kitchen cabinets: of one kind, or in one colour', () => {
    // Base 1 and Wall unit 1 have the same colour, Base 2 is under the worktop too; Wall unit 2 is neither
    expect(refs(run({ target: 'Base 1', part: 'fronts', material: RED, reach: 'room' }).r).map((x) => x.split(':')[2])).toEqual(['base-1', 'base-2', 'wall-unit-1']);
    expect(run({ target: 'Base 1', part: 'worktop', material: RED, reach: 'room' }).r).toMatchObject({ changed: 2, skipped: [] });
  });
  test('null takes the piece\'s own colour away, also one that lay unused under it', () => {
    expect(named(run({ target: 'Cab 2', material: null }).raw, 'Cab 2')).toEqual({ type: 'box', component: 'cab', at: [2, 0.3], z: 1.5, name: 'Cab 2' });
    const twice = HOUSE.replace('name: Crate}', 'name: Crate, model: kitchenCabinetUpper, frame: walnut, material: grey}');
    expect(named(run({ target: 'Crate', material: null }, twice).raw, 'Crate')).toEqual({ type: 'box', at: [2, 3.5], size: [1, 1, 1], name: 'Crate', model: 'kitchenCabinetUpper' });
    const all = run({ target: 'Cab 1', material: null, reach: 'house' });
    expect([all.r.changed, all.r.skipped.map((s) => s.why)]).toEqual([1, ['has no colour of its own here', 'has no colour of its own here']]);
    const back = run({ target: 'Cab 1', material: null }, run({ target: 'Cab 1', material: RED }).text);
    expect(back.text).toBe(HOUSE);
  });
  test('the mark of a painted model goes with its last painted part', () => {
    const doc = HouseDocument.parse(HOUSE.replace('{type: tv, at: [3, 1], name: TV}', '{type: box, model: "lib:armchair-oak", at: [3, 1], name: Oak chair}'));
    const before = doc.toString(), of = (part: string | undefined, material: string | null) => paint(doc, { target: 'Oak chair', part, material });
    const main = of(undefined, RED);
    expect(named(doc.raw(), 'Oak chair').keep_materials).toBe('painted');
    const second = partsAt(doc, doc.findItem('g:box:oak-chair')!.path)[1]!;
    of(second.part, BLUE);
    of(main.part, null);
    expect(named(doc.raw(), 'Oak chair')).toMatchObject({ keep_materials: 'painted', [second.key[0]!]: BLUE });
    of(second.part, null);
    expect(doc.toString()).toBe(before);
  });
  test('part colours that never showed do not start to when another part is painted (#995)', () => {
    const file = HOUSE.replace('{type: tv, at: [3, 1], name: TV}', '{type: box, model: "lib:armchair-oak", at: [3, 1], name: Oak chair, material: grey, legs: "#00ff00", frame: "#00ee00", fabric: "#00dd00"}');
    const doc = HouseDocument.parse(file), chair = () => named(doc.raw(), 'Oak chair'), path = doc.findItem('g:box:oak-chair')!.path;
    // they are no colours of its own: what is told is what one sees
    expect(partsAt(doc, path).map((p) => [p.part, p.own, String(p.now).startsWith('#00')])).toEqual(partsAt(doc, path).map((p) => [p.part, false, false]));
    paint(doc, { target: 'Oak chair', part: 'fabric', material: RED });
    expect(chair()).toEqual({ type: 'box', model: 'lib:armchair-oak', at: [3, 1], name: 'Oak chair', material: 'grey', fabric: RED, keep_materials: 'painted' });
    paint(doc, { target: 'Oak chair', part: 'frame', material: BLUE });                 // once marked, what is there shows and stays
    expect(chair()).toMatchObject({ fabric: RED, frame: BLUE });
    // the component gives one: it is left as it is for the others, and this chair keeps the look of its frame
    const shared = HouseDocument.parse(HOUSE.replace('{type: tv, at: [3, 1], name: TV}', '{type: box, component: oaken, at: [3, 1], name: Oak chair}').replace('components:', 'components:\n  oaken: {type: box, model: "lib:armchair-oak", frame: "#00ee00"}'));
    const look = partsAt(shared, shared.findItem('g:box:oak-chair')!.path).find((p) => p.part === 'frame')!.now;
    paint(shared, { target: 'Oak chair', part: 'fabric', material: RED });
    expect(named(shared.raw(), 'Oak chair')).toMatchObject({ fabric: RED, frame: look, keep_materials: 'painted' });
    expect(shared.raw().components.oaken).toEqual({ type: 'box', model: 'lib:armchair-oak', frame: '#00ee00' });
  });
  test('what takes no colour says why', () => {
    expect(fails({ target: 'TV', material: RED })).toMatch(/has no colour to change/);
    expect(fails({ target: 'lamp-1', material: RED })).toMatch(/its colour is the light's/);
    expect(fails({ target: 'Oak', material: RED, reach: 'room' })).toMatch(/is in no room/);
  });
  test('a list of things is one step', () => {
    expect(run({ target: ['Base 1', 'Base 2'], part: 'worktop', material: RED }).r.changed).toBe(2);
  });
});

describe('wall faces', () => {
  const fin = (raw: any, i: number) => raw.floors[0].walls[i].finish;
  test('this part, between corners, and the whole face', () => {
    const one = run({ target: 'g.walls[0]', side: 'n', at: 1, material: RED });
    expect([one.r.changed, one.r.changes[0]]).toEqual([1, { ref: 'g.walls[0]', side: 'n', a: 0, b: 4, part: 'face', from: 'wall', to: RED }]);
    expect(fin(one.raw, 0)).toEqual({ n: [{ material: RED, width: 4 }] });
    expect(fin(run({ target: 'g.walls[0]', side: 'n', material: RED }).raw, 0)).toEqual({ n: RED });
    expect(fails({ target: 'g.walls[0]', material: RED })).toMatch(/side is n or s/);
  });
  test('the room: its faces, not the other side and not the next room\'s part of an open wall', () => {
    const { r, raw } = run({ target: 'g.walls[4]', side: 'e', at: 0.5, material: RED, reach: 'room' });
    expect(new Set(refs(r))).toEqual(new Set(['g.walls[0]', 'g.walls[2]', 'g.walls[4]']));
    expect(fin(raw, 0)).toEqual({ n: [{ material: RED, offset: 4, width: 4 }] });              // B only: the Den is open to it
    expect(fin(raw, 2)).toEqual({ s: [{ material: RED, offset: 2, width: 4 }] });
    expect(fin(raw, 4).w).toBeUndefined();
    expect(run({ target: 'b', part: 'walls', material: RED }).text).toBe(run({ target: 'g.walls[4]', side: 'e', at: 0.5, material: RED, reach: 'room' }).text);
    expect(fails({ target: 'g.walls[0]', side: 'n', material: RED, reach: 'room' })).toMatch(/in a and b and den: say which with room/);
    expect(run({ target: 'g.walls[0]', side: 'n', room: 'b', material: RED, reach: 'room' }).text).toContain('width: 4');
    expect(fails({ target: 'g.walls[0]', side: 's', material: RED, reach: 'room' })).toMatch(/is in no room/);
  });
  test('the house: the same colour now, indoors and outdoors apart; tiles stay', () => {
    const tiled = HOUSE.replace('outer: true}     # south', 'outer: true, finish: {n: [wall, {material: wall_tiles, z: [0.9, 1.5]}]}}     # south');
    const first = run({ target: 'g.walls[4]', side: 'w', at: 0.5, material: BLUE }, tiled).text;
    const { r, raw } = run({ target: 'g.walls[0]', side: 'n', at: 1, material: RED, reach: 'house' }, first);
    expect(fin(raw, 0)).toEqual({ n: [RED, { material: 'wall_tiles', z: [0.9, 1.5] }] });
    expect(r.changes.every((c) => c.from === 'wall')).toBe(true);
    expect(JSON.stringify(fin(raw, 4).w)).toContain(BLUE);                                    // was blue, so not alike
    expect(fin(raw, 0).s).toBeUndefined();                                                    // the outside
    const out = run({ target: 'g.walls[0]', side: 's', material: RED, reach: 'house' });
    expect([fin(out.raw, 0), fin(out.raw, 1), fin(out.raw, 2), fin(out.raw, 3), fin(out.raw, 4)]).toEqual([{ s: RED }, { e: RED }, { n: RED }, { w: RED }, undefined]);
  });
  test('null: the wall\'s own colour again, there only', () => {
    const red = run({ target: 'b', part: 'walls', material: RED }).text;
    expect(run({ target: 'b', part: 'walls', material: null }, red).raw).toEqual(HouseDocument.parse(HOUSE).raw());
    const whole = run({ target: 'g.walls[0]', side: 'n', material: RED }).text;
    expect(fin(run({ target: 'g.walls[0]', side: 'n', at: 1, material: null }, whole).raw, 0)).toEqual({ n: [{ material: RED, offset: 4 }] });
    expect(clearFace([RED, { material: BLUE, offset: 2, width: 1 }, { material: 'wall_tiles', z: [0, 1] }], { a: 4, b: 6, length: 10 })).toEqual([
      { material: RED, width: 2 }, { material: BLUE, offset: 2, width: 1 }, { material: RED, offset: 3, width: 1 }, { material: RED, offset: 6 }, { material: 'wall_tiles', z: [0, 1] }]);
  });
  test('a short wall, a slanted and a curved one', () => {
    const text = `house: Shapes
floors:
  - id: g
    name: Ground
    z: 0
    height: 2.5
    rooms: [{key: r, name: R, points: [[0, 0], [4, 0], [4, 3], [2, 4], [0, 3]]}]
    walls:
      - [0, 0, 4, 0]
      - {from: [4, 0], to: [4, 3], bulge: -0.4}
      - {from: [4, 3], to: [2, 4]}
      - {from: [2, 4], to: [0, 3]}
      - {from: [0, 3], to: [0, 0]}
`;
    const { r, raw } = run({ target: 'r', part: 'walls', material: RED }, text);
    expect(r.changes.map((c) => [c.ref, c.side])).toEqual([['g.walls[0]', 'n'], ['g.walls[1]', 'left'], ['g.walls[2]', 'left'], ['g.walls[3]', 'left'], ['g.walls[4]', 'e']]);
    expect(raw.floors[0].walls[0]).toEqual({ from: [0, 0], to: [4, 0], finish: { n: RED } });
  });
  test('the plinth and the façade are parts of an outer wall', () => {
    expect(run({ target: 'g.walls[2]', part: 'plinth', material: RED }).raw.floors[0].walls[2].plinth).toBe(RED);
    expect(run({ target: 'g.walls[2]', part: 'plinth', material: null }).raw.floors[0].walls[2].plinth).toBeUndefined();
    expect(refs(run({ target: 'g.walls[0]', part: 'plinth', material: RED, reach: 'house' }).r)).toEqual(['g.walls[0]', 'g.walls[1]', 'g.walls[3]']);
    expect(run({ target: 'g.walls[0]', part: 'facade', material: RED }).raw.floors[0].walls[0].facade).toBe(RED);
    expect(fails({ target: 'g.walls[4]', part: 'plinth', material: RED })).toMatch(/inner wall/);
  });
});

describe('the rest', () => {
  test('a floor and a ceiling: this room, or every room with the same now', () => {
    expect(run({ target: 'a', material: RED }).raw.floors[0].rooms.map((r: any) => r.floor)).toEqual([RED, 'oak', 'carpet']);
    expect(run({ target: 'g/a', part: 'floor', material: RED, reach: 'house' }).raw.floors[0].rooms.map((r: any) => r.floor)).toEqual([RED, RED, 'carpet']);
    expect(run({ target: 'a', part: 'ceiling', material: RED, reach: 'house' }).r.changed).toBe(3);
    expect('floor' in run({ target: 'a', material: null }).raw.floors[0].rooms[0]).toBe(false);
  });
  test('a door, a stair, a roof, a dormer, a garden path', () => {
    const door = (r: { raw: any }) => r.raw.floors[0].walls[4].openings[0].door;
    const at = 'g.walls[4].openings[0]', red = run({ target: at, material: RED });
    expect(door(red)).toEqual({ name: 'One', material: RED });
    expect(red.text).toContain('# a door');
    expect(door(run({ target: at, material: null }, red.text))).toEqual({ name: 'One' });
    expect(fails({ target: at, material: RED, reach: 'room' })).toMatch(/in a and b: say which with room|in b and a: say which with room/);
    expect(run({ target: at, material: RED, reach: 'room', room: 'a' }).r.changed).toBe(1);
    expect(fails({ target: 'g.walls[4].openings[1]', material: RED })).toMatch(/passage/);
    expect(run({ target: 'g.stairs[0]', part: 'railing', material: RED }).raw.floors[0].stairs[0].railing_material).toBe(RED);
    expect(run({ target: 'Main', material: RED }).raw.site.roofs[0].material).toBe(RED);
    expect(run({ target: 'Main', part: 'gables', material: RED }).raw.site.roofs[0].gables).toBe(RED);
    expect(run({ target: 'Main.dormers[0]', part: 'walls', material: RED }).raw.site.roofs[0].dormers[0].walls).toBe(RED);
    expect(refs(run({ target: 'Path 1', material: RED, reach: 'house' }).r)).toEqual(['site:path:path-1', 'site:path:path-2']);
    expect(named(run({ target: 'Deck', part: 'sides', material: RED }).raw, 'Deck').sides).toBe(RED);
  });
  test('what is in `fixed` is left and named', () => {
    const { r, raw } = run({ target: 'Cab 1', material: RED, reach: 'house', fixed: ['Cab 2'] });
    expect([r.changed, r.skipped]).toEqual([2, [{ ref: 'g:box:cab-2', why: 'fixed' }]]);
    expect(named(raw, 'Cab 2').frame).toBe('walnut');
    expect(run({ target: 'b', part: 'walls', material: RED, fixed: ['g.walls[0]'] }).r).toMatchObject({ changed: 3, skipped: [{ ref: 'g.walls[0]', why: 'fixed' }] });
    expect(run({ target: 'g.walls[4].openings[0]', material: RED, fixed: ['g.walls[4]'] }).r.changed).toBe(0);
  });
  test('a dry run says the same and writes nothing; an unknown material, part, reach or thing is refused', () => {
    const p = run({ target: 'Cab 1', material: RED, reach: 'house', preview: true });
    expect([p.text, p.r.preview, p.r.changed]).toEqual([HOUSE, true, 3]);
    expect(fails({ target: 'Cab 1', material: 'nope' })).toMatch(/no material 'nope'/);
    expect(fails({ target: 'Cab 1' })).toMatch(/null takes the colour away/);
    expect(fails({ target: 'Cab 1', material: RED, reach: 'street' })).toMatch(/this, room or house/);
    expect(fails({ target: 'nobody', material: RED })).toMatch(/there is no 'nobody'/);
    expect(COMMANDS.some((c) => c.op === 'paint')).toBe(true);
  });
  test('a place needs the revision it was read from, as in other commands; confirmed measures are not touched', () => {
    const doc = HouseDocument.parse(HOUSE);
    expect(() => applyCommands(doc, [{ op: 'paint', target: 'g.walls[0]', side: 'n', material: RED }], true)).toThrow(/requires --expect/);
    const sure = HOUSE.replace('- from: [4, 0]          # the wall between', '- confirmed: [length]\n        from: [4, 0]          # the wall between');
    expect(run({ target: 'a', part: 'walls', material: RED }, sure).raw.floors[0].walls[4].confirmed).toEqual(['length']);
  });
});

test('the parts a thing has, for Properties: what each is now, whether it is its own, and what it goes back to', () => {
  const doc = HouseDocument.parse(HOUSE), of = (ref: string) => { const list = partsAt(doc, doc.findItem(ref)?.path ?? doc.pathOf(ref)); return list.map((p) => [p.label, p.now, p.own, p.back.value, p.back.from]); };
  expect(of('g:box:cab-1')).toEqual([['Fronts', 'white', false, 'white', 'component'], ['Handles', 'brass', false, 'brass', 'component']]);
  expect(of('g:box:cab-2')[0]).toEqual(['Fronts', 'walnut', true, 'white', 'component']);
  expect(of('g:chair:chair-2').map((x) => [x[2], x[4]])).toContainEqual([true, 'catalogue']);
  expect(of('g:tv:tv')).toEqual([]);
  expect(of('g.stairs[0]')).toEqual([['Steps', 'oak', false, 'oak', 'built-in'], ['Railing', 'steel', false, 'steel', 'built-in']]);
  expect(of('g.walls[4].openings[0]')).toEqual([['Door leaf', 'door_inner', false, 'door_inner', 'built-in']]);
  expect(of('g.walls[2]')[0]).toEqual(['Plinth', 'concrete', true, 'plinth', 'built-in']);
  expect(of('g.walls[4]')).toEqual([]);
  expect(partsAt(doc, ['site', 'features', 3]).map((p) => p.label)).toEqual(['Top', 'Sides']);
});

test('every example house still builds with everything in it painted, and painting back gives the walls their own colour', () => {
  const ROOT = join(import.meta.dir, '..', 'examples');
  for (const name of ['bungalow', 'city-apartment', 'hillside-house', 'small-villa']) {
    const text = readFileSync(join(ROOT, name, 'house.yaml'), 'utf8'), raw = HouseDocument.parse(text).raw();
    const ops = raw.floors.flatMap((f: any) => (f.rooms ?? []).slice(0, 3).flatMap((r: any) => (r.floor === null ? [] : [{ op: 'paint', target: `${f.id}/${r.key}`, part: 'walls', material: RED }])));
    const kinds = new Set<string>();
    for (const f of raw.floors) (f.furniture ?? []).forEach((it: any, i: number) => { if (!kinds.has(it.type) && !['tv', 'lamppost'].includes(it.type)) { kinds.add(it.type); ops.push({ op: 'paint', target: `${f.id}.furniture[${i}]`, material: RED, reach: 'house' }); } });
    const doc = HouseDocument.parse(text);
    let changed = 0;
    for (const { op: _, ...c } of ops) try { changed += paint(doc, c).changed; } catch (e) { expect([name, c, (e as Error).message]).toEqual([name, c, expect.stringMatching(/has no colour to change/)]); }
    expect([name, changed > 10]).toEqual([name, true]);
    expect(doc.house().floors.length).toBe(HouseDocument.parse(text).house().floors.length);
  }
}, 30_000);

describe('a whole house at once', () => {
  const villa = readFileSync(join(import.meta.dir, '../examples/small-villa/house.yaml'), 'utf8');
  const all = { op: 'paint', target: 'ground.walls[0]', side: 'n', at: 0.3, material: '#336699', reach: 'house' } as unknown as EditCommand;
  /** how many times the whole file is read again, not how long it takes: the same on a busy machine */
  const parses = (work: () => void): number => {
    const P = HouseDocument.prototype as any, real = P.reparse;
    let n = 0;
    P.reparse = function (this: any, text?: string) { if ((text ?? this.text).length > villa.length / 2) n++; return real.call(this, text); };
    try { work(); } finally { P.reparse = real; }
    return n;
  };
  test('the file is read once more for any number of walls, and not at all for a preview', () => {
    const doc = HouseDocument.parse(villa);
    let r!: PaintResult, asked!: PaintResult;
    expect(parses(() => { asked = paint(doc, { ...all, preview: true } as any); })).toBe(0);
    expect(doc.toString()).toBe(villa);
    expect(parses(() => { r = applyCommands(doc, [all])[0] as unknown as PaintResult; })).toBeLessThanOrEqual(2);
    expect(r.changed).toBeGreaterThan(30);
    expect([asked.changed, asked.changes, asked.skipped]).toEqual([r.changed, r.changes, r.skipped]);
  });
  test('pieces too, and back again leaves the file as it was', () => {
    const doc = HouseDocument.parse(HOUSE);
    paint(doc, { target: 'g:box:cab-1', part: 'fronts', material: RED, reach: 'house' });
    paint(doc, { target: 'g:box:cab-1', part: 'fronts', material: null, reach: 'house' });
    expect(doc.toString()).toBe(HOUSE.replace(', frame: walnut', ''));
  });
  test('the same faces are painted as one by one, and every comment stays', () => {
    const doc = HouseDocument.parse(villa), one = HouseDocument.parse(villa), r = paint(doc, { ...all, reach: 'room' } as any);
    for (const c of r.changes) paint(one, { target: c.ref, side: c.side, at: (c.a! + c.b!) / 2, material: '#336699' });
    const colours = (d: HouseDocument) => d.raw().floors.map((f: any) => (f.walls ?? []).map((w: any) => Object.keys(w.finish ?? {}).sort()));
    expect(colours(one)).toEqual(colours(doc));
    expect(doc.toString().split('\n').filter((l) => l.trim().startsWith('#'))).toEqual(villa.split('\n').filter((l) => l.trim().startsWith('#')));
  });
});

test('the wall units of a kitchen in one piece are a part of their own (#1000)', () => {
  const file = HOUSE.replace('      - {type: tv,', '      - {type: kitchen, at: [6, 3.7], size: [3, 0.62, 2.3], name: Old}\n      - {type: tv,');
  const doc = HouseDocument.parse(file), at = doc.findItem('g:kitchen:old')!.path;
  expect(partsAt(doc, at).map((p) => [p.label, p.now, p.own])).toEqual([['Fronts', 'cabinet', false], ['Wall units', 'cabinet', false], ['Worktop', 'worktop', false]]);
  const { raw, text } = run({ target: 'g:kitchen:old', part: 'wall units', material: RED }, file);
  expect(named(raw, 'Old')).toMatchObject({ upper_material: RED });
  expect(named(raw, 'Old').material).toBeUndefined();
  expect(run({ target: 'g:kitchen:old', part: 'wall units', material: null }, text).text).toBe(file);
});
