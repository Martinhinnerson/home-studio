// #430: the DOM-free parts of the inspector's installation history and measurement sources.
import { describe, expect, test } from 'bun:test';
import { HouseDocument, validate } from '../src/core/index.ts';
import { assertCertainty } from '../src/core/certainty.ts';
import { boundEntity, installsOf } from '../src/core/installs.ts';
import { replaceInstall } from '../src/core/ops/install.ts';
import { houseAt, timelineEvents } from '../src/core/timeline.ts';
import { addEarlier, applyList, applyReplacement, cancelReplacement, checkReplacement, devicePlace, entriesAt, linkChange, linkWarning, readEntry, removeAt } from '../src/app/install-logic.ts';
import { provenanceRows, provenanceTarget, setProvenance } from '../src/app/provenance-logic.ts';

const HOUSE = `format: 1
house: History   # keep me
site: {ground: false}
floors:
  - id: ground
    z: 0
    walls:
      - [0, 0, 6, 0]
      - [6, 0, 6, 4]
      - [6, 4, 0, 4]
      - {from: [0, 4], to: [0, 0], confirmed: [length], openings: [{type: door, offset: 1, width: 0.9}]}
    rooms:
      - {key: hall, rects: [[0, 0, 6, 4]]}
    lamps:
      - {entity: light.demo_hall, kind: ceiling, at: [3, 2]}   # the ceiling point
`;
const LAMP = ['floors', 0, 'lamps', 0], DOOR = ['floors', 0, 'walls', 3, 'openings', 0];
const entry = (entity: string, from = '', to = '') => ({ entity, device: '', from, to, note: '' });

describe('installation history', () => {
  test('dates are a year, a month, a day or not known', () => {
    for (const d of ['2026', '2026-03', '2026-03-02', '']) expect(readEntry(entry('light.a', d), false).ok).toBe(true);
    for (const d of ['2026-13', '2026-02-30', '2.3.2026', 'soon']) expect(readEntry(entry('light.a', d), false).ok).toBe(false);
    expect(readEntry(entry('light.a'), true)).toEqual({ ok: true, value: { entity: 'light.a', to: 'unknown' } });
    expect(readEntry(entry('light.a', '2026-03', '2026'), true).ok).toBe(true);
    expect(readEntry(entry('light.a', '2026', '2025-12'), true).ok).toBe(false);
  });

  test('a day with a time, as files could hold before, is still a valid date everywhere', () => {
    const text = `house: T\nfloors:\n  - id: g\n    z: 0\n    height: 2.5\n    walls: [{from: [0, 0], to: [4, 0]}]\n    lamps:\n      - id: l\n        type: lamp\n        kind: ceiling\n        at: [1, 1]\n        entity: light.b\n        installs:\n          - {entity: light.a, from: 2020-01-01T08:00, to: 2026-03-02T09:30:00Z}\n          - {entity: light.b, from: 2026-03-02T09:30:00Z}\n`;
    const raw = HouseDocument.parse(text).raw();
    expect(validate(raw)).toEqual([]);
    expect(timelineEvents(text, []).filter((e) => e.kind === 'install')).toHaveLength(2);
    expect((houseAt(text, [], '2021').house.floors[0] as any).lamps[0].entity).toBe('light.a');
    expect(validate({ ...raw, floors: [{ ...raw.floors[0], lamps: [{ ...raw.floors[0].lamps[0], installs: [{ entity: 'light.a', from: '2026-03-02abc' }] }] }] })).not.toEqual([]);
  });

  test('which places hold a device', () => {
    const doc = HouseDocument.parse(HOUSE);
    expect(devicePlace(doc, LAMP, 'item')).toEqual(LAMP);
    expect(devicePlace(doc, DOOR, 'opening')).toEqual([...DOOR, 'door']);
    expect(devicePlace(doc, ['floors', 0, 'walls', 3], 'wall')).toBeNull();
    expect(devicePlace(doc, ['floors', 0, 'rooms', 0], 'room')).toBeNull();
  });

  test('replace with an unknown date: nothing is invented, the link is warned about, cancel restores it', () => {
    const doc = HouseDocument.parse(HOUSE);
    const r = { entity: 'light.demo_new', device: 'New bulb', date: '', note: '', linkNow: false };
    const change = linkChange(doc, LAMP, (d) => applyReplacement(d, LAMP, r));
    expect(change).toEqual({ before: 'light.demo_hall', after: null });
    expect(linkWarning(change)).toContain('light.demo_hall. It will not be linked');
    expect(doc.toString()).toBe(HOUSE);
    applyReplacement(doc, LAMP, r);
    expect(installsOf((doc.get(LAMP) as any).installs)).toEqual([{ entity: 'light.demo_hall', to: 'unknown' }, { entity: 'light.demo_new', device: 'New bulb', confirmed: false }]);
    expect(validate(doc.raw())).toEqual([]);
    expect(doc.toString()).toContain('# the ceiling point');
    applyList(doc, LAMP, cancelReplacement(entriesAt(doc, LAMP)));
    expect(boundEntity(doc.get(LAMP))).toBe('light.demo_hall');
    expect(entriesAt(doc, LAMP)).toEqual([{ entity: 'light.demo_hall' }]);
  });

  test('link now, earlier entries and removing', () => {
    const doc = HouseDocument.parse(HOUSE);
    applyReplacement(doc, LAMP, { entity: 'light.demo_new', device: '', date: '2026-03', note: '', linkNow: true });
    expect(boundEntity(doc.get(LAMP))).toBe('light.demo_new');
    applyList(doc, LAMP, addEarlier(entriesAt(doc, LAMP), { entity: 'light.demo_first', from: '2019', to: '2021' }));
    expect(entriesAt(doc, LAMP).map((i) => i.entity)).toEqual(['light.demo_hall', 'light.demo_first', 'light.demo_new']);
    expect(linkWarning(linkChange(doc, LAMP, (d) => applyList(d, LAMP, removeAt(entriesAt(d, LAMP), 0))))).toBeNull();
    applyList(doc, LAMP, removeAt(entriesAt(doc, LAMP), 2));
    expect(boundEntity(doc.get(LAMP))).toBeNull();
    applyList(doc, LAMP, []);
    expect((doc.get(LAMP) as any).installs).toBeUndefined();
    expect(validate(doc.raw())).toEqual([]);
  });

  test('a door with no door mapping, and the checks before replacing', () => {
    const doc = HouseDocument.parse(HOUSE);
    applyReplacement(doc, [...DOOR, 'door'], { entity: 'binary_sensor.demo_door', device: '', date: '', note: '', linkNow: true });
    expect(boundEntity(doc.get([...DOOR, 'door']))).toBe('binary_sensor.demo_door');
    expect(validate(doc.raw())).toEqual([]);
    const list = [{ entity: 'light.a', from: '2026-05' }];
    const r = (entity: string, date: string) => checkReplacement(list, { entity, device: '', date, note: '', linkNow: false });
    expect(r('light.a', '')).toContain('already linked');
    expect(r('light.b', '2025')).toContain('after that date');
    expect(r('light.b', '2026')).toBeNull();
    expect(() => replaceInstall(doc, 'ground.lamps[0]', { entity: 'light.b', date: '2026-02-30' })).toThrow(/not a date/);
  });

  test('the timeline reads partial and unknown dates', () => {
    const doc = HouseDocument.parse(HOUSE);
    applyReplacement(doc, LAMP, { entity: 'light.demo_new', device: '', date: '', note: '', linkNow: true });
    expect(timelineEvents(doc.toString(), []).filter((e) => e.kind === 'removed')).toMatchObject([{ date: null, entity: 'light.demo_hall' }]);
    expect(houseAt(doc.toString(), [], '2030').house.floors[0]!.lamps[0]!.entity).toBe('light.demo_new');
  });
});

