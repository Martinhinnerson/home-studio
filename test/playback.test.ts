// E5 (#243): read-only historical playback. The engine (src/core/playback.ts), the viewer state source
// (src/viewer/history-source.ts), the action guard and the CLI, on synthetic history and the fake HA.
import { afterEach, describe, expect, test } from 'bun:test';
import { NO_DATA, Playback, formatInstant, localDay, utcOffset, type History } from '../src/core/playback.ts';
import { HistoryStateSource, playbackActions, type PlaybackClock } from '../src/viewer/history-source.ts';
import { FakeActionAdapter, FakeStateSource, entityState } from '../src/viewer/fakes.ts';
import { normalise } from '../src/core/capabilities.ts';
import { HaConnection } from '../src/ha/client.ts';
import { readHistory } from '../src/ha/snapshot-source.ts';
import { FAKE_TOKEN, startFakeHa, type FakeHa } from './ha-fake.ts';
import { runPlayback } from '../src/cli/playback.ts';

const T = (s: string) => Date.parse(s);
const H: History = {
  'light.hall': [
    { state: 'off', at: '2027-01-10T07:00:00Z' },           // the state at the window start (before it)
    { state: 'on', at: '2027-01-10T09:00:00Z' },
    { state: 'off', at: '2027-01-10T09:30:00Z' },
    { state: 'unavailable', at: '2027-01-10T11:00:00Z' },   // HA restarting
    { state: 'off', at: '2027-01-10T11:05:00Z' },
  ],
  'binary_sensor.front_door': [
    { state: 'on', at: '2027-01-10T10:00:00Z' },            // nothing recorded before 10:00
    { state: 'off', at: '2027-01-10T10:00:30Z' },
  ],
};
const W = { start: '2027-01-10T08:00:00Z', end: '2027-01-10T12:00:00Z' };

describe('engine: seek, gaps, step', () => {
  test('seek gives each entity its recorded state; before the first record it is unknown', () => {
    const p = new Playback(H, W);
    expect(p.position).toBe(T(W.start));
    expect(p.stateOf('light.hall')).toEqual({ state: 'off', since: T(W.start), known: true });
    expect(p.stateOf('binary_sensor.front_door')).toEqual({ state: NO_DATA, since: T(W.start), known: false });
    p.seek('2027-01-10T09:15:00Z');
    expect(p.statesAt()['light.hall'].state).toBe('on');
    p.seek('2027-01-10T10:00:10Z');
    expect(p.statesAt()).toMatchObject({ 'light.hall': { state: 'off' }, 'binary_sensor.front_door': { state: 'on', since: T('2027-01-10T10:00:00Z') } });
    expect(p.stateOf('sensor.not_in_history').known).toBe(false);
  });

  test('seek is clamped to the window', () => {
    const p = new Playback(H, W);
    expect(p.seek('2020-01-01T00:00:00Z')).toBe(T(W.start));
    expect(p.seek('2030-01-01T00:00:00Z')).toBe(T(W.end));
  });

  test('a state holds until the next record: never interpolated', () => {
    const p = new Playback({ 'sensor.t': [{ state: '20', at: '2027-01-10T08:00:00Z' }, { state: '24', at: '2027-01-10T10:00:00Z' }] }, W);
    expect(p.stateOf('sensor.t', T('2027-01-10T09:59:59Z')).state).toBe('20');
    expect(p.stateOf('sensor.t', T('2027-01-10T10:00:00Z')).state).toBe('24');
  });

  test("HA's unavailable stays as recorded and normalises to unknown", () => {
    const p = new Playback(H, W);
    const s = p.stateOf('light.hall', T('2027-01-10T11:02:00Z'));
    expect(s.state).toBe('unavailable');
    expect(normalise('light', { state: s.state }).visual).toBe('unknown');
    expect(normalise('light', { state: NO_DATA }).visual).toBe('unknown');
  });

  test('a declared gap is unknown for everyone, and stays unknown after it until the next record', () => {
    const p = new Playback(H, { ...W, gaps: [{ start: '2027-01-10T09:40:00Z', end: '2027-01-10T10:20:00Z' }] });
    expect(p.stateOf('light.hall', T('2027-01-10T09:39:59Z')).state).toBe('off');
    expect(p.stateOf('light.hall', T('2027-01-10T09:50:00Z'))).toEqual({ state: NO_DATA, since: T('2027-01-10T09:40:00Z'), known: false });
    // after the gap, the last record (09:30) is older than the gap: not known until 11:00
    expect(p.stateOf('light.hall', T('2027-01-10T10:30:00Z'))).toEqual({ state: NO_DATA, since: T('2027-01-10T10:20:00Z'), known: false });
    expect(p.stateOf('light.hall', T('2027-01-10T11:10:00Z')).state).toBe('off');
    expect(p.changes).toContain(T('2027-01-10T09:40:00Z'));
    expect(p.changes).toContain(T('2027-01-10T10:20:00Z'));
  });

  test('next and prev step through every change; null at the ends', () => {
    const p = new Playback(H, W);
    const seen: string[] = [];
    for (let t = p.next(); t !== null; t = p.next()) seen.push(new Date(t).toISOString().slice(11, 19));
    expect(seen).toEqual(['09:00:00', '09:30:00', '10:00:00', '10:00:30', '11:00:00', '11:05:00']);
    expect(p.next()).toBeNull();
    expect(p.prev()).toBe(T('2027-01-10T11:00:00Z'));          // from 11:05 back to 11:00
    p.seek('2027-01-10T09:10:00Z');
    expect(p.prev()).toBe(T('2027-01-10T09:00:00Z'));
    expect(p.prev()).toBe(T(W.start));
    expect(p.prev()).toBeNull();
  });

  test('a repeated state is not a change; same-instant records keep the later one', () => {
    const p = new Playback({ 'light.a': [{ state: 'on', at: '2027-01-10T09:00:00Z' }, { state: 'on', at: '2027-01-10T09:10:00Z' },
      { state: 'off', at: '2027-01-10T09:20:00Z' }, { state: 'on', at: '2027-01-10T09:20:00Z' }] }, W);
    expect(p.changes).toEqual([T('2027-01-10T09:00:00Z'), T('2027-01-10T09:20:00Z')]);
    expect(p.stateOf('light.a', T('2027-01-10T09:20:00Z')).state).toBe('on');
  });
});

