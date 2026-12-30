// Entries added or removed are patched into the parsed house file (#657, src/core/document-entries.ts) instead of
// the whole text being read again. Everything that reading it again would give must be there: every node with its
// place, comments and blank lines, on every kind of file, and a change the patch cannot do exactly must be left to
// the full parse. Fixed seed; DOCUMENT_FUZZ=20 runs twenty times as many cases (and SEED=n others).
import { expect, test } from 'bun:test';
import { Glob } from 'bun';
import { parseDocument } from 'yaml';
import { HouseDocument, type Path } from '../src/core/document.ts';
import { YAML_CHECKED } from '../src/core/document-check.ts';

const TIMES = Number(process.env.DOCUMENT_FUZZ ?? 1), SEED = Number(process.env.SEED ?? 657);
let seed = SEED;
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (n: number) => Math.floor(rnd() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;
const chance = (p: number) => rnd() < p;

/** All of a node but the schema: what any later edit or read can see. */
function dump(n: any): any {
  if (!n || typeof n !== 'object') return n;
  if ('key' in n && 'value' in n && !('range' in n)) return ['pair', dump(n.key), dump(n.value)];
  const out: any = { kind: n.constructor.name };
  for (const k of Object.keys(n)) if (k !== 'items' && k !== 'schema' && n[k] !== undefined) out[k] = n[k];
  if (n.items) out.items = n.items.map(dump);
  return out;
}
const whole = (doc: any) => ({ range: doc.range, comment: doc.comment, commentBefore: doc.commentBefore, contents: dump(doc.contents) });

let patched = 0, parsed = 0;
/** Fails unless the parsed file held is exactly what its text parses to. */
function same(d: HouseDocument, what: () => string): void {
  const fresh = parseDocument(d.seedText(), { uniqueKeys: true, prettyErrors: false });
  const held = (d as any).doc;
  if (fresh.errors.length || !Bun.deepEquals(whole(held), whole(fresh), true) || !Bun.deepEquals(d.raw(), fresh.toJS({ maxAliasCount: -1 }) ?? {}, true)) {
    console.log(what(), JSON.stringify(d.seedText()));
    expect(fresh.errors).toEqual([]);
    expect(whole(held)).toStrictEqual(whole(fresh));
    expect(d.raw()).toStrictEqual(fresh.toJS({ maxAliasCount: -1 }) ?? {});
  }
  d.check();                                                  // and the safety net raises no false alarm
}
/** Counts how a change was done, to see the test does reach the patch. */
function count(d: HouseDocument): HouseDocument {
  const proto = HouseDocument.prototype as any;
  (d as any).splice = function (this: any, s: number, e: number, i: string) {
    const before = this.doc;
    proto.splice.call(this, s, e, i);
    if (this.doc === before) patched++; else parsed++;
  };
  return d;
}
/** The same house edited the way it was before: every splice reads the whole text. */
function plainTwin(text: string): HouseDocument {
  const d = HouseDocument.parse(text);
  (d as any).splice = function (this: any, s: number, e: number, i: string) { this.reparse(this.text.slice(0, s) + i + this.text.slice(e)); };
  return d;
}

// ---- files

const WORDS = ['a', 'kök', 'Sängkammare', 'på övervåningen', '🛋️ soffa', 'yes', 'null', '007', 'a: b', 'x #y', '- n', 'two\nlines', '{', '*s', '&t', 'a|b', 'a > b', '!', '', ' pad '];
const KEYS = ['id', 'name', 'at', 'to', 'w', 'rum', 'mått', 'z', 'kind', 'n', 'm', 'o'];

function scalar(flow: boolean): string {
  return pick(['1', '2.5', '-0', '0x1f', 'true', '~', 'abc', 'kök', '"q # r"', "'s'", '"🛋️"', flow ? '3' : 'two words', flow ? 'x' : 'a, b', 'ö']);
}
const flowNode = (depth: number): string =>
  depth > 1 || chance(0.6) ? scalar(true)
    : chance(0.5) ? `[${Array.from({ length: int(3) }, () => flowNode(depth + 1)).join(', ')}]`
      : `{${KEYS.slice(0, int(3)).map((k) => `${k}: ${flowNode(depth + 1)}`).join(', ')}}`;

/** A random block collection as lines at column `col`, with comments, blank lines, anchors and odd spacing. */
function block(col: number, depth: number, seq: boolean, noise: number): string[] {
  const pad = ' '.repeat(col), out: string[] = [];
  const keys = [...KEYS].sort(() => rnd() - 0.5);
  const n = 1 + int(4);
  for (let i = 0; i < n; i++) {
    if (chance(noise)) out.push(pick(['', `${pad}# c ${i}`, '# at the left', `${pad}    # deeper`]));
    const head = seq ? `${pad}-` : `${pad}${keys[i]}:`;
    const tail = chance(noise) ? pick(['  # t', ' # ö']) : '';
    const what = depth > 2 ? 0 : int(10);
    if (what === 6 || what === 7) {
      const inner = what === 6, at = inner ? col + 2 : !seq && chance(0.4) ? col : col + 2;
      const lines = block(at, depth + 1, inner ? false : true, noise);
      if (seq && inner && chance(0.6)) out.push(`${head} ${lines[0]!.trimStart()}`, ...lines.slice(1));
      else out.push(head + tail, ...lines);
    } else if (what === 8) out.push(`${head} {${KEYS.slice(0, int(3)).map((k) => `${k}: ${flowNode(1)}`).join(', ')}}${tail}`);
    else if (what === 9) out.push(`${head} [${Array.from({ length: int(3) }, () => flowNode(1)).join(', ')}]${tail}`);
    else if (chance(noise / 3)) out.push(pick([`${head} &s${i} 4`, `${head} |\n${pad}    text\n${pad}    more`, `${head}${tail}`, `${head} first\n${pad}    and on`, `${head} !!str 5`,
      `${head} "two\n${pad}   - lines: here"`, `${head} 'a\n\n${pad}  b'`, `${head} [1,\n${pad}   2]`, `${head} {a: 1,\n${pad}   b: 2}${tail}`, `${head} [1, 2\n${pad}  ]`]));
    else out.push(`${head} ${scalar(false)}${tail}`);
  }
  return out;
}
function file(noise: number): string {
  let t = block(0, 0, false, noise).join('\n') + '\n';
  if (chance(noise / 2)) t = '# top\n\n' + t;
  if (chance(0.1)) t = t.replace(/\n+$/, '');
  if (chance(noise / 6)) t = t.replace(/\n/g, '\r\n');
  return t;
}
function parsable(noise: number): [string, HouseDocument] {
  for (;;) {
    const text = file(noise);
    try { const d = HouseDocument.parse(text); d.raw(); return [text, d]; } catch { /* a combination YAML does not take */ }
  }
}

// ---- edits

function places(v: any, path: Path = [], out: { path: Path; v: any }[] = []) {
  out.push({ path, v });
  if (Array.isArray(v)) v.forEach((x, i) => places(x, [...path, i], out));
  else if (v && typeof v === 'object') for (const k of Object.keys(v)) places(v[k], [...path, k], out);
  return out;
}
function value(depth = 0): any {
  const r = depth > 2 ? 0 : int(9);
  if (r === 5) return Array.from({ length: int(3) }, () => value(depth + 1));
  if (r === 6 || r === 7) return Object.fromEntries(Array.from({ length: int(4) }, () => [pick(KEYS), value(depth + 1)]));
  if (r === 8) return pick([null, true, [1, 2], [[0, 0], [1.5, 0]]]);
  return chance(0.5) ? pick(WORDS) : Math.round(rnd() * 1e5) / 1000 - 50;
}
function edit(d: HouseDocument): (x: HouseDocument) => void {
  const all = places(d.raw());
  const lists = all.filter((p) => Array.isArray(p.v)), maps = all.filter((p) => p.v && typeof p.v === 'object' && !Array.isArray(p.v));
  const any = () => pick(all.length > 1 ? all.slice(1) : all).path;
  const r = int(10);
  if (r < 3 && lists.length) { const l = pick(lists), i = int(l.v.length + 1), v = l.v.length && chance(0.5) ? structuredClone(pick<any>(l.v)) : value(); return (x) => x.insert(l.path, i, v); }
  if (r < 5) { const m = pick(maps), k = pick([...KEYS, 'ny nyckel', 'nb']) + (chance(0.5) ? int(9) : ''), v = value(); return (x) => x.set([...m.path, k], v); }
  if (r < 7) { const p = any(); return (x) => x.remove(p); }
  if (r < 8 && lists.length) { const l = pick(lists), a = int(l.v.length), b = int(l.v.length); return (x) => x.move(l.path, a, b); }
  if (r < 9) { const p = any(), v = value(); return (x) => x.set(p, v); }
  return chance(0.3) ? (x) => x.set(['no', 0, 'such'], 1) : (x) => x.set([...any(), pick(KEYS)], value());   // often refused
}
const attempt = (f: () => void): string => { try { f(); return 'ok'; } catch (e) { return (e as Error).message; } };

/** Edits `text` through HouseDocument, alongside one that always parses the whole file. */
function run(text: string, edits: number, label: string): void {
  const d = count(HouseDocument.parse(text)), twin = plainTwin(text);
  const log: string[] = [];
  for (let k = 0; k < edits; k++) {
    let e: (x: HouseDocument) => void;
    try { e = edit(d); } catch { return; }              // an alias left without its anchor: raw() says so, both ways
    const s = seed, before = d.toString();
    const a = attempt(() => e(d));
    const after = seed; seed = s;
    const b = attempt(() => e(twin));
    seed = after;
    log.push(e.toString());
    const what = () => `${label} edit ${k} ${log.at(-1)} seed ${SEED}\nfrom ${JSON.stringify(before)}\n`;
    if (a !== b || d.toString() !== twin.toString()) { console.log(what()); expect([a, d.toString()]).toEqual([b, twin.toString()]); }
    if (a !== 'ok') expect(d.toString()).toBe(before);
    try { d.raw(); } catch { return; }
    same(d, what);
  }
}

test('random edits to random files with comments, anchors, blocks, flow and odd endings', () => {
  for (let i = 0; i < 260 * TIMES; i++) run(parsable(pick([0, 0, 0.15, 0.5]))[0], 8, `file ${i}`);
  expect(patched).toBeGreaterThan(150 * TIMES);
  expect(parsed).toBeGreaterThan(150 * TIMES);
}, 600_000);

test('random lines in and out at any place of random files: what is patched is what parsing gives', () => {
  let done = 0, tried = 0;
  for (let i = 0; i < 700 * TIMES; i++) {
    const [text, first] = parsable(pick([0, 0, 0.1, 0.4]));
    let d = count(first);
    for (let k = 0; k < 8; k++) {
      const t = d.toString(), starts = [0, ...[...t.matchAll(/\n/g)].map((m) => m.index + 1)];
      const closers = [...t.matchAll(/[\]}]/g)].map((m) => m.index);
      let s = 0, e = 0, ins = '';
      const r = int(10);
      if (r < 5) {
        s = e = pick(starts);
        // indented like a line near by, mostly
        const near = t.slice(pick(starts.filter((x) => Math.abs(x - s) < 60))).split('\n')[0]!;
        const col = Math.max(0, near.length - near.trimStart().length + pick([0, 0, 0, 0, -2, 2]));
        ins = block(col, pick([1, 3]), chance(0.5), pick([0, 0, 0, 0.3])).join('\n') + '\n';
        if (chance(0.3)) ins = ins.split('\n')[0] + '\n';
      } else if (r < 8) {
        const from = int(starts.length);
        s = starts[from]!; e = starts[from + 1 + int(chance(0.7) ? 1 : 5)] ?? t.length;
      } else if (closers.length) {
        s = e = pick(closers);
        ins = t[s] === '}' ? `, ny${int(99)}: ${flowNode(0)}` : `, ${flowNode(0)}`;
        if (chance(0.1)) ins = `, ${pick(KEYS)}: 1`;
      }
      if (s === e && !ins) continue;
      const next = t.slice(0, s) + ins + t.slice(e);
      tried++;
      const was = d.clone();
      const out = attempt(() => (d as any).splice(s, e, ins));
      const full = attempt(() => HouseDocument.parse(next));
      expect(out).toBe(full);
      if (out !== 'ok') { expect(d.toString()).toBe(t); d = count(was); continue; }
      try { d.raw(); } catch { d = count(was); continue; }
      done++;
      same(d, () => `lines ${i}.${k} [${s}, ${e}) ${JSON.stringify(ins)} seed ${SEED}\nfrom ${JSON.stringify(t)}\nto`);
    }
  }
  expect(done).toBeGreaterThan(1000 * TIMES);
  if (process.env.DOCUMENT_FUZZ) console.log({ tried, done, patched, parsed });
}, 600_000);

