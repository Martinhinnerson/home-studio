// `home-studio mcp`: design trials (#312) and numbered references (#313) through the server, as a process.
import { afterAll, beforeAll, describe, expect, test, setDefaultTimeout } from 'bun:test';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

setDefaultTimeout(120_000);   // heavy under the parallel landing run (#760); a test's own limit still wins

const MAIN = resolve(import.meta.dir, '../src/cli/main.ts');
const FIXTURE = resolve(import.meta.dir, 'fixtures/semantic/house.yaml');   // public
let base: string, outside: string, temp: string, env: Record<string, string>, n = 0;

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'hs-mcpt-'));
  outside = join(base, 'outside'); temp = join(base, 'tmp');
  env = { ...process.env as Record<string, string>, HOME_STUDIO_CACHE: join(base, 'cache'), TMPDIR: temp };
  await mkdir(outside); await mkdir(temp);
});
afterAll(() => rm(base, { recursive: true, force: true }));

async function project() {
  const dir = join(base, `p${++n}`);
  await mkdir(dir);
  await copyFile(FIXTURE, join(dir, 'house.yaml'));
  return dir;
}

async function start(dir: string, ...flags: string[]) {
  const proc = Bun.spawn([process.execPath, MAIN, 'mcp', dir, ...flags], { env, stdin: 'pipe', stdout: 'pipe', stderr: 'inherit' });
  const reader = proc.stdout.getReader(), decoder = new TextDecoder();
  let buffer = '', id = 0;
  const request = async (method: string, params: object) => {
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n'); proc.stdin.flush();
    for (;;) {
      const at = buffer.indexOf('\n');
      if (at >= 0) { const m = JSON.parse(buffer.slice(0, at)); buffer = buffer.slice(at + 1); return m; }
      const { value, done } = await reader.read();
      if (done) throw Error('server ended');
      buffer += decoder.decode(value, { stream: true });
    }
  };
  await request('initialize', { protocolVersion: '2025-11-25', capabilities: {} });
  return {
    call: async (name: string, args: object = {}) => (await request('tools/call', { name, arguments: args })).result,
    close: async () => { proc.stdin.end(); return proc.exited; },
  };
}
async function cli(input: string, ...args: string[]) {
  const p = Bun.spawn([process.execPath, MAIN, ...args], { env, stdin: new Blob([input]), stdout: 'pipe', stderr: 'pipe' });
  const [out, status] = await Promise.all([new Response(p.stdout).text(), p.exited]);
  return { out: out.replace(/\n$/, ''), status };
}
const textOf = (r: any) => r.content.find((c: any) => c.type === 'text').text as string;
const json = (r: any) => JSON.parse(textOf(r));
const revisionOf = async (c: Awaited<ReturnType<typeof start>>) => json(await c.call('inspect')).revision as string;
const LAYOUTS = { left: [{ op: 'move', id: 'sofa', at: [1.5, 2] }], right: [{ op: 'move', id: 'sofa', at: [4, 2] }] };

describe('trial', () => {
  test('run and compare from one revision read-only, as the CLI says it; adopt and discard are refused', async () => {
    const dir = await project(), house = join(dir, 'house.yaml'), before = await readFile(house, 'utf8');
    const c = await start(dir), expectRev = await revisionOf(c);
    const run = await c.call('trial', { action: 'run', set: 'sofa', expect: expectRev, layouts: LAYOUTS });
    expect(run.isError).toBeUndefined();
    expect(textOf(run)).toContain('trial set sofa from revision');
    expect(textOf(run)).toContain('house untouched');
    expect(textOf(await c.call('trial', { action: 'compare', set: 'sofa' }))).toBe((await cli('', 'trial', 'compare', house, 'sofa')).out);
    const report = json(await c.call('trial', { action: 'compare', set: 'sofa', json: true }));
    expect(report).toEqual(JSON.parse((await cli('', 'trial', 'compare', house, 'sofa', '--json')).out));
    expect(json(await c.call('trial', { action: 'list' })).sets).toEqual(JSON.parse((await cli('', 'trial', 'list', house, '--json')).out).sets);
    for (const action of ['adopt', 'discard']) expect(json(await c.call('trial', { action, set: 'sofa', layout: 'left' })).error.code).toBe('invalid_input');
    expect(json(await c.call('trial', { action: 'propose', set: 'sofa', layout: 'left' })).id).toBeString();
    expect(await readFile(house, 'utf8')).toBe(before);
    expect(json(await c.call('trial', { action: 'run', set: 'other', expect: 'old', layouts: LAYOUTS })).error.code).toBe('stale');
    expect(json(await c.call('trial', { action: 'compare', set: 'none' })).error.code).toBe('not_found');
    expect(json(await c.call('trial', { action: 'compare', set: '../x' })).error.code).toBe('invalid_input');
    expect(json(await c.call('trial', { action: 'compare', set: 'sofa', layouts: LAYOUTS })).error.code).toBe('invalid_input');
    await c.close();
  });

  test('with --write adopt changes the house once and refuses a stale trial; discard removes the set', async () => {
    const dir = await project(), house = join(dir, 'house.yaml');
    const c = await start(dir, '--write');
    await c.call('trial', { action: 'run', set: 'sofa', expect: await revisionOf(c), layouts: LAYOUTS });
    expect(json(await c.call('trial', { action: 'adopt', set: 'sofa', layout: 'left' })).written).toBe(true);
    const after = await readFile(house, 'utf8');
    expect(json(await c.call('trial', { action: 'adopt', set: 'sofa', layout: 'right' })).error.code).toBe('stale');
    expect(json(await c.call('trial', { action: 'discard', set: 'sofa' }))).toMatchObject({ removed: ['left', 'right'], house: { untouched: true } });
    expect(await readFile(house, 'utf8')).toBe(after);
    expect(json(await c.call('trial', { action: 'list' })).sets).toEqual([]);
    await c.close();
  });

  test('a linked alternatives folder or file is refused', async () => {
    const dir = await project();
    await symlink(outside, join(dir, 'house.alts'));
    const c = await start(dir);
    const args = { action: 'run', set: 'sofa', expect: await revisionOf(c), layouts: LAYOUTS };
    expect(json(await c.call('trial', args)).error.code).toBe('path_refused');
    await rm(join(dir, 'house.alts'));
    await mkdir(join(dir, 'house.alts'));
    await symlink(join(outside, 'x.yaml'), join(dir, 'house.alts', 'sofa.left.yaml'));
    expect(json(await c.call('trial', args)).error.code).toBe('path_refused');
    expect(await readdir(outside)).toEqual([]);
    await c.close();
  });
});

