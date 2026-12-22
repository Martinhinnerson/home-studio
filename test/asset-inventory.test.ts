import { describe, expect, test } from 'bun:test';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyRelink, glbStats, imageSize, inventory, planRelink, textureBytes } from '../src/io/asset-inventory.ts';
import { runAssets } from '../src/cli/assets.ts';

const png = (w: number, h: number) => { const b = new Uint8Array(40); new DataView(b.buffer).setUint32(0, 0x89504e47); new DataView(b.buffer).setUint32(16, w); new DataView(b.buffer).setUint32(20, h); return b; };
function glb(json: object, bin = new Uint8Array(0)): Uint8Array {
  const j = new TextEncoder().encode(JSON.stringify(json)); const jp = new Uint8Array(Math.ceil(j.length / 4) * 4).fill(32); jp.set(j);
  const bp = new Uint8Array(Math.ceil(bin.length / 4) * 4); bp.set(bin);
  const out = new Uint8Array(12 + 8 + jp.length + (bp.length ? 8 + bp.length : 0)); const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, out.length, true);
  dv.setUint32(12, jp.length, true); dv.setUint32(16, 0x4e4f534a, true); out.set(jp, 20);
  if (bp.length) { const o = 20 + jp.length; dv.setUint32(o, bp.length, true); dv.setUint32(o + 4, 0x004e4942, true); out.set(bp, o + 8); }
  return out;
}
const chair = glb({ asset: { version: '2.0', copyright: 'CC0' }, meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }], accessors: [{ count: 8 }, { count: 36 }],
  images: [{ bufferView: 0 }], bufferViews: [{ byteOffset: 0, byteLength: 40 }] }, png(256, 128));
const YAML = '# keep me\nfloors:\n  - items:\n      - model: models/chair.glb   # the chair\n      - model: models/chair-copy.glb\n      - model: lib:sofa\n      - model: lib:nope\n      - map: textures/oak.png\n      - map: textures/gone.png\n';

describe('N4 inventory', () => {
  test('header facts', () => {
    expect(imageSize(png(256, 128))).toEqual({ width: 256, height: 128 });
    expect(glbStats(chair)).toMatchObject({ triangles: 12, meshes: 1, textures: 1, textureBytes: textureBytes({ width: 256, height: 128 }), licence: 'CC0' });
    expect(glbStats(new Uint8Array(30))).toBeUndefined();
  });
  test('usage, missing, duplicates, replacements, unused', () => {
    const files = new Map([['models/chair.glb', chair], ['models/chair-copy.glb', chair], ['textures/oak.png', png(64, 64)], ['models/spare.glb', chair]]);
    const lib = [{ id: 'sofa', model: 'lib:sofa', name: 'Sofa', licence: 'CC0-1.0' }, { id: 'chair', model: 'lib:chair', name: 'Chair', licence: 'CC0-1.0' }];
    const inv = inventory(require('yaml').parse(YAML), files, lib);
    const by = Object.fromEntries(inv.assets.map((a) => [a.path, a]));
    expect(by['textures/gone.png'].status).toBe('missing');
    expect(by['models/chair.glb'].duplicateOf?.sort()).toEqual(['models/chair-copy.glb', 'models/spare.glb']);
    expect(by['models/chair.glb'].triangles).toBe(12);
    expect(by['models/chair.glb'].replacement?.model).toBe('lib:chair');
    expect(by['textures/oak.png'].textureBytes).toBe(textureBytes({ width: 64, height: 64 }));
    expect(inv.library.map((l) => [l.model, l.found])).toEqual([['lib:nope', false], ['lib:sofa', true]]);
    expect(inv.unused).toEqual(['models/spare.glb']);
    expect(inv.totals.missing).toBe(1);
  });
});

describe('N4 relink', () => {
  const raw = require('yaml').parse(YAML);
  test('plan, folder prefix, refusals', () => {
    expect(planRelink(raw, 'models/chair.glb', 'models/new.glb').changes.map((c) => c.at)).toEqual(['floors.0.items.0.model']);
    expect(planRelink(raw, 'textures/', 'tex/').changes.map((c) => c.to)).toEqual(['tex/oak.png', 'tex/gone.png']);
    expect(planRelink(raw, 'models/chair.glb', 'lib:chair').changes[0].to).toBe('lib:chair');
    expect(planRelink(raw, 'x.glb', 'y.glb').warnings[0]).toContain('nothing refers');
    expect(() => planRelink(raw, 'models/chair.glb', '../x.glb')).toThrow();
  });
  test('apply keeps comments; a stale plan changes nothing', () => {
    const plan = planRelink(raw, 'models/chair.glb', 'models/new.glb');
    const r = applyRelink(YAML, plan);
    expect(r.error).toBeUndefined();
    expect(r.text).toContain('# keep me');
    expect(r.text).toContain('models/new.glb   # the chair');
    const two = planRelink(raw, 'textures/', 'tex/');
    const stale = applyRelink(YAML.replace('textures/gone.png', 'textures/other.png'), two);
    expect(stale.error).toBeDefined();
    expect(stale.text).toBe(YAML.replace('textures/gone.png', 'textures/other.png'));   // cancelled: the oak reference was not touched either
  });
  test('CLI: dry run writes nothing, apply writes, --json', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'n4-')); mkdirSync(join(dir, 'models'));
    writeFileSync(join(dir, 'house.yaml'), YAML); writeFileSync(join(dir, 'models/chair.glb'), chair);
    const log = console.log; const out: string[] = []; console.log = (s: string) => out.push(s);
    try {
      expect(await runAssets('relink', [join(dir, 'house.yaml'), '--from', 'models/chair.glb', '--to', 'models/b.glb', '--dry-run'])).toBe(0);
      expect(readFileSync(join(dir, 'house.yaml'), 'utf8')).toBe(YAML);
      expect(await runAssets('relink', [join(dir, 'house.yaml'), '--from', 'models/chair.glb', '--to', 'models/b.glb'])).toBe(0);
      expect(readFileSync(join(dir, 'house.yaml'), 'utf8')).toContain('models/b.glb   # the chair');
      out.length = 0;
      await runAssets('assets', [join(dir, 'house.yaml'), '--json']);
      const j = JSON.parse(out[0]);
      expect(j.totals.missing).toBeGreaterThan(0);
      expect(j.assets.find((a: any) => a.path === 'models/b.glb').status).toBe('missing');
    } finally { console.log = log; }
  });
});
