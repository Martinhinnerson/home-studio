// How a queued Home Assistant device looks (#459): the suggestions, that every look is one the editor can draw, and
// the commands for placing, changing and linking.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { deviceLooks, lampLooks, LOOKS, suggestLooks, type LookQuestion } from '../src/core/device-looks.ts';
import { changeLookCommand, linkTargets, placeCommands } from '../src/core/ops/place-guide.ts';
import type { GuideEntry, GuideKind } from '../src/core/placement-guide.ts';
import { LAMP_KINDS } from '../src/core/edit-ops.ts';
import { stageCommands } from '../src/app/commands.ts';
import { HouseDocument } from '../src/core/document.ts';
import { uidKey, uids } from '../src/core/normalize.ts';
import { buildThing, TYPES, type ThingContext } from '../src/geom/furniture.ts';
import { buildLamp } from '../src/geom/lamps.ts';
import { Materials } from '../src/geom/materials.ts';
import { thumbUrl } from '../src/app/thumbs.ts';

const first = (kind: GuideKind, name: string, entity: string, deviceClass?: string) => suggestLooks({ kind, name, entity, deviceClass })[0]?.id;
const all = (q: LookQuestion) => suggestLooks(q).map((l) => l.id);

describe('suggestions', () => {
  test('lamps by their names, English and Swedish, else a ceiling lamp', () => {
    const lamp = (name: string, id = 'x') => first('lamp', name, `light.${id}`);
    expect(lamp('Living room floor lamp')).toBe('lamp:floor');
    expect(lamp('Golvlampan vardagsrum')).toBe('lamp:floor');
    expect(lamp('Skrivbordslampa')).toBe('lamp:table');
    expect(lamp('Bordlampa')).toBe('lamp:table');
    expect(lamp('Sänglampa')).toBe('lamp:table');
    expect(lamp('Desk light')).toBe('lamp:table');
    expect(lamp('Kitchen pendant')).toBe('lamp:pendant');
    expect(lamp('Taklampa hall')).toBe('lamp:pendant');
    expect(lamp('Matbordslampa')).toBe('lamp:pendant');
    expect(lamp('Vägglampa')).toBe('lamp:wall');
    expect(lamp('Kitchen spots')).toBe('lamp:spots');
    expect(lamp('Spotlight')).toBe('lamp:spots');
    expect(lamp('LED strip')).toBe('lamp:strip');
    expect(lamp('Ljusslinga')).toBe('lamp:string');
    expect(lamp('Stjärna i fönstret')).toBe('lamp:window');
    expect(all({ kind: 'lamp', name: 'Julstjärna', entity: 'light.x' })).toContain('lamp:table');
    expect(lamp('Living room ceiling')).toBe('lamp:ceiling');
    expect(lamp('Hue go')).toBe('lamp:ceiling');
    expect(lamp('Light 3')).toBe('lamp:ceiling');
  });
  test('the entity id counts too, and only whole words', () => {
    expect(first('lamp', 'Hue 4', 'light.golvlampa')).toBe('lamp:floor');
    expect(first('lamp', 'Hue 5', 'light.vagglampa_hall')).toBe('lamp:wall');
    expect(first('lamp', 'Starboard', 'light.x')).toBe('lamp:ceiling');
    expect(first('lamp', 'Wallace', 'light.x')).toBe('lamp:ceiling');
    expect(first('speaker', 'Stvetlana', 'media_player.x')).toBe('device:speaker');
  });
  test('media players are not all televisions', () => {
    expect(first('screen', 'Living room', 'media_player.living_room', 'tv')).toBe('device:tv');
    expect(first('speaker', 'Kitchen', 'media_player.kitchen', 'speaker')).toBe('device:speaker');
    expect(first('speaker', 'Sonos Kitchen', 'media_player.kitchen')).toBe('device:speaker');
    expect(first('speaker', 'HomePod', 'media_player.x')).toBe('device:speaker');
    expect(first('speaker', 'Högtalare', 'media_player.x')).toBe('device:speaker');
    expect(first('speaker', 'Soundbar', 'media_player.x', 'speaker')).toBe('device:soundbar');
    expect(first('speaker', 'Yamaha', 'media_player.x', 'receiver')).toBe('device:receiver');
    expect(first('speaker', 'Chromecast', 'media_player.x')).toBe('device:media-box');
    expect(first('screen', 'Apple TV', 'media_player.apple_tv', 'tv')).toBe('device:media-box');
    expect(first('speaker', 'Office', 'media_player.office')).toBe('device:speaker');
  });
  test('the other kinds the list offers', () => {
    expect(first('running', 'Tvättmaskin', 'switch.x')).toBe('device:washer');
    expect(first('running', 'Plug 3', 'switch.plug_3')).toBe('device:plug');
    expect(first('running', 'Bathroom', 'fan.bathroom')).toBe('device:fan');
    expect(first('running', 'Robbie', 'vacuum.robbie')).toBe('device:vacuum');
    expect(first('running', 'Golvlampa', 'switch.plug_4')).toBe('lamp:floor');
    expect(first('camera', 'Dörrklocka', 'camera.door')).toBe('device:doorbell');
    expect(first('heat', 'Hall', 'climate.hall')).toBe('device:radiator');
    expect(first('heat', 'Varmvattenberedare', 'water_heater.x')).toBe('device:water-heater');
    expect(first('meter', 'Front lock', 'lock.front')).toBe('device:small-box');
    expect(first('mower', 'Mower', 'lawn_mower.x')).toBe('device:mower');
    expect(first('water', 'Trädgårdskran', 'valve.x')).toBe('device:garden-tap');
    for (const kind of ['motion', 'leak', 'power', 'contact', 'room-climate', 'lift'] as const) expect(suggestLooks({ kind, name: 'x', entity: 'sensor.x' })).toEqual([]);
  });
});

