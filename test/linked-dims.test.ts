// Associative dimensions (#227): saved dimensions on durable ids re-measure when geometry moves, are flagged
// broken (kept, listed, drawn dashed with "?") when a reference goes, and come back with undo.
import { expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { stageWithConstraints } from '../src/core/constraints-stage.ts';
import { History } from '../src/app/history.ts';
import { drawingSvg } from '../src/export/drawing.ts';
import { planDimensions } from '../src/core/auto-dims.ts';

const YAML = `house: Box
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, openings: [{type: window, offset: 2, width: 1.2}]}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
    rooms:
      - {key: hall, name: Hall, rects: [[0, 0, 8, 6]]}
`;
const edit = (text: string, ops: any[]) => stageWithConstraints(text, ops).document.toString();
const linked = (text: string) => loadHouse(text).house.floors[0].dimensions?.linked ?? [];

test('a saved dimension re-measures when its opening moves, is flagged broken when it goes, and undo restores it', () => {
  const t1 = edit(YAML, [{ op: 'dimension.add', a: { wall: 'main.walls[0]', end: 'start' }, b: { opening: 'main.walls[0].openings[0]', edge: 'start' }, offset: -0.6 }]);
  // the references are saved by durable id
  const raw = loadHouse(t1).document.raw();
  const d = raw.floors[0].dimensions.linked[0];
  expect(d.id).toBe('d1');
  expect(d.a.wall).toBe(raw.floors[0].walls[0].id);
  expect(d.b.opening).toBe(raw.floors[0].walls[0].openings[0].id);
  // the wall's start runs on by half its thickness: 2 m to the opening plus that
  const t0 = loadHouse(t1).house.floors[0].walls[0].line![2];
  expect(linked(t1)[0].value).toBeCloseTo(2 + t0 / 2, 6);

  const t2 = edit(t1, [{ op: 'opening.move', opening: d.b.opening, from_start: 3 }]);
  expect(linked(t2)[0].value).toBeCloseTo(3 + t0 / 2, 6);

  const svg = drawingSvg(loadHouse(t2).house).svg;
  expect(svg).toContain('data-dim="linked" data-key="d1"');
  expect(svg).toContain(`data-len="${Math.round((3 + t0 / 2) * 1000)}"`);

  const h = new History();
  h.push(t2);
  const t3 = edit(t2, [{ op: 'opening.delete', opening: d.b.opening }]);
  const broken = linked(t3)[0];
  expect(broken.value).toBeNull();
  expect(broken.broken).toContain('gone');
  expect(loadHouse(t3).document.raw().floors[0].dimensions.linked).toHaveLength(1);   // kept in the file
  const svg3 = drawingSvg(loadHouse(t3).house).svg;
  expect(svg3).toMatch(/data-dim="linked" data-key="d1"[^>]* data-broken="[^"]+"/);
  expect(svg3).toContain('stroke-dasharray');
  expect(svg3).toContain('>?</text>');

  expect(h.undo(t3)).toBe(t2);
  expect(linked(t2)[0].value).toBeCloseTo(3 + t0 / 2, 6);
});

test('room sides and wall faces; set, remove, and the automatic chain it repeats is dropped', () => {
  const t1 = edit(YAML, [
    { op: 'dimension.add', id: 'w1', a: { room: 'hall', side: 'w' }, b: { room: 'hall', side: 'e' }, offset: 0.4, text: 'clear' },
    { op: 'dimension.add', a: { wall: 'main.walls[0]', end: 'start', face: 'outer' }, b: { opening: 'main.walls[0].openings[0]', edge: 'start' } },
    { op: 'dimension.add', a: { opening: 'main.walls[0].openings[0]', edge: 'end' }, b: { wall: 'main.walls[0]', end: 'end' } },
  ]);
  const [w1] = linked(t1);
  expect(w1.value).toBeCloseTo(8, 6);
  const f = loadHouse(t1).house.floors[0];
  const pd = planDimensions(f);
  // saved ones measure the south wall's openings: its generated chain goes
  expect(pd.dropped['open:walls.0']).toMatch(/^linked:/);
  expect(drawingSvg(loadHouse(t1).house).svg).toContain('>clear</text>');

  const t2 = edit(t1, [{ op: 'dimension.set', id: 'w1', b: { room: 'hall', side: 'n' }, text: null }]);
  expect(() => edit(t1, [{ op: 'dimension.add', a: { wall: 'main.walls[0]', face: 'e' }, b: { room: 'hall', side: 'n' } }])).toThrow(/no e face/);
  // w to n: the w side's normal is the direction, so the distance from the west side to the north side's middle
  expect(linked(t2)[0].value).toBeCloseTo(4, 6);
  expect(linked(t2)[0].text).toBeUndefined();
  const t3 = edit(t2, [{ op: 'dimension.remove', id: 'w1' }, { op: 'dimension.remove', id: 'd1' }, { op: 'dimension.remove', id: 'd2' }]);
  expect(loadHouse(t3).document.raw().floors[0].dimensions).toBeUndefined();
});

test('a saved dimension is never drawn among the automatic chains on its side; its stored offset stays', () => {
  // offsets that would land on the south and north chains' tiers, and a broken one among them too
  const t1 = edit(YAML.replace('    rooms:', `      - {from: [4, 0], to: [4, 6]}\n    rooms:`), [
    { op: 'dimension.add', a: { wall: 'main.walls[0]', end: 'start' }, b: { opening: 'main.walls[0].openings[0]', edge: 'start' }, offset: -0.5 },
    { op: 'dimension.add', a: { wall: 'main.walls[2]', end: 'start' }, b: { wall: 'main.walls[4]', face: 'e' }, offset: -0.4 },
    { op: 'dimension.add', a: { wall: 'main.walls[0]', end: 'end' }, b: { opening: 'main.walls[0].openings[0]', edge: 'end' }, offset: 0.3 },
  ]);
  const t2 = edit(t1, [{ op: 'dimension.add', id: 'gone', a: { wall: 'main.walls[1]', end: 'start' }, b: { opening: 'main.walls[0].openings[0]', edge: 'centre' }, offset: -0.2 }]);
  const t3 = edit(t2, [{ op: 'opening.delete', opening: loadHouse(t2).document.raw().floors[0].walls[0].openings[0].id }]);
  for (const text of [t2, t3]) {
    const svg = drawingSvg(loadHouse(text).house, { scale: 50 }).svg;
    const groups = [...svg.matchAll(/<g ([^>]*data-side="([nsew])"[^>]*)>([\s\S]*?)<\/g>/g)];
    const across = (body: string, side: string) => {
      const m = /<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)"[^>]*?(data-line="")?\/>/.exec(body.includes('data-line') ? body.slice(body.lastIndexOf('<line', body.indexOf('data-line'))) : body)!;
      return side === 's' || side === 'n' ? +m[2] : +m[1];
    };
    let checked = 0;
    for (const sd of ['s', 'n']) {
      const auto = groups.filter((g) => g[2] === sd && !g[1].includes('data-dim="linked"')).map((g) => across(g[3], sd));
      const mine = groups.filter((g) => g[2] === sd && g[1].includes('data-dim="linked"')).map((g) => across(g[3], sd));
      if (!auto.length) continue;
      const out = sd === 's' ? Math.max(...auto) : Math.min(...auto);
      for (const y of mine) { expect(sd === 's' ? y > out + 2 : y < out - 2).toBe(true); checked++; }
    }
    expect(checked).toBeGreaterThanOrEqual(2);
  }
  expect(loadHouse(t2).document.raw().floors[0].dimensions.linked[0].offset).toBe(-0.5);   // only the drawn place moved
});
