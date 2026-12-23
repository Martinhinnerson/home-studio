import { describe, expect, test } from 'bun:test';
import { dryRunNote, dryRunState, guardAction } from '../src/viewer/dry-run.ts';

const act = { domain: 'light', service: 'turn_on', data: { entity_id: 'light.x' } };

describe('dry run (#407)', () => {
  test('on: the command is blocked, reported, never sent', async () => {
    let sent = 0;
    const r = await guardAction(true, act, async () => { sent++; return 'done' as const; });
    expect(r).toBe('dry-run');
    expect(sent).toBe(0);
    expect(dryRunNote(act)).toBe('Dry run: no command sent (light.turn_on light.x)');
  });
  test('off: the command passes', async () => {
    expect(await guardAction(false, act, async () => 'done' as const)).toBe('done');
  });
  test('stored per browser; the link or option pins it on', () => {
    expect(dryRunState(undefined, '', 'on')).toEqual({ on: true, pinned: false });
    expect(dryRunState(undefined, '', null)).toEqual({ on: false, pinned: false });
    expect(dryRunState(undefined, '?dry_run=1', 'off')).toEqual({ on: true, pinned: true });
    expect(dryRunState(true, '', null)).toEqual({ on: true, pinned: true });
  });
});
