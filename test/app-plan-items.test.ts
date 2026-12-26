import { expect, test } from 'bun:test';
import { itemSvg, planItemSymbol } from '../src/app/plan-items.ts';
import type { Floor, Item } from '../src/core/spec.ts';

function render(furniture: Partial<Item>[], extra: Partial<Floor> = {}) {
  return itemSvg({ furniture, devices: [], stairs: [], height: 2.5, ...extra } as Floor);
}

test('rotated and rectangular furniture use centred metric symbols, rugs under chairs', () => {
  const svg = render([
    { type: 'chair', uid:'seat', at:[2,3], rot:90 },
    { type: 'rug', uid:'rug', rect:[1,1,3,5] },
  ]);
  expect(svg.indexOf('data-uid="rug"')).toBeLessThan(svg.indexOf('data-uid="seat"'));
  expect(svg).toContain('translate(2 3) rotate(90)');
  expect(svg).toContain('translate(-1 -2)');
  expect(svg).toContain('width="0.44" height="0.46"');
});

test('symbols match catalogue envelopes and contain detail', () => {
  const sofa = render([{ type: 'sofa', uid: 'couch', at:[0,0] }]);
  expect(sofa).toContain('width="2.2" height="0.9"');
  expect(sofa.match(/<rect /g)?.length).toBe(5);
  expect(render([{ type:'bed', at:[0,0] }]).match(/<rect /g)?.length).toBe(5);
  expect(render([{ type:'toilet', at:[0,0] }])).toContain('<ellipse');
  expect(render([{ type:'round_table', at:[0,0], size:[2] }])).toContain('rx="1" ry="1"');
});

test('unsafe strings are escaped, unknown bounds skipped and known custom envelopes marked', () => {
  const svg = render([
    { uid:'a"><script>&', type:'box', model:'custom.glb', size:[2,3], at:[1,2] },
    { uid:'undimensioned', type:'import', at:[1,2] },
  ]);
  expect(svg).toContain('a&quot;&gt;&lt;script&gt;&amp;');
  expect(svg).toContain('data-proxy="true"');
  expect(svg).not.toContain('undimensioned');
});

test('treads and direction stay in house coordinates', () => {
  for (const up of ['n','e','s','w'] as const) {
    const svg = render([], { stairs:[{rect:[1,2,4,3],steps:5,up,src:'s"'}] });
    expect(svg).toContain('data-src="s&quot;"');
    expect(svg).toContain('rotate(' + {n:0,e:-90,s:180,w:90}[up] + ')');
    expect(svg.match(/h[13]/g)?.length).toBe(4);
  }
});

test('kitchen, island, fridge, washer, dryer, tv and radiator have their own symbols, not a plain box', () => {
  for (const type of ['kitchen','island','fridge','washer','dryer','tv','radiator']) {
    expect(planItemSymbol(type, 1.2, .6)).toBeDefined();
  }
  const run = planItemSymbol('kitchen', 2.4, .62, { sink: true, hob: true, units: 4 } as Partial<Item>)!;
  expect(run).toContain('<circle');
  expect(run.match(/<circle/g)!.length).toBe(1 + 4);
  expect(planItemSymbol('kitchen', 2.4, .62, { sink: false, hob: false } as Partial<Item>)!).not.toContain('<circle');
  const svg = render([{ type: 'island', uid: 'isl', at: [1,1], rot: 90, size: [1.8,.9] }]);
  expect(svg).toContain('rotate(90)');
  expect(svg).not.toContain('<rect x="0" y="0" width="1.8" height="0.9" rx=".025"');
  expect(planItemSymbol('radiator', 1, .1)).toContain('<path');
});

test('a tint colours the filled parts of furniture only, and only when asked for (#723)', () => {
  const floor = { furniture: [{ type: 'sofa', uid: 'a', at: [0, 0], material: 'red' }, { type: 'chair', uid: 'b', at: [3, 0] }], devices: [{ type: 'box', uid: 'c', at: [5, 0], size: [1, 1, 1], material: 'red' }], stairs: [], height: 2.5 } as unknown as Floor;
  const plain = itemSvg(floor), svg = itemSvg(floor, undefined, (it) => (it.material ? '#b5533c' : undefined));
  expect(plain).not.toContain('data-tint');                                 // what prints and exports draw
  expect(svg.match(/data-tint/g)?.length).toBe(5);                          // the sofa's five parts, nothing of the chair or the device
  expect(svg).toContain('fill="rgb(181,83,60)" fill-opacity=".5"');
  expect(itemSvg(floor, undefined, () => 'nonsense')).toBe(plain);
});
