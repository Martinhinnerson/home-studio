// #453: a length typed on the plan: what each figure changes, the trial, the words, and sums in length fields.
import { describe, expect, test } from 'bun:test';
import { HouseDocument } from '../src/core/document.ts';
import { planDimensions } from '../src/core/auto-dims.ts';
import { normalize } from '../src/core/normalize.ts';
import { applyCommands } from '../src/app/commands.ts';
import { runConstraintOp } from '../src/core/constraints.ts';
import { floorWalls } from '../src/app/edits.ts';
import { planScene } from '../src/app/plan-pick.ts';
import { lengthInput } from '../src/app/length-input.ts';
import { chainSpan, errorPlace, followLine, trialLength, typedLength, wallLengthSpan, wallPieceSpan, type LengthSpan, type SpanOr } from '../src/app/type-length-logic.ts';

const house = (extra = '') => HouseDocument.parse(`house: Typing   # keep me
site: {ground: false}
floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
      - {id: south, from: [0, 0], to: [8, 0], outer: true, openings: [{type: window, offset: 1, width: 1.2}, {type: window, offset: 3, width: 1}]}
      - {id: east, from: [8, 0], to: [8, 6], outer: true}
      - {id: north, from: [8, 6], to: [0, 6], outer: true}
      - {id: west, from: [0, 6], to: [0, 0], outer: true}
      - {id: middle, from: [5, 0], to: [5, 6]}
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0, 0, 5, 6]]}
      - {key: hall, name: Hall, rects: [[5, 0, 8, 6]]}
${extra}`);

const scene = (doc: HouseDocument) => ({ walls: floorWalls(doc.raw(), 0), openings: planScene(doc.raw(), null, 0).openings });
const ok = (s: SpanOr): LengthSpan => { if ('refused' in s) throw new Error(s.refused); return s; };
const apply = (doc: HouseDocument, span: LengthSpan, keep: string, metres: number) => {
  const r = trialLength(doc, span, span.choices.find((c) => c.id === keep)!, metres);
  if (!r.ok) throw new Error(r.message);
  applyCommands(doc, [r.cmd]);
  return r;
};
const wall = (doc: HouseDocument, id: string) => doc.raw().floors[0].walls.find((w: any) => w.id === id);
const chain = (doc: HouseDocument, key: string, seg: number) => {
  const c = planDimensions(normalize(doc.raw()).floors[0]!).chains.find((x) => x.key === key)!;
  const { walls, openings } = scene(doc);
  return chainSpan(c, seg, c.at ?? 0, 'ground', walls, openings);
};

describe('which figure changes what', () => {
  test('a wall length keeps the chosen end', () => {
    for (const [keep, from, to] of [['start', [0, 0], [9, 0]], ['end', [-1, 0], [8, 0]], ['centre', [-0.5, 0], [8.5, 0]]] as const) {
      const doc = house(), { walls } = scene(doc), south = walls[0]!;
      apply(doc, wallLengthSpan(south, walls, false), keep, 9);
      expect(wall(doc, 'south').from).toEqual(from);
      expect(wall(doc, 'south').to).toEqual(to);
    }
  });
  test('the clear length moves the wall length by the same amount', () => {
    const doc = house(), { walls } = scene(doc), span = wallLengthSpan(walls[0]!, walls, true);
    expect(span.shown).toBeLessThan(8);
    apply(doc, span, 'start', span.shown + 0.5);
    expect(wall(doc, 'south').to[0]).toBeCloseTo(8.5, 6);
    expect(doc.toString()).toContain('# keep me');
  });
  test('a window width, and the piece between two windows moves one of them', () => {
    const doc = house(), { walls, openings } = scene(doc), south = walls[0]!;
    const width = ok(wallPieceSpan(south, openings, 1, 2.2));
    expect(width.prefer).toBe('centre');
    apply(doc, width, 'start', 1.5);
    expect(wall(doc, 'south').openings[0]).toMatchObject({ offset: 1, width: 1.5 });
    const gap = (d: HouseDocument) => ok(wallPieceSpan(scene(d).walls[0]!, scene(d).openings, 2.2, 3));
    apply(doc, gap(doc), 'start', 1);
    expect(wall(doc, 'south').openings[1].offset).toBeCloseTo(3.2, 6);
    const other = house();
    apply(other, ok(wallPieceSpan(south, openings, 2.2, 3)), 'end', 1);
    expect(wall(other, 'south').openings[0].offset).toBeCloseTo(0.8, 6);
  });
  test('the piece from the wall end only moves the opening', () => {
    const doc = house(), { walls, openings } = scene(doc), span = ok(wallPieceSpan(walls[0]!, openings, 0.1, 1));
    expect(span.choices.map((c) => c.id)).toEqual(['start']);
    apply(doc, span, 'start', 1.4);
    expect(wall(doc, 'south').openings[0].offset).toBeCloseTo(1.5, 6);
  });
  test('a room width moves that room side; the other room is listed', () => {
    const doc = house(), span = ok(chain(doc, 'room:kitchen:w', 0));
    expect(span.shown).toBeCloseTo(4.79, 6);       // inside the walls (#712): 5 m less half of 0.3 and of 0.12
    const r = apply(doc, span, 'start', 5.5);
    expect(wall(doc, 'middle').from[0]).toBeCloseTo(5.71, 6);
    expect(followLine(r.preview, (k) => k.toUpperCase())).toContain('HALL −4.0 m²');
  });
  test('the overall length changes the wall that runs along it, and the far side follows', () => {
    const doc = house(), span = ok(chain(doc, 'overall:s', 0));
    apply(doc, span, 'start', span.shown + 1);
    expect(wall(doc, 'east').from[0]).toBeCloseTo(9, 6);
    // the north wall runs the other way: keeping left is still keeping left
    const d2 = house(), north = ok(chain(d2, 'overall:n', 0));
    apply(d2, north, 'start', north.shown + 1);
    expect(wall(d2, 'west').from[0]).toBeCloseTo(0, 6);
    expect(wall(d2, 'east').from[0]).toBeCloseTo(9, 6);
  });
});

