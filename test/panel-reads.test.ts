// The services that only answer, inside Home Assistant's panel (#988): the editor's side (createPanelLive, panelEnergy)
// and the panel's (createPanelReads), joined by an in-process panel. The refusals through the panel's own file are in
// ha-home-studio's tests/test_panel_live.py.
import { describe, expect, test } from 'bun:test';
import { createPanelLive, panelEnergy, panelFeatures } from '../src/app/ha-panel-live.ts';
import { createPanelReads } from '../src/ha/panel-reads.ts';
import { createStateWatch, type StateWatch } from '../src/ha/panel-live.ts';
import { HostError } from '../src/ha/panel-channel.ts';
import { robotReads } from '../src/core/response-services.ts';

const TWIN = { rooms: [], robots: [{ id: 'mower', kind: 'mower', floor: 'site', entity: 'lawn_mower.meadow', track: { source: 'mammotion' } }] };
const RAW = { site: { outdoor: [{ entity: 'lawn_mower.meadow', track: { source: 'mammotion' } }, { entity: 'lawn_mower.new', track: { source: 'mammotion' } }] } };
const MAP = 'mammotion.get_geojson@lawn_mower.meadow';
const PREFS = { energy_sources: [{ type: 'grid', stat_energy_from: 'sensor.bought', entity_energy_price: 'sensor.price' }], device_consumption: [] };

/** The panel; time goes by hand in what it asks. */
function panel(o: { admin?: boolean; features?: string[]; twin?: any; state?: string; services?: any } = {}) {
  const sent: any[] = [], ops: [string, any][] = [], pushes = new Set<(m: any) => void>(), timers = new Map<number, { f: () => void; at: number }>();
  let t = Date.parse('2026-12-30T10:00:00Z'), n = 0;
  const st = (id: string, state: string) => ({ entity_id: id, state, attributes: {}, last_changed: 'a', last_updated: 'a' });
  const hass: any = {
    user: { is_admin: o.admin ?? true }, states: { 'lawn_mower.meadow': st('lawn_mower.meadow', o.state ?? 'mowing'), 'sensor.price': st('sensor.price', '1.2') }, entities: { 'sensor.price': { platform: 'nordpool' } },
    services: o.services ?? { mammotion: { get_geojson: {} }, nordpool: { get_prices_for_date: {} } },
    callWS: async (m: any) => { sent.push(m); return m.type === 'call_service' ? { response: { n: sent.length } } : { platform: 'nordpool', config_entry_id: 'abcdefgh1234' }; },
  };
  const post = (m: any) => { for (const f of [...pushes]) f(structuredClone(m)); };
  const box = { twin: o.twin ?? TWIN };
  const reads = createPanelReads({ hass: () => hass, twin: async () => box.twin, now: () => t, later: (f, ms) => { timers.set(++n, { f, at: t + ms }); return n; }, cancel: (i) => timers.delete(i) });
  const slots: Record<string, StateWatch | null> = {};
  const request = (async (op: string, b: any = {}) => {
    ops.push([op, b]);
    const slot = b.part ?? '';
    if (op === 'features') return { features: o.features ?? ['watch', 'reads'] };
    if (op === 'user') return hass.user;
    if (op === 'watch') { if (slots[slot]) reads.drop(slots[slot]!.watch); return (slots[slot] = createStateWatch({ watch: b.watch, entities: b.entities, post, throttleMs: 0 })).start(hass.states); }
    if (op === 'unwatch') { reads.drop(b.watch); slots[slot] = null; return null; }
    if (op === 'reads') return reads.set(b.watch, b.reads, post, () => Object.values(slots).some((w) => w?.watch === b.watch));
    if (op === 'ws' && b.msg.type === 'energy/get_prefs') { reads.prefs(PREFS); return PREFS; }
    throw new HostError('unknown', op);
  }) as any;
  const go = async (ms: number) => {
    const end = t + ms;
    for (;;) {
      await new Promise((r) => setTimeout(r));
      const next = [...timers].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      timers.delete(next[0]); t = Math.max(t, next[1].at); next[1].f();
    }
    t = end;
  };
  return { request, onPush: (f: any) => { pushes.add(f); return () => { pushes.delete(f); }; }, hass, sent, ops, box, slots, go, timers, asked: () => sent.filter((m) => m.type === 'call_service').length, did: (op: string) => ops.filter(([x]) => x === op).map(([, b]) => b) };
}
const follow = (p: ReturnType<typeof panel>) => { const has = panelFeatures(p.request); return createPanelLive({ request: p.request, onPush: p.onPush, reads: () => has('reads') }); };