test('every look is one the editor can draw, and has a name', async () => {
  const names = readFileSync(join(import.meta.dir, '../src/app/look-chooser.ts'), 'utf8');
  for (const l of Object.values(LOOKS)) {
    expect(names).toContain(`'${l.id}': msg(`);
    if (l.thumb) expect(thumbUrl(l.thumb), l.id).not.toBeNull();
    if (l.lamp) expect(LAMP_KINDS as readonly string[]).toContain(l.lamp);
    else expect(Object.keys(TYPES), l.id).toContain(l.type!);
  }
  const ctx = (): ThingContext => ({
    house: { site: { grade: 0 }, models: {}, defaults: {} } as any, floor: { id: 'ground', z: 0, height: 2.5, head: 2.1 } as any, z: 0, zBase: 0, ground: false,
    mats: new Materials(), readFile: async (p: string) => new Uint8Array(readFileSync(p.replace(/^library:/, join(import.meta.dir, '../library') + '/'))),
  });
  for (const l of deviceLooks()) await buildThing({ type: l.type, model: l.model, size: l.sized ? l.size : undefined, at: [0, 0], src: l.id } as any, ctx());
  for (const l of lampLooks()) buildLamp({ kind: l.lamp, at: [0, 0], points: [[0, 0], [1, 0]], src: l.id } as any, ctx());
});

const HOUSE = `house: Looks
floors:
  - id: ground
    z: 0
    walls:
      - {from: [0, 0], to: [5, 0]}
      - {from: [5, 0], to: [5, 4]}
      - {from: [5, 4], to: [0, 4]}
      - {from: [0, 4], to: [0, 0]}
    rooms:
      - {key: living, name: Living room, rects: [[0, 0, 5, 4]]}
    lamps:
      - {kind: floor, at: [1, 1], name: Corner lamp}   # drawn, not bound
    furniture:
      - {type: tv, at: [2.5, 0.2], name: Wall TV}
      - {type: sofa, at: [2.5, 3], name: Sofa}
`;
const entry = (kind: GuideKind, name: string, entity: string, o: Partial<GuideEntry> = {}): GuideEntry =>
  ({ id: entity, name, manufacturer: null, model: null, area: null, suggest: { floor: 'ground', room: 'living', roomName: 'Living room', by: 'name' }, kind, label: kind, entity, entities: [entity], unavailable: false, ...o });
const raw = () => HouseDocument.parse(HOUSE).raw();
const run = (commands: unknown[]) => stageCommands(HOUSE, commands as any).document;

