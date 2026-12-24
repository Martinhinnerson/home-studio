// Window coverings (#479): the format, the model's geometry and poses, live states, control and the plan mark.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HouseDocument } from '../src/core/document.ts';
import { loadHouse } from '../src/core/index.ts';
import { coverDrawing, coverTap } from '../src/core/capabilities.ts';
import { build } from '../src/build.ts';
import { writeGlb } from '../src/export/glb.ts';
import { controllableEntities, specsFor } from '../src/ha/control.ts';
import { haFieldFor } from '../src/ha/match.ts';
import { planSvg } from '../src/app/plan.ts';
import { planPreview } from '../src/cli/render-plan.ts';
import { coveringMarks, coveringSvg } from '../src/geom/plan-coverings.ts';
import { COVERING_TYPES, insideFace, posePart, restPose } from '../src/geom/coverings.ts';
import { applyCommands } from '../src/app/commands.ts';
import type { SceneNode } from '../src/geom/scene.ts';

const YAML = readFileSync(join(import.meta.dir, 'fixtures/coverings/house.yaml'), 'utf8');
const buildIt = async (yaml: string) => build(loadHouse(yaml).house, { readFile: async () => new Uint8Array() } as any);
const all = (roots: SceneNode[]): SceneNode[] => roots.flatMap((n) => [n, ...all(n.children ?? [])]);
const one = (covering: string, extra = '') => `house: One
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 4], to: [6, 4], outer: true, openings: [{type: window, offset: 1, width: 1.2${extra}, covering: ${covering}}]}
    rooms:
      - {key: a, name: A, rects: [[0, 0, 6, 4]]}
`;
const errorOf = (yaml: string) => { try { loadHouse(yaml); return ''; } catch (e) { return String((e as Error).message); } };

describe('format', () => {
  test('the fixture loads with no problems', () => {
    const l = loadHouse(YAML);
    expect(l.problems).toEqual([]);
    expect(l.house.floors[0]!.walls[0]!.ops.map((o) => o.covering?.type)).toEqual(['venetian', 'roller', 'curtain', 'shutter', 'pleated']);
  });

  test('clear errors, from the schema or the checks', () => {
    expect(errorOf(one('{type: sail}'))).toContain('covering.type: "sail" is not one of');
    expect(errorOf(one('{type: roller, side: up}'))).toContain('covering.side: "up" is not one of');
    expect(errorOf(one('{type: curtain, side: out}'))).toContain('a curtain hangs indoors');
    expect(errorOf(one('{type: roller, entity: light.a}'))).toMatch(/covering\.entity|entity is a cover entity/);
    expect(errorOf(one('{type: roller, colour: red}'))).toContain('colour');
    expect(errorOf(one('{type: roller}', ', shape: round'))).toContain('takes no covering');
    expect(errorOf(one('{type: roller}').replace('type: window', 'type: door'))).toContain('only a window has a covering');
  });

  test('a house without coverings builds no covering and the same twin devices', async () => {
    const bare = YAML.replace(/, covering: \{[^}]*\}/g, '');
    const r = await buildIt(bare);
    expect(all(r.nodes).filter((n) => n.extras?.cover || n.extras?.cover_part)).toEqual([]);
    expect((r.twin.devices as { kind: string }[]).map((d) => d.kind)).toEqual(['lift']);
  });
});

