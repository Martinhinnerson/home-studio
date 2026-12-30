// An LED strip whose parts are lights of their own (#966).
import { expect, test } from 'bun:test';
import { build } from '../src/build.ts';
import { stageCommands } from '../src/app/commands.ts';
import { SimulatedStates } from '../src/app/render-sim.ts';
import { loadHouse } from '../src/core/index.ts';
import { modelFromHouse } from '../src/core/home-graph-model.ts';
import { segmentLights, segmentsOf, segmentsProblem } from '../src/core/strip-segments.ts';
import { cutLine, stripParts } from '../src/geom/strip-parts.ts';
import { segmentReading } from '../src/viewer/lamp-light.ts';

const house = (lamp: string) => `house: Strip
site: {ground: false}
floors:
  - id: main
    z: 0
    walls: [{from: [0, 0], to: [6, 0]}, {from: [6, 0], to: [6, 4]}, {from: [6, 4], to: [0, 4]}, {from: [0, 4], to: [0, 0]}]
    rooms: [{key: a, name: A, rects: [[0, 0, 6, 4]]}]
    lamps:
      - ${lamp}
`;
const STRIP = 'kind: strip, points: [[1, 1], [4, 1]], z: 1';
const THREE = `{entity: light.strip, ${STRIP}, segments: [light.s1, light.s2, light.s3]}`;
const made = async (text: string) => {
  const b = await build(loadHouse(text).house, { readFile: () => { throw new Error('no files'); } } as any);
  const bars: Record<string, [number, number]> = {};
  const walk = (n: any) => {
    for (const [m, g] of n.mesh?.groups ?? []) if (m.name.startsWith('Glow ')) {
      const xs = (g.pos as number[]).filter((_, i) => i % 3 === 0);          // the bar's reach in x
      bars[m.name.slice(5)] = [Math.min(...xs), Math.max(...xs)].map((v) => Math.round(v * 100) / 100) as [number, number];
    }
    n.children?.forEach(walk);
  };
  b.nodes.forEach(walk);
  return { lamps: (b.twin as any).lamps as any[], bars };
};
test('three equal parts of a 3 m strip: each bar and its light points in the right third', async () => {
  const { lamps, bars } = await made(house(THREE));
  expect(bars).toEqual({ 'light.s1': [1, 2], 'light.s2': [2, 3], 'light.s3': [3, 4] });
  expect(lamps.map((l) => [l.entity, l.main])).toEqual([['light.s1', 'light.strip'], ['light.s2', 'light.strip'], ['light.s3', 'light.strip']]);
  for (const [i, l] of lamps.entries()) for (const p of l.points) { expect(p[0]).toBeGreaterThanOrEqual(1 + i); expect(p[0]).toBeLessThan(2 + i); }
  expect(lamps.reduce((n, l) => n + l.points.length, 0)).toBe(4);
});

test('a strip without segments is as before', async () => {
  const { lamps, bars } = await made(house(`{entity: light.strip, ${STRIP}}`));
  expect(lamps).toHaveLength(1);
  expect(Object.keys(lamps[0])).not.toContain('main');
  expect(lamps[0].points.map((p: number[]) => p[0])).toEqual([1.375, 2.125, 2.875, 3.625]);
  expect(bars).toEqual({ 'light.strip': [1, 4] });
});

test('shares of its own, round a corner, and the rest is the strip\'s light', async () => {
  const { lamps } = await made(house('{entity: light.strip, kind: strip, points: [[1, 1], [4, 1], [4, 2]], z: 1, segments: [{entity: light.b, from: 0.5, to: 0.75}, {entity: light.a, from: 0, to: 0.25}]}'));
  expect(lamps.map((l) => l.entity)).toEqual(['light.a', 'light.strip', 'light.b']);
  expect(lamps[1].main).toBeUndefined();
  expect(stripParts([{ entity: 'light.b', from: 0.5, to: 1 }])).toEqual([{ entity: '', from: 0, to: 0.5 }, { entity: 'light.b', from: 0.5, to: 1 }]);
  expect(cutLine([[1, 1], [4, 1], [4, 2]], 0.5, 1)).toEqual([[3, 1], [4, 1], [4, 2]]);
});

test('many parts: each glows, few light the room', async () => {
  const ids = Array.from({ length: 20 }, (_, i) => `light.p${i}`);
  const { lamps } = await made(house(`{entity: light.strip, ${STRIP}, segments: [${ids.join(', ')}]}`));
  expect(lamps).toHaveLength(20);
  expect(lamps.filter((l) => !l.glow_only)).toHaveLength(4);
});

