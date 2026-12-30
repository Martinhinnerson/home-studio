// The Layers menu of the dashboard card with the layers of #967 and #970 (people, air quality, security, water, occupancy), in Chrome:
//   bun test/browser/card-layers.ts   (installed Chrome or CHROME_PATH; KEEP_PNG=<dir> keeps the pictures)
// The card of the sibling integration checkout (HOME_STUDIO_FRONTEND) on a page of its own with a made-up Home Assistant in
// the page: what is on show, what is asked of Home Assistant and what is sent. A made-up house; no instance is contacted.
import { strict as assert } from 'node:assert';
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, stepTimeout, track, type Page } from './guard.ts';
import { builtLive, builtViewer } from './build.ts';
import { loadHouse } from '../../src/core/index.ts';
import { build, writeHouseGlb } from '../../src/build.ts';

deadline(280_000);
stepTimeout(45_000);
delete process.env.HA_URL;
delete process.env.HA_TOKEN;
process.env.HOME_STUDIO_CONFIG = mkdtempSync(join(tmpdir(), 'card-layers-config-'));
const root = join(import.meta.dir, '../..'), shots = process.env.KEEP_PNG ?? mkdtempSync(join(tmpdir(), 'card-layers-'));
mkdirSync(shots, { recursive: true });
const tail = 'ha-home-studio/custom_components/home_studio/frontend';
const frontend = [process.env.HOME_STUDIO_FRONTEND, join(import.meta.dir, '../../..', tail), join(homedir(), 'Projects', tail)].find((d) => d && existsSync(join(d, 'home-studio-layers.js')));
if (!frontend) { console.log('card-layers: skipped, no ha-home-studio checkout with home-studio-layers.js (set HOME_STUDIO_FRONTEND)'); process.exit(0); }

