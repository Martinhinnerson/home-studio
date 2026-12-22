// L3 rounds: the pure checklist evaluator of the card (home-studio-rounds-core.js), on public synthetic states.
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const tails = ['ha-home-studio', 'ha-house3d'].map((r) => `${r}/custom_components/home_studio/frontend`);
const dir = [process.env.HOME_STUDIO_FRONTEND, ...tails.map((t) => join(homedir(), 'Projects', t)), ...tails.map((t) => join(import.meta.dir, '../..', t))]
  .find((d) => d && existsSync(join(d, 'home-studio-rounds-core.js')));
const fx = JSON.parse(readFileSync(join(import.meta.dir, 'fixtures/rounds/states.json'), 'utf8'));
const now = Date.parse(fx.now);
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

(dir ? describe : describe.skip)('rounds core', async () => {
  const core: any = dir ? await import(join(dir, 'home-studio-rounds-core.js')) : {};
  const preset = (kind = 'leaving', extra: any = {}) => ({ id: 'p', name: 'P', kind, items: fx.items, ...extra });
  const run = (states = fx.states, p = preset(), o: any = {}) => core.evaluate(p, states, { now, ...o });
  const flat = (r: any) => r.groups.flatMap((g: any) => g.items);
  const by = (r: any, e: string) => flat(r).find((i: any) => i.entity === e);

  test('the plan example: open window, garage light and unavailable contact', () => {
    const r = run();
    expect(r.status).toBe('exceptions');
    expect(r.allClear).toBe(false);
    expect(by(r, 'binary_sensor.kitchen_window').verdict).toBe('exception');
    expect(by(r, 'binary_sensor.kitchen_window').ageMin).toBe(18);
    expect(by(r, 'light.garage').verdict).toBe('exception');
    expect(by(r, 'binary_sensor.office_contact').verdict).toBe('unknown');
    expect(r.counts).toEqual({ ok: 3, exception: 2, unknown: 1, missing: 0, stale: 0 });
  });

  test('grouped by room, rooms with problems first, exceptions first', () => {
    const r = run();
    expect(r.groups.map((g: any) => g.room).slice(0, 3).sort()).toEqual(['garage', 'kitchen', 'office']);
    expect(r.groups.at(-1).open).toBe(0);
  });

  test('the unknown sensor alone blocks an all-clear', () => {
    const s = clone(fx.states);
    s['binary_sensor.kitchen_window'].state = 'off';
    s['light.garage'].state = 'off';
    expect(run(s).status).toBe('unverified');
    s['binary_sensor.office_contact'].state = 'off';
    expect(run(s).status).toBe('clear');
    expect(run(s).allClear).toBe(true);
  });

  test('missing and stale readings block an all-clear', () => {
    const s = clone(fx.states);
    s['binary_sensor.kitchen_window'].state = 'off';
    s['light.garage'].state = 'off';
    s['binary_sensor.office_contact'].state = 'off';
    const gone = clone(s); delete gone['lock.front_door'];
    expect(by(run(gone), 'lock.front_door').verdict).toBe('missing');
    expect(run(gone).allClear).toBe(false);
    const old = clone(s); old['lock.front_door'].last_reported = '2026-12-22T09:00:00Z';
    expect(by(run(old), 'lock.front_door').verdict).toBe('stale');
    expect(run(old).allClear).toBe(false);
    const nots = clone(s); delete nots['lock.front_door'].last_reported; delete nots['lock.front_door'].last_updated;
    nots['lock.front_door'].last_changed = '2026-12-22T09:00:00Z';
    expect(by(run(nots), 'lock.front_door').verdict).toBe('stale');
  });

  test('a stale or lost connection blocks an all-clear', () => {
    const s = clone(fx.states);
    for (const e of ['binary_sensor.kitchen_window', 'light.garage', 'binary_sensor.office_contact']) s[e].state = 'off';
    expect(run(s).allClear).toBe(true);
    expect(run(s, preset(), { updatedAt: now - 3 * 3600e3 }).allClear).toBe(false);
    expect(run(s, preset(), { connected: false }).connection).toBe('offline');
    expect(run(s, preset(), { connected: false }).allClear).toBe(false);
  });

  test('an empty list is not an all-clear', () => {
    expect(run(fx.states, preset('leaving', { items: [] })).status).toBe('empty');
  });

  test('bedtime and returning expect different things', () => {
    const s = { 'alarm_control_panel.home': { state: 'armed_night', attributes: {} }, 'light.hall': { state: 'on', attributes: {} } };
    const items = [{ entity: 'alarm_control_panel.home', room: 'hall' }, { entity: 'light.hall', room: 'hall' }];
    expect(flat(run(s, preset('leaving', { items }))).map((i: any) => i.verdict)).toEqual(['exception', 'exception']);
    expect(flat(run(s, preset('bedtime', { items }))).map((i: any) => i.verdict).sort()).toEqual(['exception', 'ok']);
    expect(flat(run(s, preset('returning', { items }))).map((i: any) => i.verdict).sort()).toEqual(['exception', 'ok']);
  });

  test('resolved in place: the row stays, marked resolved', () => {
    const tr = new core.Resolved();
    const a = tr.mark(run());
    expect(a.resolved).toBe(0);
    const s = clone(fx.states); s['binary_sensor.kitchen_window'].state = 'off';
    const b = tr.mark(run(s));
    expect(by(b, 'binary_sensor.kitchen_window').resolved.from).toBe('on');
    expect(b.resolved).toBe(1);
    expect(b.counts.exception).toBe(1);
    const c = run(s, preset(), { pinned: tr.ids() });
    expect(c.groups.slice(0, 3).map((g: any) => g.room)).toContain('kitchen');   // still among the open rooms, where it was
    tr.reset();
    expect(by(tr.mark(run(s)), 'binary_sensor.kitchen_window').resolved).toBeUndefined();
  });

  test('navigation is data: items carry a locate target, the evaluator has no way to call a service', () => {
    const it = by(run(), 'binary_sensor.kitchen_window');
    expect(it.locate).toEqual({ room: 'kitchen', entity: 'binary_sensor.kitchen_window' });
    const src = readFileSync(join(dir!, 'home-studio-rounds-core.js'), 'utf8');
    expect(src).not.toMatch(/callService|callApi|fetch\(|import /);
  });

  test('presets: invalid input is dropped with errors, nothing throws', () => {
    const { preset: p, errors } = core.normalizePreset({ kind: 'party', items: [{ entity: 'nope' }, { entity: 'light.a' }, { entity: 'light.a' }] });
    expect(p.kind).toBe('leaving');
    expect(p.items.length).toBe(1);
    expect(errors.length).toBe(3);
    expect(core.normalizePreset(null).preset.items).toEqual([]);
    expect(core.leavingHomePreset(fx.items).id).toBe('leaving-home');
    expect(core.ROUNDS_PRESET_FIELDS.layer).toBe('rounds');
  });

  test('suggestItems offers entities that have an expectation', () => {
    const s = core.suggestItems('leaving', fx.states, () => 'x').map((i: any) => i.entity).sort();
    expect(s).toContain('light.garage');
    expect(s).toContain('lock.front_door');
  });
});