test('the strip\'s own light off makes every part dark', () => {
  expect(segmentReading({ level: 1 }, { state: 'off' }).level).toBe(0);
  for (const main of [{ state: 'on' }, { state: 'unavailable' }, undefined]) expect(segmentReading({ level: 0.5 }, main).level).toBe(0.5);
});

test('what is refused, in the file and in a command', () => {
  for (const [bad, why] of [[[], 'list of 1'], [['switch.a'], 'light entity'], [['light.a', 'light.a'], 'twice'], [[{ entity: 'light.a', from: 0.5, to: 0.2 }], 'from before to'],
    [[{ entity: 'light.a', from: 0, to: 0.6 }, { entity: 'light.b', from: 0.5, to: 1 }], 'over each other'], [['light.a', { entity: 'light.b' }], 'all']] as const) {
    expect(segmentsProblem(bad)).toContain(why);
    expect(segmentsOf(bad)).toEqual([]);
  }
  expect(() => loadHouse(house(`{entity: light.strip, ${STRIP}, segments: [sensor.a]}`))).toThrow(/light/);
  expect(() => stageCommands(house('{entity: light.c, kind: ceiling, at: [1, 1]}'), [{ op: 'lamp.set', id: 'main:lamp:c', segments: ['light.a'] }] as any)).toThrow(/only a strip/);
});

test('lamp.add and lamp.set write them; links are not dropped unasked; a copy without links has none', () => {
  const text = house(THREE), lamp = (r: any) => r.document.raw().floors[0].lamps.at(-1);
  expect(lamp(stageCommands(text, [{ op: 'lamp.add', floor: 'main', kind: 'strip', points: [[1, 2], [3, 2]], entity: 'light.n', segments: ['light.n1', 'light.n2'] }] as any)).segments).toEqual(['light.n1', 'light.n2']);
  const set = (segments: unknown, more = {}) => stageCommands(text, [{ op: 'lamp.set', id: 'main:lamp:strip', segments, ...more }] as any);
  expect(() => set(null)).toThrow(/drop_refs/);
  expect(lamp(set(null, { drop_refs: true })).segments).toBeUndefined();
  expect(lamp(set([{ entity: 'light.s3', from: 0.5, to: 1 }, { entity: 'light.s1', from: 0, to: 0.5 }], { drop_refs: true })).segments).toEqual([{ entity: 'light.s1', from: 0, to: 0.5 }, { entity: 'light.s3', from: 0.5, to: 1 }]);
  const copy = lamp(stageCommands(house(`{entity: light.strip, ${STRIP}, segments: [{entity: light.s1, from: 0, to: 1}]}`), [{ op: 'item.copy', id: 'main:lamp:strip', by: [0, 1], drop_refs: true }] as any));
  expect(copy.segments).toBeUndefined(); expect(copy.kind).toBe('strip');
  expect(lamp(stageCommands(text, [{ op: 'ha.relink', entity: 'light.s2', to: 'light.new' }] as any)).segments).toEqual(['light.s1', 'light.new', 'light.s3']);
});

test('the home graph and the simulation know every part', async () => {
  const { house: h, document } = loadHouse(house(THREE));
  const node = modelFromHouse(h, document.raw(), 'x').nodes.find((n) => n.type === 'lamp')!;
  expect(node.entities).toEqual([{ entity: 'light.strip' }, ...['s1', 's2', 's3'].map((s) => ({ entity: `light.${s}`, role: 'segment' }))]);
  const sim = new SimulatedStates({ lamps: (await made(house(THREE))).lamps } as never, { latitude: 55, longitude: 13, timeZone: 'UTC' });
  expect(sim.entities.lamps.map((l) => l.entity)).toEqual(['light.strip', 'light.s1', 'light.s2', 'light.s3']);
});

test('a device\'s lights that are a strip and its parts', () => {
  const l = (entity_id: string, name: string) => ({ entity_id, name });
  // WLED: "Main", the first part named as the device, "Segment 1" ...
  expect(segmentLights([l('light.desk_segment_1', 'Desk Segment 1'), l('light.desk', 'Desk'), l('light.desk_main', 'Desk Main')])).toEqual({ main: 'light.desk_main', segments: ['light.desk', 'light.desk_segment_1'] });
  // Hue gradient: the light, "Segment 1" ...
  expect(segmentLights([l('light.tv', 'TV'), l('light.tv_segment_2', 'TV Segment 2'), l('light.tv_segment_1', 'TV Segment 1')])).toEqual({ main: 'light.tv', segments: ['light.tv_segment_1', 'light.tv_segment_2'] });
  expect(segmentLights([l('light.a', 'A')])).toBeNull();
  expect(segmentLights([l('light.a', 'A'), l('light.b', 'B'), l('light.a_segment_1', 'Segment 1'), l('light.a_segment_2', 'Segment 2')])).toBeNull();
});
