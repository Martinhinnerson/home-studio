// The terrain profile (F2, #247): heights along a line, what it crosses, handles, and terrain.set-height.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { applyCommands, stageCommands, type EditCommand } from '../src/app/commands.ts';
import { Editor } from '../src/app/editor.ts';
import type { Viewport } from '../src/app/viewport.ts';
import { terrainProfile } from '../src/geom/terrain-profile.ts';
import { profileSvg } from '../src/export/terrain-profile-svg.ts';
import { clearTerrainCache, groundAt, solveTerrain } from '../src/geom/terrain.ts';

const TEXT = readFileSync(join(import.meta.dir, 'fixtures/terrain/profile.yaml'), 'utf8');
const prof = (text = TEXT) => terrainProfile(loadHouse(text, { lenient: true }).house, [[0, 0], [40, 0]], { step: 0.5 });
const at = (p: ReturnType<typeof prof>, s: number) => p.samples.find((x) => Math.abs(x.s - s) < 1e-6)!;

describe('terrainProfile', () => {
  const p = prof();
  test('natural and finished ground by distance', () => {
    expect(p.length).toBe(40);
    expect(at(p, 0).natural).toBeLessThan(1);
    expect(at(p, 40).natural).toBeGreaterThan(2.5);
    // the ground rises west to east and the retaining wall steps it
    expect(at(p, 20).finished).toBeGreaterThan(at(p, 2).finished);
  });
  test('crosses the graded path at its height', () => {
    const c = p.crossings.find((x) => x.kind === 'path')!;
    expect(c.id).toBe('garden-path');
    expect(c.from).toBeCloseTo(5.2, 1); expect(c.to).toBeCloseTo(6.8, 1);
    expect(c.z0).toBeCloseTo(0.5, 1);   // graded level, where the natural ground is about 0.45
    expect(c.z1).toBeCloseTo(0.5, 1);
  });
  test('crosses the retaining wall with both sides', () => {
    const w = p.crossings.find((x) => x.kind === 'retaining-wall')!;
    expect(w.from).toBeCloseTo(14, 2);
    expect(w.sides).toEqual([2, 1.3]);
    expect(w.top).toBeCloseTo(2.3, 3);
  });
  test('crosses the house with its floor and foundation levels', () => {
    const b = p.crossings.find((x) => x.kind === 'building')!;
    expect(b.from).toBeCloseTo(21.85, 1); expect(b.to).toBeCloseTo(30.15, 1);
    expect(b.z0).toBe(2.5);
    expect(b.bottom).toBeCloseTo(2.35, 3);
  });
  test('spot heights and contours near the line are handles', () => {
    const k = p.handles.find((h) => h.id === 'knoll')!;
    expect(k).toMatchObject({ kind: 'spot', distance: 19, z: 2.9 });
    expect(k.offset).toBeCloseTo(0.8, 2);
    const b = p.handles.find((h) => h.id === 'bank-top')!;
    expect(b).toMatchObject({ kind: 'contour', distance: 34, z: 3.4, offset: 0 });
  });
  test('the chart is an SVG with the layers and handles', () => {
    const svg = profileSvg(p, { exaggeration: 3 });
    expect(svg).toContain('data-layer="finished"'); expect(svg).toContain('data-layer="natural"');
    expect(svg).toContain('data-handle="knoll"');
  });
});

describe('terrain.set-height', () => {
  test('moves a spot height; profile and terrain follow', () => {
    const before = prof();
    const r = stageCommands(TEXT, [{ op: 'terrain.set-height', handle: 'knoll', z: 3.4 }] as EditCommand[]);
    expect(r.changes[0]).toMatchObject({ op: 'terrain.set-height', h: 3.4, z: 3.4 });
    const h = r.document.house(), p = terrainProfile(h, [[0, 0], [40, 0]]);
    expect(p.handles.find((x) => x.id === 'knoll')!.z).toBe(3.4);
    expect(at(p, 19).finished).toBeGreaterThan(at(before, 19).finished + 0.3);
    clearTerrainCache();
    expect(groundAt(solveTerrain(h.site)!, 19, 0.8)).toBeCloseTo(3.4, 1);
  });
  test('moves a contour; expression is relative to its height; names and errors', () => {
    const r = stageCommands(TEXT, [{ op: 'terrain.set-height', handle: 'Bank top', expression: '-40 cm' }] as EditCommand[]);
    expect(r.document.raw().site.terrain.lines[0].h).toBe(3);
    expect(() => stageCommands(TEXT, [{ op: 'terrain.set-height', handle: 'nope', z: 1 }] as EditCommand[])).toThrow(/no spot height or contour/);
    expect(() => stageCommands(TEXT, [{ op: 'terrain.set-height', handle: 'knoll' }] as EditCommand[])).toThrow(/give z/);
  });
  test('one undo restores', () => {
    const prev = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => ({}) } });
    try {
      const ed = new Editor({ el: { appendChild() {} }, clearModel() {}, reframe() {} } as unknown as Viewport);
      ed.drawSelection = ed.rebuild = () => {};
      ed.load(TEXT, null);
      const start = ed.doc!.toString();
      expect(ed.edit((d) => { applyCommands(d, [{ op: 'terrain.set-height', handle: 'knoll', z: 3.4 } as EditCommand]); })).toBe(true);
      expect(ed.doc!.toString()).not.toBe(start);
      ed.undo();
      expect(ed.doc!.toString()).toBe(start);
    } finally {
      if (prev) Object.defineProperty(globalThis, 'document', prev); else Reflect.deleteProperty(globalThis, 'document');
    }
  });
});