test('random edits to the example houses', async () => {
  const files = [...new Glob('examples/*/house.yaml').scanSync('.'), 'test/fixtures/editor/house.yaml', 'test/fixtures/floor-features.yaml'].sort();
  for (const f of files) {
    const text = await Bun.file(f).text(), small = text.length < 8000;
    for (let i = 0; i < (small ? 4 : 1) * TIMES; i++) run(text, small ? 12 : 6, f);
    run(text.replace(/\n+$/, ''), 3, `${f} without its last newline`);
    run(text.replace(/\n/g, '\r\n'), 3, `${f} with CRLF`);
  }
}, 600_000);

/** Changes in a real file's own lines: an entry copied from it written somewhere else, lines taken out, `{}` added to. */
function splices(text: string, times: number, label: string): void {
  let d = count(HouseDocument.parse(text)), done = 0;
  for (let k = 0; done < times && k < times * 20; k++) {
    const t = d.seedText(), lines = t.split(/(?<=\n)/), starts = lines.reduce<number[]>((a, l) => [...a, a.at(-1)! + l.length], [0]);
    const indent = (l: string) => l.length - l.trimStart().length;
    /** Line `i` and those under it. */
    const entry = (i: number) => { let j = i + 1; while (j < lines.length && lines[j]!.trim() && indent(lines[j]!) > indent(lines[i]!)) j++; return [i, j] as const; };
    let s = 0, e = 0, ins = '';
    const r = int(10);
    if (r < 5) {
      const [a, b] = entry(int(lines.length)), at = int(lines.length + 1), near = lines[Math.min(lines.length - 1, Math.max(0, at - int(2)))]!;
      const by = indent(near) + pick([0, 0, 0, 0, -2, 2]) - indent(lines[a]!);
      s = e = starts[at] ?? t.length;
      ins = lines.slice(a, b).map((l) => (by < 0 ? l.slice(Math.min(-by, indent(l))) : ' '.repeat(by) + l)).join('');
      if (!ins.endsWith('\n')) ins += '\n';
    } else if (r < 8) {
      const [a, b] = entry(int(lines.length));
      s = starts[a]!; e = starts[chance(0.8) ? b : Math.min(lines.length, a + 1 + int(3))]!;
    } else {
      const closers = [...t.matchAll(/[\]}]/g)].map((m) => m.index);
      if (!closers.length) continue;
      s = e = pick(closers);
      ins = t[s] === '}' ? `, ny${int(999)}: ${flowNode(0)}` : `, ${flowNode(0)}`;
    }
    if (s === e && !ins) continue;
    const next = t.slice(0, s) + ins + t.slice(e), was = d.clone();
    const out = attempt(() => (d as any).splice(s, e, ins)), full = attempt(() => HouseDocument.parse(next));
    expect(out).toBe(full);
    if (out !== 'ok') { expect(d.seedText()).toBe(t); d = count(was); continue; }
    try { d.raw(); } catch { d = count(was); continue; }
    done++;
    same(d, () => `${label} ${k} [${s}, ${e}) ${JSON.stringify(ins)} seed ${SEED}\n`);
    if (d.seedText().length > text.length * 1.3) d = count(HouseDocument.parse(text));
  }
  expect(done).toBeGreaterThanOrEqual(times);
}