const yaml = (full: boolean) => full ? "# A made-up house for the live layers air quality, security, water and occupancy (test/browser/live-layers.ts, #970).\n# Nothing here is a real house. The study has no sensor and the store room's lock has no contact.\nhouse: Live layers test\nsite:\n  grade: -0.1\n  plot: [-6, -10, 24, 14]\n  ground: lawn\n  geo: {lat: 59.0, lon: 18.0}\n  outdoor:\n    - {type: box, model: \"lib:robot-mower\", kind: mower, name: Mower, at: [14, 2], rot: 0, size: [0.61, 0.66, 0.26], entity: lawn_mower.mapped, track: {source: mammotion, position: device_tracker.mapped}}\npeople:\n  - {entity: person.anna, where: sensor.anna_phone_area}\ntwin: {alarm: alarm_control_panel.home, water: {valve: valve.main, flow: sensor.water_flow}}\nfloors:\n  - id: ground\n    name: Ground floor\n    z: 0\n    walls:\n      - {from: [0, 0], to: [11, 0], openings: [{type: door, offset: 4.6, width: 1.0, door: {name: Front door, entity: binary_sensor.front_door, lock: lock.front_door}}, {type: window, offset: 1.4, width: 1.6, entity: binary_sensor.living_window}]}\n      - {from: [11, 0], to: [11, 8], openings: [{type: window, offset: 1.2, width: 1.2, entity: binary_sensor.kitchen_window}]}\n      - {from: [11, 8], to: [0, 8], openings: [{type: door, offset: 1.0, width: 0.9, door: {name: Store room door, lock: lock.store_room}}, {type: window, offset: 8, width: 1.4}]}\n      - {from: [0, 8], to: [0, 0]}\n      - {from: [4.4, 0], to: [4.4, 8], openings: [{type: door, offset: 2.2, width: 0.8}, {type: door, offset: 5.6, width: 0.8}]}\n      - {from: [6.6, 0], to: [6.6, 8], openings: [{type: door, offset: 2.2, width: 0.8}, {type: door, offset: 5.6, width: 0.8}]}\n      - {from: [0, 4.6], to: [4.4, 4.6]}\n      - {from: [6.6, 4.6], to: [11, 4.6]}\n    rooms:\n      - {key: living, name: Living room, rects: [[0, 0, 4.4, 4.6]], floor: wood_floor, co2: sensor.living_co2, humidity: sensor.living_humidity, temp: sensor.living_temp}\n      - {key: bedroom, name: Bedroom, rects: [[0, 4.6, 4.4, 8]], floor: wood_floor, co2: sensor.bedroom_co2, voc: sensor.bedroom_voc}\n      - {key: hall, name: Hall, rects: [[4.4, 0, 6.6, 8]], floor: floor_tiles}\n      - {key: kitchen, name: Kitchen, rects: [[6.6, 0, 11, 4.6]], floor: floor_tiles, co2: sensor.kitchen_co2, pm25: sensor.kitchen_pm25}\n      - {key: store, name: Store room, rects: [[6.6, 4.6, 11, 8]], floor: floor_tiles}\n    motion:\n      - {entity: binary_sensor.living_presence, room: living, kind: mmwave, at: [2, 0.1], z: 1.5, facing: 90, targets: [{x: sensor.t1_x, y: sensor.t1_y}]}\n      - {entity: binary_sensor.kitchen_presence, room: kitchen}\n    leaks:\n      - {entity: binary_sensor.sink_leak, at: [9.8, 0.8]}\n      - {entity: binary_sensor.boiler_leak, at: [10.2, 7.2]}\n    devices:\n      - {kind: water, type: box, name: Garden tap, entity: switch.garden_tap, at: [8, 5.2], z: 0.6, size: [0.2, 0.15, 0.2]}\n    lamps:\n      - {entity: light.sofa, name: Sofa lamp, at: [2, 3], h: 1.2, type: pendant}\n" : "house: Bare\nfloors:\n  - id: ground\n    name: Ground floor\n    z: 0\n    walls:\n      - {from: [0, 0], to: [6, 0]}\n      - {from: [6, 0], to: [6, 5]}\n      - {from: [6, 5], to: [0, 5]}\n      - {from: [0, 5], to: [0, 0]}\n    rooms:\n      - {key: living, name: Living room, rects: [[0, 0, 6, 5]], floor: wood_floor}\n";
async function made(robots: boolean) {
  const { house } = loadHouse(yaml(robots), { dir: root, lenient: true });
  const r = await build(house, { readFile: async (p) => new Uint8Array(await Bun.file(p.startsWith('library:') ? join(root, 'library', p.slice(8)) : join(root, p)).arrayBuffer()), now: new Date('2026-01-01T12:00:00Z') });
  return { glb: writeHouseGlb(r), twin: r.twin };
}
const houses: Record<string, Awaited<ReturnType<typeof made>>> = { full: await made(true), bare: await made(false) };
const viewerJs = builtViewer(), liveJs = builtLive();
const answers = Object.fromEntries((['map', 'path', 'progress'] as const).map((n) => [n, JSON.parse(readFileSync(join(root, `test/fixtures/robots/mammotion-${n}.json`), 'utf8'))]));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

