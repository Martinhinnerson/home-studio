// #614: which distance each target is, between which faces, and that a reading of it is converted with the walls'
// thickness. #613: applying moves whole lines of walls, so they stay straight and every measured length comes out.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spanText } from '../src/app/measure-words.ts';
import { wallDims } from '../src/app/plan-dims.ts';
import { wallLinesFromWalls } from '../src/app/snap.ts';
import { HouseDocument } from '../src/core/document.ts';
import { applyOps, appliedEntries, buildTargets, checks, olderReadings, parseLog, plan, rankTargets, type Entry, type Plan, type Session, type What } from '../src/core/measure-session.ts';
import { isFallback, wallLines, type SpanKey } from '../src/core/measure-spans.ts';
import { mergeEntries } from '../src/core/measure-merge.ts';
import { cleanEntries } from '../src/app/measure-entries.ts';
import { syncMeasurements } from '../src/core/capture-suggest.ts';

const house = (walls: string, rooms = '') => `house: T\nfloors:\n  - id: g\n    z: 0\n    walls:\n${walls.trim().split('\n').map((l) => `      - {${l.trim()}}`).join('\n')}\n${rooms ? `    rooms:\n${rooms.trim().split('\n').map((l) => `      - {${l.trim()}}`).join('\n')}\n` : ''}`;
const RECT = house(`id: south, from: [0, 0], to: [8, 0], outer: true, openings: [{id: win1, type: window, offset: 2, width: 1.2}]
id: east, from: [8, 0], to: [8, 6], outer: true
id: north, from: [8, 6], to: [0, 6], outer: true
id: west, from: [0, 6], to: [0, 0], outer: true`, 'key: hall, name: Hall, rects: [[0, 0, 8, 6]]');
/** Two rooms, a 12 cm wall between them. */
const TWO = house(`id: south, from: [0, 0], to: [8, 0], outer: true
id: east, from: [8, 0], to: [8, 6], outer: true
id: north, from: [8, 6], to: [0, 6], outer: true
id: west, from: [0, 6], to: [0, 0], outer: true
id: mid, from: [5, 0], to: [5, 6]`, 'key: hall, name: Hall, rects: [[0, 0, 5, 6]]\nkey: den, name: Den, rects: [[5, 0, 8, 6]]');
const ELL = house(`id: a, from: [0, 0], to: [8, 0], outer: true
id: b, from: [8, 0], to: [8, 4], outer: true
id: c, from: [8, 4], to: [5, 4], outer: true
id: d, from: [5, 4], to: [5, 7], outer: true
id: e, from: [5, 7], to: [0, 7], outer: true
id: f, from: [0, 7], to: [0, 0], outer: true`, 'key: big, name: Big, points: [[0, 0], [8, 0], [8, 4], [5, 4], [5, 7], [0, 7]]');
const sure = (text: string, q: string, ...ids: string[]) => ids.reduce((t, id) => t.replace(`{id: ${id}, `, `{id: ${id}, confirmed: [${q}], `), text);

const raw = (t: string) => HouseDocument.parse(t).raw();
const target = (t: string, id: string, what: What = 'wall.length') => buildTargets(raw(t)).find((x) => x.id === id && x.what === what)!;
/** A session of these readings, each of the target's first distance unless one is named (null: an older entry). */
function session(text: string, readings: [string, number, (SpanKey | null)?, What?][]): Session {
  const add = readings.map(([id, value, span, what = 'wall.length'], i): Entry => {
    const key = span === null ? undefined : span ?? target(text, id, what).span.key;
    return { k: 'measure', target: id, what, value, unit: 'm', input: String(value), ...(key ? { span: key } : {}), source: 'laser', taken_at: `2026-01-01T00:00:${String(i).padStart(2, '0')}.000Z` };
  });
  return parseLog(add.map((e) => `- ${JSON.stringify(e)}`).join('\n'));
}
function apply(text: string, s: Session, force = false): { p: Plan; raw: any; text: string; after: Record<string, string> } {
  const doc = HouseDocument.parse(text), p = plan(doc.raw(), s, { force });
  applyOps(doc, p.ops.map((x) => x.op), p.confirm);
  return { p, raw: doc.raw(), text: doc.toString(), after: Object.fromEntries(checks(doc.raw(), s).map((c) => [c.target.id, c.verdict])) };
}
const walls = (r: any) => Object.fromEntries(wallLines(r, 0).map((w) => [w.name, [...w.a, ...w.b]]));
const square = (r: any) => wallLines(r, 0).every((w) => Math.min(Math.abs(w.u[0]), Math.abs(w.u[1])) < 1e-9);

