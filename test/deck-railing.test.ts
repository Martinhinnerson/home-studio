// #847: a deck at a floor's level and its railing are taken by a click on every level that draws them, and the
// railing is edited side by side: which sides carry it, openings in it, and by itself open where steps or a stair arrive.
import { beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { applyCommands, stageCommands } from '../src/app/commands.ts';
import { fromLeft, gapAt, newGap, railSides, withGap, withSide } from '../src/app/deck-railing-logic.ts';
import { HouseDocument } from '../src/app/document.ts';
import { Editor } from '../src/app/editor.ts';
import { ModelBuilder } from '../src/app/model.ts';
import { planPick, planScene } from '../src/app/plan-pick.ts';
import { openingCommands } from '../src/app/railing-actions.ts';
import { isSurface } from '../src/app/selection-draw.ts';
import { MaterialCache, toThree } from '../src/app/three-scene.ts';
import { draggedGap } from '../src/app/tool-railing-gaps.ts';
import { applyVisibility, Viewport, type FloorInfo } from '../src/app/viewport.ts';
import type { House, SiteFeature } from '../src/core/spec.ts';
import { lengthOf } from '../src/geom/site-shape.ts';
import { railEdges, railingRuns } from '../src/geom/site-features.ts';

// 8 x 6 m on two floors; a 6 x 4 m deck south of it at the main floor's level, a railing on its short sides, steps on the east
const text = readFileSync(join(import.meta.dir, 'fixtures/deck/house.yaml'), 'utf8');
const D = 1;                                                                      // the deck, site.features[1]
const read = (t: string) => { const h = HouseDocument.parse(t).house(); return { h, f: h.site.features![D]! }; };
const deck = (keys: Record<string, unknown>) => read(stageCommands(text, [{ op: 'feature.set', feature: 'Deck', ...keys }] as any).document.toString());
const total = (h: House, f: SiteFeature) => railingRuns(h, f).reduce((s, r) => s + lengthOf(r), 0);

describe('a click in 3D', () => {
  const model = new THREE.Group(), root = new THREE.Group(), cam = new THREE.PerspectiveCamera(50, 1.6, 0.05, 500);
  let floors: FloorInfo[] = [];
  beforeAll(async () => {
    const house = HouseDocument.parse(text).house(), mats = new MaterialCache();
    floors = house.floors.map((f) => ({ id: f.id, name: f.name, z: f.z, cut: f.cut, height: f.height }));
    for (const r of (await new ModelBuilder(null).build(house, (async () => null) as any)).roots) model.add(toThree((r as any).node ?? r, mats));
    root.rotation.x = -Math.PI / 2;
    root.add(model);
    root.updateMatrixWorld(true);
  });
  const editor = (vp: object) => {
    const prev = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => ({}) } });
    try {
      const ed = new Editor({ el: { appendChild() {} }, clearModel() {}, reframe() {}, setFloors() {}, ...vp } as unknown as Viewport);
      ed.drawSelection = ed.rebuild = () => {};
      (ed as any).runBuild = async () => {};
      ed.load(text, null);
      Object.defineProperty(ed, 'ready', { value: true });
      return ed;
    } finally { if (prev) Object.defineProperty(globalThis, 'document', prev); else Reflect.deleteProperty(globalThis, 'document'); }
  };
  /** What a click takes, the camera at `eye` looking at `p`. */
  const click = (level: { floor: number; site?: boolean; roof?: boolean }, eye: number[], p: number[]) => {
    applyVisibility(model, { floors, floor: level.floor, outside: !!(level.site || level.roof), isolated: false, wholeOwn: true });
    cam.position.set(eye[0]!, eye[2]!, -eye[1]!);
    cam.lookAt(p[0]!, p[2]!, -p[1]!);
    cam.updateMatrixWorld();
    const vp = { site: false, roof: false, ...level, floors, model, camera: cam, raycaster: new THREE.Raycaster(), ndc: () => new THREE.Vector2(0, 0), drafting: false, hiddenLayers: new Set(),
      xray: { sync() {}, passes: () => false }, cutaway: { hides: () => false }, elsewhere: () => false, otherRoof: () => false, floorPoint: () => null, pick: Viewport.prototype.pick };
    const ed = editor(vp);
    Object.assign(ed.vp, { site: !!level.site, roof: !!level.roof, floor: level.floor });            // opening a house leaves the roof level
    const s = ed.pickSelection({ clientX: 0, clientY: 0 });
    return s && !(isSurface(ed, s) && !level.site) ? s.uid ?? s.kind : null;
  };
  const parts = { top: [3, -2.5, -0.02], side: [4, -4.2, -0.8], railing: [1, -2.5, 0.4], 'railing by the steps': [7, -3.6, 0.4], steps: [7.45, -1.2, -0.3] };
  const levels = { 'its own floor': { floor: 1 }, 'the whole plot, from the basement': { floor: 0, site: true }, 'the whole plot': { floor: 1, site: true }, 'the whole house, as it opens': { floor: 1, roof: true } };
  for (const [name, level] of Object.entries(levels)) test(`takes the deck, its railing and its steps on ${name}`, () => {
    for (const eye of [[2, -16, 7], [16, -12, 8]]) for (const [part, p] of Object.entries(parts)) expect(`${part}: ${click(level, eye, p)}`).toBe(`${part}: site:deck:deck`);
  });
  test('the whole house: a roof is still a roof, the lawn and the walls are nothing', () => {
    const roof = { floor: 1, roof: true };
    expect(click(roof, [4, -20, 14], [4, 1.5, 3.4])).toBe('roof');
    expect(click(roof, [14, -12, 8], [14, -10, -1.4])).toBeNull();
  });
  test('the basement\'s own view does not draw the deck, so a click there is not on it', () => {
    expect(click({ floor: 0 }, [2, -16, 7], parts.top)).not.toBe('site:deck:deck');
  });
});