const PAGE = `<!doctype html><html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>body{margin:0}</style><body><script type="module">
import '/home-studio-card.js';
const q = new URLSearchParams(location.search), now = () => new Date().toISOString(), H = 3600e3;
const st = (id, state, attributes = {}) => ({ entity_id: id, state: String(state), attributes, last_changed: now(), last_updated: now() });
const W = (id, v) => st(id, v, { unit_of_measurement: 'W', device_class: 'power', friendly_name: id });
const list = [st('sun.sun', 'above_horizon', { elevation: 35, azimuth: 190 }),
  st('light.sofa', 'on', { friendly_name: 'Sofa lamp', brightness: 180, supported_color_modes: ['color_temp', 'rgb'], color_mode: 'rgb', rgb_color: [255, 120, 40], hs_color: [22, 84], min_color_temp_kelvin: 2200, max_color_temp_kelvin: 6500, effect_list: ['candle', 'strobe'] }),
  st('light.plain', 'on', { friendly_name: 'Plain lamp', supported_color_modes: ['onoff'], color_mode: 'onoff' }),
  st('scene.dinner', 'unknown', { friendly_name: 'Dinner <b>' }), st('scene.garage', 'unknown', { friendly_name: 'Garage' }),
  st('camera.living', 'idle', { friendly_name: 'Living room camera', entity_picture: '/api/camera_proxy/camera.living?token=made-up' }), st('binary_sensor.living_motion', 'off'),
  st('lawn_mower.mapped', 'mowing', { friendly_name: 'Mower' }), st('device_tracker.mapped', 'home', { source_type: 'gps', latitude: 59 - 1 / 111412, longitude: 18 + 14.75 / 57470, gps_accuracy: 0.05 }),
  st('alarm_control_panel.home', 'armed_home', {}), st('lock.front_door', 'unlocked', { friendly_name: 'Front door' }), st('lock.store_room', 'locked'), st('binary_sensor.front_door', 'off', { device_class: 'door' }), st('binary_sensor.living_window', 'on', { device_class: 'window' }), st('binary_sensor.kitchen_window', 'off', { device_class: 'window' }),
  st('sensor.living_co2', 640, { unit_of_measurement: 'ppm' }), st('sensor.living_humidity', 44, { unit_of_measurement: '%' }), st('sensor.bedroom_co2', 1240, { unit_of_measurement: 'ppm' }), st('sensor.bedroom_voc', 0.4, { unit_of_measurement: 'mg/m³' }), st('sensor.kitchen_co2', 2150, { unit_of_measurement: 'ppm' }), st('sensor.kitchen_pm25', 11, { unit_of_measurement: 'µg/m³' }),
  st('sensor.living_temp', 21.4, { unit_of_measurement: '°C', device_class: 'temperature' }), st('binary_sensor.living_presence', 'on', { device_class: 'occupancy' }), st('binary_sensor.kitchen_presence', 'off', { device_class: 'occupancy' }), st('binary_sensor.sink_leak', 'off', { device_class: 'moisture' }), st('binary_sensor.boiler_leak', 'off', { device_class: 'moisture' }),
  st('valve.main', 'open', { device_class: 'water' }), st('sensor.water_flow', 4.2, { unit_of_measurement: 'L/min' }), st('switch.garden_tap', 'off'), st('person.anna', 'home', { friendly_name: 'Anna' }), st('sensor.anna_phone_area', 'kitchen'), st('sensor.t1_x', 300, { unit_of_measurement: 'mm' }), st('sensor.t1_y', 2200, { unit_of_measurement: 'mm' }),
  W('sensor.grid_power', 1500), W('sensor.solar_power', 2100), st('sensor.price', 1.25, { unit_of_measurement: 'SEK/kWh' })];
const states = Object.fromEntries(list.map((s) => [s.entity_id, s]));
window.calls = []; window.ws = []; window.more = [];
const prices = (date) => { const from = Date.parse(date + 'T00:00:00+01:00'); return { SE3: Array.from({ length: 24 }, (_, i) => ({ start: new Date(from + i * H).toISOString(), end: new Date(from + (i + 1) * H).toISOString(), price: 600 + (i % 6) * 250 })) }; };
const bare = q.get('house') === 'bare';
let hass = { language: q.get('lang') || 'en', connected: true, user: { id: 'u', name: 'Anna', is_admin: true }, config: { latitude: 59, longitude: 18, time_zone: 'Europe/Stockholm', currency: 'SEK' }, states,
  areas: { living: { area_id: 'living', name: 'Living room' }, garage: { area_id: 'garage', name: 'Garage' } }, devices: {},
  entities: { 'light.sofa': { area_id: 'living' }, 'light.plain': { area_id: 'living' }, 'scene.dinner': { area_id: 'living' }, 'scene.garage': { area_id: 'garage' }, 'sensor.price': { platform: 'nordpool' } },
  services: bare ? {} : { mammotion: { get_geojson: {}, get_mow_path_geojson: {}, get_mow_progress_geojson: {} }, nordpool: { get_prices_for_date: {} } },
  callService: async (d, s, data) => { window.calls.push([d, s, data]); },
  callWS: async (m) => {
    window.ws.push(m.type === 'call_service' ? m.service : m.type);
    if (m.type === 'energy/get_prefs') { if (bare) throw Object.assign(new Error('No prefs'), { code: 'not_found' }); return { energy_sources: [{ type: 'grid', stat_energy_from: 'sensor.grid_energy', stat_rate: 'sensor.grid_power', entity_energy_price: 'sensor.price' }, { type: 'solar', stat_energy_from: 'sensor.solar_energy', stat_rate: 'sensor.solar_power' }], device_consumption: [] }; }
    if (m.type === 'config/entity_registry/get') return { platform: 'nordpool', config_entry_id: '01nordpoolentry0000000000' };
    if (m.type === 'recorder/statistics_during_period') return m.period === 'hour' ? { 'sensor.grid_energy': [{ start: new Date().setHours(0, 0, 0, 0), change: 12.4 }] } : {};
    if (m.type === 'history/history_during_period') return {};
    if (m.type === 'call_service') {
      if (!m.return_response) throw new Error('a service without an answer');
      if (m.domain === 'nordpool') return { response: prices(m.service_data.date) };
      return { response: await (await fetch('/answer/' + ({ get_geojson: 'map', get_mow_path_geojson: 'path', get_mow_progress_geojson: 'progress' })[m.service])).json() };
    }
    throw Object.assign(new Error('unknown'), { code: 'unknown_command' });
  } };
document.addEventListener('hass-more-info', (e) => window.more.push(e.detail.entityId));
window.set = (id, state, attributes) => { hass = { ...hass, states: { ...hass.states, [id]: { ...st(id, state, { ...hass.states[id].attributes, ...attributes }) } } }; card.hass = hass; };
const card = window.card = document.createElement('home-studio-card');
card.setConfig({ model: './house.glb?h=' + q.get('house'), twin: './twin.json?h=' + q.get('house'), quality: 'low', floor: 'ground', height: '100vh', weather: null, ...JSON.parse(q.get('config') || '{}') });
card.hass = hass;
document.body.appendChild(card);
</script>`;

