import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { planHash, planPublish, planText, sha256, type BuildManifest } from '../src/core/publish-plan.ts';
import { applyPlan, makePlan, PublishError, rollback, type Draft } from '../src/io/publish-flow.ts';
import { FakeTarget, interruptAfter, LocalTarget } from '../src/io/publish-target.ts';
import { makeDraft, runPublish } from '../src/cli/publish.ts';

const tmp: string[] = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'hs-publish-')); tmp.push(d); return d; };
afterAll(() => tmp.forEach((d) => rmSync(d, { recursive: true, force: true })));

const enc = (s: string) => new TextEncoder().encode(s);
function draft(id: string, files: Record<string, string>, o: Partial<BuildManifest> = {}): Draft {
  const m = new Map(Object.entries(files).map(([k, v]) => [k, enc(v)]));
  const list = [...m].sort(([a], [b]) => a.localeCompare(b)).map(([path, b]) => ({ path, size: b.length, sha256: sha256(b) }));
  return { files: m, manifest: { format: 'home-studio-publish', buildId: id, version: `${id}-${sha256(JSON.stringify(list)).slice(0, 6)}`, at: `2026-01-0${id.slice(-1)}T00:00:00Z`,
    files: list, bindings: ['light.a'], requires: { apiVersion: 1, version: '1.0.0' }, viewer: { apiVersion: 1, version: '1.4.0' }, ...o } };
}
const A = () => draft('b1', { 'house.glb': 'glb-one', 'twin.json': 'twin-one', 'x.png': 'p' });
const B = () => draft('b2', { 'house.glb': 'glb-two!', 'twin.json': 'twin-two', 'new.png': 'n' }, { bindings: ['light.a2', 'sensor.t'] });
const tree = (d: string): string[] => readdirSync(d, { recursive: true }).map(String).sort();

describe('plan', () => {
  test('lists added, changed, removed assets, bindings and size', () => {
    const plan = planPublish(B().manifest, A().manifest);
    expect(plan.files.added.map((f) => f.path)).toEqual(['new.png']);
    expect(plan.files.changed.map((f) => f.path).sort()).toEqual(['house.glb', 'twin.json']);
    expect(plan.files.removed.map((f) => f.path)).toEqual(['x.png']);
    expect(plan.bindings).toEqual({ added: ['light.a2', 'sensor.t'], removed: ['light.a'] });
    expect(plan.bytes.delta).toBe(8 + 8 + 1 - (7 + 8 + 1));
    expect(planText(plan)).toContain('plan hash: ' + planHash(plan));
  });
  test('incompatible viewer is blocked unless the pair ships together', () => {
    const old = { ...A().manifest, viewer: { apiVersion: 1, version: '1.1.0' } };
    const need = B().manifest; need.requires = { apiVersion: 1, version: '1.3.0' }; delete need.viewer;
    const p = planPublish(need, old);
    expect(p.blocked).toBe(true);
    expect(p.compat.reason).toContain('1.1.0');
    const together = planPublish({ ...need, viewer: { apiVersion: 1, version: '1.4.0' } }, old);
    expect(together.blocked).toBe(false);
    expect(together.compat.status).toBe('pair');
  });
});