test('lines in and out of the example houses, among their own comments', async () => {
  const files = [...new Glob('examples/*/house.yaml').scanSync('.')].sort();
  expect(files.length).toBeGreaterThan(2);
  patched = parsed = 0;
  for (const f of files) splices(await Bun.file(f).text(), 12 * TIMES, f);
  expect(patched).toBeGreaterThan(5 * TIMES);
  if (process.env.DOCUMENT_FUZZ) console.log({ examples: { patched, parsed } });
}, 600_000);

// The patcher relies on where this parser puts ranges and comments.
test('the installed yaml is the one the patcher was checked with', async () => {
  const { version } = await Bun.file('node_modules/yaml/package.json').json();
  if (version !== YAML_CHECKED) throw new Error(`yaml ${version} is installed, but entries are patched (src/core/document-entries.ts) as checked with ${YAML_CHECKED}. Run the long fuzz with several seeds, SEED=1 DOCUMENT_FUZZ=20 bun test test/document-entries.test.ts, and only when all pass set YAML_CHECKED in src/core/document-check.ts to ${version}.`);
});

test('the everyday additions and removals are patched, not parsed', async () => {
  const d = count(HouseDocument.parse(await Bun.file('examples/small-villa/house.yaml').text()));
  patched = parsed = 0;
  d.insert(['floors', 0, 'walls'], 99, { from: [20, 0], to: [24, 0] });
  const last = d.get(['floors', 0, 'walls']) as unknown[];
  d.set(['floors', 0, 'walls', last.length - 1, 'id'], 'w-test');
  d.set(['floors', 0, 'walls', last.length - 1, 'thickness'], 0.2);
  d.remove(['floors', 0, 'walls', last.length - 1]);
  d.insert(['floors', 0, 'furniture'], 99, { type: 'chair', id: 'stol-ö', at: [1, 2] });
  d.set(['floors', 0, 'rooms', 0, 'id'], 'r-test');
  expect([patched, parsed]).toEqual([6, 0]);
  same(d, () => 'everyday');
  // a room that follows a moved wall and is no rectangle any more: points in, rects out, on every step of the drag (#943)
  const room = d.get(['floors', 0, 'rooms', 0]) as any;
  expect(room.rects).toBeDefined();
  d.set(['floors', 0, 'rooms', 0, 'points'], [[0, 0], [6, 0], [6, 4.6], [3, 4.6], [3, 4], [0, 4]]);
  d.remove(['floors', 0, 'rooms', 0, 'rects']);          // in the middle of the entry
  d.remove(['floors', 0, 'rooms', 0, 'points']);         // the last of it
  d.remove(['floors', 0, 'rooms', 0, 'key']);            // the first
  expect([patched, parsed]).toEqual([10, 0]);
  expect(Object.keys(d.get(['floors', 0, 'rooms', 0]) as object)).toEqual(Object.keys(room).filter((k) => k !== 'rects' && k !== 'key'));
  same(d, () => 'a room entry');
});