const pictures: string[] = [], js = { headers: { 'content-type': 'text/javascript' } };
const server = track(Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(req) {
  const u = new URL(req.url), p = decodeURIComponent(u.pathname), house = houses[u.searchParams.get('h') ?? 'full'];
  if (p === '/') return new Response(PAGE, { headers: { 'content-type': 'text/html' } });
  if (p === '/house.glb' && house) return new Response(new Blob([house.glb as BlobPart]));
  if (p === '/twin.json' && house) return Response.json(house.twin);
  if (p.startsWith('/answer/')) return Response.json(answers[p.slice(8)]);
  if (p.startsWith('/api/camera_proxy/')) { pictures.push(p); return new Response(PNG, { headers: { 'content-type': 'image/png' } }); }
  if (p === '/vendor/house-viewer.js') return new Response((await Bun.file(viewerJs).text()).replace(/"three(\/examples\/jsm\/[^"]+)?"/g, (_m, sub) => '"./' + (sub ? sub.split('/').pop() : 'three.module.min.js') + '"'), js);
  if (p === '/vendor/house-live.js') return new Response(Bun.file(liveJs), js);
  if (!p.includes('..')) { const f = Bun.file(join(frontend, p)); if (f.size) return new Response(f); }
  return new Response('not found', { status: 404 });
} }));

