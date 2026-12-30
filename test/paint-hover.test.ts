// #1005: what a click with Paint will do, told before it: the tag beside the pointer and the parts in the panel.
import { expect, test } from 'bun:test';
import { HouseDocument } from '../src/core/document.ts';
import { normalize } from '../src/core/normalize.ts';
import { tellOf, type Under } from '../src/app/paint-hover.ts';
import { kitchenPart, paintTarget } from '../src/app/paint-target.ts';

const doc = HouseDocument.parse(`house: T
components:
  cab: {type: box, model: kitchenCabinetUpperDouble, frame: oak, metal: brass}
floors:
  - id: g
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0], outer: true, openings: [{type: door, offset: 1, width: 0.9}, {type: window, offset: 3, width: 1.2}]}
      - {from: [6, 0], to: [6, 4], outer: true}
      - {from: [6, 4], to: [0, 4], outer: true}
      - {from: [0, 4], to: [0, 0], outer: true}
    rooms: [{key: hall, name: Hall, rects: [[0, 0, 6, 4]], floor: oak}]
    stairs: [{rect: [1, 1, 2, 3], up: n, railing: right}]
    furniture:
      - {type: box, component: cab, at: [3, 2], size: [0.9, 0.34, 0.7], name: Wall <b>cabinet</b>}
      - {type: sofa, model: loungeSofa, at: [4, 2]}
      - {type: rug, at: [4, 3], size: [1, 1], material: '#112233'}
    devices: [{type: tv, at: [2, 3], size: [1.3]}]
site:
  roof: {type: gable, ridge: x}
`);
const ed = { doc, house: normalize(doc.raw()), get raw() { return doc.raw(); } } as any;
const way = { material: '#c0392b', far: '', pick: false };
const sel = (kind: string, path: any[], more = {}) => ({ kind, path, label: 'Stairs', ...more });
const item = (list: string, i: number) => sel('item', ['floors', 0, list, i], { uid: ed.house.floors[0][list][i].uid, src: ed.house.floors[0][list][i].src });
const tell = (s: any, w: any = way, hit = {}) => { const u: Under = { sel: s, hit }; return tellOf(ed, u, w, s.kind === 'room' ? undefined : paintTarget(ed, s, hit) as any); };

test('the tag names the thing and the part, and the panel its parts with their colours', () => {
  const cab = tell(item('furniture', 0));
  expect(cab.tag).toBe('Wall <b>cabinet</b> · Fronts');
  expect(cab.rows.map((r) => [r.label, r.now, !!r.on])).toEqual([['Fronts', 'oak', true], ['Handles', 'brass', false]]);
  expect(tell(item('furniture', 1)).tag).toBe('Sofa · Fabric');
  expect(tell(item('furniture', 2)).tag).toBe('Rug');                     // one part: only its name
  expect(tell(item('furniture', 0), { ...way, far: 'All like it' }).tag).toBe('Wall <b>cabinet</b> · Fronts · All like it');
  expect(tell(sel('opening', ['floors', 0, 'walls', 0, 'openings', 0], { wall: 'g.walls[0]', index: 0 })).tag).toBe('Door · Door leaf');
  expect(tell(sel('stair', ['floors', 0, 'stairs', 0], { src: 'g.stairs[0]' }), way, { name: 'Stairs 1 railing' })).toMatchObject({ tag: 'Stairs · Railing', rows: [{ label: 'Steps' }, { label: 'Railing', on: true }] });
  expect(tellOf(ed, { sel: sel('room', ['floors', 0, 'rooms', 0]) as any, hit: {} }, way)).toMatchObject({ tag: 'Hall · Floor', rows: [{ now: 'oak', on: true }, { now: 'ceiling', on: false }] });
  expect(tellOf(ed, { sel: sel('room', ['floors', 0, 'rooms', 0]) as any, hit: {}, ceiling: true }, way).tag).toBe('Hall · Ceiling');
  expect(tellOf(ed, { wall: { room: 'Hall', part: 'this part · 2.45 m', now: 'wall' } }, way).tag).toBe('Hall · this part · 2.45 m');
  expect(tellOf(ed, { wall: { room: null, part: 'whole face · 6.00 m', now: 'wall' } }, way).tag).toBe('Wall · whole face · 6.00 m');
});

test('with Shift it says what is picked up; what takes no colour says why, and lists nothing', () => {
  expect(tell(item('furniture', 0), { ...way, pick: true }).tag).toBe('Pick up Oak');
  expect(tellOf(ed, { wall: { room: 'Hall', part: '', now: '#112233' } }, { ...way, pick: true }).tag).toBe('Pick up #112233');
  expect(tell(item('devices', 0))).toEqual({ tag: 'TV has no colour to change.', no: true, rows: [] });
  expect(tell(sel('entry', ['site', 'x', 0], { src: 'site.x[0]' }))).toMatchObject({ tag: 'This cannot be painted here.', no: true });
});

test('window frames and skirting say that they have one colour in the whole house (#1009)', () => {
  const frame = sel('opening', ['floors', 0, 'walls', 0, 'openings', 1], { wall: 'g.walls[0]', index: 1 });
  expect(tell(frame)).toMatchObject({ tag: 'Window frames · one colour in the whole house', rows: [{ label: 'Window frames', now: 'frame', on: true }] });
  expect(tell(frame, { ...way, pick: true }).tag).toBe('Pick up Window frame');
});

test('a kitchen in one piece: the tag says which part is under the pointer, and stays the same while it moves over that part (#1000)', () => {
  const kitchen = HouseDocument.parse(`house: T
floors:
  - {id: g, z: 0, walls: [], furniture: [{type: kitchen, at: [4, 1], size: [3, 0.62, 2.3], material: oak}, {type: sofa, at: [4, 3]}]}
`);
  const e = { doc: kitchen, house: normalize(kitchen.raw()), get raw() { return kitchen.raw(); } } as any, uid = e.house.floors[0].furniture[0].uid;
  const over = (z: number) => { const s = sel('item', ['floors', 0, 'furniture', 0], { uid }) as any, hit = { at: [4, 1, z] as [number, number, number] }; return tellOf(e, { sel: s, hit }, way, paintTarget(e, s, hit) as any); };
  expect([over(1.9).tag, over(0.4).tag].map((x) => x.split(' · ')[1])).toEqual(['Wall units', 'Fronts']);
  expect(over(0.9).tag).toBe('Worktop');
  expect(over(1.9).rows.filter((r) => r.on).map((r) => r.label)).toEqual(['Wall units']);
  const raw = (i: number) => kitchen.get(['floors', 0, 'furniture', i]);
  expect([1.8, 2.1].map((z) => kitchenPart(raw(0), kitchen.raw(), [4, 1, z]))).toEqual(['upper_material', 'upper_material']);
  expect(kitchenPart(raw(1), kitchen.raw(), [4, 3, 0.4])).toBeUndefined();      // no other thing is asked by place
});
