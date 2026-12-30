// Adding or removing whole entries without reading the whole house file again (#657): the new lines are parsed on
// their own and put into the parsed file, and everything behind them moves along. Only four shapes of change:
//   - whole lines inserted into a block map or list, as entries of it
//   - one whole entry, on lines of its own, removed from a block map or list
//   - `, key: v` or `, v` added last in a `{...}` or `[...]`
//   - one entry removed from a `{...}` or `[...]` on one line that keeps others
// Each only where no comment, blank line, anchor or other thing the parser shares between neighbours is involved.
// Anything else answers false, and the caller parses the whole text, as it did before.
// test/document-entries.test.ts holds the result against a full parse.

import { isCollection, isMap, isScalar, isSeq, parseDocument, visit, type Document, type Node, type Pair } from 'yaml';

type Coll = Node & { items: any[]; flow?: boolean };
type Range = [number, number, number];

/** Characters that start something reaching beyond its own lines: anchors, aliases, tags, block scalars, and `\r`. */
const SHARED = /[&*!|>\r\t]/;
const lineStart = (text: string, pos: number) => (pos ? text.lastIndexOf('\n', pos - 1) + 1 : 0);
/** A line with something on it that is not a comment. */
const plain = (line: string) => !/^ *(#|$)/.test(line) && !/[\r\t]/.test(line);
const lineAt = (text: string, pos: number) => { const i = text.indexOf('\n', pos); return text.slice(pos, i < 0 ? text.length : i); };

/** Where entry `i` of a block collection starts (its key, or its `-`), or -1. */
function entryStart(text: string, c: Coll, i: number): number {
  const it = c.items[i];
  if (isMap(c)) return (it as Pair<any>).key?.range?.[0] ?? -1;
  let p = (it?.range?.[0] ?? 0) - 1;
  while (p >= 0 && (text[p] === ' ' || text[p] === '\n')) p--;
  return text[p] === '-' ? p : -1;
}
function entryEnd(c: Coll, i: number): number {
  const it = c.items[i];
  const n = isMap(c) ? ((it as Pair<any>).value ?? (it as Pair<any>).key) : it;
  return n?.range?.[2] ?? -1;
}
const children = (c: Node): Node[] => (isMap(c) ? c.items.flatMap((p: any) => [p.key, p.value]) : (c as Coll).items).filter(Boolean);
/** Whether entry `i` ends in nothing (`key:` or `-` alone): where the parser puts that end depends on what follows. */
function endsEmpty(c: Coll, i: number): boolean {
  let n: any = c.items[i];
  if (isMap(c)) n = n.value ?? n.key;
  while (isCollection(n) && (n as Coll).items.length) {
    const x: any = (n as Coll).items.at(-1);
    n = isMap(n) ? (x.value ?? x.key) : x;
  }
  return !n?.range || n.range[0] === n.range[1];
}

/** The collections from the top down to the innermost one `is` accepts around position `at`, or null. A block
 *  collection starts after its line's indentation, so `at` may be `indent` characters before it. */
function chainTo(node: unknown, at: number, indent: number, is: (c: Coll) => boolean): Coll[] | null {
  if (!isCollection(node)) return null;
  const c = node as Coll, r = c.range as Range | undefined;
  if (!r || at > r[2] || at < r[0] - indent) return null;
  for (const child of children(c)) {
    const found = chainTo(child, at, indent, is);
    if (found) return [c, ...found];
  }
  return is(c) ? [c] : null;
}

/** Every node from `at` on moves by `by`; the collections around the change (`around`) only end later. */
function shift(node: unknown, at: number, by: number, around: Set<unknown>, skip: Set<unknown>): void {
  if (!node || skip.has(node)) return;
  const n = node as Node, r = n.range as Range | undefined;
  if (r) {
    if (around.has(n)) n.range = [r[0], r[1] >= at ? r[1] + by : r[1], r[2] >= at ? r[2] + by : r[2]];
    else if (r[0] >= at) n.range = [r[0] + by, r[1] + by, r[2] + by];
    else return;                                             // it ends before the change, and so does all in it
  }
  if (isMap(n)) for (const p of n.items as Pair<any>[]) { shift(p.key, at, by, around, skip); shift(p.value, at, by, around, skip); }
  else if (isSeq(n)) for (const x of n.items) shift(x, at, by, around, skip);
}

function move(doc: Document.Parsed, at: number, by: number, chain: Coll[], added: unknown[]): void {
  shift(doc.contents, at, by, new Set(chain), new Set(added));
  const r = doc.range;
  doc.range = [r[0], r[1] >= at ? r[1] + by : r[1], r[2] >= at ? r[2] + by : r[2]];
}

/** `source` parsed on its own as a collection of the same kind as `c`, its nodes moved to `offset`; null when it is
 *  anything else, or gives a key `c` has already. */
function parseEntries(doc: Document.Parsed, c: Coll, source: string, offset: number): any[] | null {
  const part = parseDocument(source, { uniqueKeys: true, prettyErrors: false });
  const top = part.contents as Coll | null;
  if (part.errors.length || part.warnings.length || !top || part.comment || part.commentBefore) return null;
  if (isMap(c) ? !isMap(top) : !isSeq(top)) return null;
  if (!!top.flow !== !!c.flow || top.comment || top.commentBefore || !top.items.length) return null;
  if (isMap(c)) {
    const keys = new Set<unknown>();
    for (const p of c.items as Pair<any>[]) { if (!isScalar(p.key)) return null; keys.add(p.key.value); }
    for (const p of top.items as Pair<any>[]) if (!isScalar(p.key) || keys.has(p.key.value)) return null;
  }
  let empty = false;                                         // `key:` alone: where it ends depends on what follows
  visit(part, {
    Node: (_, n: any) => {
      if (n.range && n.range[0] === n.range[1]) empty = true;
      if (n.range) n.range = [n.range[0] + offset, n.range[1] + offset, n.range[2] + offset];
      if (isCollection(n)) (n as any).schema = doc.schema;
    },
  });
  return empty ? null : top.items;
}

/** Whole lines inserted at `at`, the start of a line, as entries of a block map or list. */
function insertLines(doc: Document.Parsed, text: string, at: number, insert: string): boolean {
  if (!at || text[at - 1] !== '\n' || !insert.endsWith('\n') || SHARED.test(insert)) return false;
  const lines = insert.slice(0, -1).split('\n'), d = lines[0]!.length - lines[0]!.trimStart().length;
  const indent = ' '.repeat(d);
  if (!lines.every((l, i) => plain(l) && !/^ *(---|\.\.\.|#)|(^| )#/.test(l) && l.startsWith(i ? indent + ' ' : indent) && (i || l[d] !== ' '))) return false;
  if (!plain(lineAt(text, lineStart(text, at - 1)))) return false;
  const next = at < text.length ? lineAt(text, at) : null;
  if (next !== null && !plain(next)) return false;
  const nextIndent = next === null ? -1 : next.length - next.trimStart().length;
  let i = -1;
  const chain = chainTo(doc.contents, at, d, (c) => {
    if (c.flow || !c.items.length || c.anchor || (c as any).tag) return false;
    const first = entryStart(text, c, 0);
    if (first < 0 || first - lineStart(text, first) !== d) return false;
    for (let k = 0; k < c.items.length; k++) {
      if (entryStart(text, c, k) !== at + d || !text.startsWith(indent, at)) continue;   // before entry k, on its own line
      if (k ? entryEnd(c, k - 1) !== at || endsEmpty(c, k - 1) : /#/.test(lineAt(text, lineStart(text, at - 1)))) return false;
      i = k;
      return true;
    }
    // last: the collection ends here, and what comes next is outside it
    const n = c.items.length;
    if (c.range![2] !== at || entryEnd(c, n - 1) !== at || endsEmpty(c, n - 1)) return false;
    if (nextIndent > d || (nextIndent === d && !(isSeq(c) && next![d] !== '-'))) return false;
    i = n;
    return true;
  });
  if (!chain) return false;
  const c = chain[chain.length - 1]!;
  const added = parseEntries(doc, c, insert, at);
  if (!added) return false;
  move(doc, at, insert.length, chain, []);
  c.items.splice(i, 0, ...added);
  return true;
}

/** One whole entry removed with its lines, from a block map or list that keeps others. */
function removeLines(doc: Document.Parsed, text: string, start: number, end: number): boolean {
  if (!start || text[start - 1] !== '\n' || text[end - 1] !== '\n') return false;
  const gone = text.slice(start, end);
  if (SHARED.test(gone) || !gone.slice(0, -1).split('\n').every((l) => plain(l) && !/(^| )#/.test(l))) return false;
  if (!plain(lineAt(text, lineStart(text, start - 1)))) return false;
  if (end < text.length && !plain(lineAt(text, end))) return false;
  let i = -1;
  const indent = gone.length - gone.replace(/^ +/, '').length;
  const chain = chainTo(doc.contents, start, indent, (c) => {
    if (c.flow || c.items.length < 2 || c.anchor || (c as any).tag) return false;
    for (let k = 0; k < c.items.length; k++) {
      const at = entryStart(text, c, k);
      if (at < 0 || lineStart(text, at) !== start || !/^ *$/.test(text.slice(start, at)) || entryEnd(c, k) !== end) continue;
      if (k ? entryEnd(c, k - 1) !== start || endsEmpty(c, k - 1) : /#/.test(lineAt(text, lineStart(text, start - 1)))) return false;
      if (endsEmpty(c, k)) return false;
      // the next entry, or what follows the collection, must start a line of its own at the right depth
      if (k + 1 < c.items.length ? entryStart(text, c, k + 1) !== end + (at - start) : c.range![2] !== end) return false;
      i = k;
      return true;
    }
    return false;
  });
  if (!chain) return false;
  const c = chain[chain.length - 1]!;
  c.items.splice(i, 1);
  move(doc, end, start - end, chain, []);
  return true;
}

/** `, key: v` (or `, v`) written just before the `}` (or `]`) of a flow map or list. */
function appendFlow(doc: Document.Parsed, text: string, at: number, insert: string): boolean {
  const close = text[at];
  if ((close !== '}' && close !== ']') || !insert.startsWith(', ') || /[\n#]/.test(insert) || SHARED.test(insert)) return false;
  const chain = chainTo(doc.contents, at, 0, (c) => {
    const n = c.items.length;
    if (!c.flow || !n || c.anchor || (c as any).tag || c.range![1] !== at + 1 || isMap(c) !== (close === '}')) return false;
    return entryEnd(c, n - 1) === at;
  });
  if (!chain) return false;
  const c = chain[chain.length - 1]!;
  const source = (close === '}' ? '{' : '[') + insert.slice(2) + close;
  const added = parseEntries(doc, c, source, at + 1);
  if (!added) return false;
  // the last new value ends at the bracket, as the old last one did
  move(doc, at, insert.length, chain, []);
  c.items.push(...added);
  return true;
}

/** One entry removed from a `{...}` or `[...]` on one line that keeps others: `key: v, ` up to the next entry, or
 *  `, key: v` when it is the last. A room that follows a moved wall loses its `rects` this way on every step of the drag. */
function removeFlow(doc: Document.Parsed, text: string, start: number, end: number): boolean {
  const gone = text.slice(start, end);
  if (/[\n#]/.test(gone) || SHARED.test(gone)) return false;
  const first = (c: Coll, k: number): number => (isMap(c) ? (c.items[k] as Pair<any>).key?.range?.[0] : c.items[k]?.range?.[0]) ?? -1;
  const last = (c: Coll, k: number): Range | undefined => (isMap(c) ? ((c.items[k] as Pair<any>).value ?? (c.items[k] as Pair<any>).key) : c.items[k])?.range;
  let i = -1;
  const chain = chainTo(doc.contents, start, 0, (c) => {
    const n = c.items.length, r = c.range as Range;
    if (!c.flow || n < 2 || c.anchor || (c as any).tag || /[\n#]/.test(text.slice(r[0], r[1]))) return false;
    if (isMap(c) && !(c.items as Pair<any>[]).every((p) => isScalar(p.key) && p.value)) return false;
    for (let k = 0; k < n; k++) {
      const e = last(c, k);
      if (!e || e[0] === e[1] || e[1] !== e[2]) continue;                     // an empty value, or space the parser gave it
      // not the last: from its start to the next one's; the last: from the end of the one before to its own end, at the bracket
      if (k < n - 1 ? first(c, k) === start && first(c, k + 1) === end && text.slice(e[1], end) === ', '
        : last(c, k - 1)?.[1] === start && e[1] === end && r[1] === end + 1 && gone.startsWith(', ') && first(c, k) === start + 2) { i = k; return true; }
    }
    return false;
  });
  if (!chain) return false;
  chain[chain.length - 1]!.items.splice(i, 1);
  move(doc, end, start - end, chain, []);
  return true;
}

/** Makes `doc`, parsed from `text`, what parsing the text with [start, end) replaced by `insert` would give, when
 *  that change is one of the four above. False: `doc` is untouched and the new text has to be parsed. */
export function patchEntries(doc: Document.Parsed, text: string, start: number, end: number, insert: string): boolean {
  // a `%YAML 1.1` head would read the new lines on their own otherwise than with the file
  if (!isMap(doc.contents) || text.charCodeAt(0) === 0xfeff || text.startsWith('%') || text.includes('\n%')) return false;
  if (start === end) return insert.startsWith(',') ? appendFlow(doc, text, start, insert) : insertLines(doc, text, start, insert);
  return !insert && (removeLines(doc, text, start, end) || removeFlow(doc, text, start, end));
}
