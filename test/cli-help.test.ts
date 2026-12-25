// #576: the command list. Every command main.ts runs is in exactly one group and has its usage lines.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ALIASES, EVERYDAY, GROUPS, NO_HELP, USAGE } from '../src/cli/help.ts';

const main = join(import.meta.dir, '../src/cli/main.ts');
const source = readFileSync(main, 'utf8');
const registered = [...new Set([...source.matchAll(/cmd === '([a-z-]+)'/g)].map((m) => m[1]))].filter((c) => c !== 'help' && !c.startsWith('-') && !(c in ALIASES));
const run = (...a: string[]) => {
  const r = Bun.spawnSync([process.execPath, main, ...a]);
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};

test('every registered command is in exactly one group, and nothing else is', () => {
  const grouped = Object.values(GROUPS).flat();
  expect(grouped.length).toBe(new Set(grouped).size);
  expect([...grouped].sort()).toEqual([...registered].sort());
  expect(Object.keys(USAGE).sort()).toEqual([...registered].sort());
  for (const [name, usage] of Object.entries(USAGE)) expect(usage).toContain(`home-studio ${name}`);
});

test('--help shows the everyday commands first, then a line a group', () => {
  const { out, code } = run('--help');
  expect(code).toBe(0);
  for (const c of Object.keys(EVERYDAY)) expect(out).toMatch(new RegExp(`^  ${c} +\\w`, 'm'));
  expect(out.indexOf('Everyday commands')).toBeLessThan(out.indexOf('More commands'));
  expect(out.split('\n').length).toBeLessThan(30);
  for (const a of [[], ['help'], ['-h']]) expect(run(...a).out).toBe(out);
});

test('help --all lists every usage', () => {
  const { out } = run('help', '--all');
  for (const c of registered) expect(out).toContain(`home-studio ${c}`);
});

test('help <command> and <command> --help are about that command', async () => {
  // some 80 short commands, four pairs at a time: one after another they took too long on a busy machine
  const start = async (...args: string[]) => {
    const p = Bun.spawn([process.execPath, main, ...args], { stdout: 'pipe', stderr: 'ignore' });
    const out = await new Response(p.stdout).text();
    return { code: await p.exited, out };
  };
  const todo = [...NO_HELP, 'inspect', 'edit', 'pack', 'history', 'feasibility', 'certainty'];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let c = todo.shift(); c; c = todo.shift()) {
      const [a, b] = await Promise.all([start('help', c), start(c, '--help')]);
      expect({ c, code: a.code, out: a.out }).toEqual({ c, code: 0, out: b.out });
      expect(a.out).not.toContain('Everyday commands');
      expect(a.out).toContain('home-studio ');
    }
  }));
  expect(run('help', 'edit', 'wall').out).toContain('wall.add');
}, 60000);

test('help with an edit op says where it belongs and shows it', () => {
  const r = run('help', 'underlay.set');
  expect(r.code).toBe(0);
  expect(r.out).toContain('home-studio edit --help underlay.set');
  expect(r.out).toContain('underlay.set {floor, image');
});

test('an unknown command suggests near ones', () => {
  for (const a of [['chekc', 'house.yaml'], ['help', 'chekc'], ['chekc']]) {
    const r = run(...a);
    expect(r.code).toBe(1);
    expect(r.err).toContain("unknown command 'chekc'; did you mean 'check'?");
  }
  expect(run('insp').err).toContain("'inspect'");
  expect(run('zzzzzzzz').err).not.toContain('did you mean');
});
