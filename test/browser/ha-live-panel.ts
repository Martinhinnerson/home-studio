// Render · Live inside Home Assistant's panel (#658): the built editor in the panel's iframe, with no dev server
// behind it. A stand-in for the panel page holds a fake `hass` and answers the panel protocol as ha-home-studio's
// home-studio-panel.js does, running src/ha/panel-live.ts (the same watch logic that file mirrors).
// Live shows a lamp on, a state change turns it off, control is off by default; enabled (an admin, the address typed)
// a tap calls hass.callService; leaving Live ends the watch; a non-admin only observes; playback reads the history
// through the panel; the token never reaches the iframe.
// bun test/browser/ha-live-panel.ts (installed Chrome or CHROME_PATH). Never a real Home Assistant.
import { strict as assert } from 'node:assert';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Frame } from 'playwright-core';
import { chromium, deadline, track, type Page } from './guard.ts';
import { builtLive } from './build.ts';
import { loadHouse } from '../../src/core/index.ts';
import { build } from '../../src/build.ts';

deadline(240_000);
const FRONT = 'ha-home-studio/custom_components/home_studio/frontend';

const root = join(import.meta.dir, '../..');
const out = mkdtempSync(join(tmpdir(), 'hs-livepanel-'));
track(() => rmSync(out, { recursive: true, force: true }));
const built = Bun.spawnSync([process.execPath, 'build', 'src/app/index.html', 'src/app/build-worker.ts', 'src/ha/panel-host.ts', '--outdir', join(out, 'studio'),
  '--target', 'browser', '--splitting', '--entry-naming', '[name].[ext]'], { cwd: root });
assert.equal(built.exitCode, 0, built.stderr.toString());
const builtPanel = Bun.spawnSync([process.execPath, 'build', 'src/ha/panel-live.ts', '--outdir', join(out, 'panel'), '--target', 'browser'], { cwd: root });
assert.equal(builtPanel.exitCode, 0, builtPanel.stderr.toString());

const HOUSE = readFileSync(join(root, 'test/fixtures/live/house.yaml'), 'utf8');
const TOKEN = 'panel-session-token-658';

// The panel page: hass (its states replaced on every change, as Home Assistant does), and the panel protocol.
const PANEL = `<!doctype html><title>panel</title><iframe id="f" src="/studio/index.html?host=ha" style="width:1400px;height:850px;border:0"></iframe>
<script type="module">
import { createStateWatch, serviceAllowed } from '/panel/panel-live.js';
const f = document.getElementById('f');
const at = new Date().toISOString();
const st = (id, state, attributes = {}) => ({ entity_id: id, state, attributes, last_changed: at, last_updated: at, context: { id: 'c' } });
const hass = window.hass = {
  connected: true, user: { name: 'Owner', is_admin: true }, auth: { data: { access_token: ${JSON.stringify(TOKEN)} } },
  states: {
    'light.living_room_ceiling': st('light.living_room_ceiling', 'on', { friendly_name: 'Living room ceiling', brightness: 255 }),
    'light.kitchen_spots': st('light.kitchen_spots', 'off'),
    'binary_sensor.front_door': st('binary_sensor.front_door', 'off', { device_class: 'door' }),
    'binary_sensor.hall_motion': st('binary_sensor.hall_motion', 'on', { device_class: 'motion' }),
    'sensor.kitchen_temperature': st('sensor.kitchen_temperature', '21.5', { unit_of_measurement: '°C', device_class: 'temperature' }),
    'sensor.house_power': st('sensor.house_power', '1840', { unit_of_measurement: 'W', device_class: 'power' }),
    'switch.plug': st('switch.plug', 'off'),
    'sun.sun': st('sun.sun', 'above_horizon', { elevation: 20, azimuth: 180 }),
    'weather.home': st('weather.home', 'cloudy', { temperature: 3 }),
  },
  calls: [],
  async callService(domain, service, data) {
    hass.calls.push({ domain, service, data });
    if (domain === 'light' && service === 'toggle') window.setState(data.entity_id, hass.states[data.entity_id].state === 'on' ? 'off' : 'on');
  },
};
window.ops = []; window.posted = [];
let watch = null;
const post = (body) => { window.posted.push(JSON.stringify(body)); f.contentWindow.postMessage(body, location.origin); };
// what Home Assistant's set hass brings the panel: a new states object, with a new object for the changed state
window.setState = (id, state, attributes) => {
  const now = new Date().toISOString();
  hass.states = { ...hass.states, [id]: { ...hass.states[id], state, attributes: attributes ?? hass.states[id].attributes, last_changed: now, last_updated: now } };
  watch?.update(hass.states, hass.connected !== false);
};
let draft = ${JSON.stringify({ text: HOUSE, revision: 1, saved_at: 'x', source: 'draft' })};
addEventListener('message', async (e) => {
  const m = e.data;
  if (e.source !== f.contentWindow || m?.hs !== 'req') return;
  window.ops.push(m.op);
  const reply = (body) => post({ hs: 'res', id: m.id, ...body });
  try {
    let result = null;
    if (m.op === 'hello') result = { narrow: false };
    else if (m.op === 'features') result = { features: ['watch', 'service'] };
    else if (m.op === 'user') result = { name: hass.user.name, is_admin: !!hass.user.is_admin };
    else if (m.op === 'watch') { watch?.stop(); watch = null; watch = createStateWatch({ watch: m.watch, entities: m.entities, post }); result = watch.start(hass.states); }
    else if (m.op === 'unwatch') { if (watch?.watch === String(m.watch)) { watch.stop(); watch = null; } }
    else if (m.op === 'service') {
      if (!hass.user.is_admin) throw Object.assign(new Error('only administrators can control devices from Home Studio'), { code: 'not_admin' });
      const why = serviceAllowed(watch?.scope ?? null, m.domain, m.service, m.data, hass.states);
      if (why) throw Object.assign(new Error(why), { code: 'refused' });
      await hass.callService(m.domain, m.service, m.data);
    } else if (m.op === 'ws') {
      const t = m.msg.type;
      if (t === 'home_studio/studio/draft') result = draft;
      else if (t === 'get_config') result = { location_name: 'Test home', time_zone: 'Europe/Stockholm' };
      else if (t === 'get_states') result = Object.values(hass.states);
      else if (t === 'config/area_registry/list') result = [{ area_id: 'living_room', name: 'Living room' }, { area_id: 'kitchen', name: 'Kitchen' }];
      else if (t === 'config/entity_registry/list') result = [{ entity_id: 'light.living_room_ceiling', area_id: 'living_room' }];
      else if (t === 'config/device_registry/list') result = [];
      else if (t === 'history/history_during_period') {
        window.historyAsked = m.msg;
        const s = Date.parse(m.msg.start_time) / 1000;
        result = Object.fromEntries(m.msg.entity_ids.map((id) => [id, [{ s: id === 'light.living_room_ceiling' ? 'off' : hass.states[id]?.state ?? 'unknown', lu: s + 60 }]]));
      } else throw Object.assign(new Error('not faked: ' + t), { code: 'unknown_command' });
    } else throw Object.assign(new Error('unknown request ' + m.op), { code: 'unknown' });
    reply({ ok: true, result });
  } catch (err) { reply({ ok: false, error: { code: err.code || 'error', message: err.message } }); }
});
window.watching = () => watch?.watch ?? null;
</script>`;

