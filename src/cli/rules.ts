// home-studio rules <house.yaml> [--json] [--list]   (#827)
// The check of the design rules the editor's Check the house runs, and the rules themselves. core/rule-check.ts.
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { loadHouse, problemText } from '../core/index.ts';
import { houseIgnore } from '../core/inspect/index.ts';
import { checkRules } from '../core/rule-check.ts';
import { ruleLevel, ruleLimit, RULES, type RuleDef } from '../core/rules.ts';

const HELP = `usage: home-studio rules <house.yaml> [--json]   check the house against its design rules
       home-studio rules <house.yaml> --list      the rules, each with its level and the number it goes by
The same check as Check the house in the editor. Change a rule with the edit operation rule.set, leave one result out with
inspect.ignore and its key (both are kept in the house file, under inspect:). Never writes the house. Exit 2 when there are errors.`;

export async function runRules(argv: string[]): Promise<number> {
  const pos = argv.filter((a) => !a.startsWith('-')), flags = argv.filter((a) => a.startsWith('-'));
  if (flags.includes('--help') || flags.includes('-h')) { console.log(HELP); return 0; }
  const bad = flags.find((f) => f !== '--json' && f !== '--list');
  if (bad || pos.length !== 1) { console.error(`${bad ? `rules: unknown flag ${bad}\n` : ''}${HELP}`); return 1; }
  const file = resolve(pos[0]!), json = flags.includes('--json');
  const loaded = loadHouse(await readFile(file, 'utf8'), { dir: dirname(file), lenient: true });
  if (loaded.problems.length) { console.error(`${file}: ${problemText(loaded.problems)}`); return 2; }
  const { house } = loaded;
  if (flags.includes('--list')) {
    const rows = (RULES as readonly RuleDef[]).map((r) => {
      const id = r.id as (typeof RULES)[number]['id'];
      return { rule: r.id, level: ruleLevel(house, id), ...(r.limit ? { limit: ruleLimit(house, id), usual: r.limit.usual, min: r.limit.min, max: r.limit.max, unit: r.limit.unit } : {}), changed: !!house.rules?.[r.id], what: r.what };
    });
    console.log(json ? JSON.stringify({ rules: rows }) : rows.map((r) => `${r.rule.padEnd(16)} ${r.level.padEnd(8)}${(r.limit === undefined ? '' : `${r.limit}${r.unit === 'm' ? ' m' : ''}`).padEnd(8)}${r.changed ? '* ' : '  '}${r.what}`).join('\n') + '\n* changed in this house');
    return 0;
  }
  const r = checkRules(house, houseIgnore(loaded.document.raw()), loaded.document);
  if (json) console.log(JSON.stringify({ errors: r.errors, warnings: r.warnings, setAside: r.aside.length, violations: r.list.map(({ about: _, ...v }) => v) }));
  else {
    console.log(`${r.errors} error(s), ${r.warnings} warning(s)${r.aside.length ? `, ${r.aside.length} set aside in inspect.ignore` : ''}`);
    for (const v of r.list) console.log(`${v.level.toUpperCase().padEnd(7)} ${v.rule}: ${v.text}\n          key: ${v.key}`);
  }
  return r.errors ? 2 : 0;
}
