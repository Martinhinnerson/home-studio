// home-studio quantities <house> (#587): per room floor, wall paint, ceiling, skirting and item quantities with unit prices
// from the house's `prices:`, and a shopping list rounded up to pack sizes. Logic: core/quantities.ts.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { areaWord, areaValue, areaText, lenText, lengthValue, lengthWord } from '../core/display-units.ts';
import { loadHouse, problemText } from '../core/index.ts';
import { quantities, type Quantities } from '../core/quantities.ts';

const HELP = `usage: home-studio quantities <house.yaml> [--room KEY|NAME|floor/key]... [--alternative NAME[,NAME]] [--shopping] [--json|--csv]
Per room: floor area (per flooring material), wall area per material net of openings (paint: litres from coverage and coats),
ceiling area, skirting length (broken at doors), furniture/devices/lamps by type. Prices and pack sizes come from the optional
top-level \`prices:\` (docs/format.md, Prices); without it you get the quantities only. Totals follow the --room filter.
  --alternative NAME   the same for an alternative (<house>.alts/NAME.yaml) as it was made; a comma list gives several, 'base' is the house
  --shopping           the shopping list instead of the rooms: per material or product, waste added, rounded up to whole packs
  --json | --csv       machine output (csv: one row per line, or per shopping line with --shopping)
Areas and lengths are shown in --display-units; prices, litres and pack sizes stay in the units of \`prices:\`.`;

const money = (n: number | null, cur?: string) => (n == null ? '-' : `${n.toFixed(2)}${cur ? ' ' + cur : ''}`);
const amount = (n: number | null, unit: string) => (n == null ? '?' : `${+n.toFixed(2)} ${unit === 'm2' ? 'm²' : unit}`);
const csvCell = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const csv = (rows: unknown[][]) => rows.map((r) => r.map(csvCell).join(',')).join('\n');

/** The measure of a line as text: areas and lengths in the display units. */
const measureText = (l: { measure: number; measureUnit: string }) => (l.measureUnit === 'm2' ? areaText(l.measure) : l.measureUnit === 'm' ? lenText(l.measure) : `${l.measure} pcs`);

export function quantitiesText(q: Quantities, shopping: boolean, source: string): string {
  const out: string[] = [`${source}${q.currency ? ` (${q.currency})` : ''}`];
  if (shopping) {
    if (!q.shopping.length) out.push('  nothing to buy');
    for (const s of q.shopping) {
      const pack = s.packs != null ? `${s.packs} × ${s.pack} ${s.unit === 'm2' ? 'm²' : s.unit} = ${amount(s.buy, s.unit)}` : amount(s.buy, s.unit);
      out.push(`  ${(s.kind + ' ' + s.name).padEnd(30)} need ${amount(s.need, s.unit).padStart(10)}  buy ${pack.padEnd(24)} ${s.price != null ? `@ ${s.price}`.padEnd(8) : ''.padEnd(8)} ${money(s.cost).padStart(10)}  (${s.rooms.join(', ')})`);
    }
    out.push(`  total ${money(q.shoppingCost, q.currency)}`);
  } else {
    for (const r of q.rooms) {
      out.push(`${r.name} [${r.floor}/${r.key}]: floor ${areaText(r.floorArea)}, walls ${areaText(r.wallArea)}, ceiling ${areaText(r.ceilingArea)}, skirting ${lenText(r.skirtingLength)}${r.cost != null ? `, ${money(r.cost, q.currency)}` : ''}`);
      for (const l of r.lines) {
        const buy = l.qty != null && (l.unit !== (l.measureUnit === 'm2' ? 'm2' : l.measureUnit) || l.qty !== l.measure) ? ` → ${amount(l.qty, l.unit)}` : '';
        out.push(`  ${l.kind.padEnd(8)} ${l.name.padEnd(20)} ${measureText(l).padStart(10)}${buy}${l.price != null ? `  @ ${l.price}/${l.unit === 'm2' ? 'm²' : l.unit}` : ''}${l.cost != null ? `  ${money(l.cost, q.currency)}` : ''}${l.note ? `  (${l.note})` : ''}`);
      }
    }
    const t = q.totals;
    out.push(`total: floor ${areaText(t.floorArea)}, walls ${areaText(t.wallArea)}, ceiling ${areaText(t.ceilingArea)}, skirting ${lenText(t.skirtingLength)}${t.cost != null ? `, ${money(t.cost, q.currency)}` : ''}`);
    if (q.shoppingCost != null) out.push(`shopping list ${money(q.shoppingCost, q.currency)} (packs rounded up; --shopping)`);
  }
  for (const n of q.notes) out.push(`note: ${n}`);
  return out.join('\n');
}

