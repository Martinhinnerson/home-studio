// #843: parts of the house (`house_parts`): the format, the part.* ops, planned parts left out of every output, the
// missing-member check, and what a row's eye in Contents hides (a room with what is in it).
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from '../src/build.ts';
import { stageCommands } from '../src/app/commands.ts';
import { HouseDocument } from '../src/core/document.ts';
import { builtOnly, forOthers, isPlanned, MemberIndex, partsOf, plannedRefs } from '../src/core/house-parts.ts';
import { planDrawing } from '../src/app/plan.ts';
import { validate } from '../src/core/validate.ts';
import { checkRules } from '../src/core/rule-check.ts';
import { haExtraFiles } from '../src/export/ha-files.ts';
import { drawingSvg, measurementList } from '../src/export/drawing.ts';
import { houseModelFile } from '../src/export/model-file.ts';
import { drawingDxf } from '../src/export/dxf.ts';
import { buildIndex } from '../src/app/house-search.ts';
import { buildTree, refsUnder } from '../src/app/navigator-tree.ts';
import { ObjectStates } from '../src/app/object-states.ts';
import { hiddenNames } from '../src/app/house-parts-ui.ts';
import type { SceneNode } from '../src/geom/scene.ts';

const YAML = `house: Parts
site: {ground: false}
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
      - [0, 0, 6, 0]
      - {from: [6, 0], to: [6, 4]}
      - {from: [6, 4], to: [0, 4]}
      - {from: [0, 4], to: [0, 0]}
      - {from: [6, 0], to: [9, 0], outer: true}
      - {from: [9, 0], to: [9, 4], outer: true, openings: [{type: window, offset: 1}]}
      - {from: [9, 4], to: [6, 4], outer: true}
    rooms:
      - {key: living, name: Living room, rects: [[0, 0, 6, 4]]}
      - {key: annex, name: Annex, rects: [[6, 0, 9, 4]]}
    furniture:
      - {id: sofa, type: box, name: Sofa, at: [2, 2], size: [2, 1, 0.8]}
      - {id: desk, type: box, name: Desk, at: [7.5, 2], size: [1.2, 0.6, 0.75]}
    lamps:
      - {id: annex_lamp, kind: ceiling, at: [7.5, 2], entity: light.made_up_annex}
`;
const stage = (cmds: unknown[], text = YAML) => stageCommands(text, cmds as any);
const extension = { op: 'part.add', name: 'Extension', members: ['ground.walls[4]', 'ground.walls[5]', 'ground.walls[6]', 'ground.rooms[1]', 'desk', 'annex_lamp'] };
const none = async (p: string): Promise<Uint8Array> => { throw new Error(`no file ${p}`); };

/** Every object name in a build. */
const names = (nodes: SceneNode[]): string[] => nodes.flatMap((n) => [n.name, ...names(n.children ?? [])]);
const uids = (nodes: SceneNode[]): string[] => nodes.flatMap((n) => [...(n.extras?.uid ? [String(n.extras.uid)] : []), ...uids(n.children ?? [])]);