describe('refusals', () => {
  test('a confirmed length stays, in plain words, and nothing is written', () => {
    const doc = house();
    doc.set(['floors', 0, 'walls', 0, 'confirmed'], ['length']);
    const before = doc.toString(), { walls } = scene(doc), span = wallLengthSpan(walls[0]!, walls, false);
    const r = trialLength(doc, span, span.choices[0]!, 9);
    expect(r).toEqual({ ok: false, message: 'This would change a measurement marked confirmed (✓). It stays locked.' });
    expect(doc.toString()).toBe(before);
  });
  test('a centring rule is not overruled', () => {
    const doc = house();
    runConstraintOp(doc, { op: 'constraint.add', kind: 'centre', opening: 'ground.walls[0].openings[1]', on: 'wall' });
    const { walls, openings } = scene(doc), o = openings[0]!;
    const span = ok(wallPieceSpan(walls[0]!, openings, o.b, openings[1]!.a));
    const r = trialLength(doc, span, span.choices.find((c) => c.id === 'start')!, span.shown + 0.3);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain('rule');
  });
  test('too short, and a window that no longer fits', () => {
    const doc = house(), { walls } = scene(doc), span = wallLengthSpan(walls[0]!, walls, false);
    for (const m of [0.01, 2]) {
      const r = trialLength(doc, span, span.choices[0]!, m);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.message).not.toMatch(/ground\.|walls\[/);
    }
  });
});

describe('what was typed', () => {
  test('sums, relative changes and units', () => {
    expect(typedLength('3.2+0.15', 2)).toEqual({ ok: true, metres: 3.35 });
    expect(typedLength('+10cm', 2)).toEqual({ ok: true, metres: 2.1 });
    expect(typedLength('3200 mm', 2)).toEqual({ ok: true, metres: 3.2 });
    expect(typedLength('3,4', 2)).toEqual({ ok: true, metres: 3.4 });
    expect(typedLength('3200', 2).ok).toBe(false);
  });
  test('the place of an error', () => {
    const r = typedLength('= 3 + 2 furlong', 1);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(errorPlace('= 3 + 2 furlong', r.at!)).toEqual(['= 3 + 2 ', 'furlong', '']);
  });
});

describe('sums in every length field', () => {
  test('what was accepted means what it did', () => {
    for (const [text, m] of [['1.5', 1.5], ['1,5 m', 1.5], ['150cm', 1.5], ['+0.12', 0.12], ['-35 mm', -0.035], ['0', 0]] as const)
      expect(lengthInput(text, { signed: true })).toMatchObject({ ok: true, metres: m });
    expect(lengthInput('150')).toMatchObject({ ok: false, code: 'ambiguous-unit' });
    expect(lengthInput('-1')).toMatchObject({ ok: false, code: 'negative' });
    expect(lengthInput('abc')).toMatchObject({ ok: false });
    expect(lengthInput('1.2.3')).toMatchObject({ ok: false, code: 'ambiguous-separator' });
  });
  test('and sums, feet and inches', () => {
    for (const [text, m] of [['3.2+0.15', 3.35], ['1 m 20 cm', 1.2], ["2'6\"", 0.762], ['2 ft', 0.6096], ['-1+3', 2], ['= 2*1.5', 3]] as const)
      expect(lengthInput(text, { signed: true })).toMatchObject({ ok: true, metres: m });
    expect(lengthInput('100+50')).toMatchObject({ ok: false, code: 'ambiguous-unit' });
    expect(lengthInput('1-2')).toMatchObject({ ok: false, code: 'negative' });
    expect(lengthInput('2+2', { max: 3 })).toMatchObject({ ok: false, code: 'out-of-range' });
  });
  test('commands take them', () => {
    const doc = house();
    applyCommands(doc, [{ op: 'opening.set', opening: 'ground.walls[0].openings[0]', width: '1+0.3' } as any]);
    expect(wall(doc, 'south').openings[0].width).toBe(1.3);
  });
});
