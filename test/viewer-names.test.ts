// The viewer core's host names (#78): every host method the core calls exists on the BareHost, and no name
// belongs to both sides. (The browser test test/browser/viewer.ts runs the core itself.)
import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { CORE_NAMES, HOST_NAMES } from '../src/viewer/host-names.ts';
import { BareHost } from '../src/viewer/host.ts';

const core = await Bun.file(join(import.meta.dir, '../src/viewer/core.ts')).text();

describe('viewer host names', () => {
  test('the two lists do not overlap', () => {
    const both = HOST_NAMES.filter((n) => CORE_NAMES.includes(n));
    expect(both).toEqual([]);
  });

  test('the bare host answers every host method the core calls', () => {
    const called = HOST_NAMES.filter((n) => new RegExp(`this\\.${n}\\(`).test(core));
    expect(called.length).toBeGreaterThan(10);
    const missing = called.filter((n) => typeof (BareHost.prototype as any)[n] !== 'function');
    expect(missing).toEqual([]);
  });

  test('the core defines no method the host owns', () => {
    const own = [...core.matchAll(/^  (?:async )?([_a-zA-Z]\w*)\(.*\) ?\{/gm)].map((m) => m[1]!);
    expect(own.filter((n) => HOST_NAMES.includes(n))).toEqual([]);
  });
});
