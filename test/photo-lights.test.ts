// The light in a photo's rooms (#933), without the renderer: where the lights stand, how strong they are, and that a picture
// from outside is the one it was.
import { describe, expect, test } from 'bun:test';
import { build } from '../src/build.ts';
import { modelReader } from '../src/cli/model-files.ts';
import { runPhoto } from '../src/cli/photo.ts';
import { loadHouse } from '../src/core/index.ts';
import type { House } from '../src/core/spec.ts';
import { bodiesAt, indoors } from '../src/geom/camera-place.ts';
import type { V3 } from '../src/geom/mesh.ts';
import { litScene, NUMBERS, plainCeiling, type Light } from '../src/photo/lights.ts';
import { gather, writeScene } from '../src/photo/scene.ts';
import { asShown } from '../src/photo/shown.ts';

const scene = async (name: string, without = false) => {
  const dir = `examples/${name}`, { house: whole } = loadHouse(await Bun.file(`${dir}/house.yaml`).text(), { dir, lenient: true }), house = without ? { ...whole, floors: whole.floors.map((f) => ({ ...f, lamps: [] })) } as House : whole;
  const { nodes } = await build(house, { readFile: modelReader(dir), lenient: true, modelOnly: true }); return { house, nodes, g: gather(nodes) };
};
const villa = await scene('small-villa'), bath: V3 = [9.6, 7.6, 1.5], living: V3 = [0.4, 3.6, 1.5], garden: V3 = [-7, -9, 1.6];
const lit = (s: typeof villa, eye: V3, o = {}) => litScene(s.house, s.nodes, s.g, eye, o), power = (l: Light[]) => l.reduce((n, x) => n + x.power[1], 0);

test('from outside, and when daylight alone is asked for, the scene is the very one it was', () => {
  for (const r of [lit(villa, garden), lit(villa, living, { want: 'off' })]) { expect(r.g).toBe(villa.g); expect(r.lights).toEqual([]); }
});
describe('in a room', () => {
  test('its own lamp shines in the room, and the rooms behind shut doors cost nothing', () => {
    const { lights } = lit(villa, bath), lamp = lights.filter((l) => l.shine === 1);
    expect(lamp.length).toBe(1); expect(lamp[0]!.at[0]).toBeCloseTo(8, 1); expect(lamp[0]!.at[1]).toBeCloseTo(6.3, 1);
    expect(lights.length).toBeLessThan(5); expect(lights.every((l) => indoors(villa.house, l.at)?.room?.key === 'bathroom')).toBe(true);
  });
  test('an open plan is lit all through, also the gallery over it', () => {
    const rooms = new Set(lit(villa, living).lights.map((l) => indoors(villa.house, l.at)?.room?.key));
    for (const k of ['living', 'kitchen', 'landing']) expect(rooms.has(k)).toBe(true);
  });
  test('without lamps a plain light gives as much, from places that are free, and leaves no highlights', async () => {
    const bare = await scene('small-villa', true), { lights } = lit(bare, bath), with1 = lit(villa, bath).lights;
    expect(lights.length).toBeGreaterThan(0); expect(lights.every((l) => l.shine === 0 && !bodiesAt(bare.nodes, l.at).length)).toBe(true);
    expect(power(lights) / power(with1)).toBeGreaterThan(0.8); expect(power(lights) / power(with1)).toBeLessThan(1.25);
  });
  test('the lamps glow and have a white ceiling over them, open where the room is open', () => {
    const { g } = lit(villa, living); expect(g.pieces.some((p) => p.lamp)).toBe(true); expect(villa.g.pieces.some((p) => p.lamp)).toBe(false);
    const ground = villa.house.floors.find((f) => f.id === 'ground')!, [lid] = plainCeiling(villa.house, ground), over = (x: number, y: number) => { for (let i = 0; i < lid!.pos.length; i += 18) { const xs = [0, 3, 6].map((k) => lid!.pos[i + k]!), ys = [1, 4, 7].map((k) => lid!.pos[i + k]!); if (x > Math.min(...xs) && x < Math.max(...xs) && y > Math.min(...ys) && y < Math.max(...ys)) return true; } return false; };
    expect(over(8, 2)).toBe(true); expect(over(2, 2)).toBe(false);
    for (let i = 2; i < lid!.nrm.length; i += 3) expect(lid!.nrm[i]).toBe(-1);
  });
  test('the lamps’ glass is what the renderer reads as a light', () => {
    const png = Uint8Array.of(0), ground = { color: png, normal: png, mean: [0.2, 0.2, 0.1] }, glb = writeScene(lit(villa, bath).g, { trees: {}, grounds: { grass: ground, earth: ground, rock: ground, gravel: ground, wild: ground, bedrock: ground } }).glb;
    const j = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + new DataView(glb.buffer, glb.byteOffset).getUint32(12, true)))), glow = j.materials.filter((m: any) => m.emissiveFactor);
    expect(glow.length).toBeGreaterThan(0); for (const m of glow) { expect(Math.max(...m.emissiveFactor)).toBeLessThanOrEqual(1); expect(m.extensions.KHR_materials_emissive_strength.emissiveStrength).toBeGreaterThan(1); }
    expect(j.nodes.some((n: any) => n.name === 'lamp')).toBe(true);
  });
});
test('a flat with nothing built over it gets its ceiling and lights too', async () => {
  const flat = await scene('city-apartment'), r = lit(flat, [0.6, 4.3, 1.5]); expect(r.lights.length).toBeGreaterThan(5); expect(r.g.pieces.length).toBeGreaterThan(flat.g.pieces.length);
});
test('a view with the roof off is lit by the sky, as it was', () => {
  const s = asShown(villa.house, { floor: 'upper', outside: false, alone: false, whole: true, hiddenBuildings: [], hidden: [], lowered: [], doors: [] }), nodes = s.view(villa.nodes), g = gather(nodes);
  expect(litScene(s.house, nodes, g, [4.2, 4.2, 4.3], { whole: false }).g).toBe(g);
});
test('asked for from outside: every room and the garden’s lamps, never more than 48', () => {
  const { lights } = lit(villa, garden, { want: 'on' }); expect(lights.length).toBeGreaterThan(30); expect(lights.length).toBeLessThanOrEqual(48); expect(lights.some((l) => !indoors(villa.house, l.at))).toBe(true);
  expect(lights.every((l) => [...l.at, ...l.power, ...l.aim, l.inner, l.outer, l.soft, l.shine].every(Number.isFinite))).toBe(true);
});
test('the film reads as many numbers for a light as are written', async () => {
  expect(await Bun.file('src/photo/photo.blood').text()).toContain(`15 + ${NUMBERS}*i`);
});
test('a word it does not know is refused', async () => { const e = console.error; console.error = () => {}; try { expect(await runPhoto(['examples/small-villa/house.yaml', '--out', 'never.png', '--lights', 'bright'])).toBe(2); } finally { console.error = e; } });
