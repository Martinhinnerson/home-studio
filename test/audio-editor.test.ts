// The editor side of spatial audio (#325): balance of a pair, what blocks, the keys device.set takes and turning.
import { expect, test } from 'bun:test';
import { HouseDocument } from '../src/core/document.ts';
import { loadHouse } from '../src/core/index.ts';
import { floorAudio, pairBalance } from '../src/core/audio.ts';
import { applyCommands, type EditCommand } from '../src/app/commands.ts';

const house = (walls = '', items = '') => `house: T   # keep me
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0], outer: true}
      - {from: [6, 0], to: [6, 6], outer: true}
      - {from: [6, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
${walls}
    rooms:
      - {key: room, name: Room, rects: [[0.1, 0.1, 5.9, 5.9]]}
    devices:
      - {id: l, kind: speaker, type: speaker, at: [2, 4], facing: 300, pair: front}
      - {id: r, kind: speaker, type: speaker, at: [4, 4], facing: 240, pair: front}
      - {id: seat, kind: listening, at: [3, 2.268], facing: 90}
${items}
`;
const audio = (yaml: string) => floorAudio(loadHouse(yaml, { lenient: true }).house.floors[0]!);
const run = (yaml: string, commands: EditCommand[]) => {
  const document = HouseDocument.parse(yaml);
  applyCommands(document, commands);
  return { document };
};
const raw = (r: { document: HouseDocument }, id: string) => r.document.raw().floors[0].devices.find((d: any) => d.id === id);

test('a symmetric pair gives even angles; a wall or a tall cupboard between is reported', () => {
  const l = audio(house()).listening[0]!, p = l.pairs[0]!;
  expect(Math.abs(l.speakers[0]!.angle)).toBeCloseTo(Math.abs(l.speakers[1]!.angle), 1);
  expect(pairBalance(l, p)).toEqual({ angleDiff: 0, even: true });
  const walled = audio(house('      - {from: [1, 3], to: [2.7, 3]}')).listening[0]!;
  expect(walled.speakers[0]!.blockedBy?.kind).toBe('wall');
  expect(walled.speakers[1]!.blocked).toBe(false);
  expect(pairBalance(walled, walled.pairs[0]!).even).toBe(false);
  const cupboard = audio(`${house()}    furniture:\n      - {type: wardrobe, name: Cupboard, at: [2.5, 3.1], size: [0.8, 0.4, 2]}\n`).listening[0]!;
  expect(cupboard.speakers[0]!.blockedBy).toMatchObject({ kind: 'item', name: 'Cupboard' });
});

test('a speaker’s sound height does not make it a tall blocker', () => {
  const l = audio(house('', '      - {id: high, kind: speaker, type: speaker, at: [2.5, 3.1], height: 2}')).listening[0]!;
  expect(l.speakers.find(e => e.speaker === 'l')?.blocked).toBe(false);
});

test('device.set takes facing, height, pair and role on a speaker or a seat, keeping comments', () => {
  const r = run(house(), [{ op: 'device.set', id: 'l', facing: -30, height: 1.2, role: 'left' } as EditCommand,
    { op: 'device.set', id: 'seat', facing: 45, height: 1 } as EditCommand]);
  expect(raw(r, 'l')).toMatchObject({ facing: 330, height: 1.2, role: 'left' });
  expect(raw(r, 'seat')).toMatchObject({ facing: 45, height: 1 });
  expect(r.document.toString()).toContain('# keep me');
  expect(() => run(house(), [{ op: 'device.set', id: 'seat', pair: 'x' } as EditCommand])).toThrow(/only a speaker takes pair/);
  expect(() => run(house(), [{ op: 'device.set', id: 'l', role: 'middle' } as EditCommand])).toThrow(/role is one of/);
  expect(() => run(house(), [{ op: 'device.add', floor: 'main', kind: 'screen', at: [1, 1], height: 1 } as EditCommand])).toThrow(/only a speaker/);
});

test('turning turns the facing of a speaker and of a listening place', () => {
  const r = run(house(), [{ op: 'turn', id: 'l', deg: 90 }, { op: 'turn', id: 'seat', deg: -90 }]);
  expect(raw(r, 'l')).toMatchObject({ rot: 90, facing: 30 });
  expect(raw(r, 'seat').facing).toBe(0);
  expect(raw(r, 'seat').rot).toBeUndefined();
  // with no facing written, the seat turns from where it was looking (its speakers, north of it)
  const bare = run(house().replace(', facing: 90}', '}'), [{ op: 'turn', id: 'seat', deg: 90 }]);
  expect(raw(bare, 'seat').facing).toBeCloseTo(180, 0);
});
