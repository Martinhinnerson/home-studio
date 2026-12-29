// An opening's own glass (#916): the style key `glass` (a material id or "#rrggbb") gives a door's or window's panes
// their own material; frosted_glass is built in; openings without the key build as before. Made-up one-room house.
import { describe, expect, test } from 'bun:test';
import { HouseDocument, normalize } from '../src/core/index.ts';
import { build } from '../src/build.ts';
import { stageCommands } from '../src/app/commands.ts';
import { resolveStyles, styleProblem } from '../src/geom/opening-styles.ts';
import { LIBRARY } from '../src/geom/materials.ts';
import type { SceneNode } from '../src/geom/scene.ts';

const yaml = (door: string, win: string) => `house: Glass
opening_styles:
  frosted_door: {like: full-glass, glass: frosted_glass}
floors:
  - id: ground
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0], thickness: 0.12, openings: [{type: door, offset: 1, width: 0.9, style: ${door}, door: {name: D, opens: n}}, {type: window, offset: 3, width: 1.2, style: ${win}}]}
      - {from: [6, 0], to: [6, 4]}
      - {from: [6, 4], to: [0, 4]}
      - {from: [0, 4], to: [0, 0]}
    rooms: [{key: room, name: Room, rects: [[0.15, 0.15, 5.85, 3.85]]}]
`;
/** the materials of every group in the scene, by node name */
async function materials(text: string) {
  const r = await build(normalize(HouseDocument.parse(text).raw()), { readFile: async () => { throw new Error('no models'); }, now: new Date(0) });
  const out: Record<string, string[]> = {};
  const walk = (n: SceneNode) => {
    if (n.mesh) (out[n.name] ??= []).push(...[...n.mesh.groups.values()].filter((g) => g.pos.length).map((g) => g.material.key));
    for (const c of n.children ?? []) walk(c);
  };
  r.nodes.forEach(walk);
  return out;
}

describe('glass key', () => {
  test('frosted_glass is a built-in, translucent, rough material', () => {
    const [, color, rough, alpha] = LIBRARY.frosted_glass!;
    expect(color).toBe('#f4f6f7'); expect(rough).toBeGreaterThan(0.7); expect(alpha).toBeGreaterThan(0.8); expect(alpha).toBeLessThan(1);      // what is behind shows only faintly
  });

  test('a door style with glass changes the leaf\'s panes; without it the house glass stays', async () => {
    const plain = await materials(yaml('full-glass', 'fixed'));
    expect(plain["Door D"]).toContain('glass'); expect(plain["Door D"]).not.toContain('frosted_glass');
    const frosted = await materials(yaml('frosted_door', 'fixed'));
    expect(frosted["Door D"]).toContain('frosted_glass'); expect(frosted["Door D"]).not.toContain('glass');
  });

  test('a window of its own style: the panes are in that material, a colour too; the others keep the house glass', async () => {
    const m = await materials(yaml('full-glass', '{like: two-pane, glass: frosted_glass}'));
    expect(m['Window glass']).toEqual(['frosted_glass']);
    const c = await materials(yaml('full-glass', '{like: two-pane, glass: "#88aa99"}'));
    expect(c['Window glass']).toEqual(['#88aa99']);
    const none = await materials(yaml('full-glass', 'two-pane'));
    expect(none['Window glass']).toEqual(['glass']);
  });

  test('a bad value is refused with its place', () => {
    expect(resolveStyles({ s: { like: 'casement', glass: 3 } }).problems.join('\n')).toContain('opening_styles.s.glass: glass is a material id');
    expect(resolveStyles({ s: { like: 'casement', glass: '' } }).problems.join('\n')).toContain('opening_styles.s.glass');
    expect(styleProblem({ like: 'casement', glass: false }, 'window')).toContain('style.glass');
    expect(() => normalize(HouseDocument.parse(yaml('full-glass', '{like: casement, glass: [1]}')).raw())).toThrow(/style\.glass/);
  });

  test('the ops round-trip it', () => {
    const text = yaml('full-glass', 'fixed');
    const set = stageCommands(text, [{ op: 'opening.set', opening: 'ground.walls[0].openings[1]', style: { like: 'two-pane', glass: 'frosted_glass' } }] as any);
    expect((set.document.raw() as any).floors[0].walls[0].openings[1].style).toEqual({ like: 'two-pane', glass: 'frosted_glass' });
    const s = stageCommands(text, [{ op: 'opening_style.set', id: 'frosted_door', glass: '#aabbcc' }] as any);
    expect((s.document.raw() as any).opening_styles.frosted_door.glass).toBe('#aabbcc');
    const off = stageCommands(s.document.toString?.() ?? text, [{ op: 'opening_style.set', id: 'frosted_door', glass: null }] as any);
    expect((off.document.raw() as any).opening_styles.frosted_door.glass).toBeUndefined();
    expect(() => stageCommands(text, [{ op: 'opening_style.set', id: 'frosted_door', glass: 5 }] as any)).toThrow(/glass/);
  });
});