describe('apply on a target', () => {
  for (const kind of ['fake', 'local'] as const) {
    const mk = () => kind === 'fake' ? new FakeTarget() : new LocalTarget(dir());
    test(`${kind}: refused without or with the wrong approval`, async () => {
      const t = mk();
      await expect(applyPlan(t, A(), undefined)).rejects.toThrow(/approval required/);
      await expect(applyPlan(t, A(), 'deadbeef')).rejects.toThrow(/not for this plan/);
      expect(await t.readActive()).toBeNull();
      expect(await t.listVersions()).toEqual([]);
    });
    test(`${kind}: a plan approved for an older deployment is refused`, async () => {
      const t = mk();
      const h = planHash(await makePlan(t, B()));
      await applyPlan(t, A(), planHash(await makePlan(t, A())));
      await expect(applyPlan(t, B(), h)).rejects.toThrow(/not for this plan/);
    });
    test(`${kind}: interrupted upload keeps active, resumes, and cleans`, async () => {
      const t = mk();
      await applyPlan(t, A(), planHash(await makePlan(t, A())));
      const before = await t.readActive();
      const h = planHash(await makePlan(t, B()));
      await expect(applyPlan(interruptAfter(t, 1), B(), h)).rejects.toThrow(/connection lost/);
      expect(await t.readActive()).toEqual(before);
      expect(await t.listVersions()).toEqual([A().manifest.version]);
      expect((await t.stagedFiles(B().manifest.version)).length).toBe(1);
      const r = await applyPlan(t, B(), h);                 // resume
      expect(r.resumed).toBe(1);
      expect((await t.readActive())!.version).toBe(B().manifest.version);
      expect(await t.cleanStaging()).toEqual([]);
    });
    test(`${kind}: stale staging of another version is cleaned`, async () => {
      const t = mk();
      await expect(applyPlan(interruptAfter(t, 1), A(), planHash(await makePlan(t, A())))).rejects.toThrow();
      await applyPlan(t, B(), planHash(await makePlan(t, B())));
      expect(await t.stagedFiles(A().manifest.version)).toEqual([]);
    });
    test(`${kind}: rollback restores the previous active; blocked plan is refused`, async () => {
      const t = mk();
      await applyPlan(t, A(), planHash(await makePlan(t, A())));
      const first = JSON.stringify(await t.readActive());
      await applyPlan(t, B(), planHash(await makePlan(t, B())), { now: 'T2' });
      expect((await t.readActive())!.previous).toBe(A().manifest.version);
      const r = await rollback(t, 'T3');
      expect(r.to).toBe(A().manifest.version);
      expect((await t.readActive())!.version).toBe(A().manifest.version);
      expect(first).toContain(A().manifest.version);
      for (const f of A().manifest.files) expect(sha256((await t.readFile(A().manifest.version, f.path))!)).toBe(f.sha256);
      const need = draft('b3', { 'house.glb': 'x' }, { requires: { apiVersion: 1, version: '9.0.0' }, viewer: undefined });
      const hp = planHash(await makePlan(t, need));
      await expect(applyPlan(t, need, hp)).rejects.toThrow(/blocked/);
    });
  }
  test('local: active.json is byte-identical after a failed upload; keeps last N versions', async () => {
    const root = dir(), t = new LocalTarget(root);
    await applyPlan(t, A(), planHash(await makePlan(t, A())));
    const bytes = readFileSync(join(root, 'active.json'));
    await expect(applyPlan(interruptAfter(t, 0), B(), planHash(await makePlan(t, B())))).rejects.toThrow();
    expect(readFileSync(join(root, 'active.json')).equals(bytes)).toBe(true);
    expect(existsSync(join(root, 'active.json.tmp'))).toBe(false);
    let prev = A();
    for (const n of [4, 5, 6]) {
      const d = draft(`b${n}`, { 'house.glb': `g${n}` });
      await applyPlan(t, d, planHash(await makePlan(t, d)), { keep: 2 });
      prev = d;
    }
    expect((await t.listVersions()).length).toBe(2);
    expect((await t.readActive())!.version).toBe(prev.manifest.version);
    expect(tree(root)).toContain('active.json');
  });
  test('a failed hash check never switches', async () => {
    const t = new FakeTarget();
    const bad = new Proxy(t, { get: (o, k) => k === 'putFile' ? async (v: string, p: string, b: Uint8Array) => o.putFile(v, p, b.map((x) => x ^ 1)) : (o as never)[k] });
    await expect(applyPlan(bad as FakeTarget, A(), planHash(await makePlan(t, A())))).rejects.toThrow(PublishError);
    expect(await t.readActive()).toBeNull();
  });
});

describe('cli', () => {
  test('plan, apply, status, rollback on a real house into a temp dir', async () => {
    const root = dir(), target = `dir:${root}`, house = 'test/fixtures/editor/house.yaml';
    const d = await makeDraft(house);
    expect(d.manifest.files.map((f) => f.path)).toContain('house.glb');
    const logs: string[] = [], log = console.log; console.log = (s: string) => { logs.push(String(s)); };
    try {
      expect(await runPublish([house, 'plan', '--target', target, '--json'])).toBe(0);
      const plan = JSON.parse(logs.pop()!);
      expect(await runPublish([house, 'apply', '--target', target])).toBe(3);
      expect(await runPublish([house, 'apply', '--target', target, '--approve', plan.hash, '--no-snapshot'])).toBe(0);
      expect(await runPublish([house, 'status', '--target', target])).toBe(0);
      expect(logs.pop()).toContain(plan.draft.version);
      expect(await runPublish([house, 'rollback', '--target', target])).toBe(3);   // nothing before
    } finally { console.log = log; }
  });
});
