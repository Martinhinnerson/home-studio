import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { loadHouse } from '../src/core/index.ts';
import { buildGraph, type HaGraphSnapshot } from '../src/core/home-graph.ts';
import { modelFromHouse } from '../src/core/home-graph-model.ts';
import { related, RelatedError } from '../src/core/related.ts';
import { canBack, canForward, navBack, navCurrent, navForward, navPush, navStart } from '../src/core/nav-history.ts';
import { runRelated } from '../src/cli/related.ts';

const dir = join(import.meta.dir, 'fixtures/graph');
const snap: HaGraphSnapshot = JSON.parse(readFileSync(join(dir, 'snap-main.json'), 'utf8'));
// the fixture house with a door in the wall the living room and kitchen share
const yaml = readFileSync(join(dir, 'house.yaml'), 'utf8').replace('- {from: [5, 0], to: [5, 5]}', '- {from: [5, 0], to: [5, 5], openings: [{type: door, offset: 2, width: 0.9}]}');
const l = loadHouse(yaml, { dir, lenient: true });
const g = buildGraph(modelFromHouse(l.house, l.document.raw(), 'r1'), [snap], { now: '2026-12-22T12:01:00Z' });
const rel = (ref: string) => related(g, ref);

test('a room: floor, neighbour through the door, the door, its lamps and area', () => {
  const r = rel('ground/living');
  expect(r.groups.physical).toContainEqual(expect.objectContaining({ relation: 'adjacent room via door', id: 'model:ground/kitchen' }));
  expect(r.groups.physical.some(x => x.relation === 'inside floor' && x.id === 'model:floor:ground')).toBe(true);
  expect(r.groups.physical.some(x => x.relation === 'contains lamp' && x.id === 'model:ground:lamp:ceiling')).toBe(true);
  expect(r.groups.physical.some(x => x.relation === 'door in wall')).toBe(true);
  expect(r.groups.logical).toContainEqual(expect.objectContaining({ relation: 'HA area', id: 'ha:main:area:living_room' }));
  // the same neighbour is found from the other side
  expect(rel('ground/kitchen').groups.physical.some(x => x.relation === 'adjacent room via door' && x.id === 'model:ground/living')).toBe(true);
});

test('lamp -> entity -> device -> area, and the automation', () => {
  const lamp = rel('ground:lamp:ceiling');
  expect(lamp.groups.logical).toContainEqual(expect.objectContaining({ relation: 'HA entity', id: 'ha:main:entity:light.living_ceiling', edge: 'model' }));
  expect(lamp.groups.physical.some(x => x.id === 'model:ground/living')).toBe(true);
  const ent = rel('light.living_ceiling');
  expect(ent.groups.logical).toContainEqual(expect.objectContaining({ relation: 'HA device', id: 'ha:main:device:d_hub' }));
  expect(ent.groups.automations.map(x => x.id)).toEqual(['ha:main:automation:a1']);
  expect(ent.groups.physical).toContainEqual(expect.objectContaining({ relation: 'stands in room', id: 'model:ground/living' }));
  const dev = rel('ha:main:device:d_hub');
  expect(dev.groups.logical).toContainEqual(expect.objectContaining({ relation: 'HA area', id: 'ha:main:area:living_room' }));
  expect(dev.groups.logical.filter(x => x.relation === 'entity of this device')).toHaveLength(4);
});

test('windows and doors: both rooms of an interior door, one room of an exterior window', () => {
  const door = [...g.nodes.values()].find(n => n.kind === 'opening' && n.rooms?.length === 2)!;
  const r = rel(door.id);
  expect(r.groups.physical.filter(x => x.relation === 'opens to room').map(x => x.id).sort()).toEqual(['model:ground/kitchen', 'model:ground/living']);
  const win = rel('ground.walls[0].openings[0]');
  expect(win.groups.physical.filter(x => x.relation === 'opens to room').map(x => x.id)).toEqual(['model:ground/living']);
  expect(win.groups.logical.some(x => x.id.endsWith('binary_sensor.living_window'))).toBe(true);
});

test('unknown reference throws; names resolve when unique', () => {
  expect(() => rel('nope')).toThrow(RelatedError);
  expect(rel('Kitchen spots').id).toBe('ha:main:entity:light.kitchen_spots');
});

