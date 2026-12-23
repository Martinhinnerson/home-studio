import { afterEach, beforeEach, expect, test } from 'bun:test';
import { join } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { runTroubleshoot } from '../src/cli/troubleshoot.ts';
import { liveSnapshot } from '../src/cli/troubleshoot-live.ts';
import { READ_ONLY } from '../src/ha/client.ts';
import { FAKE_TOKEN, startFakeHa, type FakeHa } from './ha-fake.ts';

// Fake HA only; the configuration is injected (env + an empty temp folder), so ~/.config/home-studio is never read.
const fx = join(import.meta.dir, 'fixtures/troubleshoot/house.yaml');
let ha: FakeHa, dir: string;
beforeEach(() => { ha = startFakeHa(FAKE_TOKEN, { full: true }); dir = mkdtempSync(join(tmpdir(), 'ts-live-')); });
afterEach(() => { ha.stop(); rmSync(dir, { recursive: true, force: true }); });
const cfg = (token = FAKE_TOKEN) => ({ dir, env: { HA_URL: ha.url, HA_TOKEN: token } });

test('liveSnapshot reads the snapshot and the history of the unavailable entities, read-only', async () => {
  const { snapshot, history } = await liveSnapshot({ config: cfg() });
  expect(snapshot.schema).toBe('home-studio/ha-snapshot');
  expect(Object.keys(history)).toEqual(['camera.garden']);
  expect(history['camera.garden'].at(-1)!.state).toBe('unavailable');
  expect(ha.received.every((m) => READ_ONLY.has(m.type))).toBe(true);
});

test('cli --live: prints the troubleshooting of the live snapshot, never the token', async () => {
  const out: string[] = [], err: string[] = [];
  const log = console.log, error = console.error;
  console.log = (...a) => void out.push(a.join(' ')); console.error = (...a) => void err.push(a.join(' '));
  try {
    expect(await runTroubleshoot([fx, '--live', '--json'], { live: { config: cfg() } })).toBe(0);
  } finally { console.log = log; console.error = error; }
  const r = JSON.parse(out.join('\n'));
  const o = r.devices.flatMap((d: any) => d.observations).find((x: any) => x.entity === 'camera.garden');
  expect(o).toMatchObject({ kind: 'unavailable', sinceSource: 'history' });
  expect(out.join('') + err.join('')).not.toContain(FAKE_TOKEN);
});

test('cli --live: a refused token or no configuration is a clear failure without the token', async () => {
  const err: string[] = [], error = console.error;
  console.error = (...a) => void err.push(a.join(' '));
  try {
    expect(await runTroubleshoot([fx, '--live'], { live: { config: cfg('wrong-token-123456') } })).toBe(1);
    expect(await runTroubleshoot([fx, '--live'], { live: { config: { dir, env: {} } } })).toBe(1);
  } finally { console.error = error; }
  expect(err.join('\n')).toContain('not configured');
  expect(err.join('\n')).not.toContain('wrong-token-123456');
});

test('--live and --snapshot are exclusive', async () => {
  const error = console.error; console.error = () => {};
  try { expect(await runTroubleshoot([fx, '--live', '--snapshot', 'x.json'])).toBe(1); } finally { console.error = error; }
});
