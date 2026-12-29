import { beforeEach, afterEach, expect, test } from 'bun:test';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, chmodSync } from 'node:fs';
import { inspect } from '../src/cli/inspect.ts';
import { commitHouse } from '../src/cli/commit.ts';
import { stageCommands, type EditCommand } from '../src/app/commands.ts';

const source = readFileSync(join(import.meta.dir,'fixtures/editor/house.yaml'),'utf8');
const batch: EditCommand[] = [
  {op:'move',id:'cabinet',at:[2.1,3],as:'desk'},
  {op:'turn',id:'@desk',deg:90},
];
let dir: string, file: string, revision: string;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(),'studio-edit-'));
  file = join(dir,'house.yaml');
  writeFileSync(file,source);
  revision = (await inspect([file])).revision;
});
afterEach(() => rmSync(dir,{recursive:true,force:true}));

function run(commands: unknown, ...args: string[]) {
  const cmd = join(import.meta.dir,'../src/cli/main.ts');
  const p = Bun.spawnSync([process.execPath,cmd,'edit',file,...args],{stdin:Buffer.from(JSON.stringify(commands))});
  expect(p.stderr.toString()).toBe('');
  return {status:p.exitCode,...JSON.parse(p.stdout.toString())};
}

test('dry run is default, aliases collapse changes, failure at operation two cannot commit', () => {
  const result = run(batch);
  expect(result).toMatchObject({status:0, revision, dryRun:true, changes:[{id:'cabinet', fields:{at:[2.1,3],rot:90}}]});
  expect(JSON.stringify(result).length).toBeLessThan(1024);
  expect(run([batch[0],{op:'turn',id:'missing',deg:90}],'--write','--expect',revision)).toMatchObject({status:2,error:{index:1,target:'missing'}});
  for (const commands of [[],[{op:'erase',id:'cabinet'}],[{...batch[0],at:[1]}],Array(101).fill(batch[0])]) {
    expect(run(commands).status).toBe(2);
  }
  expect(run(batch,'--write').status).toBe(2);
  expect(run(batch,'--dry-run','--write','--expect',revision).status).toBe(2);
  expect(readFileSync(file,'utf8')).toBe(source);
});

test('write matches staged text, preserves mode and rejects stale replay', async () => {
  chmodSync(file,0o640);
  const args = ['--write','--expect',revision];
  const result = run(batch,...args);
  expect(result).toMatchObject({status:0,dryRun:false,revision:(await inspect([file])).revision});
  expect(result.revision).not.toBe(revision);
  expect(run(batch,...args).status).toBe(3);
  const text = readFileSync(file,'utf8');
  expect(text).toBe(stageCommands(source,batch).document.toString());
  expect(text).toContain('# preserve');
  expect(statSync(file).mode & 0o777).toBe(0o640);
  expect(readdirSync(dir).sort()).toEqual(['house.history', 'house.yaml']);   // what it replaced (#896); no lock or half file
});

test('two competing writers cannot both commit the same revision', async () => {
  const changes = ['# first\n','# second\n'].map(s => source+s);
  const results = await Promise.allSettled(changes.map(text => commitHouse(file,Buffer.from(source),text)));
  expect(results.filter(x => x.status === 'fulfilled')).toHaveLength(1);
  expect(changes).toContain(readFileSync(file,'utf8'));
  expect(readdirSync(dir).sort()).toEqual(['house.history', 'house.yaml']);   // what it replaced (#896); no lock or half file
});

test('existing lock left after an interrupted writer blocks replacement', () => {
  const lock = file + '.home-studio.lock';
  writeFileSync(lock,'old');
  expect(run(batch,'--write','--expect',revision).status).toBe(3);
  expect(readFileSync(file,'utf8')).toBe(source);
  expect(readFileSync(lock,'utf8')).toBe('old');
});

test('read-only source is preserved', async () => {
  chmodSync(file,0o400);
  await expect(commitHouse(file,Buffer.from(source),source + '# changed')).rejects.toThrow();
  expect(readFileSync(file,'utf8')).toBe(source);
  expect(readdirSync(dir)).toEqual(['house.yaml']);
});

test('a stale revision reports the current revision so the agent can retry', () => {
  const r = run(batch,'--write','--expect','not-the-revision');
  expect(r).toMatchObject({status:3, error:{code:'stale_revision', revision}});
});

test('--json is accepted as a no-op and bad flags are named', () => {
  expect(run(batch,'--json')).toMatchObject({status:0, revision, dryRun:true});
  const bad = run(batch,'--bogus');
  expect(bad).toMatchObject({status:2, error:{code:'invalid_input'}});
  expect(bad.error.message).toContain('--bogus');
  expect(run(batch,'--expect').error.message).toContain('--expect');
});

test('edit --help lists op families; --help <family|op> gives the details (#443)', () => {
  const help = (...a: string[]) => Bun.spawnSync([process.execPath, join(import.meta.dir, '../src/cli/main.ts'), 'edit', '--help', ...a]);
  const list = help().stdout.toString();
  expect(list).toContain('  wall: wall.add wall.move-end');
  expect(list).toContain('edit --help <family|op>');
  expect(list).not.toContain('{"op":"wall.add"');
  expect(list.length).toBeLessThan(8000);
  expect(help('wall').stdout.toString()).toContain('{"op":"wall.add"');
  expect(help('stair.add').stdout.toString()).toMatch(/^stair\.add \{floor, rect/);
  const bad = help('nope');
  expect(bad.exitCode).toBe(2);
  expect(JSON.parse(bad.stdout.toString()).error.message).toContain('garden: feature.add');
});

test('edit errors name the field as sent, speak metres and suggest the closest name (#480)', () => {
  const err = (c: unknown) => run([c]).error;
  const win = run([{ op: 'opening.add', wall: 'main.walls[0]', kind: 'window', width: 1.2, from_start: 5.5 }], '--expect', revision).error;
  expect(win.field).toBe('from_start');
  expect(win.message).toMatch(/1\.20 m window/);
  expect(win.message).toMatch(/from_start must be 0–/);
  expect(win.message).not.toMatch(/\d cm/);
  expect(err({ op: 'item.add', floor: 'main', type: 'sofa', at: [1, 1], rotation: 90 }).message).toContain("did you mean 'rot'");
  expect(err({ op: 'wall.ad' }).message).toContain("did you mean 'wall.add'");
  const t = err({ op: 'item.add', floor: 'main', type: 'sofaa', at: [1, 1] }).message;
  expect(t).toContain("did you mean 'sofa'");
  expect(t.length).toBeLessThan(200);
});
