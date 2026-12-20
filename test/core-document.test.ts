// HouseDocument: edits keep the rest of the file as it was (comments, order, layout).
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { HouseDocument } from '../src/core/document.ts';
import { HouseError } from '../src/core/normalize.ts';

const TEXT = `# a test house
house: Test   # its name

floors:
- id: ground
  walls:
  # the south wall
  - from: [0, 0]   # south-west corner
    to: [10, 0]
    outer: true
    openings:
    - {type: window, offset: 1, width: 1.2}
  - [6, 0, 6, 4.6]   # short form
  furniture:
  - {type: sofa, at: [3, 1], rot: 0}   # the sofa
  - {type: paving, rect: [0, 0, 2, 2]}
  lamps:
site:
  plot: [-10, -10, 20, 20]
  outdoor:
    - {type: tree, at: [5, 15], name: Oak}
`;

/** The lines of b that are not in a (as a multiset). */
function added(a: string, b: string): string[] {
  const left = new Map<string, number>();
  for (const l of a.split('\n')) left.set(l, (left.get(l) ?? 0) + 1);
  const out: string[] = [];
  for (const l of b.split('\n')) {
    const n = left.get(l) ?? 0;
    if (n) left.set(l, n - 1);
    else out.push(l);
  }
  return out;
}

