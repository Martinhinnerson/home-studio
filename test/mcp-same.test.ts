// `home-studio mcp` (#238): the server as a process, spoken to over stdio. Results are compared with the CLI's.
// Here: the same results as the CLI. The client and the made-up project are in mcp-client.ts.
import { afterAll, beforeAll, describe, expect, test, setDefaultTimeout } from 'bun:test';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FIXTURE, json, mcpProject, textOf } from './mcp-client.ts';

setDefaultTimeout(120_000);   // heavy under the parallel landing run (#760); a test's own limit still wins

const { start, cli, cliIn, house, dirs } = mcpProject();
let base: string, project: string;
beforeAll(() => { ({ base, project } = dirs()); });

describe('same results as the CLI', () => {
  let c: ReturnType<typeof start>, revision: string;
  beforeAll(async () => { c = await start().init(); revision = JSON.parse((await cli('inspect', house())).out).revision; });
  afterAll(() => c.close());

  test('inspect, rows and since', async () => {
    expect(textOf(await c.call('inspect'))).toBe((await cli('inspect', house())).out);
    expect(textOf(await c.call('inspect', { kind: 'wall', fields: 'ref,bounds', limit: 2 }))).toBe((await cli('inspect', house(), '--kind', 'wall', '--fields', 'ref,bounds', '--limit', '2')).out);
    expect(textOf(await c.call('inspect', { since: revision }))).toBe((await cli('inspect', house(), '--since', revision)).out);
  });

  test('query and health', async () => {
    expect(textOf(await c.call('query', { command: 'contents', target: 'living' }))).toBe((await cli('query', house(), 'contents', 'living')).out);
    expect(textOf(await c.call('query', { command: 'ground', target: '1,2 -3,4', json: true }))).toBe((await cli('query', house(), 'ground', '1,2', '-3,4', '--json')).out);
    expect(textOf(await c.call('query', { command: 'spans', target: 'living', width: 1 }))).toBe((await cli('query', house(), 'spans', 'living', '--width', '1')).out);
    expect(textOf(await c.call('health'))).toBe((await cli('health', house())).out);
    expect(json(await c.call('health', { json: true }))).toEqual(JSON.parse((await cli('health', house(), '--json')).out));
  });

  test('dry runs: ops and semantic commands write nothing', async () => {
    const before = await readFile(house(), 'utf8');
    const ops = [{ op: 'move', id: 'sofa', at: [2, 1] }];
    expect(textOf(await c.call('dry_run', { ops, expect: revision }))).toBe((await cliIn(JSON.stringify(ops), 'edit', house(), '--expect', revision)).out);
    expect(textOf(await c.call('dry_run', { do: { command: 'against', target: 'sofa', options: { facing: 'tv', clear: 1 } } })))
      .toBe((await cli('do', house(), 'against', 'sofa', '--facing', 'tv', '--clear', '1')).out);
    const help = textOf(await c.call('dry_run', { help: 'ops' }));
    expect(help).toContain('opening: opening.add opening.move');   // op names by family (#443)
    expect(help.length).toBeLessThan(4000);
    expect(textOf(await c.call('dry_run', { help: 'ops opening' }))).toContain('opening.add {wall, kind');
    expect(textOf(await c.call('dry_run', { help: 'wall' }))).toContain('wall.split {');
    expect(textOf(await c.call('dry_run', { help: 'move' }))).toContain('{"op":"move"');
    expect(textOf(await c.call('dry_run', { help: 'ops move' }))).toContain('{"op":"move"');
    expect(textOf(await c.call('dry_run', { help: 'nope' }))).toContain("no op or family 'nope'. Operations by family");
    expect(await readFile(house(), 'utf8')).toBe(before);
  });

  test('errors keep the CLI codes, candidates and revision', async () => {
    const same = async (mcp: object, tool: string, ...args: string[]) => {
      const r = await c.call(tool, mcp), want = JSON.parse((await cli(...args)).out);
      expect(r.isError).toBe(true);
      expect(json(r)).toEqual(want);
      return want.error;
    };
    expect((await same({ do: { command: 'centre-window', target: 'main.walls[0]' } }, 'dry_run', 'do', house(), 'centre-window', 'main.walls[0]')).candidates.length).toBeGreaterThan(1);
    expect((await same({ do: { command: 'against', target: 'nothing' } }, 'dry_run', 'do', house(), 'against', 'nothing')).code).toBe('not_found');
    const stale = await c.call('dry_run', { ops: [], expect: 'stale' });
    expect(json(stale).error).toMatchObject({ code: 'stale_revision', revision });
    expect((await same({ kind: 'sofa' }, 'inspect', 'inspect', house(), '--kind', 'sofa')).code).toBe('invalid_input');
    const missing = await c.call('query', { command: 'near', target: 'nothing' });
    expect(json(missing).error).toMatchObject({ code: 'not_found' });
  });

  test('preview images are the CLI images', async () => {
    const png = join(base, 'cli.png'), r = await c.call('preview', { focus: 'living', pixels: 60000 });
    await cli('preview', house(), '--view', 'plan', '--focus', 'living', '--pixels', '60000', '--out', png);
    expect(r.content[0]).toMatchObject({ type: 'image', mimeType: 'image/png' });
    expect(Buffer.from(r.content[0].data, 'base64').equals(await readFile(png))).toBe(true);
    expect(json(r)).toMatchObject({ view: 'plan', floor: 'main', focus: 'living' });
    const change = await c.call('dry_run', { do: { command: 'centre-window', target: 'west-window' }, preview: true });
    expect(change.content[0].type).toBe('image');
    expect(json(change)).toMatchObject({ dryRun: true, command: 'centre-window', preview: { view: 'plan', floor: 'main' } });
  });

  test('a marked preview maps its numbers to ids', async () => {
    const r = await c.call('preview', { bounds: '-1,-1,20,20', marks: true });
    expect(r.isError).toBeUndefined();
    expect(r.content[0].type).toBe('image');
    const summary = JSON.parse(r.content[1].text);
    expect(summary.extentMetres).toEqual([-1, -1, 20, 20]);
    expect(summary.marks.length).toBeGreaterThan(0);
    expect(summary.marks[0]).toMatchObject({ n: expect.any(Number), id: expect.any(String) });
    expect(summary.legend).toMatch(/^@[\w-]{12}$/);   // a handle to this session's copy, not the temporary file
  });

  test('long output comes in pages that join to the whole', async () => {
    const boxes = Array.from({ length: 100 }, (_, i) => `      - {id: box-${i}, type: box, at: [1, 1], size: [0.1, 0.1, 0.1]}`);
    await writeFile(join(project, 'big.yaml'), (await readFile(FIXTURE, 'utf8')).replace('    furniture:\n', '    furniture:\n' + boxes.join('\n') + '\n'));
    const args = { kind: 'furniture', limit: 100, fields: 'id,kind,floor,type,at,size,z,rot,bounds,approx,ref' };
    const whole = (await cli('inspect', join(project, 'big.yaml'), '--kind', args.kind, '--limit', '100', '--fields', args.fields)).out;
    expect(whole.length).toBeGreaterThan(16_000);
    let got = '', offset: number | undefined = 0;
    while (offset !== undefined) {
      const r: any = await c.call('inspect', { ...args, house: 'big.yaml', offset });
      expect(r.content[0].text.length).toBeLessThanOrEqual(16_000);
      got += r.content[0].text;
      const next = /Repeat the call with "offset": (\d+)/.exec(r.content[1].text);
      offset = next ? Number(next[1]) : undefined;
    }
    expect(got).toBe(whole);
  });
});