describe('the format and the ops', () => {
  test('part.add names walls and rooms by durable ids, items by uid; the file stays valid', () => {
    const r = stage([extension]);
    const raw = r.document.raw();
    const [p] = partsOf(raw);
    expect(p!.id).toBe('extension');
    expect(p!.name).toBe('Extension');
    expect(p!.members).toHaveLength(6);
    expect(p!.members).toContain('desk');
    expect(p!.members).toContain('annex_lamp');
    // walls and the room got ids of their own, and the part names them so
    for (const i of [4, 5, 6]) expect(p!.members).toContain(raw.floors[0].walls[i].id);
    expect(p!.members).toContain(raw.floors[0].rooms[1].id);
    expect(p!.built).toBeUndefined();
    expect(validate(raw).filter((x) => JSON.stringify(x).includes('house_parts'))).toEqual([]);
    // the part follows its walls when the list moves
    const moved = stage([{ op: 'wall.delete', wall: 'ground.walls[0]' }], r.document.toString()).document.raw();
    const idx = new MemberIndex(moved);
    expect(partsOf(moved)[0]!.members.map((m) => idx.path(m)).every(Boolean)).toBe(true);
  });

  test('part.set: built, name, add and take out; part.remove keeps the things', () => {
    const made = stage([extension]).document.toString();
    const planned = stage([{ op: 'part.set', id: 'extension', built: false, name: 'Annex' }], made).document;
    expect(partsOf(planned.raw())[0]).toMatchObject({ name: 'Annex', built: false });
    expect(planned.toString()).toContain('built: false');
    const back = stage([{ op: 'part.set', id: 'extension', built: true, remove: ['desk'], add: ['sofa'] }], planned.toString()).document;
    const p = partsOf(back.raw())[0]!;
    expect(p.built).toBeUndefined();
    expect(back.toString()).not.toContain('built:');
    expect(p.members).not.toContain('desk');
    expect(p.members).toContain('sofa');
    const gone = stage([{ op: 'part.remove', id: 'extension' }], back.toString()).document.raw();
    expect(gone.house_parts).toBeUndefined();
    expect(gone.floors[0].walls).toHaveLength(7);
    expect(gone.floors[0].furniture).toHaveLength(2);
  });

  test('refused: a member that names nothing, an unknown part, a bad list', () => {
    expect(() => stage([{ op: 'part.add', name: 'X', members: ['nothing-here'] }])).toThrow(/names nothing/);
    expect(() => stage([{ op: 'part.set', id: 'nope', built: false }])).toThrow(/no part 'nope'/);
    expect(() => HouseDocument.parse(`${YAML}house_parts: {a: 1}\n`).house()).toThrow(/house_parts/);
  });

  test('a thing may be in several parts; ids default to the name', () => {
    const r = stage([extension, { op: 'part.add', name: 'Extension', members: ['desk'] }]);
    expect(partsOf(r.document.raw()).map((p) => p.id)).toEqual(['extension', 'extension-2']);
  });
});

describe('planned parts are left out of what is made of the house', () => {
  const planned = stage([extension, { op: 'part.set', id: 'extension', built: false }]).document;

  test('the build for the viewer has none of its walls, rooms and furniture; the editor\'s build has them', async () => {
    const house = planned.house();
    const shown = builtOnly(house);
    expect(shown.floors[0]!.walls).toHaveLength(4);
    expect(shown.floors[0]!.rooms.map((r) => r.key)).toEqual(['living']);
    expect(shown.floors[0]!.furniture.map((f) => f.uid)).toEqual(['sofa']);
    expect(shown.floors[0]!.lamps).toHaveLength(0);
    const out = await build(house, { readFile: none, lenient: true, now: new Date(0) });
    const twin = JSON.stringify(out.twin);
    expect(twin).not.toContain('made_up_annex');
    expect(twin).not.toContain('Annex');
    expect(uids(out.nodes)).not.toContain('desk');
    expect(uids(out.nodes)).toContain('sofa');
    const editor = await build(house, { readFile: none, lenient: true, now: new Date(0), planned: true });
    expect(uids(editor.nodes)).toContain('desk');
    expect(names(editor.nodes).length).toBeGreaterThan(names(out.nodes).length);
  });

  test('built again: everything is in the build', async () => {
    const built = stage([{ op: 'part.set', id: 'extension', built: true }], planned.toString()).document.house();
    const out = await build(built, { readFile: none, lenient: true, now: new Date(0) });
    expect(uids(out.nodes)).toContain('desk');
    expect(JSON.stringify(out.twin)).toContain('made_up_annex');
  });

  test('the files sent to Home Assistant are made of the house as built', async () => {
    const house = planned.house();
    const out = await build(house, { readFile: none, lenient: true, now: new Date(0) });
    const ha = await haExtraFiles(house, planned.raw(), { readFile: none, now: new Date(0).toISOString(), building: out.building });
    expect(new TextDecoder().decode(ha.files.get('building.json')!)).not.toContain('Annex');
  });
});

