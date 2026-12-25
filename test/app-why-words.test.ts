// The sentences of "Why did this change?" (#284): facts, guesses and unknowns are worded apart, times are in Home
// Assistant's time zone and stay unambiguous when the clocks change.
import { expect, test } from 'bun:test';
import type { WhyAnswer, WhyChange } from '../src/core/why-answer.ts';
import { clock, whyNote, whyRows, type Sentence } from '../src/app/why-words.ts';

const say = (s: Sentence) => s.map((p) => (typeof p === 'string' ? p : 'entity' in p ? `[${p.text}]` : `<${p.text}>`)).join('');
const base: WhyAnswer = { entity: 'light.hall', name: 'Hall', timeZone: 'Europe/Stockholm', from: '2026-12-19T20:00:00Z', to: '2026-12-20T20:00:00Z', changes: [], more: false, steady: null, gaps: [],
  sources: { history: 'read', logbook: 'read', traces: 'read', rooms: 'read' } };
const change = (c: Partial<WhyChange>): WhyChange => ({ at: '2026-12-20T18:00:00Z', from: 'off', to: 'on', kind: 'unknown', causes: [], guesses: [], end: 'no-cause', ...c });
const text = (c: Partial<WhyChange>, a: Partial<WhyAnswer> = {}) => whyRows({ ...base, ...a, changes: [change(c)] }).map((r) => [r.tag, say(r.head), ...r.lines.map(say)])[0];

test('a recorded cause is said as a fact, back to what started it, with things and times to choose', () => {
  expect(text({ kind: 'recorded', end: 'trigger', causes: [{ what: 'automation', name: 'Evening' }, { what: 'change', entity: 'binary_sensor.door', name: 'Front door', deviceClass: 'door', to: 'on', at: '2026-12-20T17:59:59Z' }] })).toEqual(
    ['Recorded', '<19:00:00> changed to on', 'The automation “Evening” did it.', 'It started because [Front door] changed to open at <18:59:59>.']);
  expect(text({ kind: 'recorded', end: 'user', causes: [{ what: 'person', name: 'Anna' }] })![2]).toBe('Done from the Home Assistant account of Anna.');
  expect(text({ kind: 'recorded', end: 'trace-gone', causes: [{ what: 'automation', name: 'Evening' }] })![3]).toContain('no longer kept, so what started it is not known');
  expect(text({ kind: 'recorded', end: 'trace-gone', causes: [{ what: 'automation', name: 'Evening' }] }, { sources: { ...base.sources, traces: 'denied' } })![3]).toContain('no administrator access');
});

test('a guess says it is one and from what; unknown says why', () => {
  const g = text({ kind: 'probable', guesses: [{ entity: 'binary_sensor.m', name: 'Movement', at: '2026-12-20T17:59:59.300Z', to: 'on', before: 700 }] })!;
  expect(g).toEqual(['Only probable', '<19:00:00> changed to on', '[Movement] changed to on 0.7 s before, in the same room.', 'This is a guess from the time and the room. Home Assistant recorded no cause.']);
  const why = [text({}), text({ to: 'unavailable' }), text({ from: 'unavailable' }), text({}, { entity: 'binary_sensor.door', deviceClass: 'door' }), text({}, { sources: { ...base.sources, logbook: 'denied' } }),
    text({ gap: { start: '2026-12-20T17:00:00Z', end: '2026-12-20T17:59:00Z' } })].map((x) => x!.slice(2).join(' '));
  expect(why[0]).toContain('no person and no automation');
  expect(why[1]).toContain('stopped answering');
  expect(why[2]).toContain('answered again');
  expect(why[3]).toContain('The sensor reported it');
  expect(why[4]).toContain('may not read the logbook');
  expect(why[5]).toBe('Home Assistant was not running from <18:00:00> to <18:59:00>. This was recorded right after, so it may have happened then.');
  for (const w of why) expect(w).not.toMatch(/did it|Done from|started because/);
});

test('a time nothing was recorded stands between the changes', () => {
  const rows = whyRows({ ...base, changes: [change({}), change({ at: '2026-12-20T10:00:00Z', to: 'off' })], gaps: [{ start: '2026-12-20T12:00:00Z', end: '2026-12-20T13:00:00Z' }, { start: '2026-12-20T01:00:00Z', end: '2026-12-20T02:00:00Z' }] });
  expect(rows.map((r) => r.kind)).toEqual(['unknown', 'gap', 'unknown']);
  expect(say(rows[1]!.head)).toBe('<13:00:00> to <14:00:00>');
});

test('when the clocks change, every time carries its offset; another day carries its date', () => {
  const a = { ...base, to: '2026-10-25T01:40:00Z', changes: [change({ at: '2026-10-25T01:30:00Z' }), change({ at: '2026-10-25T00:30:00Z', to: 'off' }), change({ at: '2026-10-24T18:00:00Z' })] };
  expect(whyRows(a).map((r) => say(r.head))).toEqual(['<02:30:00 +01:00> changed to on', '<02:30:00 +02:00> changed to off', '<2026-10-24 20:00:00 +02:00> changed to on']);
  expect(clock(base)('2026-12-20T18:00:00Z').text).toBe('19:00:00');
});

test('no changes: a steady state, nothing recorded and a refused history are told apart', () => {
  expect(whyNote({ ...base, steady: 'off' })).toBe('No change in the seven days before. It was off.');
  expect(whyNote(base)).toContain('limited time');
  expect(whyNote({ ...base, sources: { ...base.sources, history: 'denied' } })).toContain('may not read the history');
  expect(whyNote({ ...base, changes: [change({})] })).toBeNull();
});
