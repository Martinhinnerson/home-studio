// Render · Live inside Home Assistant's panel (#658): the built editor in the panel's iframe, with no dev server
// behind it. A stand-in for the panel page holds a fake `hass` and answers the panel protocol as ha-home-studio's
// home-studio-panel.js does, running src/ha/panel-live.ts (the same watch logic that file mirrors).
// Live shows a lamp on, a state change turns it off, control is off by default; enabled (an admin, the address typed)
// a tap calls hass.callService; leaving Live ends the watch; a non-admin only observes; playback reads the history
// through the panel; the token never reaches the iframe.
// bun test/browser/ha-live-panel.ts (installed Chrome or CHROME_PATH). Never a real Home Assistant.
import { strict as assert } from 'node:assert';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Frame } from 'playwright-core';
import { chromium, track, type Page } from './guard.ts';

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

const server = track(Bun.serve({
  port: 0, hostname: '127.0.0.1',
  async fetch(req) {
    const path = decodeURIComponent(new URL(req.url).pathname);
    if (path === '/') return new Response(PANEL, { headers: { 'content-type': 'text/html' } });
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
  assert.equal(await F.locator('[data-why]').count(), 0, '"Why did this change?" needs the dev server: not offered here');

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
  assert.equal((await P<any[]>('hass.calls')).length, 1);

  // the token never went to the iframe, and no dev server was asked for anything
  assert.equal((await P<string[]>('window.posted')).filter((s) => s.includes(TOKEN)).length, 0, 'no token in any message to the editor');
  assert.equal(await F.evaluate((tok) => document.documentElement.outerHTML.includes(tok) || JSON.stringify(localStorage).includes(tok), TOKEN), false);
  assert.deepEqual(apis, [], 'no /api/ha request: there is no dev server in Home Assistant');
  assert.deepEqual(errors, []);
  console.log('Render · Live in the Home Assistant panel: live states, a change, control through hass.callService, playback, observe-only for non-admins');
} finally { await browser.close(); server.stop(true); }