describe('which distance a target is', () => {
  test('a wall in a rectangle: between the faces inside, as the plan\'s clear figure; outside to the corners; the centre line', () => {
    const t = target(RECT, 'south');
    expect(t.model).toBe(7.7);
    expect(t.spans.map((s) => [s.key, s.value])).toEqual([['left', 7.7], ['right', 8.3], ['centre', 8]]);
    expect(spanText(t.span, t.what)).toBe('Inside Hall, along the wall: from the face of west to the face of east');
    expect(spanText(t.spans[1]!, t.what)).toBe('Outside, along the wall: from the outer corner at west to the outer corner at east');
    const lines = wallLinesFromWalls(HouseDocument.parse(RECT).house().floors[0]!.walls);
    for (const w of lines) expect(target(RECT, `${['south', 'east', 'north', 'west'][w.index]}`).model).toBeCloseTo(wallDims(w, lines).clear, 6);
  });
  test('a wall another one stands on is measured outside; the wall between two rooms on either side; rooms between faces', () => {
    const south = target(TWO, 'south');
    expect([south.span.key, south.model]).toEqual(['right', 8.3]);
    expect(south.spans.some((s) => s.room)).toBe(false);
    expect(target(TWO, 'mid').spans.map((s) => [s.key, s.value, s.room])).toEqual([['left', 5.7, 'Hall'], ['right', 5.7, 'Den'], ['centre', 6, undefined]]);
    const hall = target(TWO, 'hall', 'room.width'), den = target(TWO, 'den', 'room.width');
    expect([hall.span.key, hall.model, den.span.key, den.model]).toEqual(['x', 4.79, 'x', 2.79]);
    expect(spanText(den.span, den.what)).toBe('Across the room from west to east: from the face of mid to the face of east');
  });
  test('a wall with another thickness on each side has two clear lengths', () => {
    // mid ends in a crossing: a thick wall to the left of it, a thin one to the right
    const t = house(`id: s1, from: [0, 0], to: [4, 0], thickness: 0.4
id: s2, from: [4, 0], to: [8, 0], thickness: 0.1
id: n1, from: [0, 5], to: [8, 5], thickness: 0.2
id: mid, from: [4, 0], to: [4, 5], thickness: 0.12`, 'key: a, name: A, rects: [[0, 0, 4, 5]]\nkey: b, name: B, rects: [[4, 0, 8, 5]]');
    expect(target(t, 'mid').spans.map((s) => [s.room, s.value])).toEqual([['A', 4.7], ['B', 4.85], [undefined, 5]]);
  });
  test('an L: a wall into the inner corner; free ends to the end of the wall', () => {
    expect(target(ELL, 'c').spans.map((s) => [s.key, s.value, s.ends?.map((e) => e.kind).join()])).toEqual([['left', 3, 'face,corner'], ['right', 3, 'corner,face'], ['centre', 3, undefined]]);
    expect(target(house('id: shed, from: [0, 0], to: [2, 0]'), 'shed').model).toBe(2.12);
    expect(target(house('id: shed, from: [0, 0], to: [2, 0], extend: false'), 'shed').model).toBe(2);
  });
  test('where there is no one distance the centre line stays, with the reason', () => {
    const why = (walls: string, id: string) => { const t = target(house(walls), id); return [t.span.key, t.span.why, t.span.wall]; };
    expect(why('id: a, from: [0, 0], to: [4, 0], bulge: 0.5', 'a')).toEqual(['centre', 'curved', undefined]);
    expect(why('id: a, from: [0, 0], to: [4, 0]\nid: b, from: [4, 0], to: [6, 2]', 'a')).toEqual(['centre', 'angle', 'b']);
    expect(why('id: a, from: [0, 0], to: [4, 0]\nid: b, from: [4, 0], to: [6, 0]', 'a')).toEqual(['centre', 'runs-on', 'b']);
    expect(why('id: a, from: [0, 0], to: [4, 0]\nid: b, from: [2, -2], to: [2, 2]', 'a')).toEqual(['centre', 'blocked', 'b']);
    expect(why('id: a, from: [0, 0], to: [4, 0]\nid: b, from: [4.05, -2], to: [4.05, 2]', 'a')).toEqual(['centre', 'gap', 'b']);
    const open = target(house('id: a, from: [0, 0], to: [4, 0]', 'key: k, rects: [[0, 0, 4, 3]]'), 'k', 'room.width');
    expect([open.span.key, open.span.why, open.model]).toEqual(['outline-y', 'open-side', 3]);
    expect(target(ELL, 'big', 'room.width').span.why).toBe('shape');
    // an outer corner of two thicknesses is no place to measure to
    expect(target(RECT.replace('to: [8, 6], outer: true', 'to: [8, 6], outer: true, thickness: 0.4'), 'south').spans.map((s) => s.key)).toEqual(['left', 'centre']);
    // what can be measured is asked for first
    const r = rankTargets(raw(house('id: a, from: [0, 0], to: [4, 0]\nid: b, from: [2, -2], to: [2, 2]\nid: c, from: [9, 0], to: [9, 2]')), parseLog(''));
    expect(r.filter((t) => t.what === 'wall.length').map((t) => isFallback(t.span))).toEqual([false, true, true]);
  });
  test('a turned rectangle has square corners too', () => {
    const c = Math.cos(0.5), s = Math.sin(0.5), at = (x: number, y: number) => `[${x * c - y * s}, ${x * s + y * c}]`;
    const t = house(`id: a, from: ${at(0, 0)}, to: ${at(5, 0)}\nid: b, from: ${at(5, 0)}, to: ${at(5, 4)}\nid: c, from: ${at(5, 4)}, to: ${at(0, 4)}\nid: d, from: ${at(0, 4)}, to: ${at(0, 0)}`);
    expect(target(t, 'a').spans.map((x) => x.value)).toEqual([4.88, 5.12, 5]);
    const r = apply(t, session(t, [['a', 4.8, 'left'], ['b', 3.8, 'left']]));
    expect(r.p.drift).toEqual({ off: [], slanted: [] });
    expect(r.after).toEqual({ a: 'confirms', b: 'confirms' });
  });
  test('openings: an open passage has no sill and reaches the ceiling; a floor\'s own defaults count', () => {
    const t = house('id: a, from: [0, 0], to: [6, 0], openings: [{id: gap, type: open, offset: 1, width: 1}, {id: win, type: window, offset: 3}]').replace('    z: 0', '    z: 0\n    sill: 0.5\n    height: 2.7');
    expect(buildTargets(raw(t)).filter((x) => x.what.startsWith('opening')).map((x) => [x.id, x.what, x.model]).sort()).toEqual([['gap', 'opening.height', 2.7], ['gap', 'opening.width', 1], ['win', 'opening.height', 1.6], ['win', 'opening.sill', 0.5], ['win', 'opening.width', 1.2]]);
  });
});

