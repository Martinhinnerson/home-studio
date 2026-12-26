// #688 · building designs in the editor, without the DOM: a change to the shown house goes into the design of the
// building it is in, anything else is refused, and the house itself is never changed.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { applyCommands, type EditCommand } from '../src/app/commands.ts';
import { DesignLocked, DesignSession, type ShownDesign } from '../src/app/design-session.ts';
import { buildingPrint, designBuildings, figuresOf, houseWith, newDesign, type NewDesign } from '../src/app/designs-logic.ts';
import { isShownText, refuseShownText } from '../src/app/shown-mark.ts';
import { HouseDocument } from '../src/core/document.ts';
import { stringifyAlt, type Alternative } from '../src/core/alternatives.ts';

const HOUSE = readFileSync(join(import.meta.dir, 'fixtures/buildings/two-cottages.yaml'), 'utf8');
const real = HouseDocument.parse(HOUSE).toString();
const make = (b: string, o: Partial<NewDesign> & Pick<NewDesign, 'kind' | 'name'>): ShownDesign => {
  const alt = newDesign(real, b, { title: o.name, ...o });
  return { file: alt.name, raw: stringifyAlt(alt), alt };
};
function session() {
  const changed: ShownDesign[] = [], house = HouseDocument.parse(HOUSE);
  const s = new DesignSession(house, [make('Cottage 1', { name: 'one', kind: 'copy' }), make('Cottage 2', { name: 'two', kind: 'box', box: [6, 5], height: 2.5 })], (d) => changed.push(d));
  return { s, house, changed };
}
/** An edit as the editor makes it: on a copy of the shown house. */
function edit(s: DesignSession, ...cmds: EditCommand[]) {
  const before = s.doc.toString(), next = HouseDocument.parse(before);
  applyCommands(next, cmds);
  s.doc = s.accept(before, next);
}
const item = (floor: string, at: [number, number]) => ({ op: 'item.add', floor, type: 'box', id: 'bench', name: 'Bench', at, size: [1.2, 0.4, 0.45] }) as unknown as EditCommand;
const floor = (text: string, id: string) => (parse(text).floors as any[]).find((f) => f.id === id);
const lines = (text: string | undefined) => text ?? '';

describe('a design session', () => {
  test('the shown house is marked and nothing may keep it as a house', () => {
    const { s, house } = session();
    expect([...s.shown.keys()]).toEqual(['Cottage 1', 'Cottage 2']);
    expect(isShownText(s.doc.toString())).toBe(true);
    expect(() => refuseShownText(s.doc.toString())).toThrow(/refused/);
    expect(isShownText(house.toString())).toBe(false);
  });

  test('a change goes into its building\'s design only, with ids of its own; the house stays byte for byte', () => {
    const { s, house, changed } = session();
    edit(s, item('c1', [2, 2]));
    expect(changed.map((d) => d.file)).toEqual(['one']);
    expect(floor(s.doc.toString(), 'c1').furniture.map((f: any) => f.id)).toEqual(['cottage-1-bench']);
    expect(lines(s.shown.get('Cottage 1')!.alt.text)).toContain('cottage-1-bench');
    expect(isShownText(lines(s.shown.get('Cottage 1')!.alt.text))).toBe(false);
    expect(s.shown.get('Cottage 2')!.alt.ops).toBeDefined();           // untouched
    expect(house.toString()).toBe(real);
    expect(isShownText(s.doc.toString())).toBe(true);
    // both buildings in one step
    edit(s, item('c2', [-12, 4]), { op: 'item.delete', id: 'cottage-1-bench' } as unknown as EditCommand);
    expect(changed.map((d) => d.file)).toEqual(['one', 'one', 'two']);
  });

  test('anything outside the shown buildings is refused and changes nothing', () => {
    const { s, house, changed } = session();
    const was = s.doc.toString();
    for (const c of [item('main', [3, 3]), { op: 'item.delete', id: 'sofa' }, { op: 'material.add', id: 'lone', color: '#000000' }] as unknown as EditCommand[]) {
      expect(() => edit(s, c)).toThrow(DesignLocked);
    }
    expect(() => edit(s, item('c1', [2, 2]), { ...(item('main', [3, 3]) as object), id: 'other' } as unknown as EditCommand)).toThrow(/Only Cottage 1, Cottage 2/);
    expect([s.doc.toString() === was, changed.length, house.toString() === real]).toEqual([true, 0, true]);
  });

  test('a step back is kept in the design too, without new ids', () => {
    const { s } = session();
    const before = s.doc.toString();
    edit(s, { op: 'wall.delete', wall: 'c1-n' } as unknown as EditCommand);
    const after = s.doc.toString();
    s.doc = s.accept(after, HouseDocument.parse(before), false);
    expect(floor(s.doc.toString(), 'c1').walls.map((w: any) => w.id)).toEqual(['c1-s', 'c1-e', 'c1-n', 'c1-w']);
    expect(buildingPrint(s.doc.toString(), 'Cottage 1')).toBe(buildingPrint(before, 'Cottage 1'));
  });

  test('every kind of new design, and what the panel says of it', () => {
    for (const [o, built] of [[{ kind: 'copy' }, true], [{ kind: 'template', template: 'cottage', params: { width: 6, depth: 6 } }, true], [{ kind: 'box', box: [6, 4], height: 2.4 }, true], [{ kind: 'out' }, false]] as const) {
      const alt: Alternative = newDesign(real, 'Cottage 1', { name: 'x', title: 'X', ...o } as NewDesign);
      const house = houseWith(real, alt)!;
      expect(!!figuresOf(house, 'Cottage 1').built).toBe(built);
      expect(figuresOf(house, 'Cottage 2').built!.footprint).toBeGreaterThan(10);
    }
    expect(designBuildings(parse(real), [{ building: 'Sauna' }])).toEqual([{ name: 'Cottage 1', inHouse: true }, { name: 'Cottage 2', inHouse: true }, { name: 'Sauna', inHouse: false }]);
  });

  test('designs that cannot be written are only looked at', () => {
    const s = new DesignSession(HouseDocument.parse(HOUSE), [make('Cottage 1', { name: 'one', kind: 'copy' })], () => { throw new Error('written'); }, 'no folder here');
    expect(() => edit(s, item('c1', [2, 2]))).toThrow('no folder here');
  });
});
