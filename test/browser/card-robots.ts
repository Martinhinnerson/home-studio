// Vacuums and mowers started from the dashboard card (#1011), in Chrome:
//   bun test/browser/card-robots.ts   (installed Chrome or CHROME_PATH; KEEP_PNG=<dir> keeps the pictures)
// The card of the sibling integration checkout (HOME_STUDIO_FRONTEND) on a page with a made-up Home Assistant and a made-up
// house (test/fixtures/robot-ask): every way to start a machine asks first, and what is sent. No instance is contacted.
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
process.env.HOME_STUDIO_CONFIG = mkdtempSync(join(tmpdir(), 'card-robots-config-'));
const root = join(import.meta.dir, '../..'), shots = process.env.KEEP_PNG ?? mkdtempSync(join(tmpdir(), 'card-robots-'));
mkdirSync(shots, { recursive: true });
const tail = 'ha-home-studio/custom_components/home_studio/frontend';
const frontend = [process.env.HOME_STUDIO_FRONTEND, join(import.meta.dir, '../../..', tail), join(homedir(), 'Projects', tail)].find((d) => d && existsSync(join(d, 'home-studio-robots.js')));
if (!frontend) { console.log('card-robots: skipped, no ha-home-studio checkout with home-studio-robots.js (set HOME_STUDIO_FRONTEND)'); process.exit(0); }

const { house } = loadHouse(readFileSync(join(root, 'test/fixtures/robot-ask/house.yaml'), 'utf8'), { dir: root, lenient: true });
const built = await build(house, { readFile: async (p) => new Uint8Array(await Bun.file(p.startsWith('library:') ? join(root, 'library', p.slice(8)) : join(root, p)).arrayBuffer()), now: new Date('2026-01-01T12:00:00Z') });
const glb = writeHouseGlb(built), viewerJs = builtViewer(), liveJs = builtLive();
const VAC = 'vacuum.robot', MOW = 'lawn_mower.mower', ALL = 8192 + 4 + 8 + 16 + 16384;

const PAGE = `<!doctype html><html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>body{margin:0}</style><body><script type="module">
import '/home-studio-card.js';
const q = new URLSearchParams(location.search), now = () => new Date().toISOString();
const st = (id, state, attributes = {}) => ({ entity_id: id, state: String(state), attributes, last_changed: now(), last_updated: now() });
const list = [st('sun.sun', 'above_horizon', { elevation: 35, azimuth: 190 }), st('${VAC}', 'docked', { friendly_name: 'Robbie', supported_features: ${ALL} }),
  st('${MOW}', 'docked', { friendly_name: 'Meadow', supported_features: 7 }), st('vacuum.visitor', 'docked', { friendly_name: 'Visitor', supported_features: ${ALL} }),
  st('button.meadow_zone', 'unknown', { friendly_name: 'Zone 1' }), st('scene.dinner', 'unknown', { friendly_name: 'Dinner' })];
window.calls = []; window.ws = []; window.more = [];
let hass = { language: q.get('lang') || 'en', connected: true, user: { id: 'u', name: 'Anna', is_admin: true }, config: { time_zone: 'Europe/Stockholm' }, states: Object.fromEntries(list.map((s) => [s.entity_id, s])),
  areas: { living_room: { area_id: 'living_room', name: 'Living room' }, hall: { area_id: 'hall', name: 'Hall' } }, devices: {},
  entities: { 'button.meadow_zone': { device_id: 'd1' }, '${MOW}': { device_id: 'd1' }, 'scene.dinner': { area_id: 'living_room' } }, services: { vacuum: { clean_area: {}, start: {} }, lawn_mower: {} },
  callService: async (d, s, data) => { window.calls.push([d + '.' + s, data]); const to = { start: 'cleaning', clean_area: 'cleaning', start_mowing: 'mowing', pause: 'paused', stop: 'idle', dock: 'returning', return_to_base: 'returning' }[s]; if (to && q.get('still') === null) setTimeout(() => window.set(data.entity_id, to), 50); },
  callWS: async (m) => {
    window.ws.push(m.type);
    if (m.type === 'config/entity_registry/list') return [{ entity_id: '${VAC}', options: { vacuum: { area_mapping: { living_room: ['1'], hall: ['2'] } } } }];
    if (m.type === 'history/history_during_period') return {};
    throw Object.assign(new Error('unknown'), { code: 'unknown_command' });
  } };
document.addEventListener('hass-more-info', (e) => window.more.push(e.detail.entityId));
window.set = (id, state, attributes) => { hass = { ...hass, states: { ...hass.states, [id]: st(id, state, { ...hass.states[id].attributes, ...attributes }) } }; card.hass = hass; };
window.link = (up) => { hass = { ...hass, connected: up }; card.hass = hass; };
const card = window.card = document.createElement('home-studio-card');
card.setConfig({ model: './house.glb', twin: './twin.json', quality: 'low', floor: 'ground', height: '100vh', weather: null, ...JSON.parse(q.get('config') || '{}') });
card.hass = hass;
document.body.appendChild(card);
</script>`;