// The second part (#988) runs the integration's own panel (HOME_STUDIO_FRONTEND, or the checkout beside this one) with
// house-live.js built from this source: a mower, a price and what the logbook says, asked for by the panel itself.
const frontend = [process.env.HOME_STUDIO_FRONTEND, join(root, '..', FRONT), join(homedir(), 'Projects', FRONT)].find((d) => d && existsSync(join(d, 'home-studio-panel.js')) && readFileSync(join(d, 'home-studio-panel.js'), 'utf8').includes('createPanelReads'));
const shots = process.env.KEEP_PNG;
const robot = (name: string, at: number[], id: string) => `    - {type: box, kind: mower, name: ${name}, at: [${at}], size: [0.6, 0.6, 0.3], entity: lawn_mower.${id}, track: {source: mammotion, position: device_tracker.${id}}}\n`;
const home = (robots: string) => `house: Panel test
site:
  plot: [-6, -10, 24, 14]
  ground: lawn
  geo: {lat: 59.0, lon: 18.0}
  outdoor:
${robots}floors:
  - id: ground
    z: 0
    height: 2.5
    walls: [{from: [0, 0], to: [10, 0]}, {from: [10, 0], to: [10, 8]}, {from: [10, 8], to: [0, 8]}, {from: [0, 8], to: [0, 0]}]
    rooms:
      - {key: living, name: Living room, area: living, rects: [[0, 0, 10, 8]], floor: wood_floor}
    lamps:
      - {entity: light.sofa, name: Sofa lamp, at: [3, 4], h: 1.2, type: pendant}
`;
const MEADOW = robot('Meadow', [11.2, 2], 'meadow'), ORCHARD = robot('Orchard', [13, 6], 'orchard');
const answers = Object.fromEntries((['map', 'path', 'progress'] as const).map((n) => [n, JSON.parse(readFileSync(join(root, `test/fixtures/robots/mammotion-${n}.json`), 'utf8'))]));
const published = frontend ? (await build(loadHouse(home(MEADOW), { dir: root, lenient: true }).house, { readFile: async (p) => new Uint8Array(await Bun.file(join(root, p)).arrayBuffer()), now: new Date('2026-01-01T12:00:00Z') })).twin : null;
const live = frontend ? builtLive() : '';
const REAL = `<!doctype html><meta name="viewport" content="width=device-width"><style>body{margin:0}</style><script type="module">
import '/front/home-studio-panel.js';
const q = new URLSearchParams(location.search), H = 3600e3, iso = (ms) => new Date(ms).toISOString(), t0 = Date.now();
if (q.get('lang')) localStorage.setItem('home-studio:language', q.get('lang'));
const st = (id, state, attributes = {}) => ({ entity_id: id, state: String(state), attributes, last_changed: iso(t0 - 60e3), last_updated: iso(t0 - 60e3), context: { id: 'c1', parent_id: null, user_id: 'user-anna' } });
const gps = (id, x) => st(id, 'home', { source_type: 'gps', latitude: 59 - 1 / 111412, longitude: 18 + x / 57470, gps_accuracy: 0.05 });
const list = [st('sun.sun', 'above_horizon', { elevation: 35, azimuth: 190 }), st('light.sofa', 'on', { friendly_name: 'Sofa lamp', brightness: 180 }), st('person.anna', 'home', { friendly_name: 'Anna', user_id: 'user-anna' }),
  st('scene.dinner', 'unknown', { friendly_name: 'Dinner' }),
  st('lawn_mower.meadow', 'mowing', { friendly_name: 'Meadow' }), gps('device_tracker.meadow', 14.75), st('lawn_mower.orchard', 'mowing'), gps('device_tracker.orchard', 13),
  st('sensor.grid_power', 1500, { unit_of_measurement: 'W', device_class: 'power' }), st('sensor.solar_power', 2100, { unit_of_measurement: 'W', device_class: 'power' }), st('sensor.price', 1.25, { unit_of_measurement: 'SEK/kWh' })];
const reg = { 'light.sofa': { area_id: 'living' }, 'scene.dinner': { area_id: 'living' }, 'sensor.price': { platform: 'nordpool' } };
window.asked = []; window.ws = []; window.calls = []; window.posted = [];
let hass = { language: 'en', connected: true, user: { id: 'u', name: 'Anna', is_admin: q.get('admin') !== 'no' }, auth: { data: { access_token: ${JSON.stringify(TOKEN)} } }, config: { time_zone: 'Europe/Stockholm' },
  states: Object.fromEntries(list.map((s) => [s.entity_id, s])), entities: reg, devices: {},
  services: { mammotion: { get_geojson: {}, get_mow_path_geojson: {}, get_mow_progress_geojson: {} }, nordpool: { get_prices_for_date: {} }, lawn_mower: { start_mowing: {}, pause: {}, dock: {} } },
  callService: async (...a) => { window.calls.push(a); },
  callWS: async (m) => {
    const t = m.type;
    if (t === 'call_service') {
      window.asked.push(m);
      if (!m.return_response) throw new Error('a service without an answer');
      if (m.domain === 'nordpool') { const from = Date.parse(m.service_data.date + 'T00:00:00+01:00'); return { response: { SE3: Array.from({ length: 24 }, (_, i) => ({ start: iso(from + i * H), end: iso(from + (i + 1) * H), price: 600 + (i % 6) * 250 })) } }; }
      return { response: (${JSON.stringify(answers)})[({ get_geojson: 'map', get_mow_path_geojson: 'path', get_mow_progress_geojson: 'progress' })[m.service]] };
    }
    window.ws.push(t);
    if (t === 'home_studio/studio/draft') return { text: ${JSON.stringify(home(MEADOW + ORCHARD))}, revision: 1, saved_at: 'x', source: 'draft' };
    if (t === 'get_config') return { location_name: 'Test home', time_zone: 'Europe/Stockholm' };
    if (t === 'get_states') return Object.values(hass.states);
    if (t === 'config/area_registry/list') return [{ area_id: 'living', name: 'Living room' }];
    if (t === 'config/entity_registry/list') return Object.entries(reg).map(([entity_id, r]) => ({ entity_id, ...r }));
    if (t === 'config/device_registry/list') return [];
    if (t === 'config/entity_registry/get') return { platform: 'nordpool', config_entry_id: '01nordpoolentry0000000000' };
    if (t === 'energy/get_prefs') return { energy_sources: [{ type: 'grid', stat_energy_from: 'sensor.grid_energy', stat_rate: 'sensor.grid_power', entity_energy_price: 'sensor.price' }, { type: 'solar', stat_energy_from: 'sensor.solar_energy', stat_rate: 'sensor.solar_power' }], device_consumption: [] };
    if (t === 'history/history_during_period') return Object.fromEntries(m.entity_ids.map((id) => [id, id === 'light.sofa' ? [{ s: 'off', lu: (t0 - 5 * H) / 1000 }, { s: 'on', lu: (t0 - 60e3) / 1000 }] : [{ s: hass.states[id]?.state ?? 'unknown', lu: (t0 - 5 * H) / 1000 }]]));
    if (t === 'logbook/get_events') return m.entity_ids?.includes('light.sofa') ? [{ when: (t0 - 60e3) / 1000, entity_id: 'light.sofa', state: 'on', context_user_id: 'user-anna' }] : [];
    if (t === 'trace/contexts') return {};
    throw Object.assign(new Error('not faked: ' + t), { code: 'unknown_command' });
  } };
const p = window.panel = document.createElement('home-studio-panel');
const post = p._post.bind(p);
p._post = (body, x) => { window.posted.push(JSON.stringify(body)); post(body, x); };
window.setState = (id, state, attributes = {}) => { hass = { ...hass, states: { ...hass.states, [id]: { ...st(id, state, { ...hass.states[id].attributes, ...attributes }), last_updated: iso(Date.now()) } } }; p.hass = hass; };
p.hass = hass; p.narrow = innerWidth < 600; p.panel = { config: { studio_url: '/studio/index.html' } };
document.body.append(p);
</script>`;

