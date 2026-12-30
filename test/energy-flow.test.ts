// The energy layer's lines, arrows, glow and tags (#960) in the real viewer code, on a made-up model without a browser.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import type { EnergyPicture } from '../src/core/energy-picture.ts';
import { EnergyFlow } from '../src/viewer/energy-flow.ts';
import { allFlows, flowMaker, powerFrame } from '../src/viewer/power-flow.ts';

const saved = { document: (globalThis as any).document, matchMedia: (globalThis as any).matchMedia };
let calm = false;
beforeAll(() => {
  const g = new Proxy({}, { get: () => () => ({ addColorStop() {} }), set: () => true });
  (globalThis as any).document = { createElement: () => ({ width: 0, height: 0, getContext: () => g }) };
  (globalThis as any).matchMedia = () => ({ matches: calm });
});
afterAll(() => { Object.assign(globalThis, saved); });

const thing = (id: string, w: number | null, more: object = {}) => ({ id, name: id, w, entities: [`sensor.${id}`], ...more });
const picture = (o: { sun?: number | null; battery?: number | null; grid?: number | null; oven?: number | null } = {}): EnergyPicture => {
  const v = { sun: 3000, battery: 800, grid: -1200, oven: 600, ...o };
  return { grid: { w: v.grid, entities: ['sensor.meter'] }, solar: [{ ...thing('sun', v.sun), roof: 'roof.roofs[0].solar[0]' }], battery: [{ ...thing('cell', v.battery), soc: 60, device: 'cell' }],
    made: { w: v.sun }, stored: { w: v.battery }, used: { w: 1000 }, consumers: [thing('oven', v.oven)], other: { w: 400 } };
};
/** Panels at 6 m, the fuse box in the east, a battery in the west, perhaps an inverter; the street to the north. */
function house(o: { box?: boolean; inverter?: boolean } = {}) {
  const model = new THREE.Group(), floor = new THREE.Group(), roof = new THREE.Group();
  floor.userData.floor = 'ground'; roof.userData.floor = 'roof'; roof.position.y = 3;
  model.add(floor, roof);
  const put = (parent: THREE.Object3D, at: [number, number, number], size: [number, number, number], userData: object, material = 'x') => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshBasicMaterial({ name: material }));
    m.position.set(...at); m.userData = userData; parent.add(m); return m;
  };
  const panels = put(roof, [5, 3, -3], [5, 0.04, 2], { part: 'solar', src: 'roof.roofs[0].solar[0]' }, 'Solar panel');
  put(floor, [1, 1, -2], [0.3, 1, 0.3], { kind: 'battery', entity_id: 'sensor.cell', uid: 'device:cell' });
  if (o.inverter) put(floor, [2, 1, -5], [0.3, 0.5, 0.2], { kind: 'inverter', entity_id: 'sensor.inverter' });
  const group = new THREE.Group(), mk = flowMaker(group), tags: any[] = [];
  const tag = (cls: string) => { const g: any = { cls, show: false, html: '' }; tags.push(g); return g; };
  const at = new THREE.Vector3(9, 1.4, -1), feed: any = mk({ sensor: 'sensor.meter' }, '#ffd54f'), oven: any = mk({ sensor: 'sensor.oven', label: 'Oven', floor: 'ground' }, '#ff8a3d');
  feed.tag = tag('grid'); oven.tag = tag('oven');
  const core: any = {
    _ready: true, _powerOn: true, _floor: 'outdoor', _shows: () => true, _model: model, _scene: new THREE.Group(), _legend: { innerHTML: '', style: {} }, _hass: { states: {} }, invalid: 0,
    _floors: { ground: { node: floor, z: 0, lift: 0, liftTo: 0 }, roof: { node: roof, z: 3, lift: 0, liftTo: 0 } },
    _power: o.box === false ? null : { g: { floor: 'ground', box: [9, 1, 1.4], sensor: 'sensor.meter' }, flows: [oven], feed, group, total: 0, dirty: true, mk },
    _addTag: (cls: string) => tag(cls), _setTag: (g: any, html: string, show: boolean) => { g.html = html; g.show = show; }, _setPower: () => {}, _invalidate: () => { core.invalid++; }, _applyPower: () => core.flow.apply(),
  };
  core.flow = new EnergyFlow(core);
  /** builds the lines as a frame does; the box, the oven and the street have simple routes here */
  const frame = (dt = 0.1) => powerFrame(core._power, dt, core._floors, () => {
    if (core._power.g) for (const f of [oven, feed]) { f.curve = new THREE.LineCurve3(f === feed ? new THREE.Vector3(9, 0, -9) : at, f === feed ? at : new THREE.Vector3(4, 1, -4)); f.len = 5; f.mesh.visible = f.w >= 1; f.built = f.w; f.arrows.visible = f.mesh.visible; f.dots.visible = false; }
    core.flow.build();
  }, core.flow.still);
  const line = (k: string) => (k === 'grid' ? feed : core.flow.lines.get(k));
  /** where the first arrow stands, and which way it points */
  const arrow = (k: string) => { const m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(); line(k).arrows.getMatrixAt(0, m); m.decompose(p, q, new THREE.Vector3()); return { p, dir: new THREE.Vector3(0, 1, 0).applyQuaternion(q) }; };
  const ends = (k: string) => { const c = line(k).curve; return [c.getPointAt(0), c.getPointAt(1)].map((p: THREE.Vector3) => p.toArray().map((n) => Math.round(n * 10) / 10 + 0)); };
  const glow = () => { const g = core.flow.panels[0].glow[0]; return g?.visible ? g.material.opacity : 0; };
  const text = (cls: string) => tags.find((g) => g.cls.includes(cls))!;
  return { core, set: (p: EnergyPicture | null) => core.flow.set(p), frame, line, arrow, ends, glow, text, panels };
}

