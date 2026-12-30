// #994-#998: what a click with Paint writes on each kind of thing, through the document, and what it says.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { coveringAt } from '../src/app/edits.ts';
import { HouseDocument } from '../src/core/document.ts';
import { normalize } from '../src/core/normalize.ts';
import { itemWords } from '../src/app/paint-shown.ts';
import { applyCommands } from '../src/app/commands.ts';
import { houseColourCommands } from '../src/app/paint-house-colour.ts';
import { withWorktops } from '../src/geom/kitchen-counter.ts';
import { paintTarget, type PaintTarget } from '../src/app/paint-target.ts';

const RED = '#c0392b';
const editor = (text: string) => { const doc = HouseDocument.parse(text), raw = doc.raw() as any; return { doc, raw, house: normalize(raw), source: null } as any; };
const city = () => editor(readFileSync(join(import.meta.dir, '../examples/city-apartment/house.yaml'), 'utf8'));
/** The selection of the first thing that fits, by its uid. */
function select(ed: any, fits: (x: any) => boolean): any {
  const hit = ed.house.floors.flatMap((f: any) => [...f.furniture, ...f.devices, ...f.lamps]).find(fits);
  return { kind: 'item', uid: hit.uid, src: hit.src, label: '', path: ed.doc.findItem(hit.uid)!.path };
}

test('a wall cabinet of a component is painted itself; its neighbours and the component are not', () => {
  const ed = city(), sel = select(ed, (x) => x.name === 'Wall cabinet 1'), before = ed.doc.toString(), to = paintTarget(ed, sel) as PaintTarget;
  expect(to.now).toBe('kitchen_blue');
  to.write(ed.doc, RED);
  expect(to.done()).toBe('Painted Wall cabinet 1');
  expect(ed.doc.get(sel.path)).toMatchObject({ component: 'wall_cabinet', frame: RED });
  const a = before.split('\n'), b = ed.doc.toString().split('\n');
  expect(a.filter((l: string, i: number) => l !== b[i])).toHaveLength(1);
  expect(ed.doc.raw().components.wall_cabinet.frame).toBe('kitchen_blue');
});

test('sofa and bed: the key that colours them', () => {
  const ed = city();
  for (const [type, key] of [['sofa', 'fabric'], ['bed', 'frame']]) {
    const sel = select(ed, (x) => x.type === type);
    (paintTarget(ed, sel) as PaintTarget).write(ed.doc, RED);
    expect((ed.doc.get(sel.path) as any)[key!]).toBe(RED);
    expect((ed.doc.get(sel.path) as any).material).toBeUndefined();
  }
});

test('what has no colour says so, and nothing is called undefined (#996)', () => {
  const ed = editor(`house: T
floors:
  - id: g
    z: 0
    walls: [[0, 0, 4, 0]]
    furniture:
      - {type: tv, at: [1, 1]}
      - {type: tv, name: "Big <b>screen</b>", at: [2, 1]}
      - {type: parts, at: [3, 1], parts: [{box: [0, 0, 1, 1, 0, 1], material: oak}]}
    lamps:
      - {kind: ceiling, at: [1, 1], entity: light.a}
`);
  const why = (k: string, i: number) => {
    const list = ed.house.floors[0][k][i];
    return (paintTarget(ed, { kind: 'item', uid: list.uid, src: list.src, label: '', path: ['floors', 0, k, i] }) as any).why;
  };
  expect([why('furniture', 0), why('furniture', 1), why('furniture', 2), why('lamps', 0)]).toEqual(['TV has no colour to change.', 'Big <b>screen</b> has no colour to change.', 'Parts has no colour to change.', 'A lamp’s light colour is in Properties.']);
  expect([itemWords({}), itemWords({ type: 'wood_stove', name: '' })].join()).not.toContain('undefined');
});