const server = track(Bun.serve({
  port: 0, hostname: '127.0.0.1',
  async fetch(req) {
    const path = decodeURIComponent(new URL(req.url).pathname);
    if (path === '/') return new Response(PANEL, { headers: { 'content-type': 'text/html' } });
    if (path === '/real') return new Response(REAL, { headers: { 'content-type': 'text/html' } });
    if (path === '/home_studio_house/twin.json') return Response.json(published);
    if (path === '/front/vendor/house-live.js') return new Response(Bun.file(live), { headers: { 'content-type': 'text/javascript' } });
    if (path === '/front/home-studio-panel.js') return new Response(Bun.file(join(frontend!, 'home-studio-panel.js')), { headers: { 'content-type': 'text/javascript' } });
    if (path.includes('..')) return new Response('not found', { status: 404 });
    if (path.startsWith('/api/')) return new Response('no dev server here', { status: 404 });
    if (path.startsWith('/panel/')) return new Response(Bun.file(join(out, path)), { headers: { 'content-type': 'text/javascript' } });
    if (!path.startsWith('/studio/')) return new Response('not found', { status: 404 });
    const file = Bun.file(join(out, path));
    if (!(await file.exists())) return new Response('not found', { status: 404 });
    if (path === '/studio/index.html') return new Response((await file.text()).replace('</body>', '<script type="module" src="panel-host.js"></script></body>'), { headers: { 'content-type': 'text/html' } });
    return new Response(file);
  },
}));