describe('a robot\'s map in the panel', () => {
  test('the answer reaches the viewer\'s source; the interval holds; what is no longer shown is not asked', async () => {
    const p = panel(), live = follow(p), data: any[] = [];
    live.onData((r) => data.push(r));
    live.setScope('h', ['lawn_mower.meadow'], [{ service: 'mammotion.get_geojson', entity: 'lawn_mower.meadow' }]);
    await p.go(10);
    expect(live.answers!()).toEqual({ [MAP]: { at: expect.any(String), response: { n: 1 } } });
    await p.go(4 * 60_000);
    expect(p.asked()).toBe(1);
    await p.go(60_000);
    expect(p.asked()).toBe(2);
    // the layer is switched off: the states' watch goes on, nothing is asked, no timer is left
    live.setScope('h', ['lawn_mower.meadow'], []);
    await p.go(3_600_000);
    expect([p.asked(), p.did('watch').length, p.timers.size, live.status, live.answers!()]).toEqual([2, 1, 0, 'live', {}]);
    // on again at once: the last answer, and no question before its time
    live.setScope('h', ['lawn_mower.meadow'], [{ service: 'mammotion.get_geojson', entity: 'lawn_mower.meadow' }]);
    await p.go(1);
    expect(Object.keys(live.answers!())).toEqual([MAP]);
    live.close();
    await p.go(3_600_000);
    expect([p.asked(), p.timers.size]).toEqual([3, 0]);
    expect(data.every((r) => r.key === MAP)).toBe(true);
  });
  test('a robot that is only in the draft is told as not published; the other one is asked all the same', async () => {
    const p = panel(), live = follow(p), data: any[] = [];
    live.onData((r) => data.push([r.key, r.code ?? r.response]));
    live.setScope('h', [], robotReads(RAW).filter((r) => r.service === 'mammotion.get_geojson'));
    await p.go(10);
    expect(data.sort()).toEqual([[MAP, { n: 1 }], ['mammotion.get_geojson@lawn_mower.new', 'not_published']]);
    live.close();
  });
  test('an older panel is never sent `reads`, and Live is as before', async () => {
    const p = panel({ features: ['watch', 'service'] }), live = follow(p);
    live.setScope('h', ['lawn_mower.meadow'], [{ service: 'mammotion.get_geojson', entity: 'lawn_mower.meadow' }]);
    await p.go(10);
    expect([p.did('reads'), live.status, p.sent]).toEqual([[], 'live', []]);
    live.close();
  });
  test('the connection drops: nothing is asked until it is back', async () => {
    const p = panel(), live = follow(p);
    live.setScope('h', [], [{ service: 'mammotion.get_geojson', entity: 'lawn_mower.meadow' }]);
    p.hass.connected = false;
    await p.go(3_600_000);
    expect(p.asked()).toBe(0);
    live.close();
  });
});

describe('energy in the panel', () => {
  const price = [{ service: 'nordpool.get_prices_for_date', entity: 'sensor.price', day: '2026-12-30' }];
  test('the settings are read, then a watch beside Live\'s with the prices of the settings\' sensor', async () => {
    const p = panel(), main = follow(p), e = panelEnergy(p.request, p.onPush);
    main.setScope('h', ['lawn_mower.meadow']);
    expect(e.live()).toBeNull();                                  // not before it is known what the panel can
    expect((await e.settings())!.grid[0]!.price).toBe('sensor.price');
    const own = e.live()!;
    own.setScope('h', ['sensor.price'], price);
    await p.go(10);
    expect(Object.keys(own.snapshot())).toEqual(['sensor.price']);
    expect(p.sent.at(-1)).toMatchObject({ domain: 'nordpool', service: 'get_prices_for_date', service_data: { date: '2026-12-30' }, return_response: true });
    expect(Object.keys(own.answers!())).toEqual(['nordpool.get_prices_for_date@sensor.price@2026-12-30']);
    own.close();
    await p.go(3_600_000 * 3);
    expect([main.status, !!p.slots[''], p.slots.energy, p.asked()]).toEqual(['live', true, null, 1]);
    expect(p.did('ws').map((b) => b.msg)).toEqual([{ type: 'energy/get_prefs' }]);
    main.close();
  });
  test('whoever is not an administrator: no settings, no second watch', async () => {
    const p = panel({ admin: false }), e = panelEnergy(p.request, p.onPush);
    expect([await e.settings(), e.live()]).toEqual([null, null]);
    expect(p.did('ws')).toEqual([]);
  });
  test('an older panel: the settings, and no second watch that would end Live\'s', async () => {
    const p = panel({ features: ['watch'] }), e = panelEnergy(p.request, p.onPush);
    expect([!!(await e.settings()), e.live()]).toEqual([true, null]);
  });
});
