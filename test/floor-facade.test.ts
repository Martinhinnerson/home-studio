// #600: a floor added above or below another takes its facade, in the house and in a detached building.
import { describe, expect, test } from 'bun:test';
import { stageCommands } from '../src/app/commands.ts';
import { normalize } from '../src/core/normalize.ts';

const house = `house: Box
materials: {facade_yellow: {color: "#d8b13a"}}
floors:
  - id: ground
    z: 0
    height: 2.5
    facade: render
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
  - id: shed
    building: Shed
    z: 0
    height: 2.4
    facade: facade_yellow
    walls:
      - {from: [12, 0], to: [15, 0], outer: true}
`;
const facade = (cmd: Record<string, unknown>, id: string, text = house) =>
  normalize(stageCommands(text, [cmd as any]).document.raw()).floors.find((f) => f.id === id)!.facade;

describe('the facade of a new floor (#600)', () => {
  test('floor.insert takes the floor below, in the house and in a building', () => {
    expect(facade({ op: 'floor.insert', above: 'ground', id: 'upper' }, 'upper')).toBe('render');
    expect(facade({ op: 'floor.insert', above: 'shed', id: 'loft' }, 'loft')).toBe('facade_yellow');
  });
  test('floor.insert below the lowest takes the floor above', () => {
    expect(facade({ op: 'floor.insert', below: 'ground', id: 'cellar' }, 'cellar')).toBe('render');
    expect(facade({ op: 'floor.insert', below: 'shed', id: 'pit', shift: true }, 'pit')).toBe('facade_yellow');
  });
  test('floor.add takes the house floor below, never a building\'s', () => {
    expect(facade({ op: 'floor.add', id: 'upper', z: 2.7 }, 'upper')).toBe('render');
  });
  test('a given facade wins', () => {
    expect(facade({ op: 'floor.insert', above: 'shed', id: 'loft', facade: 'brick' }, 'loft')).toBe('brick');
    expect(facade({ op: 'floor.add', id: 'upper', z: 2.7, facade: false }, 'upper')).toBe(false);
  });
  test('without a facade to take the floor writes none', () => {
    const text = house.replace('    facade: render\n', '');
    const out = stageCommands(text, [{ op: 'floor.insert', above: 'ground', id: 'upper' } as any]).document.raw();
    expect(out.floors.find((f: any) => f.id === 'upper').facade).toBeUndefined();
  });
});