async function realPanel(): Promise<void> {
  if (!frontend) { console.log('the integration\'s own panel: skipped, no ha-home-studio checkout with it (set HOME_STUDIO_FRONTEND)'); return; }
  const errors: string[] = [], KEYS = ['get_geojson', 'get_mow_path_geojson', 'get_mow_progress_geojson'];
  const open = async (o: { admin?: boolean; lang?: string; phone?: boolean } = {}) => {
    const page = await (await browser.newContext(o.phone ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: 'dark' } : { viewport: { width: 1440, height: 900 } })).newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.port}/real?admin=${o.admin === false ? 'no' : 'yes'}&lang=${o.lang ?? 'en'}`);
    await page.waitForFunction(() => !!(document.querySelector('iframe')?.contentWindow as any)?.studio?.ed?.doc, null, { timeout: 60_000 });
    const F = page.frames().find((f) => f.url().includes('/studio/'))!;
    await F.waitForSelector('.ha-host-status', { state: 'attached' });
    await F.evaluate(() => (document.querySelector('#render-button') as HTMLElement).click());
    await F.waitForFunction(() => { const r = (window as any).studio.render; return r.active && r.shown && r.shown === r.draftId(); }, null, { timeout: 60_000 });
    await F.waitForSelector('[data-live=status][data-status=live]', { state: 'attached', timeout: 20_000 });
    return { page, F, P: <T>(f: string) => page.evaluate(f) as Promise<T>, shot: async (name: string) => { if (shots) { await page.waitForTimeout(1200); await page.screenshot({ path: join(shots, name + '.png') }); } } };
  };
  const energy = (F: Frame) => F.evaluate(() => { const r = (window as any).studio.render; r.setLayers([...r.layers, 'energy']); });
  const services = (p: Awaited<ReturnType<typeof open>>) => p.P<string[]>('window.asked.map((m) => m.service)');

  // the mower of the published house: its map and way; the one that is only in the draft is not asked for
  const a = await open();
  await a.page.waitForFunction(() => (window as any).asked.length === 3, null, { timeout: 20_000 });
  assert.deepEqual((await services(a)).sort(), KEYS);
  assert.deepEqual([...new Set(await a.P<string[]>('window.asked.map((m) => JSON.stringify(m.service_data))'))], ['{"entity_id":"lawn_mower.meadow"}']);
  await a.F.waitForFunction(() => { const d = [...(window as any).studio.render.viewer.core._robots.drawn.values()]; return d.some((x: any) => x.bands.driven || x.mown); }, null, { timeout: 20_000 });
  assert.equal((await a.P<string[]>('window.ws')).includes('energy/get_prefs'), false, 'nothing about energy before its layer is on');
  await a.shot('1-robots');

  // energy: the settings once, the sensors the house does not name, and the hours ahead of the settings' price
  await energy(a.F);
  await a.F.waitForSelector('.energy-list .price-strip', { timeout: 20_000 });
  assert.match(await a.F.textContent('.energy-list') ?? '', /1\.5 kW|1500 W/);
  assert.deepEqual((await a.P<any[]>(`window.asked.filter((m) => m.domain === 'nordpool').map((m) => m.service_data.config_entry)`)).filter((x) => x !== '01nordpoolentry0000000000'), []);
  await a.F.evaluate(() => { const r = (window as any).studio.render; r.setLayers(r.layers.filter((l: string) => l !== 'energy')); });
  await a.page.waitForFunction(() => (window as any).panel._energyWatch === null);
  await energy(a.F);
  await a.F.waitForSelector('.energy-list .price-strip', { timeout: 20_000 });
  assert.equal((await a.P<string[]>('window.ws')).filter((t) => t === 'energy/get_prefs').length, 1, 'the settings are read once');
  const days = await a.P<string[]>(`window.asked.filter((m) => m.domain === 'nordpool').map((m) => m.service_data.date)`);
  assert.equal(days.length, new Set(days).size, 'each day once, also when the layer is opened again');
  assert.equal(await a.F.evaluate(() => (window as any).studio.render.live.states.status), 'live', 'Live\'s own watch goes on');
  await a.shot('2-energy');

  // why it changed: a person, by name
  await a.F.evaluate(() => (window as any).studio.render.live.inspect('light.sofa', null));
  await a.F.click('[data-why=ask]');
  await a.F.waitForSelector('[data-why=list] > li[data-why=recorded]:has-text("Anna")');
  await a.shot('3-why');
  assert.deepEqual(await a.P('window.calls'), [], 'nothing is switched');

  // the scenes of the room, as before
  await a.F.evaluate(() => (window as any).studio.render.live.inspect(null, 'floor:ground:living'));
  await a.F.waitForSelector('[data-live=scenes]:has-text("Dinner")');
  // a tap on the floor of a room opens them, in a house without a vacuum too; a room without a scene has no box (#1002)
  await a.F.click('[data-live=inspect-close]');
  await a.F.evaluate(() => (window as any).studio.render.roomTapped('floor:ground:living'));
  await a.F.waitForSelector('[data-live=scenes]:has-text("Dinner")');
  await a.F.evaluate(() => (window as any).studio.render.live.roomTapped('floor:ground:nowhere'));
  assert.equal(await a.F.locator('[data-live=inspect-close]:visible').count(), 0, 'no scene there: no box');

  // leaving Live ends it all
  await a.F.evaluate(() => (window as any).studio.render.setSource('simulated'));
  await a.page.waitForFunction(() => { const p = (window as any).panel; return p._watch === null && p._energyWatch === null && !p._reads.active; });

  // lining up the map of the robot that is not published says why nothing comes
  await a.F.evaluate(() => { const s = (window as any).studio; const id = s.ed.house.site.outdoor.find((d: any) => d.entity === 'lawn_mower.orchard'); void s.alignRobot.start(id.id ?? id.uid); });
  await a.F.waitForSelector('.align-card');
  await a.F.waitForSelector('[data-align=said]:has-text("once the house is published")', { timeout: 15_000 });
  await a.shot('4-align');
  const posted = await a.P<string[]>('window.posted');
  assert.equal(posted.filter((x) => x.includes(TOKEN)).length, 0, 'no token in any message to the editor');
  await a.page.close();

  // not an administrator: as before, nothing is asked and nothing of the settings is read
  const b = await open({ admin: false });
  await energy(b.F);
  await b.F.evaluate(() => (window as any).studio.render.live.inspect('light.sofa', null));
  await b.page.waitForTimeout(1500);
  assert.deepEqual(await b.P('window.asked'), []);
  assert.deepEqual((await b.P<string[]>('window.ws')).filter((t) => /energy|logbook|trace/.test(t)), []);
  assert.equal(await b.F.locator('[data-why]').count(), 0);
  await b.page.close();

  // a mower is sent from the house (#1011): robots are a choice of their own, Pause goes at once, a start asks and is sent once
  const m = await open();
  const mower = (id: string) => m.F.evaluate((id) => (window as any).studio.render.live.inspect(id, null), id);
  const ask = 'dialog[data-robot=ask][open]', sent = () => m.P<any[]>('window.calls.splice(0)');
  await mower('lawn_mower.meadow');
  await m.F.click('[data-live=inspect-enable]');
  await m.F.waitForSelector('dialog[data-live=dialog][open]');
  assert.equal(await m.F.isChecked('[data-live=confirm-robots]'), false);
  await m.F.check('[data-live=confirm-robots]');
  await m.F.fill('[data-live=confirm]', `http://127.0.0.1:${server.port}`);
  await m.F.click('[data-live=confirm-enable]');
  await m.P(`window.setState('lawn_mower.meadow', 'mowing', { supported_features: 7 }); window.setState('lawn_mower.orchard', 'docked', { supported_features: 7 })`);
  await m.F.click('[data-robot=pause]');
  await m.page.waitForFunction('window.calls.length === 1');
  assert.deepEqual(await sent(), [['lawn_mower', 'pause', { entity_id: 'lawn_mower.meadow' }]]);
  await m.P(`window.setState('lawn_mower.meadow', 'paused')`);
  await m.F.click('[data-robot=start_mowing]');
  await m.F.waitForSelector(ask);
  await m.shot('7-robot-ask');
  await m.F.click(`${ask} [data-robot=no]`);
  await m.F.waitForSelector(ask, { state: 'detached' });
  assert.deepEqual(await sent(), [], 'Cancel sends nothing');
  await m.F.click('[data-robot=start_mowing]');
  await m.F.click(`${ask} [data-robot=yes]`);
  await m.page.waitForFunction('window.calls.length === 1');
  await m.F.waitForSelector('[data-robot=outcome][data-outcome=done]');
  assert.deepEqual(await sent(), [['lawn_mower', 'start_mowing', { entity_id: 'lawn_mower.meadow' }]]);
  // one that is only in the draft: the panel goes by the published house, and refuses
  await mower('lawn_mower.orchard');
  await m.F.click('[data-robot=start_mowing]');
  await m.F.click(`${ask} [data-robot=yes]`);
  await m.F.waitForSelector('[data-robot=outcome]:not([data-outcome=done]):not([data-outcome=sending])');
  assert.deepEqual(await sent(), []);
  await m.shot('8-robot-draft');
  await m.page.close();

  // a phone, dark, in Swedish
  const c = await open({ phone: true, lang: 'sv' });
  await energy(c.F);
  await c.F.waitForSelector('.energy-list .price-strip', { state: 'attached', timeout: 20_000 });
  await c.shot('5-phone');
  await c.F.evaluate(() => (window as any).studio.render.live.inspect('light.sofa', null));
  await c.F.evaluate(() => (document.querySelector('[data-why=ask]') as HTMLElement).click());
  await c.F.waitForSelector('[data-why=list] > li');
  await c.shot('6-phone-why');
  await c.page.close();
  assert.deepEqual(errors, []);
  console.log('The integration\'s own panel: a mower\'s map, energy with the hours ahead, why it changed, a mower started with a yes, nothing for others');
}