export function quantitiesCsv(qs: { source: string; q: Quantities }[], shopping: boolean): string {
  if (shopping) {
    return csv([['source', 'kind', 'ref', 'name', 'need', 'unit', 'pack', 'packs', 'buy', 'price', 'cost', 'rooms'],
      ...qs.flatMap(({ source, q }) => q.shopping.map((s) => [source, s.kind, s.ref, s.name, s.need, s.unit, s.pack, s.packs, s.buy, s.price, s.cost, s.rooms.join('; ')]))]);
  }
  return csv([['source', 'floor', 'room', 'kind', 'ref', 'name', `measure (${areaWord()} / ${lengthWord() || 'ft-in'})`, 'measure_unit', 'qty', 'unit', 'price', 'cost'],
    ...qs.flatMap(({ source, q }) => q.rooms.flatMap((r) => r.lines.map((l) => [source, r.floor, r.name, l.kind, l.ref, l.name,
      l.measureUnit === 'm2' ? areaValue(l.measure) : l.measureUnit === 'm' ? lengthValue(l.measure) : l.measure, l.measureUnit, l.qty, l.unit, l.price, l.cost])))]);
}

export async function runQuantities(argv: string[]): Promise<number> {
  const pos: string[] = [], rooms: string[] = [];
  let alt = '', json = false, asCsv = false, shopping = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { console.log(HELP); return 0; }
    else if (a === '--json') json = true;
    else if (a === '--csv') asCsv = true;
    else if (a === '--shopping') shopping = true;
    else if (a === '--room') { const v = argv[++i]; if (!v) { console.error('--room needs a room'); return 1; } rooms.push(v); }
    else if (a === '--alternative' || a === '--alt') { alt = argv[++i] ?? ''; if (!alt) { console.error('--alternative needs a name'); return 1; } }
    else if (a.startsWith('--')) { console.error(`unknown flag ${a}\n${HELP}`); return 1; }
    else pos.push(a);
  }
  if (pos.length !== 1 || (json && asCsv)) { console.error(HELP); return 1; }
  try {
    const path = resolve(pos[0]);
    const results: { source: string; q: Quantities }[] = [];
    for (const name of alt ? alt.split(',').map((s) => s.trim()).filter(Boolean) : ['base']) {
      let text = readFileSync(path, 'utf8');
      if (name !== 'base') { const { loadAlt, altText } = await import('./alt.ts'); text = altText(await loadAlt(path, name)); }
      const l = loadHouse(text, { dir: dirname(path), lenient: true });
      if (l.problems.length) throw new Error(`${pos[0]}${name === 'base' ? '' : ` (alternative ${name})`}: ${problemText(l.problems)}`);
      results.push({ source: name, q: quantities(l.document.raw(), l.house, { rooms }) });
    }
    if (asCsv) console.log(quantitiesCsv(results, shopping));
    else if (json) console.log(JSON.stringify(results.length === 1 ? { source: results[0].source, ...results[0].q } : results.map((r) => ({ source: r.source, ...r.q })), null, 2));
    else console.log(results.map((r) => quantitiesText(r.q, shopping, r.source)).join('\n\n'));
    return 0;
  } catch (e) { console.error(e instanceof Error ? e.message : String(e)); return 2; }
}