describe('apply keeps walls straight and gives every length measured', () => {
  test('a rectangle: the clear reading moves the wall at the end; a right one changes nothing', () => {
    expect(apply(RECT, session(RECT, [['south', 7.7]])).p.ops).toEqual([]);
    const { p, raw: r, after } = apply(RECT, session(RECT, [['south', 7.6], ['east', 5.5]]));
    expect(p.ops.map((x) => x.op)).toEqual([{ op: 'wall.move', wall: 'east', by: [-0.1, 0] }, { op: 'wall.move', wall: 'north', by: [0, -0.2] }]);
    expect(walls(r)).toEqual({ south: [0, 0, 7.9, 0], east: [7.9, 0, 7.9, 5.8], north: [7.9, 5.8, 0, 5.8], west: [0, 5.8, 0, 0] });
    expect(r.floors[0].rooms[0].rects).toEqual([[0, 0, 7.9, 5.8]]);
    expect(p.drift).toEqual({ off: [], slanted: [] });
    expect(after).toEqual({ south: 'confirms', east: 'confirms' });
  });
  test('all four walls measured alike; opposite sides measured differently are held back, both, and the rest applied', () => {
    expect(apply(RECT, session(RECT, [['south', 7.6], ['east', 5.6], ['north', 7.6], ['west', 5.6]])).after).toEqual({ south: 'confirms', east: 'confirms', north: 'confirms', west: 'confirms' });
    const { p, raw: r, after } = apply(RECT, session(RECT, [['south', 7.6], ['east', 5.6], ['north', 7.8], ['west', 5.6]]));
    expect(p.skipped.map((x) => [x.check.target.id, x.code, x.with])).toEqual([['south', 'disagrees', ['north']], ['north', 'disagrees', ['south']]]);
    expect(p.confirm.map((c) => c.id)).toEqual([]);
    expect(walls(r).south).toEqual([0, 0, 8, 0]);
    expect([after.east, after.west]).toEqual(['confirms', 'confirms']);
    // a right reading does not win over a wrong one either: neither is marked
    const mixed = plan(raw(sure(RECT, 'thickness', 'east', 'west')), session(RECT, [['south', 7.7], ['north', 7.9]]));
    expect([mixed.ops.length, mixed.confirm.length, mixed.skipped.map((x) => x.code)]).toEqual([0, 0, ['disagrees', 'disagrees']]);
  });
  test('rooms and the whole length together: they add up or are reported', () => {
    const all: [string, number, SpanKey?, What?][] = [['hall', 4.7, 'x', 'room.width'], ['den', 2.7, 'x', 'room.width']];
    const { p, raw: r, after } = apply(TWO, session(TWO, [...all, ['south', 8.12]]));   // 0.3 + 4.7 + 0.12 + 2.7 + 0.3
    expect(p.skipped).toEqual([]);
    expect(after).toEqual({ hall: 'confirms', den: 'confirms', south: 'confirms' });
    expect([walls(r).mid, walls(r).east]).toEqual([[4.91, 0, 4.91, 6], [7.82, 0, 7.82, 6]]);
    expect(square(r)).toBe(true);
    const bad = apply(TWO, session(TWO, [...all, ['south', 8.2]])).p;
    expect(bad.ops).toEqual([]);
    expect(bad.skipped.map((x) => x.code)).toEqual(['disagrees', 'disagrees', 'disagrees']);
  });
  test('an L and a line of walls in two parts stay square', () => {
    const { p, raw: r, after } = apply(ELL, session(ELL, [['a', 7.6], ['c', 2.9, 'left'], ['f', 6.6]]));
    expect(p.drift).toEqual({ off: [], slanted: [] });
    expect(after).toEqual({ a: 'confirms', c: 'confirms', f: 'confirms' });
    expect(square(r)).toBe(true);
    const parts = house(`id: s, from: [0, 0], to: [6, 0]
id: e1, from: [6, 0], to: [6, 3]
id: e2, from: [6, 3], to: [6, 6]
id: n, from: [6, 6], to: [0, 6]
id: w, from: [0, 6], to: [0, 0]
id: m, from: [0, 3], to: [6, 3]`);
    for (const v of [5.7, 6.1]) {
      const x = apply(parts, session(parts, [['s', v]]));
      expect(x.p.ops[0]!.op.op).toBe('group.move');
      expect(square(x.raw)).toBe(true);
      expect(walls(x.raw).e1![0]).toBe(walls(x.raw).e2![0]);
      expect(walls(x.raw).m![2]).toBe(walls(x.raw).e1![0]);
      expect(x.after).toEqual({ s: 'confirms' });
    }
  });
  test('confirmed walls stay: another wall moves, or the reading is held back', () => {
    // north is confirmed at 8 m and runs between the same two walls as south
    const north = sure(RECT, 'length', 'north');
    const held = plan(raw(north), session(north, [['south', 7.6]]));
    expect(held.ops).toEqual([]);
    expect(held.skipped.map((x) => [x.code, x.with])).toEqual([['confirmed', ['north']]]);
    // its place may change along with the side walls, its length not
    const { raw: r, after } = apply(north, session(north, [['east', 5.6]]));
    expect(after).toEqual({ east: 'confirms' });
    expect(wallLines(r, 0)[2]!.len).toBe(8);
    // a wall whose place is confirmed is the one that stays
    const place = sure(RECT, 'position', 'east');
    expect(plan(raw(place), session(place, [['south', 7.6]])).ops.map((x) => x.op)).toEqual([{ op: 'wall.move', wall: 'west', by: [0.1, 0] }]);
    // a confirmed offset would change, so that reading alone is held back
    const off = RECT.replace('{id: win1,', '{id: win1, confirmed: [width, offset],');
    const p = plan(raw(off), session(off, [['win1', 1.4, 'hole', 'opening.width'], ['east', 5.6]]));
    expect(p.skipped.map((x) => [x.check.target.id, x.code])).toEqual([['win1', 'refused']]);
    expect(p.settles.map((c) => c.target.id)).toEqual(['east']);
  });
  test('a diagonal keeps its direction where it can; what cannot be kept is said', () => {
    const cut = house(`id: s, from: [0, 0], to: [6, 0]
id: e, from: [6, 0], to: [6, 4]
id: cut, from: [6, 4], to: [4, 6]
id: n, from: [4, 6], to: [0, 6]
id: w, from: [0, 6], to: [0, 0]`);
    // the slanted wall moves across itself when a wall beside it, or itself, gets another length
    for (const [id, v, key] of [['s', 5.8, 'left'], ['e', 3.8], ['n', 3.8], ['cut', 2.6]] as [string, number, SpanKey?][]) {
      const one = apply(cut, session(cut, [[id, v, key]]));
      expect([id, one.p.drift, one.after]).toEqual([id, { off: [], slanted: [] }, { [id]: 'confirms' }]);
    }
    const three: [string, number, SpanKey?][] = [['s', 5.8, 'left'], ['e', 3.8], ['cut', 2.6]];
    expect(apply(cut, session(cut, three)).after).toEqual({ s: 'confirms', e: 'confirms', cut: 'confirms' });
    // with the other two as well there is one length too many for the outline: said, not hidden
    expect(plan(raw(cut), session(cut, [...three, ['n', 3.9], ['w', 5.7, 'left']])).drift.off.length).toBeGreaterThan(0);
    // two slanted walls end at the wall: it cannot grow without turning one
    const fork = house('id: a, from: [0, 0], to: [4, 0]\nid: b, from: [4, 0], to: [6, 2]\nid: c, from: [4, 0], to: [6, -3]');
    expect(plan(raw(fork), session(fork, [['a', 4.2]])).drift.slanted.sort()).toEqual(['b', 'c']);
  });
  test('sill and height measured together both come out', () => {
    const s = session(RECT, [['win1', 1.3, 'hole', 'opening.height'], ['win1', 0.8, 'floor', 'opening.sill']]);
    const { raw: r } = apply(RECT, s);
    expect(checks(r, s).map((c) => c.verdict)).toEqual(['confirms', 'confirms']);
  });
});

