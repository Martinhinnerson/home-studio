// The dashboard card's energy picture, robots' maps, lamp box, scenes and camera pictures (#983), in Chrome:
//   bun test/browser/card-live.ts   (installed Chrome or CHROME_PATH; KEEP_PNG=<dir> keeps the pictures)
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
process.env.HOME_STUDIO_CONFIG = mkdtempSync(join(tmpdir(), 'card-live-config-'));
const root = join(import.meta.dir, '../..'), shots = process.env.KEEP_PNG ?? mkdtempSync(join(tmpdir(), 'card-live-'));
mkdirSync(shots, { recursive: true });
const tail = 'ha-home-studio/custom_components/home_studio/frontend';
const frontend = [process.env.HOME_STUDIO_FRONTEND, join(import.meta.dir, '../../..', tail), join(homedir(), 'Projects', tail)].find((d) => d && existsSync(join(d, 'home-studio-live.js')));
if (!frontend) { console.log('card-live: skipped, no ha-home-studio checkout with home-studio-live.js (set HOME_STUDIO_FRONTEND)'); process.exit(0); }

const yaml = (robots: boolean) => `house: Card test
site:
  grade: -0.1
  plot: [-6, -10, 24, 14]
  ground: lawn
  geo: {lat: 59.0, lon: 18.0}
${robots ? `  outdoor:
    - {type: box, model: "lib:robot-mower", kind: mower, name: Mower, at: [11.2, 2], rot: 0, size: [0.61, 0.66, 0.26], entity: lawn_mower.mapped, track: {source: mammotion, position: device_tracker.mapped}}
