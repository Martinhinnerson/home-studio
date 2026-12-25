// home-studio card-info list|set|remove (#396): the properties and links the card's information panel shows for a door,
// window, floor or zone, kept in the house register. The editor keeps what it writes about a part in the house file
// (`info`), which the card does not read. Prints only what was asked for.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { twinElements } from '../build.ts';
import { loadHouse } from '../core/index.ts';
import { cardInfo, CardInfoError, cardInfos, cardUrl, changeCardInfo, inRegister, type CardChange, type CardInfo } from '../core/card-info.ts';
import { openProject } from '../io/project.ts';
import { registerArg, updateRegister } from '../io/register-file.ts';

const HELP = `usage: home-studio card-info list   [<id>] --register <house.yaml|folder|register.json> [--json]
       home-studio card-info set    <id> [Name=value ...] [--link Text=https://... ...] --register f [--dry-run] [--json]
       home-studio card-info remove <id> [--prop Name ...] [--link Text|address ...]     --register f [--dry-run] [--json]
The properties and links the card shows when a door, window, floor or zone is tapped, in the house register
(items.<id>.props and .links). <id> is the element's id, as in twin.json: door:front-door, floor:ground:kitchen.
--register takes a house file or project folder (its private/register.json, register.json or out/register.json) or a
register file, such as <config>/home_studio/register.json of Home Assistant. Given a house, a new id must be one of
its doors, windows or floors. Everything else in the register is kept. The editor's "Properties, links & notes" are
in the house file instead and are not what the card shows. Exit 1 I/O, 2 invalid, 4 not found.`;

class Fail extends Error { constructor(readonly status: number, message: string) { super(message); } }

/** The house's doors, windows and floors, or null when `arg` is no house or it does not load. */
function elementsOf(arg: string): Set<string> | null {
  try {
    if (!statSync(arg).isDirectory() && !/\.ya?ml$/i.test(arg)) return null;
    const file = openProject(arg).housePath;
    const { house } = loadHouse(readFileSync(file, 'utf8'), { dir: dirname(file), lenient: true });
    return new Set(twinElements(house).map((e) => String(e.id)));
  } catch { return null; }
}

function read(path: string): unknown {
  if (!existsSync(path)) return null;
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { throw new Fail(1, `${path} is not JSON`); }
}

const lines = (i: CardInfo): string[] => [i.id, ...Object.entries(i.props).map(([k, v]) => `  ${k}: ${v}`),
  ...i.links.map((l) => `  link ${l.label ? `${l.label}: ` : ''}${l.url}`),
  ...(Object.keys(i.props).length || i.links.length ? [] : ['  (no properties or links)'])];

/** Local time with its offset, to the second, as the card's server writes `updated`. */
function stamp(d = new Date()): string {
  const off = -d.getTimezoneOffset(), two = (n: number) => String(Math.floor(Math.abs(n))).padStart(2, '0');
  return `${new Date(d.getTime() + off * 60000).toISOString().slice(0, 19)}${off < 0 ? '-' : '+'}${two(off / 60)}:${two(off % 60)}`;
}

export async function runCardInfo(argv: string[], print: (s: string) => void = console.log): Promise<number> {
  const pos: string[] = [], links: string[] = [], props: string[] = [];
  let register = '', json = false, dry = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => { const v = argv[++i]; if (v === undefined) throw new Fail(2, `${a} needs a value`); return v; };
    try {
      if (a === '--help' || a === '-h') { print(HELP); return 0; }
      if (a === '--register') register = value();
      else if (a === '--link') links.push(value());
      else if (a === '--prop') props.push(value());
      else if (a === '--json') json = true;
      else if (a === '--dry-run') dry = true;
      else if (a.startsWith('--')) throw new Fail(2, `unknown option ${a}`);
      else pos.push(a);
    } catch (e) { console.error(`card-info: ${(e as Error).message}\n${HELP}`); return 2; }
  }
  const [cmd, id, ...rest] = pos;
  const usage = (why: string) => { console.error(`card-info: ${why}\n${HELP}`); return 2; };
  if (cmd !== 'list' && cmd !== 'set' && cmd !== 'remove') return usage('say list, set or remove');
  if (!register) return usage('name the house or the register with --register');
  if (cmd !== 'list' && !id) return usage(`${cmd} needs the element's id`);
  if (cmd === 'list' && (rest.length || links.length || props.length || dry)) return usage('list takes an id at most');
  const change: CardChange = {};
  if (cmd === 'set') {
    if (props.length) return usage('set takes properties as Name=value');
    if (!rest.length && !links.length) return usage('nothing to set');
    if (rest.some((p) => p.indexOf('=') < 1)) return usage('write a property as Name=value');
    change.props = rest.map((p) => [p.slice(0, p.indexOf('=')).trim(), p.slice(p.indexOf('=') + 1)]);
    // "Text=address", or an address alone (which may hold "=" itself)
    change.links = links.map((l) => (cardUrl(l) || !l.includes('=') ? ['', l] : [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1)]));
  } else if (cmd === 'remove') {
    if (rest.length) return usage('remove takes --prop Name and --link Text');
    if (!props.length && !links.length) return usage('nothing to remove');
    change.props = props.map((p) => [p, null]);
    change.links = links.map((l) => [l, null]);
  }
  const path = registerArg(register);
  try {
    if (cmd === 'list') {
      if (!existsSync(path)) throw new Fail(1, `no register at ${path}`);
      const data = read(path);
      const one = id ? cardInfo(data, id) : null;
      if (id && !one) throw new Fail(4, `nothing is kept for ${id}`);
      const all = one ? [one] : cardInfos(data);
      print(json ? JSON.stringify({ version: 1, elements: all })
        : [...all.flatMap(lines), ...(id ? [] : [`${all.length} with properties or links in ${path}`])].join('\n'));
      return 0;
    }
    const before = read(path);
    if (cmd === 'remove' && !cardInfo(before, id)) throw new Fail(4, `nothing is kept for ${id}`);
    if (cmd === 'set' && !inRegister(before, id)) {
      const known = elementsOf(register);
      if (known && !known.has(id)) throw new Fail(4, `the house has no door, window or floor ${id}`);
    }
    const updated = stamp();
    let result = changeCardInfo(before, id, change, updated);
    if (!dry && result.changed) updateRegister(path, (now) => (result = changeCardInfo(now, id, change, updated)).register);
    const { changed, info } = result;
    print(json ? JSON.stringify({ version: 1, dryRun: dry, changed, element: info })
      : [changed ? (dry ? `would be, in ${path} (nothing written):` : `now, in ${path}:`) : 'already so, nothing written:', ...lines(info)].join('\n'));
    return 0;
  } catch (e) {
    if (e instanceof Fail) { console.error(`card-info: ${e.message}`); return e.status; }
    if (e instanceof CardInfoError) { console.error(`card-info: ${e.message}`); return e.code === 'not-found' ? 4 : 2; }
    console.error(`card-info: ${path} could not be read or written (${(e as NodeJS.ErrnoException).code ?? (e as Error).name})`);
    return 1;
  }
}