describe('the model', () => {
  test('one covering per window, bound ones listed in the twin, and it writes to GLB', async () => {
    const r = await buildIt(YAML);
    const covers = all(r.nodes).filter((n) => n.extras?.cover);
    expect(covers.map((n) => n.extras!.cover)).toEqual(['venetian', 'roller', 'curtain', 'shutter', 'pleated']);
    for (const c of covers) expect(c.extras!.upper).toBe(2);        // above the cut: with the window's upper parts
    expect((r.twin.devices as { kind: string; entity: string }[]).filter((d) => d.kind === 'covering').map((d) => d.entity))
      .toEqual(COVERING_TYPES.length === 5 ? ['cover.test_venetian', 'cover.test_roller', 'cover.test_curtain', 'cover.test_shutter', 'cover.test_pleated'] : []);
    expect(writeGlb(r.nodes).byteLength).toBeGreaterThan(1000);
  });

  test('indoors is the side with the room; outdoors the other', async () => {
    const r = await buildIt(YAML);
    const at = (type: string) => all(r.nodes).find((n) => n.extras?.cover === type)!.children![0]!.loc![1];
    expect(at('roller')).toBeLessThan(0);      // the room is south of this wall
    expect(at('shutter')).toBeGreaterThan(0);
    const h = loadHouse(YAML).house.floors[0]!;
    expect(insideFace(h, h.walls[0]!, 2)).toBe(-1);
  });

  test('a covering without an entity is only geometry', async () => {
    const r = await buildIt(one('{type: venetian}'));
    const c = all(r.nodes).find((n) => n.extras?.cover)!;
    expect(c.extras!.entity_id).toBeUndefined();
    expect(r.twin.devices).toEqual([]);
  });

  test('poses at 0, 50 and 100 %', () => {
    const size = { h: 1.2, n: 24 };
    const roller = { ...size, type: 'roller' as const };
    expect([0, 0.5, 1].map((o) => posePart(roller, 'panel', 0, o, 1).sz)).toEqual([1, 0.5, 0.02]);
    expect([0, 0.5, 1].map((o) => posePart(roller, 'bar', 0, o, 1).z)).toEqual([-1.2, -0.6, -0.02]);
    const curtain = { ...size, type: 'curtain' as const };
    expect([0, 0.5, 1].map((o) => +posePart(curtain, 'left', 0, o, 1).sx!.toFixed(3))).toEqual([1, 0.6, 0.2]);
    const shutter = { ...size, type: 'shutter' as const };
    const up = (o: number) => Array.from({ length: 24 }, (_, i) => posePart(shutter, 'slat', i, o, 1)).filter((p) => !p.hide).length;
    expect([up(0), up(0.5), up(1)]).toEqual([24, 12, 0]);
    const venetian = { ...size, type: 'venetian' as const };
    const last = (o: number) => posePart(venetian, 'slat', 23, o, 1).z!;
    expect(last(0)).toBeCloseTo(-23.5 * 0.05, 5);
    expect(last(1)).toBeGreaterThan(-0.2);                             // raised: stacked at the top
    for (let i = 1; i < 24; i++) expect(posePart(venetian, 'slat', i, 1, 1).z!).toBeLessThan(posePart(venetian, 'slat', i - 1, 1, 1).z!);
    expect(posePart(venetian, 'slat', 0, 0, 1).tilt).toBe(0);
    expect(posePart(venetian, 'slat', 0, 0, 0.5).tilt!).toBeGreaterThan(0.5);
    expect(posePart(venetian, 'slat', 0, 0, 0).tilt!).toBeGreaterThan(1.2);
    expect(restPose('curtain')).toEqual({ open: 1, tilt: 1 });
  });
});

