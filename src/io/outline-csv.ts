// A list of corners in text (#708): CSV, or columns with `;`, tabs or spaces, `#` comments. A header row decides
// which column is which; without one the size of Swedish coordinates does, and else it is x then y as written, which
// is said to be assumed. A point number or name and a height are passed over. Pure: no file access.
import type { P2 } from '../core/spec.ts';

/** Where the corners were read from, counted from 1, and what told. */
export interface CsvRead {
  east: number; north: number;
  /** header: the header row. size: the numbers can only be read one way. order: assumed, x before y. */
  by: 'header' | 'size' | 'order';
}
export interface CsvPoints { points: P2[]; read?: CsvRead }

/** Metres. North in SWEREF 99 (and RT 90) over Sweden; east in its zones, which no point number or height reaches. */
const NORTHING = [6_100_000, 7_700_000], EASTING = [10_000, 1_900_000];

const WORDS: Record<string, 'n' | 'e' | 'x' | 'y'> = { n: 'n', north: 'n', northing: 'n', nord: 'n', norr: 'n',
  e: 'e', east: 'e', easting: 'e', ost: 'e', o: 'e', x: 'x', y: 'y' };
/** What a header cell calls its column: "Nord (m)", "Öst-koordinat", "X_coord". */
const role = (cell: string) => WORDS[cell.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\(.*?\)|\[.*?\]/g, '')
  .replace(/[^a-z]/g, '').replace(/(koordinat|coordinate|coord|koord)$/, '').replace(/(?<=..)m$/, '')];

const GROUPED = /^[-+]?\d{1,3}(\s\d{3})+([.,]\d+)?$/;
/** A cell as a number: thousands spaces and a decimal comma are read. */
function numberOf(cell: string): number {
  let c = cell.replace(/^"(.*)"$/, '$1').trim();
  if (GROUPED.test(c)) c = c.replace(/\s/g, '');
  c = c.replace(/^([-+]?\d+),(\d+)$/, '$1.$2');
  return c === '' ? NaN : Number(c);
}

/** Point numbers: whole numbers that only grow, the first repeated at the end at most. */
function counts(values: number[]): boolean {
  const v = values.length > 2 && values[values.length - 1] === values[0] ? values.slice(0, -1) : values;
  return v.length > 2 && v.every((x, i) => Number.isInteger(x) && (i === 0 || x > v[i - 1]!));
}

/** Splits every line of a file into cells, the same way for all of them. */
function split(lines: string[]): string[][] {
  // is the comma the decimal one, with spaces between the columns ("500090,50 6500190,25")?
  const commas = lines.filter((l) => /\d/.test(l) && l.includes(','));
  const decimal = commas.length > 0 && commas.every((l) => {
    const with_ = l.split(/\s+/).filter((c) => c.includes(','));
    return with_.length >= 2 && with_.every((c) => /^[-+]?\d+,\d+$/.test(c));
  });
  const spaced = (l: string): string[] => {
    // "500 090,00 6 500 190,00": thousands are only told from columns where decimals follow
    const joined = l.replace(/(?<=^|\s|-)\d{1,3}(?:\s\d{3})+(?=[.,]\d)/g, (n) => n.replace(/\s/g, ''));
    return joined.split(decimal ? /\s+/ : /[,\s]+/).filter(Boolean);
  };
  // a point number before such a number would be taken as its thousands: it is set apart first
  const leading = lines.map((l) => /^(\d+)\s+(?=\S+\s+\S)/.exec(l));
  const numbered = leading.filter(Boolean);
  const apart = counts(numbered.map((m) => Number(m![1])));
  return lines.map((l, i) => {
    if (/[;\t]/.test(l)) return l.split(/[;\t]/).map((c) => c.trim());
    if (!decimal && l.includes(',')) return l.split(',').map((c) => c.trim());
    const m = apart ? leading[i] : null;
    return m ? [m[1]!, ...spaced(l.slice(m[0].length))] : spaced(l);
  });
}

export function readCsvPoints(text: string): CsvPoints {
  const lines = text.replace(/^\uFEFF/, '').trim().split(/\r?\n/).map((l, i) => ({ l: l.trim(), n: i + 1 })).filter((r) => r.l && !r.l.startsWith('#'));
  const rows = split(lines.map((r) => r.l)).map((cells, i) => ({ cells, numbers: cells.map(numberOf), n: lines[i]!.n }));
  const isData = (r: (typeof rows)[number]) => r.numbers.filter(Number.isFinite).length >= 2;
  const first = rows.findIndex(isData);
  if (first < 0) return { points: [] };
  const data = rows.slice(first);
  const bad = (n: number) => new Error(`line ${n}: expected "x,y"`);
  for (const r of data) if (!isData(r)) throw bad(r.n);

  const column = (j: number) => data.map((r) => r.numbers[j] ?? NaN);
  const within = (j: number, [a, b]: number[]) => column(j).every((v) => v >= a! && v <= b!);
  const width = Math.max(...data.map((r) => r.cells.length));
  const numeric = [...Array(width).keys()].filter((j) => column(j).every(Number.isFinite));

  let found: { east: number; north: number; by: CsvRead['by'] } | undefined;
  for (const header of rows.slice(0, first).reverse()) {
    const names = header.cells.map(role), at = (k: string) => names.indexOf(k as 'n');
    const [east, north] = at('n') >= 0 && at('e') >= 0 ? [at('e'), at('n')] : at('x') >= 0 && at('y') >= 0 ? [at('x'), at('y')] : [-1, -1];
    if (east < 0) continue;
    // Swedish survey lists also call north x: numbers that can only be read the other way are believed
    found = within(east, NORTHING) && within(north, EASTING) ? { east: north, north: east, by: 'size' } : { east, north, by: 'header' };
    break;
  }
  if (!found) {
    const norths = numeric.filter((j) => within(j, NORTHING));
    let easts = numeric.filter((j) => within(j, EASTING));
    if (easts.length > 1) easts = easts.filter((j) => !counts(column(j)));    // long point numbers
    if (norths.length === 1 && easts.length === 1) found = { east: easts[0]!, north: norths[0]!, by: 'size' };
    else {
      const rest = numeric.length >= 3 && counts(column(numeric[0]!)) ? numeric.slice(1) : numeric;
      if (rest.length < 2) throw bad((data.find((r) => !Number.isFinite(r.numbers[0]!) || !Number.isFinite(r.numbers[1]!)) ?? data[0]!).n);
      found = { east: rest[0]!, north: rest[1]!, by: 'order' };
    }
  }
  const { east, north, by } = found;
  const points = data.map((r): P2 => {
    const p: P2 = [r.numbers[east] ?? NaN, r.numbers[north] ?? NaN];
    if (!p.every(Number.isFinite)) throw bad(r.n);
    return p;
  });
  return { points, read: { east: east + 1, north: north + 1, by } };
}

/** The same corners with east and north changed round. */
export const swapped = <T extends CsvPoints>(o: T): T => ({ ...o, points: o.points.map(([x, y]): P2 => [y, x]),
  ...(o.read ? { read: { ...o.read, east: o.read.north, north: o.read.east } } : {}) });