const js = { headers: { 'content-type': 'text/javascript' } };
const server = track(Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(req) {
  const p = decodeURIComponent(new URL(req.url).pathname);
  if (p === '/') return new Response(PAGE, { headers: { 'content-type': 'text/html' } });
  if (p === '/house.glb') return new Response(new Blob([glb as BlobPart]));
  if (p === '/twin.json') return Response.json(built.twin);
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
async function open(o: { phone?: boolean; lang?: string; config?: any; still?: boolean } = {}): Promise<Page> {
  const page = await (await browser.newContext({ viewport: o.phone ? { width: 390, height: 844 } : { width: 1280, height: 800 }, hasTouch: !!o.phone, isMobile: !!o.phone })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 404/.test(m.text())) errors.push(m.text()); });
  await page.route('**/*', (r) => (/^(http:\/\/127\.0\.0\.1:|data:|blob:)/.test(r.request().url()) ? r.continue() : r.abort()));
  await page.goto(`http://127.0.0.1:${server.port}/?lang=${o.lang ?? 'en'}${o.still ? '&still' : ''}&config=${encodeURIComponent(JSON.stringify(o.config ?? {}))}`);
  await until(page, 'c._twin');
  return page;
}
const B = 'home-studio-card dialog[data-robot-box]', ASK = 'home-studio-card dialog[data-robot-ask=start]', ON = 'home-studio-card dialog[data-robot-ask=on]', PRESS = 'home-studio-card dialog[data-robot-ask=press]';
const r = (w: string) => `[data-robot=${w}]`;
const hold = (page: Page, id: string) => ev(page, `c._onRequest({ type: 'more-info', entityId: '${id}' })`);
const calls = (page: Page) => page.evaluate('window.calls.splice(0)') as Promise<any[]>;
const focus = (page: Page) => ev<string>(page, 'return R.activeElement && R.activeElement.dataset.robot');
const fits = async (page: Page, sel: string) => {
  const b = await page.locator(sel).evaluate((d) => { const x = d.getBoundingClientRect(); return { l: x.left, r: innerWidth - x.right, t: x.top, b: innerHeight - x.bottom, wide: d.scrollWidth - d.clientWidth, small: Math.min(...[...d.querySelectorAll('button, label')].filter((e) => (e as HTMLElement).offsetParent).map((e) => e.getBoundingClientRect().height)) }; });
  assert(b.l >= 0 && b.r >= 0 && b.t >= 0 && b.b >= 0 && b.wide <= 0 && b.small >= 40, `${sel} fits: ${JSON.stringify(b)}`);
};
const robotsPage = { layout: 'dashboard', dashboard: { start_tab: 'robots' } };
const press = (page: Page, e: string, svc: string) => page.locator(`home-studio-card [data-do=robot][data-e="${e}"][data-svc=${svc}]`).click();