describe('placing', () => {
  test('a wall TV goes to the wall when it is near, else where it was put', () => {
    const tv = entry('screen', 'TV', 'media_player.tv', { deviceClass: 'tv' });
    const near = placeCommands(raw(), tv, { at: [2, 0.6], reach: 1 });
    expect(near.commands[0]).toMatchObject({ op: 'device.add', kind: 'screen', type: 'tv', z: 1, at: [2, 0.09], entity: 'media_player.tv' });
    expect(near.commands[0]!.rot).toBeUndefined();   // faces north, into the room
    const east = placeCommands(raw(), tv, { at: [4.7, 2], reach: 1 });
    expect(east.commands[0]).toMatchObject({ rot: 90, at: [4.91, 2] });
    expect(placeCommands(raw(), tv, { at: [2, 0.6] }).commands[0]).toMatchObject({ at: [2, 0.6] });
    run(near.commands);
  });
  test('a chosen look: lamps of a kind, a line, a wall lamp facing the room', () => {
    const light = entry('lamp', 'Light', 'light.a');
    expect(placeCommands(raw(), light, { at: [2, 2], look: LOOKS['lamp:floor'] }).commands).toEqual([{ op: 'lamp.add', floor: 'ground', kind: 'floor', at: [2, 2], entity: 'light.a', name: 'Light' }]);
    const strip = placeCommands(raw(), light, { at: [2, 2], look: LOOKS['lamp:strip'] });
    expect(strip.commands[0]).toMatchObject({ points: [[1.5, 2], [2.5, 2]] });
    expect(placeCommands(raw(), light, { at: [2, 2], to: [3, 3], look: LOOKS['lamp:string'] }).commands[0]).toMatchObject({ points: [[2, 2], [3, 3]] });
    const wall = placeCommands(raw(), light, { at: [0.5, 2], look: LOOKS['lamp:wall'], reach: 2 });
    expect(wall.commands[0]).toMatchObject({ kind: 'wall', at: [0.06, 2], out: 'e' });
    run(strip.commands);
    run(wall.commands);
  });
  test('a ceiling fan hangs under the ceiling', () => {
    const fan = entry('running', 'Takfläkt', 'fan.x');
    expect(placeCommands(raw(), fan, { at: [2, 2] }).commands[0]).toMatchObject({ model: 'ceilingFan', z: 2.17 });
  });
  test('a light drawn as a model is the model and a light in it, both bound', () => {
    const p = placeCommands(raw(), entry('lamp', 'Star', 'light.star'), { at: [2, 2], look: { id: 'lib:lamp-star', model: 'lib:lamp-star', type: 'box', size: [0.457, 0.06, 0.794], z: 0 } });
    expect(p.commands.map((c) => c.op)).toEqual(['item.add', 'lamp.add']);
    const floor = run(p.commands).raw().floors[0];
    expect(floor.furniture.at(-1)).toMatchObject({ model: 'lib:lamp-star', lamp: 'light.star' });
    expect(floor.lamps.at(-1)).toMatchObject({ mesh: false, entity: 'light.star' });
  });
});

test('changing the look keeps the place and the entity', () => {
  const placed = run(placeCommands(raw(), entry('speaker', 'Kök', 'media_player.k'), { at: [3, 2] }).commands);
  const doc = HouseDocument.parse(placed.toString()), floor = doc.raw().floors[0], item = floor.devices[0];
  const id = [...uids(doc.raw()).entries()].find(([k]) => k === uidKey('ground', 'devices', 0))![1];
  const after = stageCommands(placed.toString(), [changeLookCommand(doc.raw(), floor, id, 'devices', item, LOOKS['device:speaker-floor']!) as any]).document.raw().floors[0].devices[0];
  expect(after).toMatchObject({ model: 'speaker', at: [3, 2], entity: 'media_player.k', size: [0.24, 0.24, 1.02] });
  expect(after.z).toBeUndefined();

  const lamp = run(placeCommands(raw(), entry('lamp', 'Ceiling', 'light.c'), { at: [2, 2] }).commands);
  const lf = lamp.raw().floors[0], l = lf.lamps[1], lid = uids(lamp.raw()).get(uidKey('ground', 'lamps', 1))!;
  for (const look of lampLooks()) {
    const out = stageCommands(lamp.toString(), [changeLookCommand(lamp.raw(), lf, lid, 'lamps', l, look) as any]).document.raw().floors[0].lamps[1];
    expect(out.entity).toBe('light.c');
    expect(out.kind).toBe(look.lamp);
  }
});

describe('linking to what is drawn', () => {
  test('an unbound lamp, an unbound TV; never a sofa', () => {
    const lamps = linkTargets(raw(), entry('lamp', 'Golvlampa', 'light.a'));
    expect(lamps.map((t) => t.name)).toEqual(['Corner lamp']);
    expect(run([lamps[0]!.command]).raw().floors[0].lamps[0]).toMatchObject({ entity: 'light.a', at: [1, 1] });
    const tvs = linkTargets(raw(), entry('screen', 'TV', 'media_player.tv', { deviceClass: 'tv' }));
    expect(tvs.map((t) => t.name)).toEqual(['Wall TV']);
    expect(run([tvs[0]!.command]).raw().floors[0].furniture[0]).toMatchObject({ entity: 'media_player.tv', kind: 'screen' });
    expect(linkTargets(raw(), entry('running', 'Washer', 'switch.w'))).toEqual([]);
    expect(linkTargets(raw(), entry('motion', 'Motion', 'binary_sensor.m'))).toEqual([]);
  });
});