describe('engine: speeds', () => {
  for (const speed of [1, 10, 60, 600] as const) {
    test(`${speed}x moves ${speed} s of history per wall second`, () => {
      const p = new Playback(H, W);
      p.play(speed);
      expect(p.advance(1000)).toBe(true);
      expect(p.position).toBe(T(W.start) + speed * 1000);
    });
  }

  test('paused does not move; the end stops playback; play again starts over', () => {
    const p = new Playback(H, W);
    expect(p.advance(1000)).toBe(false);
    p.play(600);
    p.advance(60 * 60_000);                                     // an hour of wall time at 600x: past the end
    expect(p.position).toBe(T(W.end));
    expect(p.playing).toBe(false);
    p.play();
    expect(p.position).toBe(T(W.start));
    expect(() => p.play(5 as any)).toThrow(/speed/);
  });
});

describe('daylight saving (Europe/Stockholm, 2027)', () => {
  const tz = 'Europe/Stockholm';

  test('spring: 28 March 2027 is 23 hours; 02:xx local does not exist', () => {
    const d = localDay('2027-03-28', tz);
    expect(new Date(d.start).toISOString()).toBe('2027-03-27T23:00:00.000Z');
    expect((d.end - d.start) / 3600_000).toBe(23);
    expect(utcOffset(T('2027-03-28T00:59:59Z'), tz)).toBe(60);
    expect(utcOffset(T('2027-03-28T01:00:00Z'), tz)).toBe(120);
    expect(formatInstant(T('2027-03-28T00:59:59Z'), tz)).toBe('2027-03-28 01:59:59 +01:00');
    expect(formatInstant(T('2027-03-28T01:00:00Z'), tz)).toBe('2027-03-28 03:00:00 +02:00');
  });

  test('autumn: 31 October 2027 is 25 hours; the repeated hour reads by its offset', () => {
    const d = localDay('2027-10-31', tz);
    expect(new Date(d.start).toISOString()).toBe('2027-10-30T22:00:00.000Z');
    expect((d.end - d.start) / 3600_000).toBe(25);
    expect(formatInstant(T('2027-10-31T00:30:00Z'), tz)).toBe('2027-10-31 02:30:00 +02:00');
    expect(formatInstant(T('2027-10-31T01:30:00Z'), tz)).toBe('2027-10-31 02:30:00 +01:00');
  });

  for (const [day, hours] of [['2027-03-28', 23], ['2027-10-31', 25]] as const) {
    test(`playing ${day} through: every change in order, ${hours} h at 600x`, () => {
      const d = localDay(day, tz);
      // one change per UTC hour across the local day
      const recs = Array.from({ length: hours }, (_, i) => ({ state: String(i), at: new Date(d.start + i * 3600_000).toISOString() }));
      const p = new Playback({ 'sensor.n': recs }, d);
      expect(p.changes.length).toBe(hours - 1);
      const labels = new Set<string>();
      const states: string[] = [p.stateOf('sensor.n').state];
      for (let t = p.next(); t !== null; t = p.next()) { states.push(p.stateOf('sensor.n').state); labels.add(formatInstant(t, tz)); }
      expect(states).toEqual(recs.map((r) => r.state));          // none dropped, none repeated
      expect(labels.size).toBe(hours - 1);                      // the labels are distinct even in the repeated hour
      p.seek(d.start); p.play(600);
      p.advance((hours * 3600_000) / 600);
      expect(p.position).toBe(d.end);
    });
  }
});

