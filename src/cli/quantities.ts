// home-studio quantities <house> (#587): per room floor, wall paint, ceiling, skirting and item quantities with unit prices
// from the house's `prices:`, and a shopping list rounded up to pack sizes. Logic: core/quantities.ts.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { areaText, lenText } from '../core/display-units.ts';
import { loadHouse, problemText } from '../core/index.ts';
import { quantities, type Quantities } from '../core/quantities.ts';
import { amount, buyDiffers, measureText, money, quantitiesCsv } from '../core/quantities-text.ts';
import { plannedHouse } from '../core/part-states.ts';
export { quantitiesCsv };

const HELP = `usage: home-studio quantities <house.yaml> [--room KEY|NAME|floor/key]... [--alternative NAME[,NAME]] [--shopping] [--json|--csv]
Per room: floor area (per flooring material), wall area per material net of openings (paint: litres from coverage and coats),
ceiling area, skirting length (broken at doors), corner boards by the metre, furniture/devices/lamps by type. Prices and pack sizes come from the optional
top-level \`prices:\` (docs/format.md, Prices); without it you get the quantities only. Totals follow the --room filter.
  --alternative NAME   the same for an alternative (<house>.alts/NAME.yaml) as it was made; a comma list gives several, 'base' is the house
  --shopping           the shopping list instead of the rooms: per material or product, waste added, rounded up to whole packs
  --json | --csv       machine output (csv: one row per line, or per shopping line with --shopping)
Areas and lengths are shown in --display-units; prices, litres and pack sizes stay in the units of \`prices:\`.`;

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
        const buy = buyDiffers(l) ? ` → ${amount(l.qty, l.unit)}` : '';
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
      results.push({ source: name, q: quantities(l.document.raw(), plannedHouse(l.house), { rooms }) });
    }
    if (asCsv) console.log(quantitiesCsv(results, shopping));
    else if (json) console.log(JSON.stringify(results.length === 1 ? { source: results[0].source, ...results[0].q } : results.map((r) => ({ source: r.source, ...r.q })), null, 2));
    else console.log(results.map((r) => quantitiesText(r.q, shopping, r.source)).join('\n\n'));
    return 0;
  } catch (e) { console.error(e instanceof Error ? e.message : String(e)); return 2; }
}
