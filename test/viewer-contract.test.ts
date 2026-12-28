// HouseViewer v1 contract (src/viewer/contract.ts): the pair check on ha-home-studio's two public example
// houses, built here and loaded with three.js 0.170's GLTFLoader (the card's loader), and the fake
// state source and action adapter that later viewer tasks test against.

import { beforeAll, describe, expect, test } from 'bun:test';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { actionAllowed, checkPair, glbJson, ViewerError, type GlbJson, type StateEvent, type Twin } from '../src/viewer/contract.ts';
import { entityState, FakeActionAdapter, FakeStateSource } from '../src/viewer/fakes.ts';
import { writeGlb } from '../src/export/glb.ts';
import { viewerFixture, VIEWER_HOUSES, type ViewerFixture } from './fixtures/viewer/build.ts';

const fx: Record<string, ViewerFixture> = {};
beforeAll(async () => { for (const h of VIEWER_HOUSES) fx[h] = await viewerFixture(h); });

const load = (bytes: Uint8Array): Promise<any> => {
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return new Promise((ok, fail) => new GLTFLoader().parse(ab, '', ok, fail));
};
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

describe('house.glb carries its build id', () => {
  test('asset.extras.build equals twin.json build', () => {
    for (const h of VIEWER_HOUSES) {
      const j = glbJson(fx[h].glb);
      expect(j.asset?.extras?.build).toEqual(fx[h].twin.build as any);
      expect(fx[h].twin.build?.id).toMatch(/^[0-9a-f]{12}$/);
    }
  });
  test('without assetExtras the asset has no extras (other GLBs unchanged)', () => {
    expect(glbJson(writeGlb([])).asset).toEqual({ version: '2.0', generator: 'home-studio' });
  });
  test('the two houses have different ids', () => {
    expect(fx.bungalow.twin.build!.id).not.toBe(fx['small-villa'].twin.build!.id);
  });
});

describe('checkPair accepts matching pairs', () => {
  for (const h of VIEWER_HOUSES) {
    test(`${h}: loaded with GLTFLoader, strict and with the expected id`, async () => {
      const gltf = await load(fx[h].glb);
      expect(gltf.asset.extras.build.id).toBe(fx[h].twin.build!.id);       // three passes asset extras through
      const r = checkPair(gltf.parser.json as GlbJson, fx[h].twin, { strict: true, expect: fx[h].twin.build!.id });
      expect(r).toEqual({ ok: true, status: 'match', buildId: fx[h].twin.build!.id, warnings: [] });
      // the floors the viewer will find are the twin's
      const floors = gltf.scene.children.map((c: any) => c.userData.floor).filter(Boolean).sort();
      expect(floors).toEqual(Object.keys(fx[h].twin.floors).sort());
    });
  }
});

describe('checkPair rejects mismatched pairs', () => {
  test("one house's model with the other's twin", () => {
    for (const [a, b] of [['bungalow', 'small-villa'], ['small-villa', 'bungalow']]) {
      const r = checkPair(glbJson(fx[a].glb), fx[b].twin);
      expect(r.ok).toBe(false);
      expect(r.error).toContain('different builds');
    }
  });
  test('the same, without build ids (legacy): floors give it away', () => {
    const g = glbJson(fx.bungalow.glb); delete g.asset!.extras;
    const t = clone(fx['small-villa'].twin); delete t.build;
    const r = checkPair(g, t);
    expect(r.ok).toBe(false);
    expect(r.error).toContain('different floors');
  });
  test('a stale build id: the host expected another build', () => {
    const r = checkPair(glbJson(fx.bungalow.glb), fx.bungalow.twin, { expect: '000000000000' });
    expect(r.ok).toBe(false);
    expect(r.error).toContain('stale');
  });
  test('a stale twin: same house, an older build', () => {
    const t = clone(fx.bungalow.twin); t.build = { id: 'abcdef012345', at: '2025-06-01T00:00:00Z' };
    const r = checkPair(glbJson(fx.bungalow.glb), t);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/house\.glb \(build "[0-9a-f]{12}"\) and twin\.json \(build "abcdef012345"\)/);
  });
  test('a model with an id and a twin without', () => {
    const t = clone(fx.bungalow.twin); delete t.build;
    expect(checkPair(glbJson(fx.bungalow.glb), t).ok).toBe(false);
  });
  test('elements the twin does not know', () => {
    const t = clone(fx.bungalow.twin); delete t.build; t.elements = (t.elements ?? []).slice(0, 1);
    const g = glbJson(fx.bungalow.glb); delete g.asset!.extras;
    const r = checkPair(g, t);
    expect(r.ok).toBe(false);
    expect(r.error).toContain('does not know');
  });
  test('not a twin, not a model', () => {
    expect(checkPair(glbJson(fx.bungalow.glb), {} as Twin).ok).toBe(false);
    expect(checkPair({} as GlbJson, fx.bungalow.twin).ok).toBe(false);
    expect(() => glbJson(new Uint8Array(40))).toThrow(ViewerError);
  });
});