/** A hand-driven clock: tick(ms) advances time and runs the timers. */
function fakeClock() {
  let now = 0;
  const timers = new Set<{ ms: number; fn: () => void; next: number }>();
  const clock: PlaybackClock & { tick(ms: number): void; readonly timers: number } = {
    now: () => now,
    every(ms, fn) { const t = { ms, fn, next: now + ms }; timers.add(t); return () => { timers.delete(t); }; },
    tick(ms) {
      const until = now + ms;
      for (;;) {
        const due = [...timers].filter((t) => t.next <= until).sort((a, b) => a.next - b.next)[0];
        if (!due) break;
        now = due.next; due.next += due.ms; due.fn();
      }
      now = until;
    },
    get timers() { return timers.size; },
  };
  return clock;
}

describe('HistoryStateSource', () => {
  const live = () => new FakeStateSource([
    entityState('light.hall', 'on', { friendly_name: 'Hall', brightness: 200 }),
    entityState('binary_sensor.front_door', 'off', { friendly_name: 'Front door', device_class: 'door' }),
    entityState('sensor.outside', '-3', { unit_of_measurement: '°C' }),
  ], { status: 'live' });

  test('starts live; seek shows history (stale), with only static attributes and unknown for the rest', () => {
    const l = live();
    const src = new HistoryStateSource(new Playback(H, W), { live: l, timeZone: 'Europe/Stockholm' });
    expect(src.mode).toBe('live');
    expect(src.status).toBe('live');
    expect(src.snapshot()['light.hall'].state).toBe('on');
    const events: any[] = [];
    src.subscribe((e) => events.push(e));
    src.seek('2027-01-10T09:15:00Z');
    expect(src.mode).toBe('history');
    expect(src.status).toBe('stale');
    expect(src.label).toBe('2027-01-10 10:15:00 +01:00');
    const s = src.snapshot();
    expect(s['light.hall']).toMatchObject({ state: 'on', attributes: { friendly_name: 'Hall' }, last_changed: '2027-01-10T09:00:00.000Z' });
    expect(s['light.hall'].attributes.brightness).toBeUndefined();   // not borrowed from now
    expect(s['binary_sensor.front_door'].state).toBe(NO_DATA);
    expect(s['sensor.outside'].state).toBe(NO_DATA);                 // not in the history: never its live value
    expect(events.at(-1).status).toBe('stale');
    expect(Object.keys(events.at(-1).changed).sort()).toEqual(['binary_sensor.front_door', 'light.hall', 'sensor.outside']);
  });

  test('live changes are not shown during playback; going live restores the live states and status', () => {
    const l = live();
    const src = new HistoryStateSource(new Playback(H, W), { live: l });
    const events: any[] = [];
    src.subscribe((e) => events.push(e));
    src.seek('2027-01-10T09:45:00Z');
    const n = events.length;
    l.set('light.hall', 'off');
    expect(events.length).toBe(n);
    expect(src.snapshot()['light.hall'].state).toBe('off');          // the recorded 09:30 off, by coincidence the same
    l.set('sensor.outside', '-4');
    expect(src.snapshot()['sensor.outside'].state).toBe(NO_DATA);
    src.goLive();
    expect(src.mode).toBe('live');
    expect(src.status).toBe('live');
    expect(src.position).toBeNull();
    expect(src.snapshot()).toEqual(l.snapshot());
    expect(events.at(-1)).toMatchObject({ status: 'live', changed: { 'sensor.outside': { state: '-4' } } });
    l.set('light.hall', 'on');
    expect(events.at(-1).changed['light.hall'].state).toBe('on');   // live events flow again
  });

  test('play moves on the clock, emits only real changes, stops at the end and frees its timer', () => {
    const clock = fakeClock();
    const src = new HistoryStateSource(new Playback(H, W), { live: live(), clock, tickMs: 250 });
    const events: any[] = [];
    src.seek('2027-01-10T08:59:00Z');
    src.subscribe((e) => events.push(e));
    src.play(60);
    expect(clock.timers).toBe(1);
    clock.tick(500);                                                  // 30 s of history: nothing changes
    expect(events.length).toBe(0);
    clock.tick(1000);                                                 // to 09:00:30: the hall light came on
    expect(src.position).toBe(T('2027-01-10T09:00:30Z'));
    expect(events.length).toBe(1);
    expect(Object.keys(events[0].changed)).toEqual(['light.hall']);
    src.pause();
    clock.tick(10_000);
    expect(src.position).toBe(T('2027-01-10T09:00:30Z'));
    expect(clock.timers).toBe(0);
    src.play(600);
    clock.tick(60 * 60_000);
    expect(src.position).toBe(T(W.end));
    expect(src.playing).toBe(false);
    expect(clock.timers).toBe(0);
  });

  test('step moves to the neighbouring change and pauses', () => {
    const clock = fakeClock();
    const src = new HistoryStateSource(new Playback(H, W), { clock });
    src.play(10);
    expect(src.step(1)).toBe(true);
    expect(src.playing).toBe(false);
    expect(clock.timers).toBe(0);
    expect(src.position).toBe(T('2027-01-10T09:00:00Z'));
    expect(src.snapshot()['light.hall'].state).toBe('on');
    expect(src.step(-1)).toBe(true);
    expect(src.position).toBe(T(W.start));
    expect(src.step(-1)).toBe(false);
  });

  test('goLive while playing stops the timer', () => {
    const clock = fakeClock();
    const src = new HistoryStateSource(new Playback(H, W), { live: live(), clock });
    src.play(600);
    clock.tick(1000);
    src.goLive();
    expect(clock.timers).toBe(0);
    expect(src.snapshot()['sensor.outside'].state).toBe('-3');
  });
});