describe('the lines', () => {
  test('noon: panels to the box, the box to the battery and the street, with arrows that way', () => {
    const h = house();
    h.set(picture()); h.frame();
    expect(h.ends('solar sun')).toEqual([[5, 6, -3], [9, 1.4, -1]]);
    expect(h.ends('battery cell')).toEqual([[1, 1, -2], [9, 1.4, -1]]);
    expect([h.line('solar sun').back, h.line('battery cell').back, h.line('grid').back]).toEqual([false, true, true]);
    // out to the street: the arrow points away from the box and moves away from it
    h.line('grid').phase = 0.1; h.frame();                                      // the start is by chance: not where it wraps round
    const a = h.arrow('grid'); h.frame(); const b = h.arrow('grid');
    const box = new THREE.Vector3(9, 1.4, -1);
    expect(a.dir.dot(a.p.clone().sub(box))).toBeGreaterThan(0);
    expect(b.p.distanceTo(box)).toBeGreaterThan(a.p.distanceTo(box));
    for (const f of allFlows(h.core._power)) expect(f.dots.visible).toBe(false);
    expect([h.text('grid').html, h.text('battery').html]).toEqual(['<b>1.2 kW</b> Sold to the grid', '<b>800 W</b> Into the battery <small>· 60 %</small>']);
  });
  test('night: the battery and the grid give, the panels are dark and have no line', () => {
    const h = house();
    h.set(picture()); h.frame();
    expect(h.glow()).toBeGreaterThan(0.3);
    h.set(picture({ sun: 0, battery: -900, grid: 100 })); h.frame();
    expect([h.line('solar sun').mesh.visible, h.line('battery cell').mesh.visible, h.line('battery cell').back, h.line('grid').back]).toEqual([false, true, false, false]);
    expect(h.glow()).toBe(0);
    expect(h.text('battery').html).toContain('From the battery');
  });
  test('an unknown value: "?", no line and no glow; the others go on', () => {
    const h = house();
    h.set(picture()); h.frame();
    h.set(picture({ sun: null, grid: null, oven: null })); h.frame();
    for (const k of ['solar sun', 'grid']) expect([k, h.line(k).mesh.visible, h.line(k).arrows.visible]).toEqual([k, false, false]);
    expect(h.glow()).toBe(0);
    for (const c of ['solar', 'grid', 'oven']) { expect(h.text(c).html).toStartWith('<b>?</b>'); expect(h.text(c).show).toBe(true); }
    expect(h.line('battery cell').mesh.visible).toBe(true);
  });
  test('an inverter in the house stands between the panels and the box', () => {
    const h = house({ inverter: true });
    h.set(picture()); h.frame();
    expect(h.ends('solar sun')[1]).toEqual([2, 1, -5]);
    expect(h.ends('inverter')).toEqual([[2, 1, -5], [9, 1.4, -1]]);
  });
  test('an old value stands still and is faint; so does all of it with reduced motion', () => {
    const h = house(), old = picture();
    old.solar[0]!.stale = true;
    h.set(old); h.frame();
    h.line('battery cell').phase = 0.1; h.frame();
    const at = h.arrow('solar sun').p, moving = h.arrow('battery cell').p;
    expect(h.frame()).toBe(true);
    expect(h.arrow('solar sun').p.equals(at)).toBe(true);
    expect(h.arrow('battery cell').p.equals(moving)).toBe(false);
    expect(h.line('solar sun').mesh.material.opacity).toBeLessThan(0.5);
    calm = true;
    try {
      const still = h.arrow('battery cell').p;
      expect(h.frame()).toBe(false);
      expect(h.arrow('battery cell').p.equals(still)).toBe(true);
    } finally { calm = false; }
  });
  test('a house without a fuse box still has its glow, tags and list, and no lines', () => {
    const h = house({ box: false });
    h.set(picture()); h.frame();
    expect(h.core.flow.lines.size).toBe(0);
    expect(h.glow()).toBeGreaterThan(0);
    expect(h.core._legend.innerHTML).toContain('Sold to the grid');
  });
  test('without a picture nothing of it is there, and taking it away leaves the plain power flow', () => {
    const h = house();
    expect(h.core.flow.apply()).toBe(false);
    expect(h.core._power.extra).toBeUndefined();
    h.set(picture()); h.frame();
    h.set(null);
    expect([h.core._power.extra, h.core._power.dirty, h.glow(), h.line('grid').back, h.line('grid').keepTag, h.line('grid').arrows.on]).toEqual([undefined, true, 0, false, false, false]);
    expect(h.line('solar sun').mesh.visible).toBe(false);
  });
  test('the lines are built again only when one comes, goes or turns', () => {
    const h = house();
    h.set(picture()); h.frame();
    h.set(picture({ sun: 3010 }));
    expect(h.core._power.dirty).toBe(false);
    h.set(picture({ battery: -800 }));
    expect(h.core._power.dirty).toBe(true);
  });
});