describe('the railing is open by itself', () => {
  test('where the steps go down, when their side is railed, in every style, and it follows them', () => {
    for (const style of ['picket', 'board', 'panel', 'mesh', 'glass', 'bars']) {
      const { h, f } = deck({ railing: { style, sides: ['e', 'w'] } });
      expect(total(h, f)).toBeCloseTo(4 + 4 - 1.2, 3);
    }
    const at = (offset: number) => { const { h, f } = deck({ steps: { side: 'e', width: 1.2, offset } }); return railEdges(h, f).find((e) => e.side === 'e')!.openings[0]!; };
    expect(at(0)).toMatchObject({ from: 1.4, to: 2.6, by: 'steps' });
    expect(at(-1)).toMatchObject({ from: expect.closeTo(0.4, 6), to: expect.closeTo(1.6, 6) });
  });
  test('where a stair of its own arrives, and nowhere else', () => {
    const free = stageCommands(text, [{ op: 'stair.free', from: 'Deck' }] as any).document.toString(), { h, f } = read(free);
    expect(h.floors.flatMap((x) => x.stairs).length).toBe(1);
    expect(railEdges(h, f).flatMap((e) => e.openings.map((o) => o.by))).toEqual(['stair']);
    expect(total(h, f)).toBeCloseTo(4 + 4 - 1.2, 2);
    // a stair in the house that climbs to the same floor is not at the deck
    const inside = stageCommands(text, [{ op: 'stair.add', floor: 'basement', rect: [1, 1, 2, 4], up: 'n' }] as any).document.toString(), g = read(inside);
    expect(railEdges(g.h, g.f).flatMap((e) => e.openings.map((o) => o.by))).toEqual(['steps']);
  });
});