describe('numbered references', () => {
  test('a marked preview gives a legend that dry_run and apply read "#n" from; it goes with the server', async () => {
    const dir = await project(), c = await start(dir, '--write');
    const preview = await c.call('preview', { marks: true });
    const summary = JSON.parse(preview.content[1].text);
    expect(summary.legend).toMatch(/^@[\w-]{12}$/);
    const sofa = summary.marks.find((m: any) => m.id === 'sofa');
    const ops = [{ op: 'move', id: `#${sofa.n}`, at: [2, 2] }];
    const dry = json(await c.call('dry_run', { ops, legends: [summary.legend] }));
    expect(dry.resolved).toMatchObject([{ ref: `#${sofa.n}`, id: 'sofa' }]);
    const shown = await c.call('dry_run', { ops, legends: [summary.legend], preview: true });
    expect(shown.content[0].type).toBe('image');
    expect(json(await c.call('dry_run', { ops })).error.code).toBe('mark_invalid');
    expect(json(await c.call('dry_run', { ops, legends: ['@AAAAAAAAAAAA'] })).error.code).toBe('read_failed');
    const expectRev = await revisionOf(c);
    const done = json(await c.call('apply', { ops, legends: [summary.legend], expect: expectRev }));
    expect(done.resolved[0].id).toBe('sofa');
    // drawn from the house before that write
    expect(json(await c.call('dry_run', { ops, legends: [summary.legend] })).error.code).toBe('mark_stale');
    expect((await readdir(temp)).some((f) => f.startsWith('hs-mcp-legends-'))).toBe(true);
    await c.close();
    expect((await readdir(temp)).filter((f) => f.startsWith('hs-mcp-legends-'))).toEqual([]);
    expect((await readdir(dir)).sort()).not.toContain('view.marks.json');
  }, 60_000);

  test('a legend and image file inside the project, as the CLI takes them; outside ones are refused', async () => {
    const dir = await project(), png = join(dir, 'plan.png');
    expect((await cli('', 'preview', join(dir, 'house.yaml'), '--view', 'plan', '--fast', '--marks', '--out', png)).status).toBe(0);
    const legend = JSON.parse(await readFile(join(dir, 'plan.marks.json'), 'utf8'));
    const ops = [{ op: 'move', id: `#${legend.marks.find((m: any) => m.id === 'sofa').n}`, at: [2, 2] }];
    const c = await start(dir);
    const got = json(await c.call('dry_run', { ops, legends: ['plan.marks.json'], image: 'plan.png' }));
    expect(got).toEqual(JSON.parse((await cli(JSON.stringify(ops), 'edit', join(dir, 'house.yaml'), '--legend', join(dir, 'plan.marks.json'), '--image', png)).out));
    await copyFile(join(dir, 'plan.marks.json'), join(outside, 'o.marks.json'));
    await copyFile(png, join(outside, 'o.png'));
    await symlink(join(outside, 'o.marks.json'), join(dir, 'link.marks.json'));
    await symlink(join(outside, 'o.png'), join(dir, 'link.png'));
    for (const args of [{ legends: ['../outside/o.marks.json'] }, { legends: [join(outside, 'o.marks.json')] }, { legends: ['link.marks.json'] },
      { legends: ['plan.marks.json'], image: 'link.png' }, { legends: ['plan.marks.json'], image: join(outside, 'o.png') }, { legends: ['house.yaml'] }]) {
      expect(json(await c.call('dry_run', { ops, ...args })).error.code).toBe('path_refused');
    }
    expect(json(await c.call('dry_run', { ops, image: 'plan.png' })).error.code).toBe('invalid_input');
    await writeFile(join(dir, 'other.png'), 'not that picture');
    expect(json(await c.call('dry_run', { ops, legends: ['plan.marks.json'], image: 'other.png' })).error.code).toBe('mark_image');
    await c.close();
  }, 60_000);
});