describe('no actions during playback', () => {
  test('the guard lists nothing and refuses everything in history mode, without reaching the host', async () => {
    const l = new FakeStateSource([entityState('light.hall', 'off')], { status: 'live' });
    const inner = new FakeActionAdapter([{ domain: 'light', service: 'toggle' }], l);
    const src = new HistoryStateSource(new Playback(H, W), { live: l });
    const guard = playbackActions(inner, src);
    const toggle = { domain: 'light', service: 'toggle', data: { entity_id: 'light.hall' } };
    expect(guard.allowed).toEqual(inner.allowed);                    // live: the host decides
    src.seek('2027-01-10T09:15:00Z');
    expect(guard.allowed).toEqual([]);
    for (const service of ['toggle', 'turn_on', 'turn_off']) expect(await guard.perform({ ...toggle, service })).toBe('denied');
    src.play(10);
    expect(await guard.perform(toggle)).toBe('denied');
    src.pause();
    expect(inner.calls).toEqual([]);
    expect(guard.refused.length).toBe(4);
    expect(l.snapshot()['light.hall'].state).toBe('off');
    src.goLive();
    expect(await guard.perform(toggle)).toBe('done');                // back to live: the host's adapter again
    expect(inner.calls.length).toBe(1);
  });

  test('without a host adapter everything is refused, live or not', async () => {
    const src = new HistoryStateSource(new Playback(H, W));
    const guard = playbackActions(null, src);
    expect(guard.allowed).toEqual([]);
    expect(await guard.perform({ domain: 'light', service: 'toggle', data: { entity_id: 'light.hall' } })).toBe('denied');
  });
});