describe('legacy pairs (Blender builds: twin has build, model none)', () => {
  const legacy = () => { const g = glbJson(fx.bungalow.glb); delete g.asset!.extras; return g; };
  test('lenient: accepted with a warning', () => {
    const r = checkPair(legacy(), fx.bungalow.twin);
    expect(r.ok).toBe(true);
    expect(r.status).toBe('legacy');
    expect(r.buildId).toBe(fx.bungalow.twin.build!.id);
    expect(r.warnings.length).toBe(1);
  });
  test('strict: refused', () => {
    expect(checkPair(legacy(), fx.bungalow.twin, { strict: true }).ok).toBe(false);
  });
  test('same id, different times: a warning only', () => {
    const t = clone(fx.bungalow.twin); t.build!.at = '2026-02-02T00:00:00Z';
    const r = checkPair(glbJson(fx.bungalow.glb), t);
    expect(r.ok).toBe(true);
    expect(r.warnings[0]).toContain('different times');
  });
});

describe('fake adapters', () => {
  test('state source: snapshot, subscribe, status, unsubscribe', () => {
    const src = new FakeStateSource([entityState('light.hall', 'off')]);
    expect(src.status).toBe('simulated');
    const seen: StateEvent[] = [];
    const off = src.subscribe((e) => seen.push(e));
    src.set('light.hall', 'on', { brightness: 200 });
    src.setStatus('disconnected');
    src.remove('light.hall');
    expect(seen.map((e) => [Object.keys(e.changed), e.removed, e.status])).toEqual([
      [['light.hall'], [], 'simulated'], [[], [], 'disconnected'], [[], ['light.hall'], 'disconnected']]);
    off();
    expect(src.listeners).toBe(0);
    expect(src.snapshot()).toEqual({});
    expect(Object.isFrozen(src.snapshot())).toBe(true);
  });
  test('action adapter: allowed list, denial, applied toggle, refused while disconnected', async () => {
    const src = new FakeStateSource([entityState('light.hall', 'off'), entityState('lock.front', 'locked')], { status: 'live' });
    const act = new FakeActionAdapter([{ domain: 'light', service: 'toggle', entities: ['light.hall'] }], src);
    expect(await act.perform({ domain: 'light', service: 'toggle', data: { entity_id: 'light.hall' } })).toBe('done');
    expect(src.snapshot()['light.hall'].state).toBe('on');
    expect(await act.perform({ domain: 'lock', service: 'unlock', data: { entity_id: 'lock.front' } })).toBe('denied');
    expect(await act.perform({ domain: 'light', service: 'toggle', data: { entity_id: 'light.other' } })).toBe('denied');
    src.setStatus('disconnected');
    expect(await act.perform({ domain: 'light', service: 'toggle', data: { entity_id: 'light.hall' } })).toBe('denied');
    expect(src.snapshot()['light.hall'].state).toBe('on');
    act.result = 'timeout'; src.setStatus('live');
    expect(await act.perform({ domain: 'light', service: 'toggle', data: { entity_id: 'light.hall' } })).toBe('timeout');
    expect(act.calls.map((c) => c.result)).toEqual(['done', 'denied', 'denied', 'denied', 'timeout']);
  });
  test('actionAllowed: no list, no actions', () => {
    expect(actionAllowed([], { domain: 'light', service: 'toggle', data: { entity_id: 'light.a' } })).toBe(false);
    expect(actionAllowed([{ domain: 'light', service: 'toggle' }], { domain: 'light', service: 'toggle', data: { entity_id: 'light.a' } })).toBe(true);
  });
});

describe('version and the neighbours switch (1.15, #691)', () => {
  test('the documented version is the module\'s, and setNeighbours is in the contract', async () => {
    const root = new URL('..', import.meta.url).pathname;
    const doc = await Bun.file(root + 'docs/viewer-contract.md').text(), idx = await Bun.file(root + 'src/viewer/index.ts').text();
    const v = /export const version = '([\d.]+)'/.exec(idx)![1];
    expect(doc).toContain(`**Current version: ${v}**`);
    expect(Number(v.split('.')[1])).toBeGreaterThanOrEqual(15);
    const c = await Bun.file(root + 'src/viewer/contract.ts').text();
    expect(c).toContain('setNeighbours?(on: boolean): void');
    expect(c).toContain('getNeighbours?(): { on: boolean; available: boolean }');
    expect(doc).toContain('setNeighbours');
  });
});
