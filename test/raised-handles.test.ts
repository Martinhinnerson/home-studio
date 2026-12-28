// The handles of a raised deck, and of a railing on it, are at its top in 3D, and a drag there follows the pointer (#848).
import { expect, test } from 'bun:test';
import * as THREE from 'three';
import { SiteTool } from '../src/app/tool-site.ts';
import { HouseDocument } from '../src/core/document.ts';
import { deckTop, raisedTop } from '../src/geom/site-features.ts';

const house = HouseDocument.parse(`house: Box
site:
  grade: 0.2
  plot: [-5, -5, 20, 15]
  features:
    - {type: deck, id: low, points: [[0, 0], [4, 0], [4, 3], [0, 3]], height: 1.4}
    - {type: terrace, id: high, points: [[6, 0], [9, 0], [9, 3], [6, 3]], level: upper}
    - {type: railing, id: on-low, points: [[0, 0], [4, 0]], on: low, height: 0.9}
    - {type: railing, id: on-floor, points: [[1, 5], [3, 5]], level: upper, height: 1.1}
    - {type: railing, id: on-ground, points: [[1, 9], [3, 9]]}
    - {type: lawn, id: lawn, points: [[0, 8], [4, 8], [4, 11], [0, 11]]}
floors:
  - {id: ground, z: 0.5, height: 2.5, walls: [{from: [0, 5], to: [8, 5], outer: true}]}
  - {id: upper, z: 3.2, height: 2.5, walls: [{from: [0, 5], to: [8, 5], outer: true}]}
`).house();

test('the top: the deck, the terrace at its floor, the railing on either; the ground\'s things have none', () => {
  const tops = house.site.features!.map((f) => raisedTop(house, f));
  expect(tops[0]).toBeCloseTo(1.6, 6);
  expect(tops[0]).toBe(deckTop(house, house.site.features![0]!));
  expect(tops[1]).toBeCloseTo(3.2, 6);
  expect(tops[2]).toBeCloseTo(2.5, 6);
  expect(tops[3]).toBeCloseTo(4.3, 6);
  expect(tops.slice(4)).toEqual([null, null]);
});

// the tool with a real camera looking down at an angle, and no page
function toolOn(i: number) {
  const W = 1000, H = 700, camera = new THREE.PerspectiveCamera(40, W / H, 0.1, 200);
  camera.position.set(12, 9, 14); camera.lookAt(2, 0, -2); camera.updateMatrixWorld();
  const floorPoint = (ev: any, z: number) => {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((ev.clientX / W) * 2 - 1, 1 - (ev.clientY / H) * 2), camera);
    const hit = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -z), new THREE.Vector3());
    return hit ? [hit.x, -hit.z] : null;
  };
  const vp = { mode: '3d', site: true, floorPoint, sitePoint: (ev: any, site: any) => floorPoint(ev, site.grade), metresPerPixel: () => 0.02 };
  const tool = Object.create(SiteTool.prototype) as any;
  const put = (k: string, value: unknown) => Object.defineProperty(tool, k, { value, writable: true, configurable: true });
  const path = ['site', 'features', i];
  put('ed', { house, vp, gridStep: 0.1, selection: { path, uid: '' }, selected: [{ path }], doc: { get: () => house.site.features![i] }, states: { isLocked: () => false } });
  put('vp', vp); put('kind', 'paths'); put('pts', []);
  const screen = (p: number[]) => { const v = new THREE.Vector3(p[0], p[2], -p[1]!).project(camera); return { clientX: ((v.x + 1) / 2) * W, clientY: ((1 - v.y) / 2) * H, altKey: true }; };
  return { tool, screen };
}

test('a pointer on a raised handle is at that point, and dragging there keeps it under the pointer', () => {
  for (const [i, z] of [[0, 1.65], [1, 3.25], [2, 2.55]] as const) {
    const { tool, screen } = toolOn(i);
    for (const p of [...house.site.features![i]!.points, [2.5, 1.5]]) {
      const at = tool.at3(p, 0.1);
      expect(at[2]).toBeCloseTo(z, 6);
      const to = tool.point(screen(at), { uid: '', index: 0 });
      expect(to[0]).toBeCloseTo(p[0]!, 2);
      expect(to[1]).toBeCloseTo(p[1]!, 2);
    }
  }
});
test('what lies on the ground, and a draft, keep to the ground', () => {
  expect(toolOn(5).tool.at3([1, 9], 0.1)[2]).toBeCloseTo(0.3, 6);
  const { tool, screen } = toolOn(0);
  // the first point of something new, while the deck is selected
  expect(tool.point(screen([2, 2, 0.2]))[1]).toBeCloseTo(2, 2);
  tool.pts = [[1, 1]];
  expect(tool.at3([1, 1], 0.1)[2]).toBeCloseTo(0.3, 6);
  expect(tool.under(screen([2, 2, 0.2]))[0]).toBeCloseTo(2, 6);
});
test('the height stays as at the press while something is dragged', () => {
  const { tool } = toolOn(0);
  tool.at3([0, 0]);
  tool.edge = { k: 0, from: [0, 0], by: 0 };
  tool.ed.house = { ...house, site: { ...house.site, grade: 1 } };
  expect(tool.at3([0, 0])[2]).toBeCloseTo(1.65, 6);
  tool.edge = null;
  expect(tool.at3([0, 0])[2]).toBeCloseTo(2.45, 6);
});
