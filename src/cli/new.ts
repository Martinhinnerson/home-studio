// `home-studio new` and `home-studio templates` (#308): a new house from a template, as a project folder
// (Name.hstudio, through projectFiles) or a loose house file.

import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { planHouse, TemplateError, templates } from '../core/templates.ts';
import { createProject } from '../io/project.ts';
import { projectName } from '../io/project-format.ts';
import { CommitConflict, existingFile, writeOver } from './commit.ts';

const HELP = `usage:
  home-studio new <Name.hstudio | house.yaml> [--template villa] [--name NAME] [--force] [--json]
                  [--width 10 --depth 8 --storeys 2 --storey-height 2.5 --roof gable --pitch 35 --bedrooms 3
                   --plot-width 30 --plot-depth 30 --slope 3 --cars 1]
  home-studio templates [--json]          the templates and their parameters
A name ending in .hstudio (or with no extension) makes a project folder; .yaml or .yml a loose house file (--force
overwrites one). The template defaults to villa; parameters a template does not have are refused. What had to change
to make the parameters fit (a deeper house for the stair, fewer bedrooms) is printed as notes.`;

function args(argv: string[]) {
  const pos: string[] = [], opt: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json' || a === '--force' || a === '--help' || a === '-h') opt[a.replace(/^-+/, '')] = '';
    else if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 0) opt[a.slice(2, eq)] = a.slice(eq + 1); else opt[a.slice(2)] = argv[++i] ?? '';
    } else pos.push(a);
  }
  return { pos, opt };
}

export function runTemplates(argv: string[]): number {
  const { opt } = args(argv);
  if ('help' in opt || 'h' in opt) { console.log(HELP); return 0; }
  const list = templates();
  if ('json' in opt) { console.log(JSON.stringify(list, null, 2)); return 0; }
  for (const t of list) {
    console.log(`${t.id.padEnd(11)} ${t.name}: ${t.description}`);
    for (const p of t.params) {
      const range = p.type === 'choice' ? p.choices!.join('|') : `${p.min}–${p.max}${p.unit === 'm' ? ' m' : p.unit === 'deg' ? '°' : ''}`;
      console.log(`    --${p.name.replace(/_/g, '-').padEnd(14)} ${String(p.default).padEnd(6)} ${range.padEnd(14)} ${p.help}`);
    }
  }
  return 0;
}

export async function runNew(argv: string[]): Promise<number> {
  const { pos, opt } = args(argv);
  if ('help' in opt || 'h' in opt || !pos[0]) { console.log(HELP); return pos[0] || 'help' in opt || 'h' in opt ? 0 : 1; }
  const target = pos[0], loose = /\.ya?ml$/i.test(target);
  const template = opt.template ?? 'villa';
  const params: Record<string, string> = {};
  for (const [k, v] of Object.entries(opt)) if (!['template', 'name', 'json', 'force'].includes(k)) params[k.replace(/-/g, '_')] = v;
  try {
    if (loose) {
      const file = resolve(target);
      const old = await existingFile(file);
      if (old && !('force' in opt)) { console.error(`new: ${target} already exists (--force overwrites it)`); return 2; }
      const made = planHouse(template, params, { name: opt.name ?? projectName(target.replace(/\.ya?ml$/i, '')) });
      await mkdir(dirname(file), { recursive: true });
      await writeOver(file, old, made.text);
      report({ path: file, template, params: made.params, notes: made.notes }, 'json' in opt);
    } else {
      const folder = /\.hstudio$/i.test(target) ? target : `${target}.hstudio`;
      const name = opt.name ?? projectName(folder);
      const made = planHouse(template, params, { name });
      const p = await createProject(folder, { name, houseText: made.text });
      report({ path: p.root, house: p.housePath, id: p.manifest!.id, template, params: made.params, notes: made.notes }, 'json' in opt);
    }
    return 0;
  } catch (e) {
    console.error(`new: ${e instanceof Error ? e.message : e}`);
    return e instanceof CommitConflict ? 3 : e instanceof TemplateError ? 1 : 2;
  }
}

function report(r: { path: string; template: string; params: Record<string, unknown>; notes: string[]; [k: string]: unknown }, json: boolean) {
  if (json) { console.log(JSON.stringify(r, null, 2)); return; }
  console.log(`created ${r.path} from the ${r.template} template (${Object.entries(r.params).map(([k, v]) => `${k} ${v}`).join(', ')})`);
  for (const n of r.notes) console.log(`note: ${n}`);
}
