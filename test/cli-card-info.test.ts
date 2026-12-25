// #396: `card-info` lists, sets and removes the properties and links the card shows, keeping the rest of the register.
import { expect, test } from 'bun:test';
import { chmodSync, copyFileSync, lstatSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCardInfo } from '../src/cli/card-info.ts';

const register = { version: 1, custom: { kept: true }, zones: [{ id: 'floor:ground:renovated', name: 'Renovated', floor: 'ground', rects: [[0, 0, 1, 1]] }], items: {
  'door:front-door': { props: { Lock: 'old', Secret: 'private-text' }, links: [{ label: 'Manual', url: 'https://example.org/m', extra: 1 }], notes: 'hinge', size: { width: 900 }, requests: [{ text: 'black', status: 'open' }] },
  'floor:ground:kitchen': { requests: [{ text: 'oak', status: 'open' }] },
} };
const temp = (house = false) => {
  const d = mkdtempSync(join(tmpdir(), 'hs-card-info-'));
  writeFileSync(join(d, 'register.json'), JSON.stringify(register), { mode: 0o640 });
  chmodSync(join(d, 'register.json'), 0o640);
  if (house) copyFileSync(join(import.meta.dir, '../examples/small-villa/house.yaml'), join(d, 'house.yaml'));
  return d;
};
const run = async (argv: string[]) => { const out: string[] = []; const code = await runCardInfo(argv, (s) => out.push(s)); return { code, out: out.join('\n') }; };

test('list shows only properties and links; set and remove keep everything else and the file mode', async () => {
  const d = temp(), reg = join(d, 'register.json'), read = () => JSON.parse(readFileSync(reg, 'utf8'));
  try {
    const l = await run(['list', '--register', reg, '--json']);
    expect(l.code).toBe(0);
    expect(JSON.parse(l.out).elements).toEqual([{ id: 'door:front-door', props: { Lock: 'old', Secret: 'private-text' }, links: [{ label: 'Manual', url: 'https://example.org/m' }] }]);
    expect(l.out).not.toContain('hinge');
    const before = readFileSync(reg, 'utf8');
    const dry = await run(['set', 'door:front-door', 'Lock=new', '--register', reg, '--dry-run']);
    expect(dry.out).toContain('Lock: new');
    expect(readFileSync(reg, 'utf8')).toBe(before);

    expect((await run(['set', 'door:front-door', 'Lock=new', 'Maker=Acme', '--link', 'Manual=https://example.org/m2', '--link', 'https://example.org/?a=1', '--register', reg])).code).toBe(0);
    const item = read().items['door:front-door'];
    expect(item.props).toEqual({ Lock: 'new', Secret: 'private-text', Maker: 'Acme' });
    expect(item.links).toEqual([{ label: 'Manual', url: 'https://example.org/m2', extra: 1 }, { label: '', url: 'https://example.org/?a=1' }]);
    expect(item.updated).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/);
    expect({ ...item, props: 0, links: 0, updated: 0 }).toEqual({ ...register.items['door:front-door'], props: 0, links: 0, updated: 0 });
    expect(read().custom).toEqual({ kept: true });
    expect(read().zones).toEqual(register.zones);
    expect(statSync(reg).mode & 0o777).toBe(0o640);

    const same = readFileSync(reg, 'utf8');
    expect((await run(['set', 'door:front-door', 'Lock=new', '--register', reg])).out).toContain('nothing written');
    expect(readFileSync(reg, 'utf8')).toBe(same);
    expect((await run(['remove', 'door:front-door', '--prop', 'Maker', '--link', 'Manual', '--link', 'https://example.org/?a=1', '--register', reg])).code).toBe(0);
    expect(read().items['door:front-door'].props).toEqual({ Lock: 'new', Secret: 'private-text' });
    expect(read().items['door:front-door'].links).toBeUndefined();
    // a zone takes properties too; removing the last one leaves no empty entry
    expect((await run(['set', 'floor:ground:renovated', 'Laid=2026', '--register', reg])).code).toBe(0);
    expect((await run(['remove', 'floor:ground:renovated', '--prop', 'Laid', '--register', reg])).code).toBe(0);
    expect(Object.keys(read().items)).toEqual(['door:front-door', 'floor:ground:kitchen']);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('refusals write nothing', async () => {
  const d = temp(), reg = join(d, 'register.json'), before = readFileSync(reg, 'utf8');
  try {
    const code = async (...argv: string[]) => (await run([...argv, '--register', reg])).code;
    expect(await code('remove', 'door:front-door', '--prop', 'Lock', '--prop', 'Nothing')).toBe(4);
    expect(await code('remove', 'door:none', '--prop', 'Lock')).toBe(4);
    expect(await code('list', 'door:none')).toBe(4);
    expect(await code('set', 'Front door', 'a=b')).toBe(2);
    expect(await code('set', 'door:front-door', '__proto__=b')).toBe(2);
    expect(await code('set', 'door:front-door', 'Lock=')).toBe(2);
    expect(await code('set', 'door:front-door', 'Lock')).toBe(2);
    expect(await code('set', 'door:front-door', '--link', 'Bad=javascript:alert(1)')).toBe(2);
    expect(await code('set', 'door:front-door')).toBe(2);
    expect(readFileSync(reg, 'utf8')).toBe(before);
    writeFileSync(reg, '{broken');
    expect(await code('set', 'door:front-door', 'a=b')).toBe(1);
    expect(readFileSync(reg, 'utf8')).toBe('{broken');
    expect((await run(['list', '--register', join(d, 'no.json')])).code).toBe(1);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('given a house, a new id must be one of its parts; a new register is private; a link stays a link', async () => {
  const d = temp(true), reg = join(d, 'register.json'), house = join(d, 'house.yaml');
  try {
    rmSync(reg);
    expect((await run(['set', 'door:front-dor', 'a=b', '--register', house])).code).toBe(4);
    expect(existsSync(reg)).toBe(false);
    expect((await run(['set', 'door:front-door', 'a=b', '--register', house])).code).toBe(0);
    expect(statSync(reg).mode & 0o777).toBe(0o600);
    symlinkSync(reg, join(d, 'linked.json'));
    expect((await run(['set', 'door:front-door', 'a=c', '--register', join(d, 'linked.json')])).code).toBe(0);
    expect(lstatSync(join(d, 'linked.json')).isSymbolicLink()).toBe(true);
    expect(JSON.parse(readFileSync(reg, 'utf8')).items['door:front-door'].props).toEqual({ a: 'c' });
  } finally { rmSync(d, { recursive: true, force: true }); }
});
