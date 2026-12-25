// #49: the inspector's quick settings for a selected opening, as command batches.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stageCommands } from '../src/app/commands.ts';
import { presetCommands, TYPE_PRESETS, type OpeningNow } from '../src/app/tool-opening-presets.ts';

const source = readFileSync(join(import.meta.dir, 'fixtures/editor/house.yaml'), 'utf8');
const ref = 'main.walls[0].openings[0]';
const base = stageCommands(source, [{ op: 'opening.add', wall: 'main.walls[0]', kind: 'window', width: 1.2, centre: 1.5 }]).document.toString();
const now: OpeningNow = { kind: 'window', width: 1.2, sill: 0.9, head: 2.1, offset: 0.9, wallLength: 6 };
const after = (cmds: any[]) => stageCommands(base, cmds).document.raw().floors[0].walls[0].openings[0];

describe('opening presets', () => {
  test('centre on wall', () => {
    expect(after(presetCommands(ref, now, { centre: true })).offset).toBe(2.4);
  });
  test('a door type: door kind, width and head, no sill; it keeps its centre', () => {
    const o = after(presetCommands(ref, now, { type: TYPE_PRESETS.find((t) => t.label === 'Double door')! }));
    expect(o).toMatchObject({ type: 'door', width: 1.6, head: 2.1, offset: 0.7 });
    expect(o.sill).toBeUndefined();
    expect(o.door?.name).toBeTruthy();
  });
  test('a double door gets two leaves like the one it had, and the other doors one again (#357)', () => {
    const style = (n: Partial<OpeningNow>, label: string) => (presetCommands(ref, { ...now, kind: 'door', ...n }, { type: TYPE_PRESETS.find((t) => t.label === label)! })[0] as any).style;
    expect(after(presetCommands(ref, now, { type: TYPE_PRESETS.find((t) => t.label === 'Double door')! })).style).toBe('double');
    expect(style({ leaves: 'one', style: 'half-glass' }, 'Double door')).toEqual({ like: 'half-glass', leaves: 2 });
    expect(style({ leaves: 'one', style: { like: 'panel', handle: false } }, 'Double door')).toEqual({ like: 'panel', handle: false, leaves: 2 });
    expect(style({ leaves: 'other', style: 'sectional' }, 'Double door')).toBe('double');
    expect(style({ leaves: 'two', style: 'double' }, 'Double door')).toBeUndefined();
    expect(style({ leaves: 'two', style: 'double' }, 'Door')).toBeNull();
    expect(style({ leaves: 'two', style: { like: 'half-glass', leaves: 2 } }, 'Door')).toBe('half-glass');
    expect(style({ leaves: 'one', style: 'panel' }, 'Wide door')).toBeUndefined();
    expect(style({ leaves: 'two', style: 'double' }, 'Small window')).toBeNull();
    expect(style({ kind: 'window', style: 'casement' }, 'Door')).toBeNull();
  });
  test('a small window type sets sill and head', () => {
    expect(after(presetCommands(ref, now, { type: TYPE_PRESETS.find((t) => t.label === 'Small window')! }))).toMatchObject({ type: 'window', width: 0.6, sill: 1.5, head: 2.1 });
  });
  test('width keeps the centre; height is above the sill; a sill keeps the head', () => {
    expect(after(presetCommands(ref, now, { width: 0.8 }))).toMatchObject({ width: 0.8, offset: 1.1 });
    expect(after(presetCommands(ref, now, { height: 1.0 }))).toMatchObject({ head: 1.9 });
    expect(after(presetCommands(ref, now, { sill: 0.6 }))).toMatchObject({ sill: 0.6, head: 2.1 });
    // a door's height is its head
    expect(presetCommands(ref, { ...now, kind: 'door', sill: 0 }, { height: 2.3 })).toEqual([{ op: 'opening.set', opening: ref, head: 2.3 }]);
  });
});
