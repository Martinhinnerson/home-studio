// A lamp drawn as a library model shines from its shade or bulb (#947), not from the middle of its footprint. Every
// library lamp is placed as the editor places it (the model, and in it a light without a fitting of its own) and built:
// each light point must be inside or right at a part of the model that glows.
import { describe, expect, test } from 'bun:test';
import modelIndex from '../library/models/index.json';
import { build } from '../src/build.ts';
import { modelReader } from '../src/cli/model-files.ts';
import { loadHouse } from '../src/core/index.ts';
import type { V3 } from '../src/geom/mesh.ts';
import type { SceneNode } from '../src/geom/scene.ts';

const lamps = (modelIndex.models as { id: string; category: string; size: number[] }[]).filter((m) => m.category === 'Lamps' || m.id.startsWith('lamp-'));
/** How far from a glowing part a light may stand. */
const NEAR = 0.03;

interface Placed { at?: [number, number]; rot?: number; z?: number; size?: number[]; facing?: string; watts?: number }
async function placed(id: string, p: Placed = {}) {
  const { at = [2, 1.5], rot = 0, z = 0.4, size, facing, watts } = p, natural = lamps.find((m) => m.id === id)!.size;
  const extra = (rot ? `, rot: ${rot}` : '') + (size ? `, size: [${size}]` : '') + (facing ? `, facing: ${facing}` : '');
  const { house } = loadHouse(`
house: Test
floors:
  - id: ground
    z: 0.2
    height: 2.5
    walls: []
    rooms: []
    furniture:
      - { type: box, model: "lib:${id}", at: [${at}], z: ${z}${extra}, name: The lamp, lamp: light.a }
    lamps:
      - { mesh: false, points: [[${at}, ${(z + (size?.[2] ?? natural[2]!) * 0.75).toFixed(3)}]], entity: light.a, name: The lamp${watts ? `, watts: ${watts}` : ''} }
`);
  const r = await build(house, { readFile: modelReader('.') });
  const glow: V3[][] = [];                                   // the glowing triangles, in the house
  const walk = (n: SceneNode, base: V3) => {                // nodes hang under their floor's
    const c = Math.cos(((n.rot ?? 0) * Math.PI) / 180), s = Math.sin(((n.rot ?? 0) * Math.PI) / 180), [ox, oy, oz] = [0, 1, 2].map((i) => base[i]! + (n.loc?.[i] ?? 0)) as V3;
    for (const g of n.mesh?.groups.values() ?? []) if (g.material.key.startsWith('glow:')) {
      for (let i = 0; i < g.pos.length; i += 9) glow.push([0, 3, 6].map((k): V3 => { const x = g.pos[i + k]!, y = g.pos[i + k + 1]!; return [ox + x * c - y * s, oy + x * s + y * c, oz + g.pos[i + k + 2]!]; }));
    }
    for (const child of n.children ?? []) walk(child, [ox, oy, oz]);
  };
  for (const n of r.nodes) walk(n, [0, 0, 0]);
  const light = (r.twin.lamps as unknown as { entity: string; points: V3[]; watts: number }[]).find((l) => l.entity === 'light.a')!;
  return { glow, light };
}

/** The glowing parts: triangles that share a corner are one part, each given by its box. */
function parts(glow: V3[][]): { lo: V3; hi: V3 }[] {
  const key = (p: V3) => p.map((v) => v.toFixed(3)).join(), up = new Map<string, string>();
  const root = (k: string): string => { const u = up.get(k); if (u === undefined) return k; const r = root(u); up.set(k, r); return r; };
  for (const t of glow) for (const p of t.slice(1)) { const a = root(key(p)), b = root(key(t[0]!)); if (a !== b) up.set(a, b); }
  const boxes = new Map<string, { lo: V3; hi: V3 }>();
  for (const t of glow) for (const p of t) {
    const k = root(key(t[0]!)), b = boxes.get(k) ?? { lo: [...p] as V3, hi: [...p] as V3 };
    for (let i = 0; i < 3; i++) { b.lo[i] = Math.min(b.lo[i]!, p[i]!); b.hi[i] = Math.max(b.hi[i]!, p[i]!); }
    boxes.set(k, b);
  }
  return [...boxes.values()];
}
const off = (p: V3, b: { lo: V3; hi: V3 }) => Math.hypot(...[0, 1, 2].map((i) => Math.max(b.lo[i]! - p[i]!, 0, p[i]! - b.hi[i]!)));
const away = async (id: string, p?: Placed) => { const { glow, light } = await placed(id, p), boxes = parts(glow); return Math.max(...light.points.map((q) => Math.min(...boxes.map((b) => off(q, b))))); };

describe('a lamp drawn as a library model shines from its shade or bulb', () => {
  test.each(lamps.map((m) => m.id))('%s', async (id) => {
    expect(await away(id)).toBeLessThanOrEqual(NEAR);
  });

  test.each(['lamp-floor-arc', 'lamp-pendant-globes', 'lamp-desk', 'lamp-reading'])('%s: turned, resized, another way round, another height', async (id) => {
    const [w, d, h] = lamps.find((m) => m.id === id)!.size as [number, number, number];
    for (const p of [{ rot: 90 }, { rot: 217, at: [-3, 4] as [number, number] }, { size: [w * 1.3, d * 0.8, h * 1.2], rot: 45 }, { facing: 'e' }, { z: 1.1, rot: 180 }]) {
      expect(await away(id, p)).toBeLessThanOrEqual(NEAR * 1.3);
    }
  });

  test('several places share the lamp\'s watts', async () => {
    const { light } = await placed('lamp-pendant-globes', { watts: 30 });
    expect(light.points.length).toBe(3);
    expect(light.watts).toBeCloseTo(10, 5);
  });
});