try {
  // the house itself: a held vacuum opens its box, off until it is switched on
  const page = await open();
  await hold(page, VAC);
  await page.waitForSelector(`${B} ${r('off')}`);
  assert.equal(await page.locator(`${B} ${r('start')}, ${B} ${r('clean_area')}`).count(), 0);
  await fits(page, B);
  await shot(page, '1-light-1280-off');
  await page.click(`${B} ${r('switch')}`);
  await page.waitForSelector(`${B} ${r('clean_area')}`);
  assert.equal(await page.locator(`${B} [data-area]`).count(), 2, 'the room without an area is not offered');
  await page.check(`${B} [data-area=living_room]`);
  await page.check(`${B} [data-area=hall]`);
  await fits(page, B);
  await shot(page, '2-light-1280-on');
  await page.click(`${B} ${r('clean_area')}:has-text("Clean 2 rooms")`);
  await page.waitForSelector(ASK);
  assert.equal(await focus(page), 'no', 'Cancel has the keyboard');
  assert.match(await page.textContent(ASK) ?? '', /Start Robbie\?[\s\S]*Living room[\s\S]*Hall[\s\S]*A machine will start moving/);
  await fits(page, ASK);
  await shot(page, '3-light-1280-ask');
  await page.keyboard.press('Enter');                       // Enter on Cancel
  await page.waitForSelector(ASK, { state: 'detached' });
  assert.equal(await focus(page), 'clean_area', 'the keyboard is back where it was');
  await page.keyboard.press('Enter');
  await page.waitForSelector(ASK);
  await page.keyboard.press('Escape');
  await page.waitForSelector(ASK, { state: 'detached' });
  assert.deepEqual(await calls(page), [], 'Cancel and Escape send nothing');
  await page.click(`${B} ${r('clean_area')}`);
  await page.click(`${ASK} ${r('yes')}`);
  await page.waitForSelector(`${B} ${r('does')}:has-text("Cleaning")`);
  assert.deepEqual(await calls(page), [['vacuum.clean_area', { entity_id: VAC, cleaning_area_id: ['living_room', 'hall'] }]]);
  await shot(page, '4-light-1280-cleaning');
  // Pause at once; Continue asks again, and the question goes when the machine changes under it
  await page.click(`${B} ${r('pause')}`);
  await page.waitForSelector(`${B} ${r('does')}:has-text("Paused")`);
  assert.deepEqual(await calls(page), [['vacuum.pause', { entity_id: VAC }]]);
  await page.click(`${B} ${r('start')}:has-text("Continue")`);
  await page.waitForSelector(ASK);
  await page.evaluate(`window.set('${VAC}', 'error')`);
  await page.waitForSelector(ASK, { state: 'detached' });
  await page.waitForSelector(`${B} ${r('said')}:has-text("nothing was sent")`);
  // no connection: no start, but Stop goes out
  await page.evaluate('window.link(false)');
  await page.waitForSelector(`${B} ${r('start')}`, { state: 'detached' });
  await page.click(`${B} ${r('stop')}`);
  await page.waitForFunction('window.calls.length === 1');
  assert.deepEqual(await calls(page), [['vacuum.stop', { entity_id: VAC }]]);
  await page.evaluate('window.link(true)');
  await page.click(`${B} ${r('details')}`);
  assert.deepEqual(await page.evaluate('window.more.splice(0)'), [VAC], 'Home Assistant\'s own dialog is behind Details');
  // a vacuum the house does not name is Home Assistant's
  await hold(page, 'vacuum.visitor');
  await page.waitForFunction('window.more.length === 1');
  assert.equal(await page.locator(B).count(), 0);

  // ⚙: the same switch, and off takes the open question away
  assert.deepEqual(await ev(page, `const b = R.querySelector('[data-robots]'); return [b.hidden, b.classList.contains('on')]`), [false, true]);
  await page.evaluate(`window.set('${VAC}', 'docked')`);
  await page.evaluate(`void window.card._robots().then((m) => m.tellRobot(window.card, '${VAC}', 'start'))`);
  await page.waitForSelector(ASK);
  await ev(page, `R.querySelector('[data-robots]').click()`);
  await page.waitForSelector(ASK, { state: 'detached' });
  assert.deepEqual(await calls(page), []);
  // the room sheet sends the vacuum to its own room
  await ev(page, `R.querySelectorAll('dialog[open]').forEach((d) => d.close()); c._robots().then((m) => m.setRobots(c, true)); c.openRoom('hall')`);
  await page.waitForSelector('home-studio-card [data-robot-room]');
  await shot(page, '5-light-1280-room');
  await page.click('home-studio-card [data-robot-room]');
  await page.click(`${B} ${r('clean_area')}:has-text("Clean this room")`);
  await page.click(`${ASK} ${r('yes')}`);
  await page.waitForFunction('window.calls.length === 1');
  assert.deepEqual(await calls(page), [['vacuum.clean_area', { entity_id: VAC, cleaning_area_id: ['hall'] }]]);
  // any other button of the card that is tied to a machine
  await page.click(`${B} .x`);
  await ev(page, `void c._callService('homeassistant', 'toggle', { entity_id: '${MOW}' })`);
  await page.waitForSelector(`${B}[data-robot-box="${MOW}"]`);
  await page.click(`${B} .x`);
  await ev(page, `void c._callService('button', 'press', { entity_id: 'button.meadow_zone' })`);
  await page.waitForSelector(PRESS);
  assert.equal(await focus(page), 'no');
  await shot(page, '6-light-1280-button');
  await page.click(`${PRESS} ${r('no')}`);
  await page.waitForSelector(PRESS, { state: 'detached' });
  assert.deepEqual(await calls(page), [], 'a toggle opens the box, and a No presses no button');
  assert.equal(await page.evaluate(`Object.keys(localStorage).concat(Object.keys(sessionStorage)).some((k) => /robot/i.test(k))`), false, 'nothing is kept');
  await page.reload();
  await until(page, 'c._twin');
  await hold(page, VAC);
  await page.waitForSelector(`${B} ${r('switch')}[aria-checked=false]`);
  await page.context().close();

  // the dashboard's page of robots: off, on, start, pause, home
  const dash = await open({ config: { ...robotsPage, theme: 'dark' } });
  await dash.waitForSelector(`home-studio-card [data-do=robot][data-e="${MOW}"]`);
  assert.equal(await dash.locator('home-studio-card [data-do=robot][data-e="vacuum.visitor"]').count(), 0, 'one the house does not name: only the way to Home Assistant');
  await shot(dash, '7-dark-1280-page');
  await press(dash, MOW, 'start_mowing');
  await dash.waitForSelector(ON);
  assert.equal(await focus(dash), 'no');
  await shot(dash, '8-dark-1280-switch');
  await dash.click(`${ON} ${r('yes')}`);
  await dash.waitForSelector(`${ASK}:has-text("Start Meadow?")`);
  await shot(dash, '9-dark-1280-ask');
  assert.deepEqual(await calls(dash), [], 'the switch starts nothing');
  await dash.click(`${ASK} ${r('yes')}`);
  await dash.waitForSelector(`home-studio-card [data-do=robot][data-e="${MOW}"][data-svc=pause]`);
  assert.deepEqual(await calls(dash), [['lawn_mower.start_mowing', { entity_id: MOW }]]);
  await press(dash, MOW, 'pause');
  await dash.waitForFunction('window.calls.length === 1');
  await dash.waitForSelector(`home-studio-card [data-do=robot][data-e="${MOW}"][data-svc=dock]`);
  await press(dash, MOW, 'dock');                          // paused: it would start moving
  await dash.waitForSelector(`${ASK}:has-text("drives home")`);
  await dash.keyboard.press('Escape');
  assert.deepEqual(await calls(dash), [['lawn_mower.pause', { entity_id: MOW }]]);
  await dash.context().close();

  // guest presentation, view-only (with `allow` too) and the dry run
  for (const config of [{ guest: true }, { view_only: true }, { view_only: true, allow: ['vacuum', 'lawn_mower'] }]) {
    const p = await open({ config: { ...robotsPage, ...config } });
    await p.waitForTimeout(1200);
    assert.equal(await p.locator('home-studio-card [data-do=robot]').count(), 0, JSON.stringify(config));
    await ev(p, `return c._robots().then((m) => { m.setRobots(c, true); return m.tellRobot(c, '${VAC}', 'start'); })`);
    await ev(p, `void c._callService('vacuum', 'start', { entity_id: '${VAC}' })`);
    await p.waitForTimeout(300);
    assert.equal(await p.locator('home-studio-card dialog[open]').count(), 0);
    assert.equal(await ev(p, `const b = R.querySelector('[data-robots]'); return !b || b.hidden`), true);
    assert.deepEqual(await calls(p), []);
    await p.context().close();
  }
  const dry = await open({ config: { dry_run: true } });
  await ev(dry, `void c._robots().then((m) => { m.setRobots(c, true); return m.tellRobot(c, '${VAC}', 'start'); })`);
  await dry.waitForSelector(`${ASK}:has-text("Dry run: nothing is sent")`);
  await dry.click(`${ASK} ${r('yes')}`);
  await dry.waitForSelector(ASK, { state: 'detached' });
  await dry.waitForTimeout(300);
  assert.deepEqual(await calls(dry), []);
  await dry.context().close();

  // a phone: Swedish and light, English and dark
  for (const [lang, theme, n] of [['sv', 'light', 10], ['en', 'dark', 13]] as const) {
    const phone = await open({ phone: true, lang, config: { theme } });
    await hold(phone, VAC);
    await phone.locator(`${B} ${r('switch')}`).tap();
    await phone.locator(`${B} [data-area=hall]`).tap();
    await fits(phone, B);
    await shot(phone, `${n}-${theme}-390-${lang}-box`);
    await phone.locator(`${B} ${r('clean_area')}`).tap();
    await phone.waitForSelector(ASK);
    assert.equal(await focus(phone), 'no');
    if (lang === 'sv') assert.match(await phone.textContent(ASK) ?? '', /Starta Robbie\?[\s\S]*Hall[\s\S]*En maskin börjar röra sig/);
    await fits(phone, ASK);
    await shot(phone, `${n + 1}-${theme}-390-${lang}-ask`);
    await phone.context().close();
    const dp = await open({ phone: true, lang, config: { ...robotsPage, theme } });
    await dp.waitForSelector(`home-studio-card [data-do=robot][data-e="${MOW}"]`);
    await dp.locator(`home-studio-card [data-do=robot][data-e="${MOW}"]`).first().scrollIntoViewIfNeeded();
    await shot(dp, `${n + 2}-${theme}-390-${lang}-page`);
    assert(await dp.evaluate('document.documentElement.scrollWidth <= innerWidth'));
    await dp.context().close();
  }

  assert.deepEqual(errors, [], 'no page errors');
  console.log('card-robots: ok; pictures in', shots);
} finally { await browser.close(); server.stop(true); }
process.exit(0);