describe('side by side', () => {
  test('the sides say which way they face', () => {
    const { h, f } = read(text);
    expect(railSides(h, f).map((s) => [s.side, s.railed, s.faces])).toEqual([['n', false, 'house'], ['e', true, null], ['s', false, 'away'], ['w', true, null]]);
  });
  test('switching a side keeps the look; the free sides need no list; the last side off is no railing', () => {
    const { h, f } = read(text), raw = { style: 'panel', height: 0.9, sides: ['e', 'w'] };
    expect(withSide(h, f, raw, 's', true)).toEqual({ style: 'panel', height: 0.9, sides: ['e', 's', 'w'] });
    // against the wall, the steps on the east: the free sides are the south and the west
    const a = deck({ points: [[1, -4.2], [7, -4.2], [7, -0.1], [1, -0.1]], railing: { sides: ['w'] } });
    expect(withSide(a.h, a.f, { sides: ['w'] }, 's', true)).toBe(true);
    expect(withSide(a.h, a.f, { sides: ['w'] }, 'w', false)).toBeNull();
  });
  test('an opening is placed from the left, looking out, and stays on its side', () => {
    const { h, f } = read(text), west = railSides(h, f).find((s) => s.side === 'w')!.edge;
    // looking west from the deck, left is south: 0.5 m from there, 1 m wide is y -3.7 to -2.7
    const gap = gapAt(west, 0.5, 1), next = deck({ railing: { sides: ['w'], gaps: [gap] } });
    expect(railingRuns(next.h, next.f).map((r) => r.map((p) => p[1]).sort((x, y) => x - y))).toEqual([[-2.7, -0.2], [-4.2, -3.7]]);
    expect(fromLeft(west, railEdges(next.h, next.f).find((e) => e.side === 'w')!.openings[0]!)).toBe(0.5);
    expect(gapAt(west, 9, 1)).toEqual(gapAt(west, 3, 1));
    // a new one goes in the longest stretch, beside the steps on the east
    const east = railSides(h, f).find((s) => s.side === 'e')!.edge, g = newGap(east)!, with2 = deck({ railing: { sides: ['e'], gaps: [g] } });
    expect(total(with2.h, with2.f)).toBeCloseTo(4 - 1.2 - g.width!, 3);
    expect(withGap({ sides: ['w'], gaps: [gap, g] }, null, 0)).toEqual({ sides: ['w'], gaps: [g] });
    expect(withGap({ gaps: [gap] }, null, 0)).toBe(true);
  });
  test('its handles move it and make it wider, never past the side', () => {
    const o = { edge: railSides(read(text).h, read(text).f).find((s) => s.side === 'w')!.edge, from: 1, to: 2 };
    expect(draggedGap(o, 'mid', 2.52, 0.1)).toEqual({ from: 2, to: 3 });
    expect(draggedGap(o, 'mid', 9, 0.1)).toEqual({ from: 3, to: 4 });
    expect(draggedGap(o, 'to', 2.5, 0)).toEqual({ from: 1, to: 2.5 });
    expect(draggedGap(o, 'from', 5, 0.1)).toEqual({ from: 1.9, to: 2 });
  });
});

describe('railings of their own', () => {
  test('one per side, so one side can have another style; an opening is one step', () => {
    const doc = HouseDocument.parse(text);
    applyCommands(doc, [{ op: 'feature.set', feature: 'Deck', railing: { style: 'panel', sides: ['e', 's', 'w'] } }, { op: 'railing.free', from: 'Deck', split: true }] as any);
    const own = () => doc.house().site.features!.filter((x) => x.type === 'railing');
    // the east side in two, either side of the steps; the south and the west
    expect(own().map((r) => +lengthOf(r.points as any).toFixed(2)).sort()).toEqual([0.4, 2.4, 4, 6]);
    const i = doc.house().site.features!.findIndex((x) => x.type === 'railing' && lengthOf(x.points as any) > 5);
    applyCommands(doc, [{ op: 'railing.set', railing: `site.features[${i}]`, style: 'glass' }] as any);
    applyCommands(doc, openingCommands(doc.raw().site.features[i].points, i, 0, 1.2)!);
    expect(own().filter((r) => r.style === 'glass').map((r) => +lengthOf(r.points as any).toFixed(2))).toEqual([2.4, 2.4]);
    expect(openingCommands([[0, 0], [0.3, 0]], 0, 0, 1.2)).toBeNull();
  });
  test('an opening in a closed railing leaves one open railing', () => {
    const doc = HouseDocument.parse(text);
    applyCommands(doc, [{ op: 'railing.add', name: 'Ring', points: [[10, 0], [14, 0], [14, 4], [10, 4]], closed: true }] as any);
    applyCommands(doc, openingCommands(doc.raw().site.features[2].points, 2, 1, 1, true)!);
    const rings = doc.house().site.features!.filter((x) => x.type === 'railing');
    expect(rings.map((r) => [r.closed, +lengthOf(r.points as any).toFixed(2)])).toEqual([[false, 15]]);
  });
  test('one drawn on a floor\'s plan is taken there', () => {
    const doc = HouseDocument.parse(stageCommands(text, [{ op: 'railing.free', from: 'Deck' }] as any).document.toString()), house = doc.house();
    const scene = planScene(doc.raw(), house.floors[1]!, 1), hit = planPick(scene, [1.02, -2], { tol: 0.05 });
    expect(house.site.features!.find((x) => x.uid === hit?.uid)?.type).toBe('railing');
    expect(planPick(planScene(doc.raw(), house.floors[0]!, 0), [1.02, -2], { tol: 0.05 })).toBeNull();
  });
});