test('doors, stairs, roofs, balconies and more are painted through their commands; windows and skirting are not (#997)', () => {
  const ed = editor(`house: T
floors:
  - id: g
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, openings: [{type: door, offset: 1, width: 0.9, door: {name: Front}}, {type: window, offset: 3, width: 1.2}, {type: window, offset: 5, width: 1.2, covering: {type: curtain}}, {type: open, offset: 7, width: 0.8}]}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
    stairs: [{rect: [1, 2, 2, 5], up: n, railing: right}]
    balconies: [{rect: [2, -1.2, 4, 0], against: n, railing: true}]
site:
  roof: {type: gable, ridge: x, chimney: {at: [4, 3]}}
  plantings: [{id: bed, name: Bed, species: shrub, area: [[10, 0], [12, 0], [12, 3], [10, 3]]}]
`);
  const wall = 'g.walls[0]', open = (index: number) => ({ kind: 'opening', wall, index, label: '', path: [...ed.doc.pathOf(wall), 'openings', index] });
  const at = (kind: string, src: string, path: any[]) => ({ kind, src, path, label: 'Bed' });
  const paint = (sel: any, hit = {}) => {
    const to = paintTarget(ed, sel, hit) as any, before = ed.doc.toString();
    if (to.why || to.house) return to;
    to.write(ed.doc, RED);
    const raw = ed.doc.raw(), changed = ed.doc.toString() !== before;
    ed.doc = HouseDocument.parse(before);
    normalize(raw);
    return { now: to.now, said: to.done(), changed, raw };
  };
  const roof = at('roof', 'site.roof', ['site', 'roof']), stair = at('stair', 'g.stairs[0]', ['floors', 0, 'stairs', 0]);
  const door = paint(open(0)) as any;
  expect([door.now, door.said, door.raw.floors[0].walls[0].openings[0].door]).toEqual(['door', 'Painted the door', { name: 'Front', material: RED }]);
  const s = paint(stair) as any, r = paint(stair, { name: 'Stairs 1 railing' }) as any;
  expect([s.now, s.said, s.raw.floors[0].stairs[0].material]).toEqual(['oak', 'Painted the stairs', RED]);
  expect([r.now, r.said, r.raw.floors[0].stairs[0].railing_material]).toEqual(['steel', 'Painted the railing', RED]);
  const b = paint(at('entry', 'g.balconies[0]', ['floors', 0, 'balconies', 0])) as any;
  expect([b.now, b.said, b.raw.floors[0].balconies[0].material]).toEqual(['concrete', 'Painted the balcony', RED]);
  const top = (x: any) => x.raw.site.roof ?? x.raw.site.roofs[0];
  expect(top(paint(roof, { role: 'roof', name: 'Roof' })).material).toBe(RED);
  expect(top(paint(roof, { role: 'facade', name: 'Facade gable' })).gables).toBe(RED);
  expect(top(paint(roof, { role: 'roof', name: 'Chimney' })).chimney.material).toBe(RED);
  const c = paint(open(2), { role: 'window' }) as any;
  expect([c.said, c.raw.floors[0].walls[0].openings[2].covering.material]).toEqual(['Painted the blind or curtain', RED]);

  const frames = { house: 'frame', what: 'Window frames' };
  for (const x of [paint(open(1)), paint(open(2), { role: 'window', wallPart: true }), paint(at('wall', wall, ed.doc.pathOf(wall)), { role: 'window', wallPart: true })]) expect(x).toEqual(frames);
  expect(paint(at('wall', wall, ed.doc.pathOf(wall)), { role: 'trim', wallPart: true })).toEqual({ house: 'trim', what: 'Skirting and door frames' });
  expect(paint(at('entry', 'site.plantings[0]', ['site', 'plantings', 0]))).toEqual({ why: 'The colours of Bed come from its plants.' });
  expect(paint(at('entry', 'g.electrical[0]', ['floors', 0, 'electrical', 0]))).toEqual({ why: 'This cannot be painted here.' });
});

test('a joined worktop is painted on every cabinet under it, and the fronts are left (#998)', () => {
  const unit = (x: number, extra = '') => `      - {type: kitchen_unit, unit: base_door, run: k, at: [${x}, 1], size: [0.6, 0.635, 0.9]${extra}}`;
  const ed = editor(`house: T
components:
  mine: {type: kitchen_unit, material: oak, worktop: stone}
floors:
  - id: g
    z: 0
    walls: [[0, 0, 4, 0]]
    furniture:
${unit(1.6, ', component: mine')}
${unit(2.2, ', component: mine')}
${unit(2.8, ', component: mine')}
`);
  const top = withWorktops(ed.house.floors[0].furniture).find((x: any) => x.run_top?.over) as any;
  expect(top.run_top.over).toHaveLength(3);
  const to = paintTarget(ed, { kind: 'item', uid: top.run_top.over[0], src: top.src, label: '', path: ['floors', 0, 'furniture', 0] }, { role: 'furniture', over: top.run_top.over }) as PaintTarget;
  expect([to.now, to.done()]).toEqual(['stone', 'Painted the worktop']);
  to.write(ed.doc, RED);
  const raw = ed.doc.raw();
  expect(raw.floors[0].furniture.map((x: any) => [x.worktop, x.material])).toEqual([[RED, undefined], [RED, undefined], [RED, undefined]]);
  expect(raw.components.mine).toEqual({ type: 'kitchen_unit', material: 'oak', worktop: 'stone' });
  expect((withWorktops(normalize(raw).floors[0]!.furniture).find((x: any) => x.run_top?.over) as any).run_top.over).toHaveLength(3);
});