const errors: string[] = [];
const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ev = <T = any>(page: Page, f: string) => page.evaluate(`(() => { const c = window.card, R = c.shadowRoot; ${f} })()`) as Promise<T>;
const until = (page: Page, f: string) => page.waitForFunction(`(() => { const c = window.card, R = c && c.shadowRoot; return c && c._ready && (${f}); })()`, null, { timeout: 40_000 });
const frames = (page: Page, n: number) => page.evaluate((n) => new Promise<void>((res) => { let i = 0; const f = () => (++i >= n ? res() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
const shot = async (page: Page, name: string) => { await frames(page, 10); await page.screenshot({ path: join(shots, name + '.png') }); };
async function open(o: { page?: Page; house?: string; phone?: boolean; lang?: string; config?: any } = {}): Promise<Page> {
  const page = o.page ?? await (await browser.newContext({ viewport: o.phone ? { width: 390, height: 844 } : { width: 1280, height: 800 }, hasTouch: !!o.phone, isMobile: !!o.phone })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 404/.test(m.text())) errors.push(m.text()); });
  await page.route('**/*', (r) => (/^(http:\/\/127\.0\.0\.1:|data:|blob:)/.test(r.request().url()) ? r.continue() : r.abort()));
  await page.goto(`http://127.0.0.1:${server.port}/?house=${o.house ?? 'full'}&lang=${o.lang ?? 'en'}&config=${encodeURIComponent(JSON.stringify(o.config ?? {}))}`);
  await until(page, 'true');
  return page;
}
const layer = (page: Page, id: string) => ev(page, `R.querySelector('.ovl button[data-layer=${id}]').click()`);
/** Hold the lamp, as the viewer asks the card for it. */
const hold = (page: Page, id: string) => ev(page, `c._onRequest({ type: 'more-info', entityId: '${id}' })`);
const BOX = 'home-studio-card dialog.hs-ask';
const calls = (page: Page) => page.evaluate('window.calls.splice(0)') as Promise<any[]>;

try {
  const rows = (p: Page) => ev<string>(p, `return [...R.querySelectorAll('.ovl .grp')].filter((g) => !g.hidden).map((g) => g.querySelector('.gh').textContent + ': ' + [...g.children].slice(1).filter((x) => getComputedStyle(x).display !== 'none').map((x) => (x.dataset.layer ?? Object.keys(x.dataset)[0]) + (x.classList.contains('on') ? '*' : '')).join(' ')).join(' | ')`);
  const menu = (p: Page, lang = 'en') => ev(p, `R.querySelector('.tools button[aria-label="${lang === 'sv' ? 'Lager' : 'Layers'}"]').click()`);
  const on = (p: Page) => ev<string[]>(p, 'return c.layers()');
  const kept = (p: Page) => ev<any>(p, `return JSON.parse(localStorage.getItem('home-studio-overlays2') || '{}')`);
  const dots = (p: Page) => ev<any>(p, 'const s = c._core._peopleLayer.state; return [s.dots, s.badges]');

  const page = await open();
  await until(page, `!R.querySelector('.ovl [data-layer=energy]').hidden && c._layersSet && c._alarm`);
  await menu(page);
  const all = 'The house now: lighting* energy robots* water | Rooms: temperature air_quality occupancy people* | Watch: security problems availability attention | More: ground devices rounds plan';
  assert.equal(await rows(page), all);
  await until(page, `c._core._peopleLayer.state.dots === 1`);
  assert.deepEqual(await dots(page), [1, 1], 'people in one\'s own view');
  await shot(page, '1-light-1280-menu');
  await layer(page, 'air_quality');
  assert.deepEqual(await on(page), ['lighting', 'robots', 'people', 'air_quality']);
  await layer(page, 'security');
  assert.deepEqual((await kept(page)).live, ['air_quality', 'security']);
  await until(page, `c._core._live.box`);
  assert.equal(await ev(page, `return c._core._live.framed`), '', 'the card draws the alarm line, not the viewer');
  assert.match(await ev<string>(page, `return R.querySelector('.llegend').textContent`), /What the colours mean.*Air quality.*Security/s);
  assert.equal(await ev(page, `return R.querySelector('.llegend').open`), true);
  await shot(page, '2-light-1280-air-security');
  await layer(page, 'temperature');
  assert.equal((await rows(page)).includes('air_quality*'), false, 'one that colours at a time');
  assert.deepEqual((await kept(page)).live, ['security']);
  await layer(page, 'occupancy');
  assert.equal((await kept(page)).temp, false);
  await ev(page, `R.querySelector('.ovl').classList.remove('open')`);
  await shot(page, '3-light-1280-occupancy-security');
  await layer(page, 'people');
  assert.deepEqual(await dots(page), [0, 0]);
  assert(!JSON.stringify(await kept(page)).includes('people'), 'people is not kept');
  // a new version of the house: as it was, people too
  await ev(page, 'c._retryLoad()');
  const t0 = Date.now();
  await page.waitForTimeout(500);
  await until(page, `c._layersSet`).catch(async (e) => { console.log('after the reload:', await ev(page, `return JSON.stringify({ ready: c._ready, set: c._layersSet, reloading: c._reloading, err: String(c._loadErr && c._loadErr.message), vis: document.visibilityState, msg: c._msg.textContent, same: c._viewer.core === c._core, viewer: c._viewer.core._ready })`), errors.join(' | ')); throw e; });
  console.log('reload took', Date.now() - t0);
  assert.deepEqual(await on(page), ['lighting', 'robots', 'security', 'occupancy'], 'after a new house version');
  // the page again: the others as they were, people as the profile says
  await open({ page });
  await until(page, `c._layersSet`);
  assert.deepEqual(await on(page), ['lighting', 'robots', 'people', 'security', 'occupancy'], 'after the page is loaded again');
  // guest presentation turned on on this device, then off
  await ev(page, `c.setConfig({ ...c._yaml, guest: true, layers: ['lighting', 'people'] })`);
  assert(!(await on(page)).includes('people'));
  await menu(page);
  assert(!(await rows(page)).includes('people'));
  await ev(page, `c.setConfig({ ...c._yaml, guest: false, layers: undefined })`);
  assert((await on(page)).includes('people'));
  // an area's sensor that comes later: listed when the menu is opened
  await page.context().close();

  const guest = await open({ config: { guest: true, layers: ['lighting', 'people', 'water'] } });
  await until(guest, `c._layersSet`);
  await guest.waitForTimeout(800);
  assert.deepEqual([await on(guest), await dots(guest)], [['lighting', 'water'], [0, 0]], 'a guest sees nobody, whatever the YAML says');
  await guest.context().close();

  const bare = await open({ house: 'bare', config: { layers: ['lighting', 'people', 'robots'] } });
  await until(bare, `c._layersSet`);
  await menu(bare);
  console.log('bare:', await rows(bare));
  assert(!/robots|people|water|occupancy|air_quality|energy|neighbours|ground /.test(await rows(bare)), await rows(bare));
  await bare.context().close();

  const wideDark = await open({ config: { theme: 'dark' } });
  await until(wideDark, `!R.querySelector('.ovl [data-layer=energy]').hidden && c._layersSet`);
  await layer(wideDark, 'water');
  await layer(wideDark, 'air_quality');
  await menu(wideDark);
  await shot(wideDark, '4-dark-1280-menu-air-water');
  await wideDark.context().close();

  for (const [lang, theme, n] of [['sv', 'light', 5], ['en', 'dark', 7]] as const) {
    const phone = await open({ phone: true, lang, config: { theme } });
    await until(phone, `!R.querySelector('.ovl [data-layer=energy]').hidden && c._layersSet`);
    await menu(phone, lang);
    const box = await ev<any>(phone, `const o = R.querySelector('.ovl'), r = o.getBoundingClientRect(), b = [...o.querySelectorAll('.grp > button')].filter((x) => x.offsetParent); return { l: r.left, r: innerWidth - r.right, t: r.top, wide: o.scrollWidth - o.clientWidth, more: o.scrollHeight - o.clientHeight, small: Math.min(...b.map((x) => x.getBoundingClientRect().height)), page: document.documentElement.scrollWidth - innerWidth }`);
    console.log('sheet', lang, JSON.stringify(box));
    assert(box.l >= 0 && box.r >= 0 && box.t >= 0 && box.wide <= 0 && box.more > 0 && box.small >= 44 && box.page <= 0, JSON.stringify(box));
    await shot(phone, `${n}-${theme}-390-menu`);
    await ev(phone, `const o = R.querySelector('.ovl'); o.scrollTop = 1e4`);
    const last = await ev<number[]>(phone, `const o = R.querySelector('.ovl').getBoundingClientRect(), p = R.querySelector('.ovl [data-plan]').getBoundingClientRect(); return [p.bottom, o.bottom]`);
    assert(last[0]! <= last[1]!, `the last row can be reached: ${last}`);
    await shot(phone, `${n}b-${theme}-390-menu-end`);
    await layer(phone, 'security'); await layer(phone, 'air_quality');
    await ev(phone, `R.querySelector('.ovl').classList.remove('open')`);
    assert.equal(await ev(phone, `return R.querySelector('.llegend').open`), false);
    await shot(phone, `${n + 1}-${theme}-390-air-security`);
    await phone.locator('home-studio-card .llegend summary').tap();
    await shot(phone, `${n + 1}b-${theme}-390-legend`);
    const leg = await ev<number[]>(phone, `const r = R.querySelector('.llegend').getBoundingClientRect(); return [r.left, innerWidth - r.right, innerHeight - r.bottom]`);
    assert(leg.every((x) => x >= 0), `the legend fits: ${leg}`);
    await phone.context().close();
  }

  assert.deepEqual(errors, [], 'no page errors');
  console.log('card-layers: ok; pictures in', shots);
} finally { await browser.close(); server.stop(true); }
process.exit(0);