test('select a room, follow a lamp to its device, back returns to the room', () => {
  let h = navPush(navStart(), 'model:ground/living');
  h = navPush(h, 'model:ground:lamp:ceiling');
  h = navPush(h, 'ha:main:entity:light.living_ceiling');
  h = navPush(h, 'ha:main:device:d_hub');
  h = navPush(h, 'ha:main:device:d_hub');                 // a repeat is ignored
  expect(h.entries).toHaveLength(4);
  h = navBack(navBack(navBack(h)));
  expect(navCurrent(h)).toBe('model:ground/living');
  expect(canBack(h)).toBe(false);
  expect(navBack(h)).toBe(h);
  h = navForward(h);
  expect(navCurrent(h)).toBe('model:ground:lamp:ceiling');
  h = navPush(h, 'model:ground/kitchen');                  // a new selection drops the forward entries
  expect(canForward(h)).toBe(false);
  expect(h.entries).toEqual(['model:ground/living', 'model:ground:lamp:ceiling', 'model:ground/kitchen']);
});

test('CLI prints the groups and --json', async () => {
  const out: string[] = [];
  const log = console.log; console.log = (s: string) => { out.push(s); };
  try {
    expect(await runRelated([join(dir, 'house.yaml'), 'ground/living', '--snapshot', join(dir, 'snap-main.json'), '--now', '2026-12-22T12:01:00Z'])).toBe(0);
    expect(await runRelated([join(dir, 'house.yaml'), 'light.living_ceiling', '--snapshot', join(dir, 'snap-main.json'), '--json'])).toBe(0);
  } finally { console.log = log; }
  expect(out[0]).toContain('adjacent room via wall: ground/kitchen');
  expect(out[0]).toContain('Automations:');
  expect(JSON.parse(out[1]).result.groups.logical.some((x: any) => x.relation === 'HA device')).toBe(true);
  const err = console.error; console.error = () => {};
  try { expect(await runRelated([join(dir, 'house.yaml'), 'zzz'])).toBe(4); } finally { console.error = err; }
});

// #442: automation drafts that name the thing or its room are listed with the automations
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { readDraft } from '../src/core/automation-draft.ts';
import { loadDrafts } from '../src/cli/related.ts';

test('drafts: a draft naming a lamp is related to the lamp, its room and its entity; others are not', () => {
  const lamp = readDraft({ trigger: [{ sun: 'sunset' }], actions: [{ turn_on: 'ground:lamp:ceiling' }] }, 'evening-lamp').draft;
  const kitchen = readDraft({ trigger: [{ occupied: 'ground/kitchen' }], actions: [{ turn_on: 'ground:lamp:spots' }] }, 'kitchen-light').draft;
  const drafts = [lamp, kitchen];
  const draftIds = (ref: string) => related(g, ref, drafts).groups.automations.filter(x => x.kind === 'draft').map(x => x.id);
  expect(draftIds('ground:lamp:ceiling')).toEqual(['draft:evening-lamp']);
  expect(draftIds('ground/living')).toEqual(['draft:evening-lamp']);
  expect(draftIds('light.living_ceiling')).toEqual(['draft:evening-lamp']);
  expect(draftIds('ground/kitchen')).toEqual(['draft:kitchen-light']);
  expect(related(g, 'ground/living').groups.automations.some(x => x.kind === 'draft')).toBe(false);   // drafts are optional
});

test('loadDrafts: reads <house>.automations/, nothing when the folder is absent', () => {
  const d = mkdtempSync(join(tmpdir(), 'hs-related-'));
  try {
    const house = join(d, 'house.yaml');
    copyFileSync(join(dir, 'house.yaml'), house);
    expect(loadDrafts(house)).toEqual([]);
    mkdirSync(join(d, 'house.automations'));
    writeFileSync(join(d, 'house.automations', 'evening-lamp.yaml'), 'trigger: [{sun: sunset}]\nactions: [{turn_on: "ground:lamp:ceiling"}]\n');
    expect(loadDrafts(house).map(x => x.name)).toEqual(['evening-lamp']);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
