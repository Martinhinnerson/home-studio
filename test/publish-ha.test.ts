// Publish to Home Assistant (#378) through the Home Studio integration's Publish (#409), against the fake HA
// only: a fake token, a temporary config folder, never ~/.config/home-studio.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { liveCheck, planHash, planText, removedByPublish } from '../src/core/publish-plan.ts';
import { applyPlan, makePlan, rollback, status } from '../src/io/publish-flow.ts';
import { HaTarget, parseTarget } from '../src/io/publish-target.ts';
import { makeDraft, runPublish } from '../src/cli/publish.ts';
import { FAKE_TOKEN, startFakeHa, type FakeHa } from './ha-fake.ts';

let ha: FakeHa, dir: string, house: string, cfg: string;
const env: Record<string, string | undefined> = {};
beforeAll(() => {
  ha = startFakeHa(FAKE_TOKEN, { studio: true });
  dir = mkdtempSync(join(tmpdir(), 'hs-publish-ha-'));
  house = join(dir, 'house.yaml');
  copyFileSync('test/fixtures/ha/house.yaml', house);
  cfg = join(dir, 'config');
  for (const k of ['HOME_STUDIO_CONFIG', 'HA_URL', 'HA_TOKEN']) env[k] = process.env[k];
  delete process.env.HA_URL; delete process.env.HA_TOKEN;
  process.env.HOME_STUDIO_CONFIG = cfg;
  Bun.spawnSync(['mkdir', '-p', cfg]);
  writeFileSync(join(cfg, 'ha.json'), JSON.stringify({ url: ha.url, token: FAKE_TOKEN }));
});
afterAll(() => {
  ha.stop();
  rmSync(dir, { recursive: true, force: true });
  for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
});
const target = () => new HaTarget({ url: ha.url, token: FAKE_TOKEN });
const edit = (from: string, to: string) => writeFileSync(house, readFileSync(house, 'utf8').replace(from, to));