describe('HouseDocument', () => {
  test('parse and toString give the text back unchanged', () => {
    expect(HouseDocument.parse(TEXT).toString()).toBe(TEXT);
  });

  test('bad YAML and duplicate keys are HouseErrors with the line', () => {
    expect(() => HouseDocument.parse('house: a\nfloors: [\n')).toThrow(HouseError);
    try {
      HouseDocument.parse('house: a\nsite: {}\nhouse: b\n');
      throw new Error('no error');
    } catch (e) {
      expect(e).toBeInstanceOf(HouseError);
      expect((e as Error).message).toMatch(/^line 3: 'house' appears twice/);
    }
    expect(() => HouseDocument.parse('- a\n- b\n')).toThrow(HouseError);
  });

  test('get, raw, house', () => {
    const d = HouseDocument.parse(TEXT);
    expect(d.get(['floors', 0, 'walls', 1])).toEqual([6, 0, 6, 4.6]);
    expect(d.get(['floors', 0, 'lamps'])).toBeNull();
    expect(d.get(['nothing', 'here'])).toBeUndefined();
    expect(d.raw().house).toBe('Test');
    expect(d.house().floors[0].walls.length).toBe(2);
  });

  test('pathOf and findItem', () => {
    const d = HouseDocument.parse(TEXT);
    expect(d.pathOf('ground.walls[3]')).toEqual(['floors', 0, 'walls', 3]);
    expect(d.pathOf('ground.walls[0].openings[0]')).toEqual(['floors', 0, 'walls', 0, 'openings', 0]);
    expect(d.pathOf('site.outdoor[2]')).toEqual(['site', 'outdoor', 2]);
    expect(() => d.pathOf('attic.walls[0]')).toThrow(HouseError);
    expect(d.findItem('ground:sofa:sofa')).toEqual({ path: ['floors', 0, 'furniture', 0], item: { type: 'sofa', at: [3, 1], rot: 0 } });
    expect(d.findItem('site:tree:oak')!.path).toEqual(['site', 'outdoor', 0]);
    expect(d.findItem('nope')).toBeNull();
  });

  test('a round trip parse -> edit -> toString keeps every comment and the other lines', () => {
    const d = HouseDocument.parse(TEXT);
    let changes = 0;
    const off = d.onChange(() => changes++);
    d.moveItem('ground:sofa:sofa', [3.12345, 2.0004], 90);
    const out = d.toString();
    for (const c of TEXT.match(/#.*$/gm)!) expect(out).toContain(c);
    expect(added(TEXT, out)).toEqual(['  - {type: sofa, at: [3.123, 2], rot: 90}   # the sofa']);
    expect(changes).toBe(1);
    off();
    d.moveItem('ground:sofa:sofa', [4, 2]);
    expect(changes).toBe(1);
    expect(HouseDocument.parse(out).toString()).toBe(out);
  });

  test('moveItem shifts a rect when the thing has no `at`', () => {
    const d = HouseDocument.parse(TEXT);
    d.moveItem('ground:paving:paving', [5, 5]);
    expect(d.get(['floors', 0, 'furniture', 1])).toEqual({ type: 'paving', rect: [4, 4, 6, 6] });
    expect(() => d.moveItem('nope', [0, 0])).toThrow(HouseError);
  });

  test('setWallLine keeps openings and comments; short walls stay short', () => {
    const d = HouseDocument.parse(TEXT);
    d.setWallLine('ground.walls[0]', [0, 0.5], [10.0001, 0.5]);
    d.setWallLine('ground.walls[1]', [6, 0.5], [6, 5]);
    const out = d.toString();
    expect(added(TEXT, out)).toEqual(['  - from: [0, 0.5]   # south-west corner', '    to: [10, 0.5]', '  - [6, 0.5, 6, 5]   # short form']);
    expect(d.get(['floors', 0, 'walls', 0, 'openings'])).toEqual([{ type: 'window', offset: 1, width: 1.2 }]);
  });

  test('set: change, add keys and make missing maps; flow stays flow', () => {
    const d = HouseDocument.parse(TEXT);
    d.set(['floors', 0, 'walls', 0, 'openings', 0, 'width'], 1.5);
    d.set(['floors', 0, 'walls', 0, 'finish'], { n: '#ffffff', s: 'wall_tiles' });
    d.set(['defaults', 'wall'], 0.1);
    d.set(['site', 'ground'], false);
    d.set(['floors', 0, 'lamps'], [{ entity: 'light.hall', at: [1, 2] }]);
    d.set(['format'], 1);
    const r = d.raw();
    expect(r.floors[0].walls[0].openings[0]).toEqual({ type: 'window', offset: 1, width: 1.5 });
    expect(r.floors[0].walls[0].finish).toEqual({ n: '#ffffff', s: 'wall_tiles' });
    expect(r.defaults).toEqual({ wall: 0.1 });
    expect(r.site.ground).toBe(false);
    expect(r.floors[0].lamps).toEqual([{ entity: 'light.hall', at: [1, 2] }]);
    const out = d.toString();
    expect(out).toContain('    - {type: window, offset: 1, width: 1.5}\n');
    expect(out).toContain('    finish: {n: "#ffffff", s: wall_tiles}\n');
    for (const c of TEXT.match(/#.*$/gm)!) expect(out).toContain(c);
  });

  test('set on a block map changes it entry by entry (comments inside stay)', () => {
    const d = HouseDocument.parse(TEXT);
    const wall = d.get(['floors', 0, 'walls', 0]) as any;
    d.set(['floors', 0, 'walls', 0], { ...wall, outer: false, thickness: 0.25 });
    const out = d.toString();
    expect(out).toContain('  - from: [0, 0]   # south-west corner\n');
    expect(out).toContain('    outer: false\n');
    expect(d.get(['floors', 0, 'walls', 0, 'thickness'])).toBe(0.25);
  });

  test('insert and remove in block and flow lists', () => {
    const d = HouseDocument.parse(TEXT);
    d.insert(['floors', 0, 'furniture'], 1, { type: 'table', at: [1, 1] });
    d.insert(['floors', 0, 'walls', 0, 'openings'], 99, { type: 'door', offset: 5 });
    d.insert(['site', 'plot'], 4, 1);
    d.insert(['floors', 0, 'walls'], 2, { from: [0, 0], to: [0, 8], openings: [{ type: 'door', offset: 1, door: { name: 'Front', opens: 'e' } }] });
    d.insert(['site', 'outdoor'], 0, { type: 'bush', at: [1, 1] });
    let r = d.raw();
    expect(r.floors[0].furniture.map((f: any) => f.type)).toEqual(['sofa', 'table', 'paving']);
    expect(r.floors[0].walls[0].openings.length).toBe(2);
    expect(r.site.plot).toEqual([-10, -10, 20, 20, 1]);
    expect(r.floors[0].walls[2].openings[0].door.name).toBe('Front');
    expect(r.site.outdoor.map((f: any) => f.type)).toEqual(['bush', 'tree']);
    const out = d.toString();
    expect(out).toContain('  - {type: table, at: [1, 1]}\n');
    expect(out).toContain('    - {type: bush, at: [1, 1]}\n    - {type: tree');      // indented like its siblings
    expect(out).toContain('  - from: [0, 0]\n    to: [0, 8]\n');                       // a block map like the other wall maps
    d.remove(['site', 'plot', 4]);
    d.remove(['floors', 0, 'furniture', 1]);
    d.remove(['floors', 0, 'walls', 2]);
    d.remove(['site', 'outdoor', 0]);
    d.remove(['floors', 0, 'walls', 0, 'openings', 1]);
    expect(d.toString()).toBe(TEXT);
  });

  test('remove a key: on its own line, the first key of a list entry, the last entry', () => {
    const d = HouseDocument.parse(TEXT);
    d.remove(['floors', 0, 'walls', 0, 'outer']);
    expect(d.get(['floors', 0, 'walls', 0])).toEqual({ from: [0, 0], to: [10, 0], openings: [{ type: 'window', offset: 1, width: 1.2 }] });
    d.remove(['floors', 0, 'id']);
    expect(Object.keys(d.raw().floors[0])).toEqual(['walls', 'furniture', 'lamps']);
    d.remove(['floors', 0, 'walls', 0, 'openings', 0]);
    expect(d.get(['floors', 0, 'walls', 0, 'openings'])).toEqual([]);
    d.remove(['floors', 0, 'furniture', 0, 'rot']);
    expect(d.get(['floors', 0, 'furniture', 0])).toEqual({ type: 'sofa', at: [3, 1] });
    d.remove(['nothing']);
    expect(d.toString()).toContain('# the south wall');
  });

  test('a failed edit leaves the document as it was', () => {
    const d = HouseDocument.parse(TEXT);
    expect(() => d.set(['house', 'x'], 1)).toThrow(HouseError);
    expect(() => d.insert(['house'], 0, 1)).toThrow(HouseError);
    expect(d.toString()).toBe(TEXT);
  });

  test('words YAML 1.1 reads as booleans are quoted', () => {
    const d = HouseDocument.parse(TEXT);
    d.set(['floors', 0, 'furniture', 0, 'name'], 'yes');
    d.set(['floors', 0, 'furniture', 0, 'facing'], 'n');
    expect(d.toString()).toContain('name: "yes"');
    expect(d.toString()).toContain('facing: n');
  });
});

const REAL = [
  join(homedir(), 'Projects/ha-house3d/examples/small-villa/house.yaml'),
  join(homedir(), 'Projects/ha-house3d/examples/bungalow/house.yaml'),
  join(homedir(), 'Projects/home/tools/floorplan/house/house.yaml'),
].filter((p) => existsSync(p));

describe.skipIf(!REAL.length)('HouseDocument on real house files', () => {
  for (const path of REAL) {
    test(path.replace(homedir(), '~'), () => {
      const text = readFileSync(path, 'utf8');
      const d = HouseDocument.parse(text);
      expect(d.toString()).toBe(text);
      expect(d.raw()).toEqual(parse(text));
      const h = d.house();
      // move every movable thing on the first floor and every wall's line; only those lines change
      const before = d.toString();
      let moved = 0;
      for (const f of h.floors) {
        for (const it of [...f.furniture, ...f.devices].slice(0, 5)) {
          if (!Array.isArray(it.at)) continue;
          d.moveItem(it.uid, [it.at[0] + 0.5, it.at[1]], 45);
          moved++;
        }
        for (const w of f.walls.slice(0, 3)) {
          if (!w.line) continue;
          const [[x0, y0], [x1, y1]] = w.line;
          d.setWallLine(w.src, [x0 + 0.1, y0], [x1 + 0.1, y1]);
        }
      }
      const after = d.toString();
      for (const c of before.match(/(^|\s)# .*$/gm) ?? []) expect(after).toContain(c.trim());
      expect(after.split('\n').length).toBe(before.split('\n').length);
      const h2 = d.house();
      h2.floors.forEach((f, k) => {
        f.walls.slice(0, 3).forEach((w, i) => {
          const w0 = h.floors[k].walls[i];
          if (w0.line) expect(w.line![0][0]).toBeCloseTo(w0.line[0][0] + 0.1, 2);
          expect(w.ops).toEqual(w0.ops.map((o) => ({ ...o, a: expect.any(Number), b: expect.any(Number) })));
        });
      });
      expect(moved).toBeGreaterThanOrEqual(0);
      expect(HouseDocument.parse(after).toString()).toBe(after);
    });
  }
});