describe('live states', () => {
  const st = (state: string, attributes: Record<string, unknown> = {}) => ({ state, attributes });
  test('position and tilt', () => {
    expect(coverDrawing(st('open', { current_position: 50, current_tilt_position: 25 }))).toEqual({ known: true, open: 0.5, tilt: 0.25 });
    expect(coverDrawing(st('open', { current_position: 100 }))).toEqual({ known: true, open: 1 });
    expect(coverDrawing(st('closed', { current_position: 0 }))).toEqual({ known: true, open: 0 });
    expect(coverDrawing(st('closing', { current_position: 30 }))).toEqual({ known: true, open: 0.3 });
    expect(coverDrawing(st('opening'))).toEqual({ known: true, open: 0.5 });
    for (const bad of [st('unavailable', { current_position: 40 }), st('unknown'), st('jammed'), undefined]) expect(coverDrawing(bad)).toEqual({ known: false });
  });

  test('what a tap asks for', () => {
    expect(coverTap(st('closed', { current_position: 0 }))).toBe('open_cover');
    expect(coverTap(st('open', { current_position: 60 }))).toBe('close_cover');
    expect(coverTap(st('opening', { current_position: 60 }))).toBe('stop_cover');
    expect(coverTap(st('closing'))).toBe('stop_cover');
    expect(coverTap(st('unavailable'))).toBeNull();
    expect(coverTap(undefined)).toBeNull();
    for (const device_class of ['garage', 'gate', 'door']) expect(coverTap(st('closed', { device_class }))).toBeNull();
  });

  test('only window coverings are controllable: never a garage door', () => {
    const raw = HouseDocument.parse(YAML).raw();
    const ids = controllableEntities(raw);
    expect(ids).toEqual(['cover.test_curtain', 'cover.test_pleated', 'cover.test_roller', 'cover.test_shutter', 'cover.test_venetian']);
    expect(specsFor(ids).map((s) => `${s.domain}.${s.service}`)).toEqual(['cover.open_cover', 'cover.close_cover', 'cover.stop_cover']);
    expect(haFieldFor(raw, ['floors', 0, 'walls', 0, 'openings', 0, 'covering', 'entity'])!.kind).toBe('cover');
  });
});

describe('editing', () => {
  const text = `# keep me
house: One
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0], openings: [{type: window, offset: 1, width: 1.2}]}   # and me
    rooms: []
`;
  const ref = 'main.walls[0].openings[0]';
  const set = (doc: HouseDocument, covering: unknown) => applyCommands(doc, [{ op: 'opening.set', opening: ref, covering }]);
  const opening = (doc: HouseDocument) => (doc.raw() as any).floors[0].walls[0].openings[0];

  test('add, change and remove a covering, comments kept', () => {
    const doc = HouseDocument.parse(text);
    set(doc, { type: 'roller', entity: 'cover.test_a' });
    set(doc, { side: 'out' });
    expect(opening(doc).covering).toEqual({ type: 'roller', entity: 'cover.test_a', side: 'out' });
    set(doc, { entity: null });
    expect(opening(doc).covering).toEqual({ type: 'roller', side: 'out' });
    expect(doc.toString()).toContain('# keep me');
    expect(doc.toString()).toContain('# and me');
    set(doc, null);
    expect(opening(doc).covering).toBeUndefined();
  });

  test('refused with the reason, and dropped when the window becomes a door', () => {
    const doc = HouseDocument.parse(text);
    expect(() => set(HouseDocument.parse(text), { type: 'sail' })).toThrow(/type must be venetian/);
    set(doc, { type: 'curtain' });
    applyCommands(doc, [{ op: 'opening.set', opening: ref, kind: 'door' }]);
    expect(opening(doc).covering).toBeUndefined();
  });
});

describe('plan mark', () => {
  test('the plan and the command-line drawing show the marks with the walls', () => {
    const f = loadHouse(YAML).house.floors[0]!;
    expect(planSvg(f).split('data-covering=').length - 1).toBe(5);
    expect(planPreview(f, { layers: ['walls'] }).svg.split('data-covering=').length - 1).toBe(5);
    expect(planPreview(f, { layers: ['rooms'] }).svg).not.toContain('data-covering=');
  });
  test('one line per covering on its side, a wave for curtains', () => {
    const f = loadHouse(YAML).house.floors[0]!;
    const marks = coveringMarks(f);
    expect(marks.map((m) => m.type)).toEqual(['venetian', 'roller', 'curtain', 'shutter', 'pleated']);
    expect(marks[1]!.points).toHaveLength(2);
    expect(marks[1]!.points[0]![1]).toBeLessThan(4);
    expect(marks[3]!.points[0]![1]).toBeGreaterThan(4);
    expect(marks[2]!.points.length).toBeGreaterThan(6);
    expect(coveringSvg(f).match(/<path/g)).toHaveLength(5);
  });
});