describe('the editor draws a planned part pale (#844)', () => {
  /** The names of the nodes the editor draws pale: planned themselves or under one that is. */
  const pale = (nodes: SceneNode[], gone: Set<string>, up = false): string[] => nodes.flatMap((n) => {
    const here = up || isPlanned(n.extras ?? {}, gone);
    return [...(here && n.mesh ? [n.name] : []), ...pale(n.children ?? [], gone, here)];
  });
  test('its walls are ghosts of their own, its room, furniture and lamp are marked; nothing else is', async () => {
    const doc = stage([{ ...extension, built: false }]).document, house = doc.house(), gone = plannedRefs(house);
    const r = await build(house, { readFile: none, lenient: true, modelOnly: true, planned: true });
    const marked = pale(r.nodes, gone);
    expect(marked.filter((n) => n.startsWith('Planned wall'))).toHaveLength(3);
    expect(marked).toEqual(expect.arrayContaining(['Desk', 'Floor Annex']));
    expect(marked.some((n) => /Lamp/.test(n))).toBe(true);
    expect(marked).not.toContain('Sofa');
    expect(marked).not.toContain('Floor Living room');
    expect(marked.some((n) => /^Walls/.test(n))).toBe(false);
    // a ghost wall is picked as its wall
    const ghost = r.nodes.flatMap((n) => n.children ?? []).find((n) => n.name.startsWith('Planned wall'))!;
    expect(String(ghost.extras!.src)).toMatch(/^ground\.walls\[[456]\]$/);
    // built: no ghosts, nothing pale
    const built = stage([extension]).document.house(), solid = await build(built, { readFile: none, lenient: true, modelOnly: true, planned: true });
    expect(pale(solid.nodes, plannedRefs(built))).toEqual([]);
  });
  test('the plan names its walls and rooms, so they can be marked', () => {
    const doc = stage([{ ...extension, built: false }]).document, house = doc.house(), gone = plannedRefs(house);
    const svg = planDrawing(house.floors[0]!);
    const srcs = [...svg.matchAll(/data-(?:src|uid)="([^"]+)"/g)].map((m) => m[1]!);
    const planned = srcs.filter((x) => isPlanned({ src: x, uid: x }, gone)).sort();
    expect(planned).toEqual(['annex_lamp', 'desk', 'ground.rooms[1]', 'ground.walls[4]', 'ground.walls[5]', 'ground.walls[6]'].filter((x) => srcs.includes(x)).sort());
    expect(planned).toEqual(expect.arrayContaining(['ground.rooms[1]', 'ground.walls[4]', 'desk']));
    expect(planned).not.toContain('sofa');
  });
});

describe('2D drawings leave a planned part out too', () => {
  const house = (built: boolean) => stage([{ ...extension, built }]).document.house();
  /** entities on a DXF layer */
  const onLayer = (dxf: string, layer: string) => dxf.split('\n').filter((x, i, a) => x.trim() === '8' && a[i + 1]?.trim() === layer).length;
  test('SVG and DXF: no wall, room or furniture of a planned part; all of it when built', () => {
    const [b, p] = [house(true), house(false)];
    const [svgB, svgP] = [drawingSvg(b).svg, drawingSvg(p).svg];
    expect(svgB).toContain('Annex');
    expect(svgP).not.toContain('Annex');
    const [dxfB, dxfP] = [drawingDxf(b).dxf, drawingDxf(p).dxf];
    expect(dxfB).toContain('Annex');
    expect(dxfP).not.toContain('Annex');
    for (const layer of ['WALLS', 'ROOMS', 'FURNITURE']) expect(onLayer(dxfP, layer)).toBeLessThan(onLayer(dxfB, layer));
    expect(onLayer(dxfP, 'WALLS')).toBeGreaterThan(0);
  });
  test('"Include planned parts" (planned: true) draws them, as if built; the default leaves them out', async () => {
    const [b, p] = [house(true), house(false)];
    expect(drawingSvg(p, { planned: true }).svg).toBe(drawingSvg(b).svg);
    expect(drawingSvg(p, { planned: false }).svg).not.toContain('Annex');
    expect(drawingDxf(p, { planned: true }).dxf).toBe(drawingDxf(b).dxf);
    expect(measurementList(p, undefined, { planned: true }).length).toBeGreaterThan(measurementList(p).length);
    expect(forOthers(p, true).parts?.every((x) => x.built !== false)).toBe(true);
    // the GLB/IFC for other programs: the planned walls as real walls, never the editor's ghosts
    const ifc = new TextDecoder().decode(await houseModelFile(p, 'ifc', { readFile: none, lenient: true, now: new Date(0), planned: true }));
    const without = new TextDecoder().decode(await houseModelFile(p, 'ifc', { readFile: none, lenient: true, now: new Date(0) }));
    expect(ifc).toContain('Annex');
    expect(without).not.toContain('Annex');
  });
});