describe('what is marked confirmed', () => {
  test('a length between faces only with the thickness of the walls at its ends confirmed', () => {
    const s = session(RECT, [['south', 7.6]]);
    const loose = apply(RECT, s);
    expect(loose.text).not.toContain('confirmed');
    expect(loose.p.unmarked.map((x) => x.walls)).toEqual([['west', 'east']]);
    const known = sure(RECT, 'thickness', 'east', 'west');
    expect(apply(known, s).raw.floors[0].walls[0].confirmed).toEqual(['length']);
    // confirming the thickness later and applying again marks it
    const again = plan(raw(sure(loose.text, 'thickness', 'east', 'west')), s);
    expect([again.ops.length, again.confirm.map((c) => c.id)]).toEqual([0, ['south']]);
    // the centre line itself needs no thickness
    expect(apply(RECT, session(RECT, [['south', 7.9, 'centre']])).raw.floors[0].walls[0].confirmed).toEqual(['length']);
  });
});

describe('older logs', () => {
  test('an entry without a distance still means the centre line and the drawn outline', () => {
    const s = session(RECT, [['south', 7.9, null], ['hall', 5.9, null, 'room.width']]);
    expect(checks(raw(RECT), s).map((c) => [c.model, c.delta, c.verdict])).toEqual([[8, -0.1, 'update'], [6, -0.1, 'update']]);
    expect(olderReadings(checks(raw(RECT), s))).toHaveLength(2);
    const { raw: r, after, text } = apply(RECT, s);
    expect(walls(r).south).toEqual([0, 0, 7.9, 0]);
    expect(after).toEqual({ south: 'confirms', hall: 'confirms' });
    expect(r.floors[0].walls[0].confirmed).toEqual(['length']);
    expect(plan(raw(text), s).ops).toEqual([]);                    // what was applied stays applied
  });
  test('merge keeps the distance and compares only like with like; the server keeps it; a scan takes centre lines only', () => {
    const inside = session(RECT, [['south', 7.7]]).entries, outside = session(RECT, [['south', 8.3, 'right']]).entries, old = session(RECT, [['south', 8, null]]).entries;
    const m = mergeEntries([...inside, ...old], outside);
    expect([m.entries.length, m.disagreements.length]).toEqual([3, 0]);
    expect(mergeEntries(inside, session(RECT, [['south', 7.6]]).entries).disagreements).toHaveLength(1);
    expect(checks(raw(RECT), parseLog(m.entries.map((e) => `- ${JSON.stringify(e)}`).join('\n')))[0]!.notes).toEqual([]);
    expect(cleanEntries(inside)).toEqual(inside);
    expect(cleanEntries([{ ...inside[0], span: 'sideways' }])).toBeNull();
    const set = () => ({ suggestions: [{ dims: [{ id: 'c1', what: 'wall.length', status: 'needs_confirmation', value: 8.1, target: { id: 'south', what: 'wall.length' } }] }] }) as any;
    expect(syncMeasurements(set(), parseLog(inside.map((e) => `- ${JSON.stringify(e)}`).join('\n')))).toHaveLength(0);
    expect(syncMeasurements(set(), parseLog(old.map((e) => `- ${JSON.stringify(e)}`).join('\n')))).toHaveLength(1);
  });
  test('a distance that is gone is not guessed at', () => {
    const s = session(RECT, [['south', 7.6]]);
    const p = plan(raw(TWO), s, { force: true });
    expect([p.ops.length, p.skipped[0]!.code]).toEqual([0, 'lost']);
  });
});