describe('where the measurements come from', () => {
  test('writes only provenance, leaves confirmed values and marks alone', () => {
    const doc = HouseDocument.parse(HOUSE);
    const wall = provenanceTarget(doc, ['floors', 0, 'walls', 3], 'wall')!;
    expect(provenanceTarget(doc, ['floors', 0, 'walls', 0], 'wall')).toBeNull();
    const length = () => provenanceRows(doc.get(wall.path), 'wall').find((r) => r.q === 'length')!;
    expect(length()).toMatchObject({ confirmed: true, source: { kind: 'confirmed' }, choices: ['confirmed', 'measured', 'specified', 'live'] });
    const before = structuredClone(doc.raw());
    setProvenance(doc, wall, 'length', { kind: 'measured', date: '2026-03-02' });
    assertCertainty(before, doc.raw(), []);
    expect(length().source).toEqual({ kind: 'measured', date: '2026-03-02' });
    expect((doc.get(wall.path) as any).confirmed).toEqual(['length']);
    setProvenance(doc, wall, 'height', { kind: 'imported' });
    setProvenance(doc, wall, 'height', { kind: 'estimated' });
    setProvenance(doc, wall, 'length', { kind: 'confirmed' });
    expect(doc.raw()).toEqual(before);
    expect(doc.toString()).toContain('# keep me');
  });

  test('a floor and a lamp written on one line', () => {
    const doc = HouseDocument.parse(HOUSE);
    setProvenance(doc, { path: ['floors', 0], kind: 'floor' }, 'height', { kind: 'measured' });
    setProvenance(doc, provenanceTarget(doc, LAMP, 'item')!, 'position', { kind: 'specified' });
    expect(validate(doc.raw())).toEqual([]);
    expect((doc.get(LAMP) as any).provenance).toEqual({ position: 'specified' });
  });
});