test('an older kitchen in one piece: a click on a wall unit paints the wall units, on the top the worktop, on a front the fronts (#1000)', () => {
  const file = `house: Test
floors:
  - id: g
    name: Ground
    z: 3
    walls: []
    furniture:
      - {id: run, type: kitchen, at: [4, 1], size: [3, 0.62, 2.3], material: white}   # the old kitchen
`;
  const click = (z: number, text = file) => { const ed = editor(text), sel = select(ed, (x) => x.type === 'kitchen'), to = paintTarget(ed, sel, { at: [4, 1, z] }) as PaintTarget; to.write(ed.doc, RED); return { to, raw: ed.doc.get(sel.path) as any, text: ed.doc.toString() }; };
  const wall = click(1.9);
  expect(wall.raw).toMatchObject({ material: 'white', upper_material: RED });
  expect(wall.to.done()).toBe('Painted the wall units');
  expect(wall.text).toContain('# the old kitchen');
  expect(click(0.9).raw).toMatchObject({ material: 'white', worktop: RED });
  const front = click(0.4, file.replace('material: white', 'material: white, upper_material: oak'));
  expect(front.raw).toMatchObject({ material: RED, upper_material: 'oak' });
  // one that has no wall units has no such part
  expect((click(1.9, file.replace('size:', 'upper: false, size:')).raw as any).upper_material).toBeUndefined();
});

test('window frames and skirting: the house’s material is changed, or made when it has none (#1009)', () => {
  const after = (materials: any, id: 'frame' | 'trim', material: string, more = {}) => {
    const doc = HouseDocument.parse(JSON.stringify({ house: 'T', ...(materials ? { materials } : {}), floors: [{ id: 'g', z: 0, walls: [], ...more }] }));
    const list = houseColourCommands(doc.raw(), id, material);
    if (list.length) applyCommands(doc, list);
    normalize(doc.raw());
    return list.length ? doc.raw().materials : 'nothing';
  };
  expect(after(null, 'frame', RED)).toEqual({ frame: { name: 'Window frame', color: RED } });
  expect(after(null, 'trim', 'oak').trim).toMatchObject({ color: '#d2a878', rough: expect.any(Number) });
  // its own: the name and what a plain colour says nothing of stay; its pattern and its maker's code do not
  expect(after({ frame: { name: 'Ours', color: '#111111', rough: 0.2, like: 'oak', paint: { vendor: 'x', code: '1' } } }, 'frame', RED)).toEqual({ frame: { name: 'Ours', color: RED, rough: 0.2 } });
  const paint = { vendor: 'x', code: '2' };
  expect(after({ frame: { color: '#111111' }, sage: { color: '#8fae9c', paint } }, 'frame', 'sage').frame).toMatchObject({ color: '#8fae9c', paint });
  // back to the original: the house's own goes away, or takes the usual colour when something else names it
  expect(after({ frame: { color: '#111111' } }, 'frame', '')).toBeUndefined();
  expect(after({ frame: { color: '#111111' } }, 'frame', '', { furniture: [{ type: 'box', at: [1, 1], size: [1, 1, 1], material: 'frame' }] })).toEqual({ frame: { color: '#fbfaf7' } });
  for (const [m, to] of [[null, ''], [{ frame: { color: RED } }, RED], [{ frame: { color: RED } }, 'frame']] as const) expect(after(m, 'frame', to)).toBe('nothing');
});

test('a curtain drawn back hangs beside its window: it is that window’s, not the wall’s', () => {
  const covering = { type: 'curtain' }, wall = { openings: [{ type: 'window', offset: 1, width: 1, covering }, { type: 'window', offset: 2.4, width: 1 }, { type: 'window', offset: 5, width: 1, covering }] };
  expect([0.8, 1.5, 2.2, 3, 4.7, 6.3].map((t) => coveringAt(wall, t))).toEqual([0, 0, 0, 0, 2, 2]);
  expect(coveringAt(wall, 0.8, undefined, (i) => i === 0)).toBe(2);
  expect(coveringAt({ openings: [{ type: 'window', offset: 1 }] }, 1.2)).toBe(-1);
});