const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
try {
  const page: Page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors: string[] = [], apis: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => { const p = new URL(r.url()).pathname; if (p.startsWith('/api/ha')) apis.push(p); });
  await page.goto(`http://127.0.0.1:${server.port}/`);
  const frame = (): Frame => page.frames().find((f) => f.url().includes('/studio/'))!;
  await page.waitForFunction(() => !!(document.querySelector('iframe')!.contentWindow as any)?.studio?.ed?.doc, null, { timeout: 60_000 });
  const F = frame();
  await F.waitForSelector('.ha-host-status:has-text("Draft in Home Assistant")');
  const R = (f: string) => F.evaluate(`(() => { const r = window.studio.render; return ${f}; })()`) as Promise<any>;
  const waitViewerState = (id: string, s: string) => F.waitForFunction(([id, s]) =>
    (window as any).studio.render.viewer?.core?._hass?.states?.[id]?.state === s, [id, s] as const, { timeout: 15_000 });
  const waitStatus = (s: string) => F.waitForSelector(`[data-live=status][data-status="${s}"]`, { timeout: 15_000 });
  const P = <T>(f: string) => page.evaluate(f) as Promise<T>;

  /** A real click on the lamp of `entity` in the viewer, in the page's coordinates. */
  const tapLamp = async (entity: string) => {
    const p = await F.evaluate((id) => {
      const k = (window as any).studio.render.viewer.core;
      const m = k._hits.filter((o: any) => o.userData.entity_id === id && o.visible !== false && o.geometry).at(-1);
      if (!m) return null;
      m.updateWorldMatrix(true, false);
      m.geometry.computeBoundingSphere();
      const v = m.localToWorld(m.geometry.boundingSphere.center.clone());
      v.project(k._camera);
      const r = k._renderer.domElement.getBoundingClientRect();
      return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
    }, entity);
    assert(p, `a pickable lamp for ${entity}`);
    const box = (await page.locator('#f').boundingBox())!;
    await page.mouse.click(box.x + p.x, box.y + p.y);
  };

  // walk round and link (#323): the same watch, a lamp that is linked to nothing, and only the yes links it
  await F.evaluate(() => { const { ed } = (window as any).studio; ed.edit((d: any) => d.remove(['floors', 0, 'lamps', 1, 'entity'])); });
  await F.waitForFunction(() => !(document.querySelector('#menu-walk') as HTMLElement).hidden);
  await F.evaluate(() => (document.querySelector('#menu-walk') as HTMLElement).click());
  await F.waitForSelector('.walk-card[data-phase=away]');
  await F.click('#walk-link [data-act=here]');
  await F.waitForSelector('.walk-card[data-phase=listening]');
  await P(`window.setState('light.living_room_ceiling', 'off')`);
  await F.waitForSelector('.walk-card[data-phase=heard] li[data-entity="light.living_room_ceiling"]');
  assert.equal(await F.evaluate(() => (window as any).studio.ed.raw.floors[0].lamps[1].entity ?? null), null);
  await F.click('#walk-link [data-act=link]');
  await F.waitForFunction(() => (window as any).studio.ed.raw.floors[0].lamps[1].entity === 'light.living_room_ceiling');
  await F.click('#walk-link [data-act=close]');
  await page.waitForFunction(() => (window as any).watching() === null);
  assert.deepEqual(await P('hass.calls'), [], 'walking round sends nothing');
  await P(`window.setState('light.living_room_ceiling', 'on')`);

  // a switch in the house (#836): this panel does not say it takes on/off, as an integration not yet updated
  await F.evaluate(() => { const { ed } = (window as any).studio; ed.edit((d: any) => d.set(['floors', 0, 'devices'], [{ type: 'box', size: [0.6, 0.6, 0.8], entity: 'switch.plug', kind: 'running', at: [6.5, 4] }])); });

  // Render: Live is offered (Home Assistant itself, through the panel), and asks no dev server anything
  await F.click('#render-button');
  await F.waitForFunction(() => { const r = (window as any).studio.render; return r.active && r.shown && r.shown === r.draftId(); }, null, { timeout: 60_000 });
  // the real states from the start (#840), with nothing pressed; control is off (below)
  await F.waitForSelector('[data-source=live][aria-pressed=true]:not([disabled])', { timeout: 15_000 });
  await F.click('.render-floors [data-floor=ground]');
  await F.evaluate(() => { const v = (window as any).studio.render.viewer; const c = v.getCamera(); v.setCamera({ polar: 30, distance: c.distance * 1.1 }); });
  await waitStatus('live');
  await waitViewerState('light.living_room_ceiling', 'on');
  for (const [id, s] of [['light.kitchen_spots', 'off'], ['binary_sensor.hall_motion', 'on'], ['sensor.kitchen_temperature', '21.5'], ['sensor.house_power', '1840'], ['sun.sun', 'above_horizon'], ['weather.home', 'cloudy']]) {
    assert.equal(await R(`r.viewer.core._hass.states[${JSON.stringify(id)}]?.state`), s, `Live shows ${id}`);
  }
  assert.equal(await R('r.viewer.core._stateSrc.status'), 'live');
  assert.match(await F.textContent('[data-live=status]') ?? '', new RegExp(`127\\.0\\.0\\.1:${server.port}`));
  assert.ok(await P<string | null>('window.watching()'), 'the panel watches');

  // a state change in Home Assistant turns the lamp off in the view
  await P(`window.setState('light.living_room_ceiling', 'off')`);
  await waitViewerState('light.living_room_ceiling', 'off');

  // control is off by default: a tap only inspects, nothing is called
  assert.equal(await R('r.live.controlOn'), false);
  await tapLamp('light.living_room_ceiling');
  await F.waitForSelector('[data-live=inspect]:not([hidden]) [data-live=inspect-entity]:has-text("light.living_room_ceiling")');
  assert.match(await F.textContent('[data-live=inspect]') ?? '', /Control is off/);
  await page.waitForTimeout(400);
  assert.deepEqual(await P('hass.calls'), [], 'nothing called while observing');
  // "Why did this change?" (#988) reads through the panel; this Home Assistant has no logbook, and says so
  await F.click('[data-why=ask]');
  await F.waitForSelector('[data-why=answer] [data-why=note], [data-why=answer] [data-why=list]');

  // enable control: the address is Home Assistant's own; a wrong one is refused
  await F.click('[data-live=enable]');
  await F.waitForSelector('dialog[data-live=dialog][open]');
  const origin = `http://127.0.0.1:${server.port}`;
  assert.equal(await F.textContent('[data-live=instance]'), origin);
  assert.equal(await F.isDisabled('[data-live=confirm-enable]'), false);
  await F.fill('[data-live=confirm]', 'http://homeassistant.local:8123');
  await F.click('[data-live=confirm-enable]');
  await F.waitForSelector('[data-live=confirm-error]:has-text("Not enabled")');
  await F.fill('[data-live=confirm]', origin);
  await F.click('[data-live=confirm-enable]');
  await F.waitForSelector('[data-live=badge]:not([hidden])');
  assert.equal(await R('r.live.controlOn'), true);

  // a tap switches the lamp through hass.callService, and the change comes back as a state
  await tapLamp('light.living_room_ceiling');
  await F.waitForSelector('[data-live=outcome][data-outcome=done]');
  assert.deepEqual(await P('hass.calls'), [{ domain: 'light', service: 'toggle', data: { entity_id: 'light.living_room_ceiling' } }]);
  await waitViewerState('light.living_room_ceiling', 'on');

  // the switch: a tap explains, nothing is called and nothing fails
  const plug = await F.evaluate(() => {
    const k = (window as any).studio.render.viewer.core, node = k._devices.find((d: any) => d.entity === 'switch.plug').node;
    let mesh: any = null;
    node.traverse((m: any) => { mesh ??= m.isMesh ? m : null; });
    mesh.geometry.computeBoundingSphere();
    mesh.updateWorldMatrix(true, false);
    const v = mesh.localToWorld(mesh.geometry.boundingSphere.center.clone()).project(k._camera), r = k._renderer.domElement.getBoundingClientRect();
    return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
  });
  await F.click('[data-live=inspect-close]');
  const frameBox = (await page.locator('#f').boundingBox())!;
  await page.mouse.click(frameBox.x + plug.x, frameBox.y + plug.y);
  await F.waitForSelector('[data-live=inspect-entity]:has-text("switch.plug")');
  await F.waitForSelector('[data-live=inspect-observe]:has-text("can only switch lights")');
  assert.equal(await F.locator('[data-live=inspect-toggle]').count(), 0);
  assert.equal((await P<any[]>('hass.calls')).length, 1, 'the switch is not sent to an older panel');

  // Home Assistant's socket drops: disconnected, control off; back: resynced with what changed meanwhile
  await P(`hass.connected = false; window.setState('light.kitchen_spots', 'on')`);
  await F.waitForSelector('[data-live=flag][data-status=disconnected]:not([hidden])');
  assert.equal(await R('r.live.controlOn'), false, 'a lost connection turns control off');
  await P(`hass.connected = true; window.setState('light.kitchen_spots', 'on')`);
  await waitViewerState('light.kitchen_spots', 'on');
  await waitStatus('live');

  // playback reads the recorded history through the panel
  await F.click('[data-live=history]');
  await F.waitForSelector('[data-live=back-live]');
  const asked = await P<any>('window.historyAsked');
  assert.ok(asked.entity_ids.includes('light.living_room_ceiling'));
  await F.click('[data-live=back-live]');
  await F.waitForSelector('[data-live=enable]');

  // leaving Live ends the watch
  await F.click('[data-source=simulated]');
  await page.waitForFunction(() => (window as any).watching() === null);
  assert.ok((await P<string[]>('window.ops')).includes('unwatch'));
  // the choice stands while Live is open; opened again it starts with the real states, and with control off
  assert.equal(await R('r.source'), 'simulated');
  await F.click('.render-back');
  await F.waitForFunction(() => !(window as any).studio.render.active);
  await F.click('#render-button');
  await F.waitForSelector('[data-source=live][aria-pressed=true]', { timeout: 15_000 });
  await waitStatus('live');
  assert.equal(await R('r.live.controlOn'), false);
  await F.click('[data-source=simulated]');

  // not an administrator: Live observes, control cannot be enabled, nothing is called
  await P('hass.user.is_admin = false');
  await F.click('[data-source=live]');
  await waitStatus('live');
  await F.click('[data-live=enable]');
  await F.waitForSelector('dialog[data-live=dialog][open] [data-live=confirm-error]:has-text("administrators")');
  assert.equal(await F.isDisabled('[data-live=confirm-enable]'), true);
  await F.click('[data-live=confirm-cancel]');
  await tapLamp('light.living_room_ceiling');
  await F.waitForSelector('[data-live=inspect]:not([hidden]) [data-live=inspect-entity]:has-text("light.living_room_ceiling")');
  assert.equal(await F.locator('[data-why]').count(), 0, 'why something changed is for administrators');
  assert.equal((await P<any[]>('hass.calls')).length, 1);

  // this panel does not say it takes `reads`, as an integration not yet updated: it was never sent any (#988)
  assert.equal((await P<string[]>('window.ops')).includes('reads'), false);

  // the token never went to the iframe, and no dev server was asked for anything
  assert.equal((await P<string[]>('window.posted')).filter((s) => s.includes(TOKEN)).length, 0, 'no token in any message to the editor');
  assert.equal(await F.evaluate((tok) => document.documentElement.outerHTML.includes(tok) || JSON.stringify(localStorage).includes(tok), TOKEN), false);
  assert.deepEqual(apis, [], 'no /api/ha request: there is no dev server in Home Assistant');
  assert.deepEqual(errors, []);
  console.log('Render · Live in the Home Assistant panel: live states, a change, control through hass.callService, playback, observe-only for non-admins');
  await page.close();
  await realPanel();
} finally { await browser.close(); server.stop(true); }
