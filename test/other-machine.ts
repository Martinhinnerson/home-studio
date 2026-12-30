// The last digit another computer gives (#943). sin, cos, pow and the like are not the same to the last bit on every
// system: GitHub runs the unit tests on Linux, and a test that held a generated file byte for byte passed on the Mac it
// was written on and failed there. With this file loaded first, some results of those functions are one step up or down:
// always the same for the same number, and answers that are exact (0, 1, 0.5, whole numbers) stay as they are.
//   bun test --preload ./test/other-machine.ts test/<file>.test.ts
// A landing runs the tests listed in tools/check-tree.ts (OTHER_MACHINE) this way. A test that starts another process
// and compares with what that made cannot be run so: the other process does not load this file.
const f = new Float64Array(1), u = new BigUint64Array(f.buffer);
function nudge(v: number): number {
  if (!Number.isFinite(v) || Number.isInteger(v)) return v;
  f[0] = v;
  const b = u[0]!;
  if ((b & 0xffffffn) === 0n) return v;                      // few digits: an exact answer
  const h = Number(((b * 0x9E3779B97F4A7C15n) >> 60n) & 7n);
  if (h > 1) return v;                                       // one number in four differs
  u[0] = b + (h ? 1n : -1n);
  return f[0]!;
}
for (const k of ['sin', 'cos', 'tan', 'atan2', 'atan', 'pow', 'exp', 'log', 'acos', 'asin'] as const) {
  const g = (Math as any)[k];
  (Math as any)[k] = (...a: number[]) => nudge(g(...a));
}
