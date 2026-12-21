import { test, expect } from 'bun:test';
import { normalize } from '../src/core/index.ts';
import { wallSvg } from '../src/app/plan-walls.ts';

function render(...walls: unknown[]) {
  const f = normalize({floors:[{id:'floor', z:0, walls, rooms:[]}]}).floors[0];
  const before = JSON.stringify(f);
  const svg = wallSvg(f);
  expect(JSON.stringify(f)).toBe(before);
  expect(svg).not.toMatch(/NaN|undefined/);
  return svg;
}

test('reversed wall keeps gap and window pane at correct offset', () => {
  const svg = render({from:[5,1],to:[0,1], thickness:.2, openings:[
    {type:'window',offset:1,width:1.5}, {type:'open',offset:3,width:1},
  ]});
  // the gap is paper with jambs at both ends and two thin lines for the glass (the card's window)
  expect(svg).toContain('<rect x="2.5" y="-0.1" width="1.5" height="0.2" fill="#f1efe9"/>');
  expect(svg).toContain('d="M2.5 -0.1 V0.1 M4 -0.1 V0.1"');
  expect(svg).toContain('d="M2.5 -0.04 H4 M2.5 0.04 H4"');
  expect(svg).toContain('x="2" y="-0.1" width="0.5"');
  expect(svg).not.toContain('plan-door');
});

test('both hinges and swing directions are resolved in house coordinates', () => {
  for (const hinge of ['start','end']) for (const opens of ['n','s']) {
    const svg = render({from:[0,0],to:[4,0],openings:[
      {type:'door',offset:1,width:1,door:{hinge,opens,swing:90}},
    ]});
    const x = hinge === 'start' ? 1 : 2;
    const y = opens === 'n' ? 1 : -1;
    expect(svg).toContain(`M${x} 0 L${x} ${y}`);
    expect(svg).toContain(`A1 1 0 0 ${(x===1)===(y===1)?1:0}`);
    // the card's swing: 14 segments, every other one drawn
    expect(svg).toContain('pathLength="14" stroke-dasharray="1"');
  }
});

test('angled wall uses a local gap and mitres to adjoining wall', () => {
  const svg = render([0,0,2,0],{from:[2,0],to:[5,3],openings:[{type:'door',offset:1,width:1,door:{opens:'right',swing:90}}]});
  expect(svg).toContain('width="2.08485"');
  expect(svg).toContain('translate(2 0) rotate(45)');
  expect(svg).toContain('x="2" y="-0.06"');
  expect(svg).toContain('M2.7071 0.7071 L3.4142 0');
});

test('vertical T junction and leafless passage retain wall thickness', () => {
  const svg = render([0,0,4,0],{from:[2,0],to:[2,3],thickness:.2, openings:[{type:'door',offset:1,width:1,leaf:false}]});
  expect(svg).toContain('translate(2 0) rotate(90)');
  expect(svg).toContain('x="-0.1" y="-0.1" width="1.1" height="0.2"');
  expect(svg).not.toContain('plan-door');
});
