// Replays the workflow of docs/agent-guide.md on a copy of the editor fixture and
// keeps its output small: every call's stdout+stderr bytes are summed against a budget.
import { expect, test, setDefaultTimeout } from 'bun:test';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

setDefaultTimeout(120_000);   // heavy under the parallel landing run (#760); a test's own limit still wins

const main = join(import.meta.dir, '../src/cli/main.ts');
const fixture = join(import.meta.dir, 'fixtures/editor/house.yaml');

// Measured total 2072 B at the time of writing (VERBOSE=1 prints the table); margin about 70%.
const BUDGET_BYTES = 3_500;

type Call = { label: string; bytes: number; status: number };

function transcript() {
  const dir = mkdtempSync(join(tmpdir(), 'studio-transcript-'));
  const file = join(dir, 'house.yaml');
  copyFileSync(fixture, file);
  const calls: Call[] = [];
  const run = (label: string, args: string[], stdin?: unknown) => {
    const p = Bun.spawnSync([process.execPath, main, ...args], { stdin: stdin === undefined ? undefined : Buffer.from(JSON.stringify(stdin)) });
    const out = p.stdout.toString(), err = p.stderr.toString();
    calls.push({ label, bytes: p.stdout.length + p.stderr.length, status: p.exitCode ?? -1 });
    return { status: p.exitCode ?? -1, out, err, json: out.trim().startsWith('{') ? JSON.parse(out) : undefined };
  };
  return { dir, file, calls, run };
}

test('inspect, query, preview, write, verify, stale retry stays small', () => {
  const { dir, file, calls, run } = transcript();
  try {
    const source = readFileSync(file);
    // 1. inspect: summary, then one item
    const sum = run('inspect (summary)', ['inspect', file]);
    expect(sum.status).toBe(0);
    const rev0: string = sum.json.revision;
    const one = run('inspect --id cabinet', ['inspect', file, '--id', 'cabinet', '--fields', 'ref,bounds,approx']);
    expect(one.status).toBe(0);
    expect(one.json.result[0].ref).toMatchObject({ kind: 'item', id: 'cabinet' });

    // 2. query
    const near = run('query near cabinet', ['query', file, 'near', 'cabinet', '--radius', '1.5']);
    expect(near.status).toBe(0);
    expect(near.out).toContain('cabinet');

    // 3. plan the change and preview it (dry run, file untouched)
    const batch = [{ op: 'move', id: 'cabinet', at: [4.5, 1] }, { op: 'turn', id: 'cabinet', deg: 90 }];
    const png = join(dir, 'before-after.png');
    const prev = run('edit --preview', ['edit', file, '--expect', rev0, '--preview', png], batch);
    expect(prev.status).toBe(0);
    expect(prev.json).toMatchObject({ dryRun: true, preview: { changedIds: ['cabinet'] } });
    expect(Buffer.compare(readFileSync(file), source)).toBe(0);
    const pngBytes = statSync(png).size;

    // 4. apply with --write --expect
    const wrote = run('edit --write --expect', ['edit', file, '--write', '--expect', rev0], batch);
    expect(wrote.status).toBe(0);
    expect(wrote.json.dryRun).toBe(false);
    const rev1: string = wrote.json.revision;
    expect(rev1).not.toBe(rev0);
    expect(readFileSync(file, 'utf8')).toContain('# preserve');

    // 5. verify
    const viol = run('query violations', ['query', file, 'violations']);
    expect(viol.status).toBe(0);
    expect(viol.out).toContain('0 overlap');

    // 6. a stale --expect fails with exit 3 and changes nothing
    const after = readFileSync(file);
    const stale = run('edit (stale rev0)', ['edit', file, '--write', '--expect', rev0], [{ op: 'move', id: 'cabinet', at: [2, 2] }]);
    expect(stale.status).toBe(3);
    expect(stale.json.error.code).toBe('stale_revision');
    expect(Buffer.compare(readFileSync(file), after)).toBe(0);

    // 7. re-inspect and retry with the fresh revision
    const again = run('inspect (re-read)', ['inspect', file]);
    expect(again.json.revision).toBe(rev1);
    const retry = run('edit --write --expect (retry)', ['edit', file, '--write', '--expect', again.json.revision], [{ op: 'move', id: 'cabinet', at: [2, 2] }]);
    expect(retry.status).toBe(0);
    expect(retry.json.changes[0].fields.at).toEqual([2, 2]);

    const total = calls.reduce((n, c) => n + c.bytes, 0);
    if (process.env.VERBOSE === '1') {
      const w = Math.max(...calls.map(c => c.label.length));
      console.log(['call'.padEnd(w), 'exit', 'bytes'].join('  '));
      for (const c of calls) console.log([c.label.padEnd(w), String(c.status).padStart(4), String(c.bytes).padStart(5)].join('  '));
      console.log(`${'total'.padEnd(w)}       ${String(total).padStart(5)}   (house file ${source.length} B, preview PNG ${pngBytes} B)`);
    }
    expect(total).toBeLessThan(BUDGET_BYTES);
    // far below reading the house file and looking at one screenshot
    expect(total).toBeLessThan((source.length + pngBytes) / 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