describe('the bundled houses: apply, measure again, and the reading agrees', () => {
  for (const name of ['bungalow', 'small-villa', 'hillside-house', 'city-apartment']) test(name, () => {
    const text = readFileSync(join(import.meta.dir, '../examples', name, 'house.yaml'), 'utf8'), r = raw(text);
    const list = buildTargets(r).filter((t) => t.what === 'wall.length' || t.what === 'room.width');
    expect(list.filter((t) => !isFallback(t.span)).length).toBeGreaterThan(list.length / 3);
    let done = 0;
    for (const [i, t] of list.entries()) for (const by of [i % 2 ? -0.06 : 0.08]) {
      const s: Session = parseLog(`- ${JSON.stringify({ k: 'measure', target: t.id, what: t.what, value: Math.round((t.model! + by) * 1000) / 1000, unit: 'm', input: '', span: t.span.key, source: 'laser', taken_at: '' })}`);
      const doc = HouseDocument.parse(text), p = plan(r, s, { force: true });
      if (!p.ops.length) { expect(p.skipped.map((x) => x.code)).not.toContain('agrees'); continue; }
      done++;
      applyOps(doc, p.ops.map((x) => x.op), p.confirm);
      expect([t.id, by, checks(doc.raw(), s)[0]!.verdict, p.drift]).toEqual([t.id, by, 'confirms', { off: [], slanted: [] }]);
      expect(appliedEntries(doc.raw(), p, s).filter((e) => e.k === 'applied')).toHaveLength(1);
    }
    expect(done).toBeGreaterThan(list.length / 2);
  }, 60000);
});
