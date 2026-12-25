// Names from the house file and Home Assistant are text in the viewer's labels, never markup (#595):
// bun test/browser/viewer-text.ts (installed Chrome or CHROME_PATH). Gives every label a name with markup in it,
// then an ordinary one with & and an apostrophe, and reads what each label shows.
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { builtViewer } from './build.ts';
import { chromium, deadline, stepTimeout, track } from './guard.ts';
stepTimeout(60000);
deadline(120000);
import { viewerFixture } from '../fixtures/viewer/build.ts';

const root = join(import.meta.dir, '../..');
const viewerJs = builtViewer();
const built = await Bun.build({ entrypoints: [join(root, 'src/viewer/fakes.ts')], format: 'esm', target: 'browser' });
assert(built.success, String(built.logs));
const fakesJs = await built.outputs[0]!.text();
const house = await viewerFixture('bungalow');

const PAGE = `<!doctype html><meta charset="utf-8"><style>#v{width:640px;height:420px}</style>
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/":"/three/"}}</script>
<div id="v"></div><script type="module">
import * as V from '/house-viewer.js'; import * as F from '/fakes.js';
window.V = V; window.F = F; window.ok = true;
</script>`;
const server = track(Bun.serve({
  port: 0, hostname: '127.0.0.1',
  fetch(req) {
    const p = decodeURIComponent(new URL(req.url).pathname);
    const js = { headers: { 'content-type': 'text/javascript' } };
    if (p === '/') return new Response(PAGE, { headers: { 'content-type': 'text/html' } });
    if (p === '/house-viewer.js') return new Response(Bun.file(viewerJs), js);
    if (p === '/fakes.js') return new Response(fakesJs, js);
    if (p.startsWith('/three/') && !p.includes('..')) return new Response(Bun.file(join(root, 'node_modules', p)), js);
    if (p === '/house.glb') return new Response(new Blob([house.glb as BlobPart]));
    if (p === '/twin.json') return Response.json(house.twin);
    return new Response('not found', { status: 404 });
  },
}));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
}).catch((e) => { server.stop(true); throw e; });
try {
  const page = await browser.newPage({ viewport: { width: 700, height: 480 } });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.port}/`);
  await page.waitForFunction(() => (window as any).ok);
  await page.evaluate(async () => {
    const { V, F } = window as any, src = new F.FakeStateSource([F.entityState('sun.sun', 'above_horizon', { elevation: 35, azimuth: 190 })]);
    const v = V.mount(document.getElementById('v')!, { model: { glbUrl: '/house.glb', twinUrl: '/twin.json' }, states: src, quality: 'low', camera: { floor: 'ground' } });
    Object.assign(window, { v, src });
    await v.ready;
    v.core.pause(true);                                         // the labels are read, not drawn: no software-rendered frames
    v.core._persons = () => ['person.a', 'person.b', 'person.c'];      // the card's list; Studio has none
    v.core._energy = { today: { byFlow: new Map(), hasGrid: true, kwh: 2, cost: 3, price: 1 }, kwh: (n: number) => n + ' kWh', money: (n: number) => n + ' ' + (window as any).currency };
  });

  // every label with `name` in it: what it shows, its markup, and pictures' addresses
  const show = (name: string) => page.evaluate(async (name) => {
    const { v, src, F } = window as any, core = v.core, twin = core._twin, E = F.entityState;
    (window as any).currency = name;
    const room = core._labels.find((l: any) => l.def.temperature), flow = core._power.flows[0], pump = core._devices.find((d: any) => d.kind === 'heatpump');
    const tv = core._devices.find((d: any) => d.kind === 'screen' && d.tag), machine = core._power.g.sensor, car = core._car;
    room.def.label = name; flow.def.label = name; pump.u.label = name;
    car.name = name; car.presence = null;
    if (!car.el) car.el = document.createElement('div');
    core._alerts = [{ node: car.node, tag: core._addTag('htag halert', 'ground', car.node.position.clone()), list: [['binary_sensor.car_alert', name]] }];
    const pics = { 'person.a': '/api/image/a"b.png', 'person.b': 'javascript:alert(1)', 'person.c': undefined } as Record<string, string | undefined>;
    for (const s of [E(room.def.temperature, '21.5', { unit_of_measurement: name }), E(flow.def.sensor, '1500', { unit_of_measurement: 'W' }), E(machine, '2500', { unit_of_measurement: 'W' }),
      E('binary_sensor.car_alert', 'on'), E(pump.entity, 'on'), E(tv.entity, 'playing', { media_title: name, media_artist: 'by ' + name, entity_picture: '/cover.png?a=1&b="2' }),
      E('sensor.low', name.length > 20 ? '5' : '4', { device_class: 'battery', friendly_name: name + ' Battery' }), E('weather.home', name, { temperature: 12, wind_speed: 0 }),
      // the chip shows the first word of a person's name: no spaces in this one
      ...Object.entries(pics).map(([id, entity_picture]) => E(id, name.length > 20 ? 'home' : 'away', { friendly_name: name.replace(/ /g, '/'), entity_picture })),
    ]) src.set(s.entity_id, s.state, s.attributes);
    core._config.weather = 'weather.home';
    core._where['sensor.low'] = Object.values(core._where)[0];
    core._hass = core._composeHass();
    core._roomsByArea = { ...core._roomsByArea, x: room.def };
    core._hass.entities = { 'sensor.low': { area_id: 'x' } };
    core._showBat = true; core._setPower(true); core._applyStates(); core._applyWeather(core._hass);
    const read = (el: Element | null) => ({ text: el?.textContent ?? '', html: el?.innerHTML ?? '' });
    const out: Record<string, { text: string; html: string }> = {
      temperature: read(room.el), legend: read(core._legend), power: read(flow.tag.el), battery: read(core._batteries[0]?.el ?? null),
      heatpump: read(pump.tag.el), car: read(car.el), playing: read(tv.tag.el), people: read(core._people), weather: read(core._wxChip),
    };
    const srcs = [...core._people.querySelectorAll('.person')].map((c: any) => c.querySelector('img')?.getAttribute('src') ?? null);
    const title = core._people.children[0].title;
    // the walk's action label: a door's name, then an entity's friendly name
    if (!core._wrap.querySelector('.aim')) core._wrap.appendChild(Object.assign(document.createElement('div'), { className: 'aim' }));   // the card's two
    core._gameEl.innerHTML = '<span data-k="room"></span>';
    core._setGame(true);
    const g = core._game;
    for (const [k, act] of [['door', { door: { name, to: 0 } }], ['entity', { entity: 'light.hostile' }]] as const) {
      src.set('light.hostile', 'off', { friendly_name: name });
      core._hass = core._composeHass();
      const box = core._boxes[Object.keys(core._boxes)[0]!].box.clone();
      box.min.set(g.pos.x - 0.1, g.y, g.pos.z - 0.1); box.max.set(g.pos.x + 0.1, g.y + 1, g.pos.z + 0.1);
      core._acts = [{ ...act, floor: g.floor, box, reach: 2 }];
      core._wrap.classList.remove('touch');
      core._gameFrame(0.01, performance.now());
      out['walk ' + k] = read(core._actEl);
    }
    core._setGame(false);
    await new Promise((r) => setTimeout(r, 200));       // time for a picture that should not be there to fail to load
    return { out, srcs, title, ran: (window as any).ran ?? 0, strays: document.querySelectorAll('#v img[onerror*="ran"], #v u').length };
  }, name);

  const bad = `<img src=x onerror="window.ran=1"><u>T</u>&amp;"'`, fine = "Tom & Jerry's";
  const badly = await show(bad), well = await show(fine);
  const failures: string[] = [];
  for (const [name, r] of [[bad, badly], [fine, well]] as const) {
    for (const [where, l] of Object.entries(r.out)) {
      const want = where === 'people' ? name.replace(/ /g, '/') : name;
      if (!l.text.includes(want)) failures.push(`${where}: ${JSON.stringify(want)} is not shown as written: ${l.html}`);
      if (/<u>|<img[^>]*ran/.test(l.html)) failures.push(`${where}: the name became markup: ${l.html}`);
    }
    if (r.ran || r.strays) failures.push(`markup from a name reached the page (ran ${r.ran}, ${r.strays} elements)`);
  }
  assert.deepEqual(failures, []);
  const o = well.out;
  assert.equal(o.temperature!.text.split(fine).length, 3, 'the room and its unit: ' + o.temperature!.text);
  assert.equal(o.car!.text.split(fine).length, 3, "the car's name and its alert, escaped once: " + o.car!.text);
  assert.equal(o.legend!.text.split(fine).length, 4, 'the legend: a consumer and two amounts of money: ' + o.legend!.text);
  assert.match(o.power!.html, /<b>1[.,]5\d* kW<\/b>/, 'the watts stay bold');
  assert.match(o.car!.html, /<b>⚠ /, 'the alert stays bold');
  assert.match(o.heatpump!.html, /<b>/);
  assert.match(o.playing!.html, /<img class="hart" src="\/cover\.png\?a=1&amp;b=&quot;2"/, 'the cover, its address in full');
  assert.match(o['walk door']!.html, /^<kbd>E<\/kbd>/, 'the key stays a key');
  assert.deepEqual(well.srcs, ['/api/image/a"b.png', null, null], 'pictures: an address in full, none with another scheme');
  assert(well.title.startsWith(fine.replace(/ /g, '/')), 'the tooltip is plain text: ' + well.title);
  assert.deepEqual(errors, []);
  console.log(`viewer text: ${Object.keys(o).join(', ')} show names as written`);
} finally { await browser.close(); server.stop(true); }