` : ''}floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [10, 0]}
      - {from: [10, 0], to: [10, 8]}
      - {from: [10, 8], to: [0, 8]}
      - {from: [0, 8], to: [0, 0]}
    rooms:
      - {key: living, name: Living room, area: living, rects: [[0, 0, 10, 8]], floor: wood_floor}
    lamps:
      - {entity: light.sofa, name: Sofa lamp, at: [3, 4], h: 1.2, type: pendant}
      - {entity: light.plain, name: Plain lamp, at: [7, 4], h: 1.2, type: pendant}
    devices:
      - {id: cam, type: box, kind: camera, name: Living room camera, entity: camera.living, at: [5, 6.5], z: 1.4, size: [0.3, 0.3, 0.3], detect: binary_sensor.living_motion}
`;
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
async function open(o: { house?: string; phone?: boolean; lang?: string; config?: any } = {}): Promise<Page> {
  const page = await (await browser.newContext({ viewport: o.phone ? { width: 390, height: 844 } : { width: 1200, height: 800 }, hasTouch: !!o.phone, isMobile: !!o.phone })).newPage();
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
  // ------------------------------------------------------------------ robots, energy, the menu
  const page = await open();
  await until(page, `c._live && window.ws.filter((x) => /geojson/.test(x)).length === 3`);
  await until(page, `[...c._core._robots.drawn.values()][0]?.bands.driven || [...c._core._robots.drawn.values()][0]?.mown`);
  await until(page, `!R.querySelector('.ovl button[data-layer=energy]').hidden`);
  assert.equal(await ev(page, `return R.querySelector('.ovl button[data-layer=robots]').hidden`), false);
  assert(!(await ev<string[]>(page, 'return window.ws')).includes('get_prices_for_date'), 'no prices are asked for with the layer off');
  await ev(page, `c._setFloor('outdoor')`);
  await page.waitForTimeout(1500);
  await shot(page, '1-robots');
  await ev(page, `R.querySelector('.tools button[aria-label="Layers"]').click()`);
  await shot(page, '2-menu');
  await layer(page, 'robots');
  assert.equal(await ev(page, `return c.layers().includes('robots')`), false);
  assert.equal(await ev(page, `return JSON.parse(localStorage.getItem('home-studio-overlays2')).robots`), false, 'remembered in this browser');
  await layer(page, 'robots');
  await layer(page, 'energy');
  await until(page, `window.ws.includes('get_prices_for_date') && R.querySelector('.legend .price-strip')`);
  await ev(page, `R.querySelector('.ovl').classList.remove('open')`);
  const legend = await ev<string>(page, `return R.querySelector('.legend').textContent.replace(/\\s+/g, ' ')`);
  console.log('legend:', legend);
  assert.match(legend, /Today12 kWh · SEK 16/, 'today, as before');
  const bars = await ev<number[]>(page, `return [...R.querySelectorAll('.legend .price-strip u')].map((u) => u.getBoundingClientRect().height)`);
  assert(bars.length >= 6 && Math.max(...bars) > 20 && new Set(bars.map(Math.round)).size > 2, `a bar for each hour ahead: ${bars}`);
  await shot(page, '3-energy');
  const n = await ev<number>(page, 'return window.ws.length');
  await page.evaluate(`for (let i = 0; i < 30; i++) window.set('sensor.grid_power', 1500 + i)`);
  await page.waitForTimeout(1200);
  assert.equal(await ev(page, 'return window.ws.length'), n, 'states ask nothing more');
  await layer(page, 'energy');
  assert.equal(await ev(page, 'return c._live.tick'), 0, 'off: no timer');

  // ------------------------------------------------------------------ a lamp
  await ev(page, `c._setFloor('ground')`);
  await calls(page);
  await hold(page, 'light.plain');
  await page.waitForFunction(`window.more.join() === 'light.plain'`);
  await hold(page, 'light.sofa');
  await page.waitForSelector(BOX);
  await shot(page, '4-lamp');
  const bar = page.locator(`${BOX} [data-look=hue]`), b = (await bar.boundingBox())!;
  await page.mouse.move(b.x + 20, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.6, b.y + b.height / 2, { steps: 8 });
  assert.deepEqual(await calls(page), [], 'nothing while it is dragged');
  await page.mouse.up();
  let sent = await calls(page);
  assert.equal(sent.length, 1, 'once when it is let go');
  assert.deepEqual(Object.keys(sent[0][2]), ['entity_id', 'rgb_color']);
  await page.locator(`${BOX} [data-look=kelvin]`).focus();
  await page.keyboard.down('ArrowRight'); await page.keyboard.down('ArrowRight'); await page.keyboard.up('ArrowRight');
  sent = await calls(page);
  assert.deepEqual(sent.map((s) => Object.keys(s[2]).join()), ['entity_id,color_temp_kelvin'], 'a key that is held is one change');
  await page.selectOption(`${BOX} [data-look=effect]`, 'strobe');
  await page.click(`${BOX} [data-look=effect-start]`);
  await page.waitForSelector(`${BOX} [data-look=effect-anyway]`);
  await shot(page, '5-flash');
  assert.deepEqual(await calls(page), [], 'a flashing effect asks first');
  await page.click(`${BOX} [data-look=effect-anyway]`);
  assert.deepEqual(await calls(page), [['light', 'turn_on', { entity_id: 'light.sofa', effect: 'strobe' }]]);
  await page.keyboard.press('Escape');
  await page.waitForSelector(BOX, { state: 'detached' });

  // ------------------------------------------------------------------ the room's scenes
  await until(page, `c._info && c._info.els`);
  const room = () => ev(page, `return import('/home-studio-room.js?v=' + (window.HOME_STUDIO_VERSION || '1')).then(({ Room }) => { c._roomPop = c._roomPop || new Room(c); c._roomPop.open(c._twin.elements.find((e) => e.kind === 'floor' && e.room === 'living')); })`);
  await room();
  await page.waitForSelector('home-studio-card .h3rm-run');
  assert.deepEqual(await ev(page, `return [...R.querySelectorAll('.h3rm-run')].map((x) => x.dataset.scene)`), ['scene.dinner'], 'only the room\'s own');
  await shot(page, '6-room');
  await page.click('home-studio-card .h3rm-run');
  await page.waitForSelector(BOX);
  assert.match(await page.locator(BOX).textContent() ?? '', /Dinner <b>.*locks, garage doors or alarms/s, 'the name as text, and what a scene can hold');
  await shot(page, '7-scene');
  await page.click(`${BOX} [data-ask=no]`);
  await page.waitForTimeout(100);
  assert.deepEqual(await calls(page), []);
  await page.click('home-studio-card .h3rm-run');
  await page.click(`${BOX} [data-ask=yes]`);
  await page.waitForFunction('window.calls.length === 1');
  assert.deepEqual(await calls(page), [['scene', 'turn_on', { entity_id: 'scene.dinner' }]]);
  await page.click('home-studio-card .h3rm-run');
  await page.waitForFunction('window.calls.length === 1');
  assert.equal(await page.locator(BOX).count(), 0, 'asked once');
  await calls(page);
  await ev(page, 'c._viewer.setDryRun(true)');
  await page.click('home-studio-card .h3rm-run');
  await page.waitForTimeout(200);
  assert.deepEqual(await calls(page), [], 'a dry run sends nothing');
  await ev(page, 'c._viewer.setDryRun(false); c._roomPop.close()');

  // ------------------------------------------------------------------ a camera: one box, with a picture
  await page.evaluate('window.more.length = 0');
  const at = await ev<{ x: number; y: number }>(page, `const k = c._core, l = k._cameraLayer, v = l.cams[0].pos.clone(); v.project(k._camera); const b = k._renderer.domElement.getBoundingClientRect(); return { x: b.left + (v.x + 1) / 2 * b.width, y: b.top + (1 - v.y) / 2 * b.height }`);
  await page.mouse.click(at.x, at.y);
  await page.waitForSelector('home-studio-card .hv-camera .still img');
  assert.deepEqual([await page.evaluate('window.more'), pictures.length], [[], 1], 'the card\'s own box, and no dialog on top of it');
  await shot(page, '8-camera');
  await page.context().close();

  // ------------------------------------------------------------------ a house without any of it; view-only; guest
  const bare = await open({ house: 'bare' });
  await bare.waitForTimeout(1500);
  assert.deepEqual(await ev(bare, `return [window.ws.filter((x) => !/^(energy.get_prefs|home_studio)/.test(x)), !!c._live, ['robots', 'energy'].map((l) => R.querySelector('.ovl button[data-layer=' + l + ']').hidden)]`), [[], false, [true, true]], 'nothing new is asked, loaded or listed');
  await bare.context().close();
  const guest = await open({ config: { guest: true, view_only: true } });
  await guest.waitForTimeout(1500);
  assert.deepEqual(await ev(guest, `return window.ws.filter((x) => /geojson|prices|history/.test(x))`), []);
  await hold(guest, 'light.sofa');
  await guest.waitForFunction(`window.more.join() === 'light.sofa'`);
  await guest.context().close();

  // ------------------------------------------------------------------ a phone, in Swedish; the room remote
  const phone = await open({ phone: true, lang: 'sv' });
  await hold(phone, 'light.sofa');
  await phone.waitForSelector(BOX);
  const fits = () => ev<number[]>(phone, `const d = R.querySelector('dialog.hs-ask'), r = d.getBoundingClientRect(); return [r.left, innerWidth - r.right, d.scrollWidth - d.clientWidth, Math.min(...[...d.querySelectorAll('button, select, input')].filter((x) => x.offsetParent).map((x) => x.getBoundingClientRect().height))]`);
  const [l, r, over, small] = await fits();
  assert(l! >= 0 && r! >= 0 && over! <= 0 && small! >= 44, `the box fits a phone: ${await fits()}`);
  assert.match(await phone.locator(BOX).textContent() ?? '', /Färgstyrka.*Varmt till kallt.*Effekt/s);
  await shot(phone, '9-phone-lamp');
  await phone.locator(`${BOX} .x`).tap();
  await phone.waitForSelector(BOX, { state: 'detached' });
  await until(phone, `!R.querySelector('.ovl button[data-layer=energy]').hidden`);
  await layer(phone, 'energy');
  await until(phone, `R.querySelector('.legend .price-strip')`);
  const wide = await ev<number[]>(phone, `const r = R.querySelector('.legend').getBoundingClientRect(); return [r.left, innerWidth - r.right]`);
  assert(wide.every((x) => x >= 0), `the list fits a phone: ${wide}`);
  assert.match(await ev<string>(phone, `return R.querySelector('.legend').textContent`), /Köps från elnätet.*Billigast/s, 'the list in Swedish');
  await shot(phone, '12-phone-energy');
  await ev(phone, `R.querySelector('.tools button[aria-label="Lager"]').click()`);
  await shot(phone, '13-phone-menu');
  await phone.context().close();
  const dark = await open({ phone: true, lang: 'sv', config: { theme: 'dark' } });
  await hold(dark, 'light.sofa');
  await dark.waitForSelector(BOX);
  await dark.selectOption(`${BOX} [data-look=effect]`, 'strobe');
  await dark.locator(`${BOX} [data-look=effect-start]`).tap();
  await shot(dark, '14-dark-lamp');
  await dark.locator(`${BOX} .x`).tap();
  await dark.waitForSelector(BOX, { state: 'detached' });
  await until(dark, `!R.querySelector('.ovl button[data-layer=energy]').hidden`);
  await layer(dark, 'energy');
  await until(dark, `R.querySelector('.legend .price-strip')`);
  await shot(dark, '15-dark-energy');
  await dark.context().close();
  const remote = await open({ phone: true, config: { room: 'living', theme: 'dark' } });
  await remote.waitForSelector('home-studio-card .h3rr-look');
  assert.equal(await ev(remote, `return R.querySelectorAll('.h3rr-look').length`), 1, 'only the lamp that has a colour');
  await remote.locator('home-studio-card .h3rr-look').scrollIntoViewIfNeeded();
  await shot(remote, '10-phone-remote');
  await remote.locator('home-studio-card .h3rr-look').tap();
  await remote.waitForSelector(BOX);
  await remote.locator(`${BOX} .x`).tap();
  await remote.waitForSelector(BOX, { state: 'detached' });
  await remote.locator('home-studio-card [data-run="scene.dinner"]').tap();
  await remote.waitForSelector(`${BOX} [data-ask=yes]`);
  await shot(remote, '11-phone-scene');
  await remote.context().close();

  assert.deepEqual(errors, [], 'no page errors');
  console.log('card-live: ok; pictures in', shots);
} finally { await browser.close(); server.stop(true); }
process.exit(0);