describe('publish --target ha', () => {
  test('live check: missing and unavailable bindings', () => {
    expect(liveCheck(['light.a', 'light.b', 'light.c', 'light.a'], [{ entity_id: 'light.a', state: 'on' }, { entity_id: 'light.b', state: 'unavailable' }]))
      .toEqual({ checked: 3, missing: ['light.c'], unavailable: ['light.b'] });
  });

  test('first publish: plan warns of unbound entities, apply needs the hash, HA stores the pair and house.yaml', async () => {
    const t = target();
    ha.set('light.kitchen_spots', 'unavailable');
    const d = await makeDraft(house);
    const plan = await makePlan(t, d);
    ha.set('light.kitchen_spots', 'off');
    expect(plan.deployed).toBeNull();
    expect(plan.compat.status).toBe('first');
    expect(plan.live!.missing).toEqual(['light.old_lamp']);
    expect(plan.live!.unavailable).toEqual(['light.kitchen_spots']);
    expect(plan.warnings.join('\n')).toContain('not in Home Assistant: light.old_lamp');
    expect(plan.files.added.map((f) => f.path)).toEqual(['building.json', 'house.glb', 'house.yaml', 'twin.json']);
    await expect(applyPlan(t, d, undefined)).rejects.toThrow(/approval required/);
    expect(ha.studio.posts.length).toBe(0);
    const h = planHash(await makePlan(t, d));
    const r = await applyPlan(t, d, h);
    expect(ha.studio.active?.version).toBe(r.version);
    expect(ha.studio.posts.at(-1)!.authorized).toBe(true);
    expect(new TextDecoder().decode(ha.studio.versions.get(r.version)!.files.get('house.yaml'))).toBe(readFileSync(house, 'utf8'));
    // the integration re-wrote twin.json; the next plan still sees no change
    const again = await makePlan(t, await makeDraft(house));
    expect(again.files.changed).toEqual([]);
    expect(again.warnings.join('\n')).toContain('identical');
    expect((await status(t)).active!.version).toBe(r.version);
  });

  test('a failed store keeps the active version; a second publish and rollback', async () => {
    const t = target();
    const first = ha.studio.active!.version;
    edit('Picker test', 'Picker test two');
    const d = await makeDraft(house);
    const h = planHash(await makePlan(t, d));
    ha.studio.fail = 'fail';
    await expect(applyPlan(t, d, h)).rejects.toThrow(/500/);
    ha.studio.fail = null;
    expect(ha.studio.active!.version).toBe(first);
    const r = await applyPlan(t, d, h);
    expect(ha.studio.active).toMatchObject({ version: r.version, previous: first });
    expect(await rollback(t)).toEqual({ from: r.version, to: first });
    expect(ha.studio.active!.version).toBe(first);
  });

  test('a draft saved in the panel since the plan changes the hash; an unreadable viewer blocks; no --viewer', async () => {
    const t = target();
    edit('Picker test two', 'Picker test three');
    const d = await makeDraft(house);
    const h = planHash(await makePlan(t, d));
    ha.studio.draft = { text: 'house: Other\nfloors: []\n', revision: 4 };
    const plan = await makePlan(t, d);
    expect(plan.warnings.join('\n')).toContain('different draft (revision 4)');
    await expect(applyPlan(t, d, h)).rejects.toThrow(/not for this plan/);
    ha.studio.viewer = null;
    const blocked = await makePlan(t, d);
    expect(blocked.blocked).toBe(true);
    await expect(applyPlan(t, d, planHash(blocked))).rejects.toThrow(/blocked/);
    ha.studio.viewer = '1.8.0';
    ha.studio.draft = { text: null, revision: 4 };
    d.manifest.viewer = { apiVersion: 1, version: '1.8.0' };
    await expect(makePlan(t, d)).rejects.toThrow(/without --viewer/);
  });

  test('cli: --target ha reads the configured instance and never prints the token', async () => {
    const out: string[] = [], log = console.log, err = console.error, warn = console.warn;
    console.log = console.error = console.warn = (...a: unknown[]) => { out.push(a.map(String).join(' ')); };
    try {
      expect(await runPublish([house, 'plan', '--target', 'ha', '--json'])).toBe(0);
      const plan = JSON.parse(out.at(-1)!);
      expect(await runPublish([house, 'apply', '--target', 'ha', '--approve', plan.hash])).toBe(0);
      expect(out.at(-1)).toContain('published');
      expect(await runPublish([house, 'status', '--target', 'ha'])).toBe(0);
      expect(await runPublish([house, 'rollback', '--target', 'ha'])).toBe(0);
      expect(await runPublish([house, 'plan', '--target', 'ha:http://127.0.0.1:1'])).toBe(1);
      expect(await runPublish([house, 'plan', '--target', 'ha', '--viewer', house])).toBe(3);
      const bad = new HaTarget({ url: ha.url, token: 'wrong-token' });
      await expect(bad.publish({ 'house.glb': new TextEncoder().encode('glTF') })).rejects.toThrow(/token was refused/);
    } finally { console.log = log; console.error = err; console.warn = warn; }
    expect(out.join('\n')).not.toContain(FAKE_TOKEN);
    expect(JSON.stringify(parseTarget('ha'))).not.toContain(FAKE_TOKEN);
  });

  test('sun.json and derived-entities.json are uploaded when the build makes them, with no "not uploaded" warning', async () => {
    const t = target();
    writeFileSync(house, readFileSync(house, 'utf8').replace(/\nfloors:/, '\nha_entities:\n  room: [volume, area]\n  sun: [windows]\nfloors:'));
    const d = await makeDraft(house);
    const made = ['sun.json', 'derived-entities.json'].filter((f) => d.files.has(f));
    expect(made).toContain('derived-entities.json');
    const plan = await makePlan(t, d);
    expect(plan.warnings.join('\n')).not.toContain('not uploaded');
    const r = await applyPlan(t, d, planHash(plan));
    const stored = [...ha.studio.versions.get(r.version)!.files.keys()];
    for (const f of d.files.keys()) expect(stored).toContain(f);
  });

  test('the plan names the version Home Assistant will remove, and it is the one that goes (#809)', async () => {
    const t = target(), now = new Date();
    // more versions than it keeps, the shown one not the newest
    for (let n = 0; n < 6; n++) {
      edit(/^house: .*$/m.exec(readFileSync(house, 'utf8'))![0], `house: Round ${n}`);
      if (n === 4) await rollback(t);
      const d = await makeDraft(house), plan = await makePlan(t, d);
      expect(plan.removes).toMatchObject({ known: true });
      const said = plan.removes!.known ? plan.removes!.versions.map((v) => v.version) : [];
      const text = planText(plan);
      if (said.length) expect(text).toContain(`removes version ${said[0]}`); else expect(text).toContain('older versions: none is removed');
      const h = planHash(plan);
      if (n === 5) {                                                   // approved for other versions than there are now: refused
        const [first] = [...ha.studio.versions.keys()].filter((v) => v !== ha.studio.active!.version), kept = ha.studio.versions.get(first)!;
        ha.studio.versions.delete(first);
        if (said.includes(first)) await expect(applyPlan(t, d, h)).rejects.toThrow(/not for this plan/);
        ha.studio.versions = new Map([[first, kept], ...ha.studio.versions]);
      }
      const r = await applyPlan(t, d, h);
      expect(r.pruned).toEqual(said);
      for (const v of said) expect(ha.studio.versions.has(v)).toBe(false);
    }
    const at = (v: string, d: string) => ({ version: v, at: d }), list = ['4', '3', '2', '1'].map((v) => at(v, `2026-01-0${v}T00:00:00+00:00`));
    const gone = (o: object) => { const r = removedByPublish({ active: '4', versions: list, ...o }, now); return r.known ? r.versions.map((v) => v.version) : r.why; };
    expect(gone({})).toEqual(['2', '1']);
    expect(gone({ active: '1' })).toEqual(['2']);                      // the shown one becomes the previous: it stays
    expect(gone({ active: null })).toEqual(['2', '1']);
    expect(gone({ keep: 5 })).toEqual([]);
    expect(gone({ keep: 'all' })).toContain('does not know');
    expect(gone({ versions: [at('9', '2999-01-01T00:00:00+00:00'), ...list] })).toContain('later time than now');
  });
});
