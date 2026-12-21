import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { commitHouse, CommitConflict } from './commit.ts';
import { CommandError, commandHelp, stageCommands } from '../app/commands.ts';

const help = `home-studio edit <house.yaml> [--expect REV] [--dry-run | --write]
Read 1..100 JSON operations (at most 64 KiB) on stdin. Default is dry run.
To commit, pass --write --expect REV using the revision from inspect. Cooperating
writers use a lock. Avoid concurrent external saves during the final rename.
A batch is all or nothing: a failing operation leaves the file as it was.
Targets: items by id; walls "floor.walls[i]" and openings "floor.walls[i].openings[j]"
(inspect --kind wall,opening); rooms by key (+ floor if the key is on two floors).
Wall and opening indexes are derived: they need --expect, and they refer to the state
after earlier operations. "as" binds a target for later operations via "@alias".
Lengths are metres or text ("90 cm", "2,4 m"). Points are [x, y] metres.
Losing a Home Assistant binding (door sensor, room area, motion) needs "drop_refs": true.
A file may start empty: house.init, then floor.add.
Commands:
${commandHelp()}
Example:
  echo '[{"op":"move","id":"cabinet","at":[3,2],"as":"x"},{"op":"turn","id":"@x","deg":90}]' | home-studio edit house.yaml --dry-run
JSON v1: revision, changes, warnings. Error index is zero-based (-1 for batch).
Exit 1 I/O failure, 2 invalid input, 3 stale revision.`;

export async function runEdit(args: string[]) {
  if (args.length === 1 && args[0] === '--help') return console.log(help);
  let status = 2;
  try {
    let file: string | undefined, expected: string | undefined, dry = false, write = false;
    for (let i=0; i<args.length; i++) {
      const arg = args[i];
      if (arg === '--dry-run' && !dry && !write) dry = true;
      else if (arg === '--write' && !write && !dry) write = true;
      else if (arg === '--expect' && !expected && args[i+1] && !args[i+1].startsWith('--')) expected = args[++i];
      else if (!arg.startsWith('-') && !file) file = arg;
      else throw new Error('invalid arguments. See edit --help');
    }
    if (write && !expected) throw new Error('--write requires --expect REV from inspect');
    if (!file) throw new Error('expected a house file. See edit --help');
    status = 1;
    const bytes = await readFile(file);
    const revision = createHash('sha256').update(bytes).digest('base64url');
    if (expected && expected !== revision) {
      status = 3;
      throw new Error('source changed. Inspect again before retrying');
    }
    status = 2;
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of process.stdin) {
      size += chunk.length;
      if (size > 65536) throw new Error('batch exceeds 64 KiB');
      chunks.push(chunk);
    }
    const commands = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const { document, changes, warnings } = stageCommands(bytes.toString('utf8'), commands, !expected);
    let resultRevision = revision;
    if (write) {
      status = 1;
      const updated = document.toString();
      await commitHouse(file, bytes, updated);
      resultRevision = createHash('sha256').update(updated).digest('base64url');
    }
    console.log(JSON.stringify({version:1, revision:resultRevision, dryRun:!write, units:'m', changes, warnings:warnings.slice(0,5)}));
  } catch (e) {
    if (e instanceof CommitConflict) status = 3;
    const code = status === 3 ? 'stale_revision' : status === 1 ? 'io_failed' : 'invalid_input';
    const details = e instanceof CommandError ? {index:e.index,target:e.target.slice(0,128),field:e.field?.slice(0,64)} : {};
    console.log(JSON.stringify({version:1,error:{code,...details,message:String((e as Error).message).slice(0,320)}}));
    process.exitCode = status;
  }
}
