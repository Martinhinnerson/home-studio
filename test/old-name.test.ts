// The product was once called House 3D (house3d). It is Home Studio: the old name may only stand where it keeps
// older installations working, or tells what was. Everything else found here is a leftover to rename.
import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '..');
const OLD = /house[-_ ]?3d/i;

/** Without `match` the whole file may use the old name; with it, only the text the pattern matches. */
const ALLOWED: { files: RegExp; match?: RegExp; why: string }[] = [
  // text about what was
  { files: /^(tasks|docs\/handoffs)\//, why: 'history: tasks and handoff notes' },
  { files: /^docs\/naming-ha-home-studio\.md$/, why: 'history: the plan for the rename' },
  { files: /^docs\/card-editor-reuse\.md$/, why: 'a dated audit that names files since removed' },
  // the converter of the old product's house files: its name is right
  { files: /^(src\/migrate\/house3d\.ts|test\/migrate\.test\.ts)$/, why: 'converts the old product\'s house files' },
  { files: /./, match: /(migrate|\.)\/house3d(\.ts)?|convertHouse3d(Text)?|<house3d\.yaml>/g, why: 'that converter and its command' },
  // old names that older installations still use
  { files: /^(src\/viewer\/stored\.ts|test\/viewer-stored\.test\.ts)$/, why: 'reads the old browser settings' },
  { files: /./, match: /HOUSE3D_(HOUSE|DEVICE|FRONTEND|STUDIO|REGISTER)/g, why: 'old globals and variables, still read' },
  { files: /./, match: /'ha-house3d'|old folder name ha-house3d/g, why: 'the old folder of the integration\'s checkout, a fallback' },
  { files: /./, match: /\/local\/house3d\//g, why: 'the default folder of older www installs' },
  { files: /^docs\/(ifc|legacy-inventory)\.md$/, match: /Pset_House3D/g, why: 'the property set the integration\'s IFC export writes' },
  { files: /^docs\/viewer-contract\.md$/, match: /`house3d(\/\*|-\*)`|under the product's old name, House 3D/g, why: 'the old websocket commands and browser keys, still read' },
  { files: /^test\/browser\/parity\.ts$/, match: /house-3d-card/g, why: 'checks that the old element name still works' },
  // being worked on by others
  { files: /^src\/app\/server\.ts$/, why: 'after #800-#812: its comments are corrected there' },
  { files: /^src\/(ha\/(client|panel-host)|io\/publish-target)\.ts$/, match: /ha-house3d/g, why: 'after #800-#812: comments in files then being changed' },
];

/** What git knows of; in the isolated copy that checkpoint and land test there is no git, and the folder is walked. */
function files(): string[] {
  const run = Bun.spawnSync(['git', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, stderr: 'ignore' });
  return run.exitCode === 0 ? run.stdout.toString().split('\0').filter(Boolean) : walk('');
}
const SKIP = /^(node_modules|out|scratchpad|\..*)$|\.(log|history)$/;
const walk = (dir: string): string[] => readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) =>
  SKIP.test(e.name) || e.isSymbolicLink() ? [] : e.isDirectory() ? walk(dir + e.name + '/') : [dir + e.name]);

/** The lines of one file that still hold the old name after what is allowed is taken out. */
function leftovers(file: string, text: string): string[] {
  const rules = ALLOWED.filter((a) => a.files.test(file));
  if (rules.some((a) => !a.match)) return [];
  const out: string[] = [];
  const strip = (line: string) => rules.reduce((s, a) => s.replace(a.match!, ''), line);
  if (OLD.test(strip(file))) out.push(`${file}: its name`);
  text.split('\n').forEach((line, i) => { if (OLD.test(strip(line))) out.push(`${file}:${i + 1}: ${line.trim().slice(0, 120)}`); });
  return out;
}

describe('the old product name', () => {
  test('the folder walk finds the source', () => {
    const all = walk('');
    for (const f of ['src/viewer/core.ts', 'README.md', 'docs/format.md']) expect(all).toContain(f);
    expect(all.some((f) => f.includes('node_modules'))).toBe(false);
  });
  test('is only where it keeps something working or tells history', () => {
    const found = files().flatMap((f) => {
      const path = join(root, f);
      if (f === 'test/old-name.test.ts' || !existsSync(path) || !statSync(path).isFile()) return [];
      const text = readFileSync(path, 'utf8');
      return text.includes('\0') ? [] : leftovers(f, text);
    });
    expect(found).toEqual([]);
  });
  test('a new use is caught', () => {
    for (const bad of ['House 3D', 'house3d-walls', 'the house-3d-grid', 'House_3D']) expect(leftovers('src/x.ts', `// ${bad}`)).toHaveLength(1);
  });
});