describe('with the fake HA', () => {
  let ha: FakeHa | null = null;
  afterEach(() => { ha?.stop(); ha = null; });

  test('readHistory feeds the engine; playback sends no service call', async () => {
    ha = startFakeHa(FAKE_TOKEN, { full: true });
    const c = new HaConnection(ha.url, FAKE_TOKEN);
    await c.connect();
    const start = '2026-12-21T08:00:00.000Z', end = '2026-12-21T10:00:00.000Z';
    const history = await readHistory(c, ['light.living_room_ceiling', 'light.kitchen_spots'], start, end);
    c.close();
    const live = new FakeStateSource([entityState('light.living_room_ceiling', 'on')], { status: 'live' });
    const src = new HistoryStateSource(new Playback(history, { start, end }), { live });
    const guard = playbackActions(new FakeActionAdapter([{ domain: 'light', service: 'toggle' }], live), src);
    src.seek(start);
    expect(src.snapshot()['light.living_room_ceiling'].state).toBe('off');
    expect(src.step(1)).toBe(true);
    expect(src.snapshot()['light.living_room_ceiling'].state).toBe('on');
    expect(await guard.perform({ domain: 'light', service: 'toggle', data: { entity_id: 'light.living_room_ceiling' } })).toBe('denied');
    expect(ha.calls).toEqual([]);
    expect(ha.received.filter((m: any) => m.type === 'call_service')).toEqual([]);
  });
});

describe('CLI: home-studio playback', () => {
  const file = async () => {
    const p = `${process.env.TMPDIR ?? '/tmp'}/playback-${process.pid}-${Math.random().toString(36).slice(2)}.json`;
    await Bun.write(p, JSON.stringify({ ...W, history: H }));
    return p;
  };

  test('states at a time, in the HA time zone, with the neighbouring changes', async () => {
    const out: string[] = [];
    const code = await runPlayback([await file(), '--at', '2027-01-10T09:15:00Z', '--tz', 'Europe/Stockholm', '--json'], (s) => out.push(s));
    expect(code).toBe(0);
    const r = JSON.parse(out.join(''));
    expect(r.at).toBe('2027-01-10 10:15:00 +01:00');
    expect(r.states['light.hall']).toMatchObject({ state: 'on', known: true });
    expect(r.states['binary_sensor.front_door']).toMatchObject({ state: 'unknown', known: false });
    expect(r.previous).toBe('2027-01-10 10:00:00 +01:00');
    expect(r.next).toBe('2027-01-10 10:30:00 +01:00');
  });

  test('--changes lists every change; bad input exits 2', async () => {
    const out: string[] = [];
    expect(await runPlayback([await file(), '--changes'], (s) => out.push(s))).toBe(0);
    expect(out.join('\n').split('\n').filter((l) => l.startsWith('2027-')).length).toBe(6);
    expect(await runPlayback(['--at', 'x'], () => {})).toBe(2);
  });
});

test('derived entities (the sun) follow the shown instant (#239)', () => {
  const at = Date.parse('2027-03-01T10:00:00Z');
  const source = new HistoryStateSource(new Playback({ 'light.a': [{ state: 'on', at: new Date(at).toISOString() }] }, { start: at, end: at + 3600_000 }), {
    derive: (t) => ({ 'sun.sun': { entity_id: 'sun.sun', state: 'above_horizon', attributes: { elevation: (t - at) / 60_000 }, last_changed: new Date(t).toISOString(), last_updated: new Date(t).toISOString() } }),
  });
  const seen: unknown[] = [];
  source.subscribe((e) => seen.push(e.changed['sun.sun']?.attributes?.elevation));
  source.seek(at);
  source.seek(at + 30 * 60_000);
  expect(seen).toEqual([0, 30]);
  expect(source.snapshot()['light.a']?.state).toBe('on');
});
