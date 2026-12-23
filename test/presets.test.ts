// L9 saved views: the pure preset model of the card (home-studio-presets-core.js), on the public L1 and L3 fixtures.
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const tails = ['ha-home-studio', 'ha-house3d'].map((r) => `${r}/custom_components/home_studio/frontend`);
const dir = [process.env.HOME_STUDIO_FRONTEND, ...tails.map((t) => join(homedir(), 'Projects', t)), ...tails.map((t) => join(import.meta.dir, '../..', t))]
  .find((d) => d && existsSync(join(d, 'home-studio-presets-core.js')));
const fx = JSON.parse(readFileSync(join(import.meta.dir, 'fixtures/rounds/states.json'), 'utf8'));
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

(dir ? describe : describe.skip)('saved views (presets core)', async () => {
  const core: any = dir ? await import(join(dir, 'home-studio-presets-core.js')) : {};
  const rounds: any = dir ? await import(join(dir, 'home-studio-rounds-core.js')) : {};
  const plan: any = dir ? await import(join(dir, 'home-studio-liveplan-core.js')) : {};
  const leaving = () => core.leavingHomeView(fx.items);

  test('Leaving home from the L1 and L3 fixtures: valid, and its parts are valid L1 and L3 presets', () => {
    const v = leaving();
    expect(core.validateView(v)).toEqual([]);
    expect(v).toMatchObject({ version: 2, id: 'leaving-home', name: 'Leaving home', representation: 'list', layer: 'openings', labels: 'exceptions' });
    expect(v.rounds.items.map((i: any) => i.entity)).toEqual(fx.items.map((i: any) => i.entity));
    const rp = core.toRoundsPreset(v), pp = core.toPlanPreset(v);
    expect(rounds.normalizePreset(rp).errors).toEqual([]);
    expect(rounds.normalizePreset(rp).preset).toEqual(rp);
    expect(plan.normalizePlanPreset(pp).errors).toEqual([]);
    expect(plan.normalizePlanPreset(pp).preset).toEqual(pp);
    for (const k of plan.LIVEPLAN_PRESET_FIELDS.shared) { expect(k in rp).toBe(true); expect(k in pp).toBe(true); }
    // the checklist inside the view says what L3 says on the same states
    const r = rounds.evaluate(rp, fx.states, { now: Date.parse(fx.now) });
    expect(r.counts).toEqual({ ok: 3, exception: 2, unknown: 1, missing: 0, stale: 0 });
    expect(v.actions[0]).toMatchObject({ service: 'lock.lock', entity: 'lock.front_door', confirm: true });
  });

  test('round trip: normalize, export, import give the same views', () => {
    const v = leaving();
    expect(core.normalizeView(v).view).toEqual(v);
    expect(core.normalizeView(JSON.parse(JSON.stringify(v))).view).toEqual(v);
    const views = [v, core.newView('Upstairs climate', [v.id], { representation: 'plan', layer: 'climate', scope: { floors: ['upper'], rooms: [] } })];
    const back = core.importViews(core.exportViews(views));
    expect(back.errors).toEqual([]);
    expect(back.views).toEqual(views);
    expect(JSON.parse(core.exportViews(views))).toMatchObject({ format: 'home-studio-views', version: 2 });
    // also a bare list, one view, and a card config with views:
    expect(core.importViews(JSON.stringify(views)).views).toEqual(views);
    expect(core.importViews(JSON.stringify(v)).views).toEqual([v]);
    expect(core.importViews({ type: 'custom:home-studio-card', views }).views).toEqual(views);
    expect(core.importViews('{nope').errors[0].message).toMatch(/not JSON/);
  });

  test('migration: a version 1 Rounds preset and a version 1 live plan preset', () => {
    const r1 = { version: 1, id: 'leaving', name: 'Leaving home', kind: 'leaving', rooms: ['kitchen', 'office'], stale_after_min: 30, items: fx.items };
    const { view, errors, from } = core.normalizeView(r1);
    expect(from).toBe(1);
    expect(errors).toEqual([]);
    expect(view).toMatchObject({ version: 2, id: 'leaving', representation: 'list', scope: { rooms: ['kitchen', 'office'] }, rounds: { kind: 'leaving', stale_after_min: 30 } });
    expect(core.toRoundsPreset(view)).toEqual(rounds.normalizePreset(r1).preset);

    const p1 = { version: 1, id: 'live-plan', name: 'Live plan', representation: 'plan', layer: 'openings', floor: 'upper', rooms: [], pinned: ['lock.front_door'], labels: 'all', control: false };
    const m = core.normalizeView(p1);
    expect(m.errors).toEqual([]);
    expect(m.view).toMatchObject({ representation: 'plan', layer: 'openings', camera: { floor: 'upper' }, pinned: ['lock.front_door'], labels: 'all' });
    expect(core.toPlanPreset(m.view)).toEqual(plan.normalizePlanPreset(p1).preset);
    // a newer version is read as well as it can be, and says so
    expect(core.normalizeView({ ...leaving(), version: 3 }).errors[0].path).toBe('version');
  });

  test('an existing 3D-Hem card config: read as views, never changed', () => {
    const config = { type: 'custom:home-studio-card', floor: 'ground', start: { phone: 'ground' },
      rounds: [{ id: 'leaving', name: 'Leaving home', kind: 'leaving', items: fx.items }], live_plan: { layer: 'openings' } };
    const before = clone(config);
    const views = core.viewsFromCardConfig(config);
    expect(config).toEqual(before);
    expect(views.map((v: any) => [v.id, v.representation])).toEqual([['leaving', 'list'], ['live-plan', 'plan']]);
    expect(core.viewsFromCardConfig({ type: 'custom:home-studio-card' })).toEqual([]);
    expect(core.viewsFromCardConfig({ views: [leaving()] })).toEqual([leaving()]);
    // and a view becomes the card's own options again
    const cc = core.toCardConfig(leaving());
    expect(Object.keys(cc).sort()).toEqual(['live_plan', 'rounds']);
    expect(cc.rounds[0].kind).toBe('leaving');
  });

  test('validation says where the problem is', () => {
    const bad = { version: 2, name: 'Bad', representation: 'globe', layer: 'heat', labels: 'loud',
      camera: { floor: 'ground', target: [1, 2], dist: -1 }, scope: { floors: [3], rooms: ['kitchen'] },
      filters: [{ domain: 'Light!' }, {}, { domain: 'light', state: 'on', colour: 'red' }],
      pinned: ['not an entity'], cards: [{ title: 'no type' }, { type: 'entities', entities: [] }],
      actions: [{ label: 'Two', view: 'a', navigate: '/b' }, { label: 'Lock', service: 'lock', entity: 'lock.x' }, { label: 'Go', navigate: '/lovelace/0' }],
      rounds: { kind: 'leaving', items: [{ entity: 'nope' }] } };
    const { view, errors } = core.normalizeView(bad);
    const paths = errors.map((e: any) => e.path);
    for (const p of ['representation', 'layer', 'labels', 'camera.target', 'camera.dist', 'scope.floors[0]', 'filters[0].domain', 'filters[1]',
                     'filters[2].colour', 'pinned[0]', 'cards[0]', 'actions[0]', 'actions[1].service', 'rounds.items[0]']) expect(paths).toContain(p);
    expect(view.representation).toBe('3d');
    expect(view.filters.map((f: any) => f.domain)).toEqual(['light']);
    expect(view.cards.length).toBe(1);
    expect(view.actions.map((a: any) => a.navigate)).toEqual(['/lovelace/0']);
    expect(core.normalizeView(null).view.name).toBe('View');
    expect(core.normalizeView({ version: 2, name: 'L', representation: 'list' }).errors.map((e: any) => e.path)).toContain('rounds');
  });

  test('stable ids: a rename keeps the id, a duplicate gets its own, reorder and remove keep the rest', () => {
    let views = [leaving()];
    views = core.renameView(views, 'leaving-home', 'Off to work');
    expect(views[0]).toMatchObject({ id: 'leaving-home', name: 'Off to work' });
    expect(core.normalizeView(views[0]).view.id).toBe('leaving-home');
    expect(core.importViews(core.exportViews(views)).views[0].id).toBe('leaving-home');
    views = core.duplicateView(views, 'leaving-home');
    expect(views.map((v: any) => v.id)).toEqual(['leaving-home', 'off-to-work-copy']);
    views = core.duplicateView(views, 'leaving-home', 'Off to work (copy)');
    expect(views.map((v: any) => v.id)).toEqual(['leaving-home', 'off-to-work-copy-2', 'off-to-work-copy']);
    views = core.moveView(views, 'off-to-work-copy', 0);
    expect(views.map((v: any) => v.id)).toEqual(['off-to-work-copy', 'leaving-home', 'off-to-work-copy-2']);
    expect(core.removeView(views, 'leaving-home').map((v: any) => v.id)).toEqual(['off-to-work-copy', 'off-to-work-copy-2']);
    // filter, card and action ids survive edits of their labels
    const v = leaving();
    v.filters[0].label = 'Anything open'; v.actions[0].label = 'Lock up';
    const n = core.normalizeView(v).view;
    expect([n.filters[0].id, n.actions[0].id, n.cards[0].id]).toEqual(['open-or-on', 'lock-front-door', 'doors']);
    expect(core.slug('Ränta & Ö')).toBe('ranta-o');
    expect(core.uniqueId('Leaving home', ['leaving-home'])).toBe('leaving-home-2');
  });

  test('missing targets and invalid filters fall back to the last working view', () => {
    const good = leaving();
    const ctx = { floors: ['ground', 'upper'], rooms: ['kitchen', 'garage', 'office'], entities: fx.states, views: ['leaving-home'] };
    expect(core.missingTargets(good, ctx).map((p: any) => p.path)).toEqual([]);
    const lost = { ...good, scope: { floors: ['attic'], rooms: ['kitchen'] } };
    expect(core.missingTargets(core.normalizeView(lost).view, ctx).map((p: any) => p.path)).toEqual(['scope.floors[0]']);
    let r = core.pickWorking(lost, good, ctx);
    expect(r.recovered).toBe(true);
    expect(r.view).toEqual(good);
    r = core.pickWorking({ ...good, filters: [{ domain: 7 }] }, good, ctx);
    expect(r.recovered).toBe(true);
    expect(r.problems[0].path).toBe('filters[0].domain');
    r = core.pickWorking({ ...good, name: 'Renamed' }, good, ctx);
    expect(r.recovered).toBe(false);
    expect(r.view.name).toBe('Renamed');
    // without a working view there is nothing to go back to: show it, with its problems
    expect(core.pickWorking(lost, null, ctx)).toMatchObject({ recovered: false });
    // a missing entity in the checklist is shown as missing by Rounds, not a reason to switch views
    const gone = clone(fx.states); delete gone['lock.front_door'];
    expect(core.pickWorking(good, null, { ...ctx, entities: gone }).problems).toEqual([]);
  });

  test('a filter such as outdoor lights currently on', () => {
    const { view } = core.normalizeView({ version: 2, name: 'Outdoor lights', filters: [{ label: 'Outdoor lights on', domain: 'light', state: ['on'], floors: ['outdoor'] }] });
    const f = view.filters[0];
    expect(f.id).toBe('f');
    const floorOf = (e: string) => (e === 'light.garage' ? 'outdoor' : 'ground');
    expect(core.matchFilter(f, 'light.garage', fx.states['light.garage'], undefined, floorOf)).toBe(true);
    expect(core.matchFilter(f, 'light.living_room', fx.states['light.living_room'], undefined, floorOf)).toBe(false);
    expect(core.matchFilter(f, 'lock.front_door', fx.states['lock.front_door'], undefined, () => 'outdoor')).toBe(false);
  });
});