describe('the command line: --planned', () => {
  test('drawing leaves a planned part out, and draws it with --planned (SVG and DXF)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hs-planned-')), file = join(dir, 'house.yaml');
    writeFileSync(file, stage([{ ...extension, built: false }]).document.toString());
    const cli = join(import.meta.dir, '../src/cli/main.ts');
    const draw = (out: string, ...a: string[]) => {
      const r = Bun.spawnSync([process.execPath, cli, 'drawing', file, '--out', join(dir, out), '--date', '2026-01-01', ...a]);
      expect(r.exitCode).toBe(0);
      return readFileSync(join(dir, out), 'utf8');
    };
    expect(draw('a.svg')).not.toContain('Annex');
    expect(draw('b.svg', '--planned')).toContain('Annex');
    expect(draw('a.dxf')).not.toContain('Annex');
    expect(draw('b.dxf', '--planned')).toContain('Annex');
  });
});

describe('hiding in the view never reaches the file or what is sent', () => {
  test('hidden things stay in the file and in the build; only Built off leaves them out', async () => {
    const doc = HouseDocument.parse(YAML), before = doc.toString();
    const states = new ObjectStates();
    expect(states.hidePaths(doc.raw(), [['floors', 0, 'walls', 4], ['floors', 0, 'rooms', 1], ['floors', 0, 'furniture', 1]])).toBe(3);
    expect(doc.toString()).toBe(before);
    expect(states.shown(doc.house()).floors[0]!.furniture.map((f) => f.uid)).toEqual(['sofa']);   // the editor's view
    const out = await build(doc.house(), { readFile: none, lenient: true, now: new Date(0) });     // what is sent
    expect(uids(out.nodes)).toContain('desk');
    // what this browser remembers names the things, not the file
    expect(hiddenNames(doc.raw(), states.hiddenPaths())).toEqual(['ground.walls[4]', 'ground/annex', 'desk']);
    states.showPaths(doc.raw(), states.hiddenPaths());
    expect(states.hidden).toBe(0);
  });
});

describe('the check', () => {
  test('a member that no longer exists is reported', () => {
    const text = `${YAML}house_parts:\n  - {id: ext, name: Extension, members: [desk, gone-thing]}\n`;
    const house = HouseDocument.parse(text).house();
    expect(house.parts![0]!.missing).toEqual(['gone-thing']);
    const r = checkRules(house).list.filter((v) => v.rule === 'part-member');
    expect(r).toHaveLength(1);
    expect(r[0]!.ids).toEqual(['gone-thing']);
  });
});

describe('what a row\'s eye hides', () => {
  const doc = stage([extension]).document, house = doc.house(), tree = buildTree(house, buildIndex(house, doc.raw()));
  test('a room takes what is in it, never its walls; Alt the room alone', () => {
    const annex = tree.byRef.get('ground.rooms[1]')!;
    const all = refsUnder(annex);
    expect(all).toEqual(expect.arrayContaining(['ground.rooms[1]', 'desk', 'annex_lamp']));
    expect(all).not.toContain('sofa');
    expect(all.some((r) => r.includes('walls'))).toBe(false);
    expect(refsUnder(annex, true)).toEqual(['ground.rooms[1]']);
  });
  test('a level takes everything listed on it; parts are listed on top', () => {
    expect(tree.roots[0]!.id).toBe('parts');
    expect(tree.roots[0]!.children.map((c) => c.title)).toEqual(['Extension']);
    expect(tree.byId.get('part:extension')!.count).toBe(6);
    expect(refsUnder(tree.byId.get('level:ground')!)).toEqual(expect.arrayContaining(['ground.rooms[0]', 'ground.rooms[1]', 'sofa', 'desk', 'annex_lamp']));
  });
});
