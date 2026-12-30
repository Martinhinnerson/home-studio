// The editable house file. Edits change the YAML text only where they must: everything else (comments,
// key order, blank lines, how lists and maps are written) stays as it was, byte for byte. The `yaml`
// package's Document API finds where each node is in the text; an edit splices new text in there and
// the file is parsed again (a number for a number, and most entries added or removed: the parsed file is patched). Numbers an edit writes are rounded to millimetres; a flow-style list or map
// (`[1, 2]`, `{type: sofa, at: [1, 2]}`) stays flow style, a block one block style.

import {
  Document, isCollection, isAlias, isMap, isNode, isScalar, isSeq, parseDocument, Scalar, visit,
  type Node, type Pair, type YAMLMap, type YAMLSeq,
} from 'yaml';
import type { House } from './spec.ts';
import { HouseError, normalize, uids, uidKey, type NormalizeOptions } from './normalize.ts';
import { patchEntries } from './document-entries.ts';
import { heldDiffers, HouseStateError, testHooks, YAML_CHECKED } from './document-check.ts';

export type Path = (string | number)[];

const NUMBERS = /^[-+0-9.,[\] ]+$/;
/** A plain number, or a flow list of nothing else, with no anchor, tag or comment. */
function numeric(n: unknown): boolean {
  if (!isNode(n) || (n as any).anchor || (n as any).tag || n.comment || n.commentBefore) return false;
  if (isScalar(n)) return typeof n.value === 'number' && (!n.type || n.type === 'PLAIN');
  return isSeq(n) && !!n.flow && n.items.length > 0 && n.items.every(numeric);
}

const isObj = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Numbers rounded to millimetres, all the way down. */
export function roundMm(v: unknown): any {
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return v;
    const r = Math.round(v * 1000) / 1000;
    return Object.is(r, -0) ? 0 : r;
  }
  if (Array.isArray(v)) return v.map(roundMm);
  // a scale from millimetres or centimetres to metres (a robot's map, #957) is no length: 0.00102 is not 0.001
  if (isObj(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, DEGREES.has(k) ? x : k === 'scale' && typeof x === 'number' && Math.abs(x) < 0.1 ? Number(x.toPrecision(6)) : roundMm(x)]));
  return v;
}
/** Keys whose numbers are degrees on the earth, not metres: millimetre rounding would move them by 100 m (#406). */
const DEGREES = new Set(['lat', 'lon', 'latitude', 'longitude']);

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => deepEqual((a as any)[k], (b as any)[k]));
}

/** A collection small enough to be written on one line: only scalars, or lists of scalars, inside. */
function leafy(v: unknown): boolean {
  const scalar = (x: unknown) => x === null || typeof x !== 'object';
  const flatList = (x: unknown) => Array.isArray(x) && x.every(scalar);
  if (Array.isArray(v)) return v.every((x) => scalar(x) || flatList(x));
  if (isObj(v)) return Object.values(v).every((x) => scalar(x) || flatList(x) || (Array.isArray(x) && x.every(flatList)));
  return true;
}

/** Strings PyYAML (YAML 1.1, which ha-home-studio reads the file with) would take for booleans or null get quotes. */
const YAML11_WORDS = /^(y|yes|n|no|on|off|true|false|null|~)$/i;

function quoteAmbiguous(doc: Document) {
  visit(doc, {
    Scalar(key, node) {
      if (key === 'key') return;
      if (typeof node.value === 'string' && YAML11_WORDS.test(node.value) && !/^[nyNY]$/.test(node.value)) node.type = Scalar.QUOTE_DOUBLE;
    },
  });
}

/** A bare number was rounded (or kept, for degrees) by whoever knew its key: rounding it again here would not. */
const rounded = (v: unknown): any => (typeof v === 'number' ? v : roundMm(v));

/** Line breaks, or a document's own marks: in quotes on one line, as a block of text breaks the entry it stands in. */
const MANY_LINES = /[\n\r]|^(---|\.\.\.)/;

/** One value as flow-style YAML on one line. */
export function flowString(value: unknown): string {
  // alone, a comma or a bracket needs no quotes; inside `{...}` it ends the value: written as a list's entry is
  if (typeof value === 'string' && (/[,[\]{}]/.test(value) || MANY_LINES.test(value))) return flowString([value]).slice(1, -1);
  const doc = new Document(rounded(value));
  visit(doc, {
    Collection(_, n) { n.flow = true; },
    Scalar(_, n) { if (typeof n.value === 'string' && MANY_LINES.test(n.value)) n.type = Scalar.QUOTE_DOUBLE; },
  });
  quoteAmbiguous(doc);
  return doc.toString({ lineWidth: 0, flowCollectionPadding: false, doubleQuotedAsJSON: true }).replace(/\n+$/, '');
}

function lineStart(text: string, pos: number): number {
  return text.lastIndexOf('\n', pos - 1) + 1;
}

function lineEndAfter(text: string, pos: number): number {   // just after the newline that ends pos's line
  const i = text.indexOf('\n', pos);
  return i < 0 ? text.length : i + 1;
}

const col = (text: string, pos: number) => pos - lineStart(text, pos);

interface Loc {
  node: Node | null;                  // null: the key is there with no value node
  parent: YAMLMap | YAMLSeq | null;
  pair?: Pair;
  index: number;                      // in parent.items
}

/** Text grew by `by` characters at `end`: move where the nodes from there on are said to be, except in `skip`. A drag
 *  does this for every number it writes, so it walks the nodes itself (yaml's visit() copies the path to each, #593) and
 *  leaves out whatever ends before the change. */
function shiftRanges(node: unknown, end: number, by: number, skip: Node): void {
  if (!isNode(node) || node === skip) return;
  const r = node.range;
  if (r) {
    if (r[2] < end) return;
    node.range = [r[0] >= end ? r[0] + by : r[0], r[1] >= end ? r[1] + by : r[1], r[2] + by];
  }
  if (isMap(node)) for (const p of node.items) { shiftRanges(p.key, end, by, skip); shiftRanges(p.value, end, by, skip); }
  else if (isSeq(node)) for (const n of node.items) shiftRanges(n, end, by, skip);
}

export class HouseDocument {
  private text: string;
  private doc!: Document.Parsed;
  private indentSeq = true;            // block lists indented under their key (`key:\n  - a`) or not (`key:\n- a`)
  private listeners = new Set<() => void>();
  private patched = 0;                 // changes patched into `doc` since it was last held against the text (#657)
  private lastPatch = '';
  private lost: HouseStateError | null = null;   // set once `doc` was found wrong: nothing leaves this object again
  // What findItem and pathOf look up, made once per state of the parsed file (#561). Only strings and numbers, never
  // parts of raw(). Whatever changes `doc` (reparse, patchNumbers: `id: 5` is a number too; splice) must call forget().
  private floorAt: Map<string, number> | null = null;   // floor id -> its index in `floors`
  private placeOf: Map<string, string> | null = null;   // uid -> its key in uids()
  private read: House | null = null;   // normalize(raw()) of this state (#642); never handed out, only copies of it
  /** Free editing (#914): an edit that breaks a design rule (a door or window pushed off its wall or into another, a
   *  wall moved past the end of a neighbour, a constraint that no longer holds) is made, and the house check names
   *  the break. False refuses such edits, as code that searches for a change that fits wants; the editor and `edit`
   *  make their documents free unless the owner asks for refusals. Locks, confirmed measurements and changes that
   *  would leave a house that cannot be read are refused either way. Copied by clone(). */
  free = false;

  private constructor(text: string) {
    this.text = text;
    this.reparse();
    this.indentSeq = this.detectIndentSeq();
  }

  /** Parses a house file. Throws HouseError (with the line) on bad YAML or a key given twice in one mapping. */
  static parse(text: string): HouseDocument {
    return new HouseDocument(text);
  }

  /** An independent copy in the same state, about four times faster than parsing the text again (#593): a drag tries
   *  its commands on one every frame. Edits to either leave the other alone; listeners stay with the original. */
  clone(): HouseDocument {
    const copy: HouseDocument = Object.create(HouseDocument.prototype);
    copy.text = this.text;
    copy.doc = this.doc.clone() as Document.Parsed;
    copy.indentSeq = this.indentSeq;
    copy.patched = this.patched;
    copy.lastPatch = this.lastPatch;
    copy.lost = this.lost;
    copy.free = this.free;
    copy.listeners = new Set();
    copy.forget();
    return copy;
  }

  private reparse(text = this.text) {
    this.check();                      // a full parse would replace a wrong `doc` and hide what was written from it
    const doc = parseDocument(text, { uniqueKeys: true, prettyErrors: false });
    if (doc.errors.length) {
      const e = doc.errors[0];
      const line = text.slice(0, e.pos[0]).split('\n').length;
      let msg = e.message.split('\n')[0].replace(/ at line \d+, column \d+:?$/, '');
      if (e.code === 'DUPLICATE_KEY') {
        const key = text.slice(e.pos[0]).split(/[:\n]/)[0].replace(/^[\s-]+/, '').trim();
        msg = `'${key}' appears twice here; the first one would be ignored`;
      }
      throw new HouseError(line ? `line ${line}: ${msg}` : msg);
    }
    if (doc.contents !== null && !isMap(doc.contents)) throw new HouseError('the house file must be a mapping');
    this.text = text;
    this.doc = doc;
    this.patched = 0;
    this.forget();
  }

  /** One entry of a list with a line of its own, as a small document (`x: [entry]`) that takes changes without the whole
   *  file being parsed for each (#1004); the lines it stands on go back in with rollback(). Null when it cannot stand
   *  alone: a list on one line, or a value shared with another place. */
  piece(path: Path): { doc: HouseDocument; start: number; end: number } | null {
    const loc = this.locate(path, true), seq = loc?.parent, dash = loc?.node && isSeq(seq) && !seq.flow ? this.dashPos(loc.node) : -1;
    if (dash < 0) return null;
    const next = (seq as YAMLSeq).items[loc!.index + 1] as Node | undefined, start = lineStart(this.text, dash);
    const end = next ? lineStart(this.text, this.dashPos(next)) : lineEndAfter(this.text, Math.max(loc!.node!.range![1] - 1, dash));
    const lines = this.text.slice(start, end);
    if (end <= start || this.text.slice(start, dash).trim() || /[\s,:[{-][*&][^\s,\]}]/.test(lines)) return null;
    try {
      const doc = HouseDocument.parse('x:\n' + lines);
      doc.indentSeq = this.indentSeq;
      return { doc, start, end };
    } catch { return null; }
  }

  /** Puts the file back as `text`, a state of this document that toString gave: a step taken back inside one edit. */
  rollback(text: string): void {
    const before = this.text;
    this.reparse(text);
    this.changed(before);
  }

  private forget() {
    this.floorAt = this.placeOf = this.read = null;
  }

  private floorIndex(raw?: any): Map<string, number> {
    if (this.floorAt) return this.floorAt;
    const at = new Map<string, number>(), floors = (raw ?? this.raw()).floors;
    if (Array.isArray(floors)) floors.forEach((f: any, i: number) => { if (isObj(f) && !at.has(String(f.id))) at.set(String(f.id), i); });
    return (this.floorAt = at);
  }

  /** Throws (and keeps nothing) when an id is given twice. */
  private idIndex(): Map<string, string> {
    if (this.placeOf) return this.placeOf;
    const raw = this.raw(), at = new Map<string, string>();
    for (const [key, uid] of uids(raw)) if (!at.has(uid)) at.set(uid, key);
    this.floorIndex(raw);
    return (this.placeOf = at);
  }

  private detectIndentSeq(): boolean {
    let found: boolean | null = null;
    visit(this.doc, {
      Pair: (_, pair) => {
        const v = pair.value as Node | null;
        if (found === null && isSeq(v) && !v.flow && v.items.length && isScalarNode(pair.key) && pair.key.range) {
          const dash = this.dashPos(v.items[0] as Node);
          if (dash >= 0) found = col(this.text, dash) > col(this.text, pair.key.range[0]);
        }
      },
    });
    return found ?? true;
  }

  /** The house file. Throws HouseStateError rather than give out text from a parsed file that is wrong. */
  toString(): string {
    this.check();
    return this.text;
  }

  /** The text as it is, unchecked: only to make an id from, never to keep, write or parse. */
  seedText(): string {
    return this.text;
  }

  /** Holds the parsed file against a full parse of the text, when changes were patched into it (#657). */
  check(): void {
    if (this.lost) throw this.lost;
    if (!this.patched) return;
    const bad = heldDiffers(this.doc, this.text);
    if (bad) throw (this.lost = new HouseStateError(`${bad}; ${this.patched} patched, last ${this.lastPatch}; ${this.text.length} characters; yaml ${YAML_CHECKED}`));
    this.patched = 0;
  }

  /** The house file as plain data. */
  raw(): any {
    return this.doc.toJS({ maxAliasCount: -1 }) ?? {};
  }

  /** normalize(raw()). Read once per state of the file (#642), so the checks of a batch's commands share it; the
   *  caller gets a copy of its own. A house that does not load is read again each time, as is one asked for its
   *  warnings. (opts.dir is not read by normalize.) */
  house(opts?: NormalizeOptions): House {
    if (opts?.warnings) return normalize(this.raw(), opts);
    return structuredClone(this.read ??= normalize(this.raw(), opts));
  }

  get(path: Path): unknown {
    const loc = this.locate(path, true);
    if (!loc) return undefined;
    if (!loc.node) return null;
    return (loc.node as any).toJS ? (loc.node as any).toJS(this.doc) : (loc.node as any).toJSON();
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed(before: string) {
    if (this.text !== before) for (const fn of [...this.listeners]) fn();
  }

  /** Sets the value at `path`, making the maps on the way when they are missing. A map or list that
   *  is there already is changed entry by entry, so the comments in it stay. */
  set(path: Path, value: unknown): void {
    const before = this.text;
    try {
      this.assign(path, DEGREES.has(String(path[path.length - 1])) ? value : roundMm(value));
    } catch (e) {
      this.reparse(before);
      throw e;
    }
    this.changed(before);
  }

  /** Inserts `value` into the list at `path` before `index` (index >= length: at the end). */
  insert(path: Path, index: number, value: unknown): void {
    const before = this.text;
    try {
      this.insertAt(path, index, roundMm(value));
    } catch (e) {
      this.reparse(before);
      throw e;
    }
    this.changed(before);
  }

  /** Makes the list of one-line entries at `path` hold `entries`, told apart and ordered by the number `key`, in
   *  one pass over the text (a sculpted terrain's rows, #246: a stroke changes many). An entry that is as it was
   *  keeps its text, and the comments round the others stay. A list written another way is set entry by entry. */
  syncEntries(path: Path, entries: Record<string, unknown>[], key: string): void {
    const seq = this.locate(path)?.node;
    const items = seq && isSeq(seq) && !seq.flow ? (seq.items as Node[]) : null;
    if (!items?.length || !entries.length || !items.every((n) => this.dashPos(n) >= 0 && n.range)) return this.set(path, entries);
    const before = this.text;
    const next = roundMm(entries) as Record<string, any>[];
    const cur = items.map((node) => ({ node, value: (node as any).toJS(this.doc) as Record<string, any> }));
    if (cur.some((c, k) => k && !(c.value?.[key] > cur[k - 1].value?.[key]))) return this.set(path, entries);   // not in order
    const col0 = col(this.text, this.dashPos(items[0]));
    const line = (v: unknown) => `${' '.repeat(col0)}- ${flowString(v)}\n`;
    const edits: [number, number, string][] = [];
    const after = (node: Node) => { let at = Math.max(node.range![1], node.range![2]); if (this.text[at - 1] !== '\n') at = lineEndAfter(this.text, at); return at; };
    let n = 0, i = 0;
    while (n < next.length || i < cur.length) {
      const a = cur[i], b = next[n];
      if (a && b && a.value[key] === b[key]) {
        if (!deepEqual(a.value, b)) edits.push([a.node.range![0], a.node.range![1], flowString(b) + (this.text[a.node.range![1] - 1] === '\n' ? '\n' : '')]);
        i++; n++;
      } else if (b && (!a || b[key] < a.value[key])) {
        const at = a ? lineStart(this.text, this.dashPos(a.node)) : after(cur[cur.length - 1].node);
        const last = edits[edits.length - 1];
        const lead = at && this.text[at - 1] !== '\n' ? '\n' : '';
        if (last && last[0] === at && last[1] === at) last[2] += line(b);
        else edits.push([at, at, lead + line(b)]);
        n++;
      } else {
        edits.push([lineStart(this.text, this.dashPos(a.node)), after(a.node), '']);
        i++;
      }
    }
    if (!edits.length) return;
    let text = this.text;
    for (const [start, end, s] of edits.sort((p, q) => q[0] - p[0] || q[1] - p[1])) text = text.slice(0, start) + s + text.slice(end);
    this.reparse(text);
    this.changed(before);
  }

  /** Moves the list entry at `from` to the end of the list at `to`, its text and the comments on and above it with
   *  it (a placed garden thing made a drawn area, #861). Returns its place there. A list left empty is removed. */
  transfer(from: Path, to: Path): number {
    const list = from.slice(0, -1);
    const before = this.text, was = this.get(to);
    const n = Array.isArray(was) ? was.length : 0;
    try {
      // a list that is not there, or written `[]`, is made with its entries on lines of their own
      if (n) this.insert(to, n, { moving: true });
      else { if (was !== undefined) this.remove(to); this.set(to, [{ moving: true }]); }
      const text = this.text.endsWith('\n') ? this.text : this.text + '\n';
      const span = (path: Path): { a: number; b: number; col: number } | null => {
        const seq = this.locate(path.slice(0, -1))?.node, item = seq && isSeq(seq) && !seq.flow ? (seq.items as Node[])[path[path.length - 1] as number] : null;
        const dash = item ? this.dashPos(item) : -1;
        if (!item || dash < 0) return null;
        let a = lineStart(text, dash), b = item.range![1];
        while (a > 0) { const above = lineStart(text, a - 1); if (!/^[ \t]*#/.test(text.slice(above, a))) break; a = above; }
        if (text[b - 1] !== '\n') b = lineEndAfter(text, b);
        return { a, b, col: col(text, dash) };
      };
      const src = span(from), dst = span([...to, n]);
      if (!src || !dst) {                                          // a list written on one line: entry by entry
        this.set([...to, n], this.get(from));
        this.remove(from);
      } else {
        const shift = dst.col - src.col;
        const block = text.slice(src.a, src.b).split('\n').map((l) => (!l ? l : shift >= 0 ? ' '.repeat(shift) + l : l.slice(Math.min(-shift, l.length - l.trimStart().length)))).join('\n');
        const cuts: [number, number, string][] = [[src.a, src.b, ''], [dst.a, dst.b, block]];
        let out = text;
        for (const [a, b, put] of cuts.sort((x, y) => y[0] - x[0])) out = out.slice(0, a) + put + out.slice(b);
        this.reparse(out);
        this.changed(before);
      }
      const left = this.get(list);
      if (left === null || (Array.isArray(left) && !left.length)) this.remove(list);
    } catch (e) {
      this.reparse(before);
      throw e;
    }
    return (this.get(to) as unknown[]).length - 1;
  }

  /** Makes the list entry at `path` a mapping of exactly `next`'s keys, changing only what differs. A comment that
   *  went with a removed key is kept on its own line above the entry. */
  rewriteEntry(path: Path, next: Record<string, unknown>): void {
    const comments = (): string[] => {
      const node = this.locate(path)?.node;
      if (!node?.range) return [];
      let b = node.range[1];
      if (this.text[b - 1] !== '\n') b = lineEndAfter(this.text, b);
      return this.text.slice(lineStart(this.text, node.range[0]), b).split('\n').flatMap((l) => /(^|\s)#.*$/.exec(l.replace(/"(\\.|[^"\\])*"|'[^']*'/g, '""'))?.[0].trim() ?? []);
    };
    const had = comments();
    for (const [k, v] of Object.entries(next)) if (JSON.stringify(v) !== JSON.stringify((this.get(path) as any)[k])) this.set([...path, k], v);
    for (const k of Object.keys(this.get(path) as object)) if (!(k in next)) this.remove([...path, k]);
    const now = comments(), lost = had.filter((c) => !now.includes(c));
    if (!lost.length) return;
    const node = this.locate(path)?.node, dash = node ? this.dashPos(node as Node) : -1;
    if (dash < 0) return;
    const at = lineStart(this.text, dash), before = this.text;
    this.reparse(this.text.slice(0, at) + lost.map((c) => `${' '.repeat(col(this.text, dash))}${c}\n`).join('') + this.text.slice(at));
    this.changed(before);
  }

  /** Removes the map key or list entry at `path` (with its comment on the same line). */
  remove(path: Path): void {
    const before = this.text;
    try {
      this.removeAt(path);
    } catch (e) {
      this.reparse(before);
      throw e;
    }
    this.changed(before);
  }

  /** Moves the entry at `from` of the list at `path` to `to`, with the comments on and above it. */
  move(path: Path, from: number, to: number): void {
    const seq = this.locate(path)?.node;
    if (!seq || !isSeq(seq)) throw new HouseError(isAlias(seq) ? sharedText(path, seq) : `${pathText(path)} is not a list`);
    const items = seq.items as Node[];
    if (!items[from] || !items[to]) throw new HouseError(`${pathText(path)}: there is no such entry`);
    if (from === to) return;
    const before = this.text;
    let text = this.text.endsWith('\n') ? this.text : this.text + '\n';
    const spans = items.map((item) => {
      if (seq.flow) return [item.range![0], item.range![1]];
      const dash = this.dashPos(item);
      if (dash < 0) throw new HouseError(`${pathText(path)}: cannot find where its entries start`);
      let start = lineStart(text, dash), end = item.range![1];
      while (start > 0) {                                  // the comment lines right above it
        const above = lineStart(text, start - 1);
        if (!/^[ \t]*#/.test(text.slice(above, start))) break;
        start = above;
      }
      if (text[end - 1] !== '\n') end = lineEndAfter(text, end);
      return [start, end];
    });
    const order = spans.map((_, i) => i);
    order.splice(to, 0, ...order.splice(from, 1));
    let out = text.slice(0, spans[0][0]);
    spans.forEach(([, end], i) => {
      const [a, b] = spans[order[i]];
      out += text.slice(a, b) + text.slice(end, spans[i + 1]?.[0] ?? text.length);
    });
    try { this.reparse(out); } catch (e) { this.reparse(before); throw e; }
    this.changed(before);
  }

  /** Where a normalized house's `src` is in the file: "ground.walls[3]" -> ["floors", 1, "walls", 3]. */
  pathOf(src: string): Path {
    const parts: Path = [];
    const re = /([^.[\]]+)|\[(\d+)\]/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) parts.push(m[2] !== undefined ? Number(m[2]) : m[1]);
    if (!parts.length) throw new HouseError(`'${src}' is not a place in the house file`);
    const head = String(parts[0]);
    if (head === 'site') return parts;
    const k = this.floorIndex().get(head);
    if (k === undefined) throw new HouseError(`'${src}': there is no floor '${head}'`);
    return ['floors', k, ...parts.slice(1)];
  }

  /** The furniture, device, lamp or garden entry with this uid. */
  findItem(uid: string): { path: Path; item: any } | null {
    const key = this.idIndex().get(uid);
    if (key === undefined) return null;
    const [sec, lst, i] = key.split('|');
    const path = this.pathOf(`${sec}.${lst}[${i}]`);
    return { path, item: this.get(path) };
  }

  /** Whether findItem would find it, without reading the entry. */
  hasItem(uid: string): boolean {
    return this.idIndex().has(uid);
  }

  /** Moves a thing to `at` (its centre; a `rect` is shifted so that its centre is there) and turns it to `rot`. */
  moveItem(uid: string, at: number[], rot?: number): void {
    const found = this.findItem(uid);
    if (!found) throw new HouseError(`there is no furniture, device, lamp or garden thing with the id '${uid}'`);
    const { path, item } = found;
    if (![2, 3].includes(at.length) || !at.every(Number.isFinite) || (rot !== undefined && !Number.isFinite(rot))) {
      throw new HouseError('expected finite coordinates and rotation');
    }
    if (!Array.isArray(item.at) && at.length !== 2) throw new HouseError('this placement only supports XY moves');
    const before = this.text;
    try {
      if (Array.isArray(item.rect) && !Array.isArray(item.at) && item.rect.length === 4 && item.rect.every(Number.isFinite)) {
        const [x0, y0, x1, y1] = item.rect.map(Number);
        const dx = at[0] - (x0 + x1) / 2;
        const dy = at[1] - (y0 + y1) / 2;
        this.assign([...path, 'rect'], roundMm([x0 + dx, y0 + dy, x1 + dx, y1 + dy]));
      } else if (Array.isArray(item.points) && !Array.isArray(item.at) && item.points.length) {
        if (rot !== undefined || !item.points.every((p: unknown) =>
          Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))) {
          throw new HouseError('point groups require valid XY points and translation only');
        }
        const n = item.points.length;
        const cx = item.points.reduce((s: number, p: number[]) => s + Number(p[0]), 0) / n;
        const cy = item.points.reduce((s: number, p: number[]) => s + Number(p[1]), 0) / n;
        // Replace individual components so YAML serialization cannot round untouched elevations.
        item.points.forEach((p: number[], i: number) => {
          this.assign([...path, 'points', i, 0], roundMm(p[0] + at[0] - cx));
          this.assign([...path, 'points', i, 1], roundMm(p[1] + at[1] - cy));
        });
      } else if (Array.isArray(item.at) && item.at.length >= 2) {
        if (at.length > item.at.length) this.assign([...path, 'at'], roundMm(at));
        else at.forEach((v, i) => this.assign([...path, 'at', i], roundMm(v)));
      } else {
        throw new HouseError(`unsupported placement for '${uid}'`);
      }
      if (rot !== undefined) this.assign([...path, 'rot'], roundMm(((rot % 360) + 360) % 360));
    } catch (e) {
      this.reparse(before);
      throw e;
    }
    this.changed(before);
  }

  /** Changes a wall's centre line. Its openings (measured from `from`), finish and the rest stay; a
   *  short-form wall `[x0, y0, x1, y1]` stays short. */
  setWallLine(src: string, from: [number, number], to: [number, number]): void {
    const path = this.pathOf(src);
    const wall = this.get(path);
    const before = this.text;
    try {
      if (Array.isArray(wall)) this.assign(path, roundMm([from[0], from[1], to[0], to[1]]));
      else if (isObj(wall)) {
        this.assign([...path, 'from'], roundMm(from));
        this.assign([...path, 'to'], roundMm(to));
      } else throw new HouseError(`'${src}' is not a wall`);
    } catch (e) {
      this.reparse(before);
      throw e;
    }
    this.changed(before);
  }

  // ---- finding nodes

  /** `read`: follow a list or mapping that is written once and used again (`walls: *walls`). A change is refused there
   *  with the reason: it used to be dropped without a word (a delete) or refused as "not a list" (#943). */
  private locate(path: Path, read = false): Loc | null {
    let node: Node | null = this.doc.contents as Node | null;
    let loc: Loc = { node, parent: null, index: -1 };
    for (const [i, seg] of path.entries()) {
      if (isAlias(node)) {
        if (!read) throw new HouseError(sharedText(path.slice(0, i), node));
        node = (node.resolve(this.doc) as Node | undefined) ?? null;
      }
      if (isMap(node)) {
        const index = node.items.findIndex((p) => keyOf(p) === String(seg));
        if (index < 0) return null;
        const pair = node.items[index] as Pair;
        loc = { node: (pair.value as Node | null) ?? null, parent: node, pair, index };
      } else if (isSeq(node)) {
        if (typeof seg !== 'number' || seg < 0 || seg >= node.items.length) return null;
        loc = { node: (node.items[seg] as Node | null) ?? null, parent: node, index: seg };
      } else return null;
      node = loc.node;
    }
    return loc;
  }

  /** Numbers for numbers, on one line (`4.2`, `[1, 2]`, `[[0, 0], [1, 0]]`): the text and the parsed document are
   *  patched in place, for moving a wall writes many such values and reading the whole file again after each made a
   *  drag slow (#487). Every node behind the value moves along; test/document-patch.test.ts holds the result against a
   *  full parse. False: not such a value, nothing done. */
  private patchNumbers(loc: Loc, insert: string): boolean {
    const old = loc.node, at = old?.range;
    if (!old || !at || !loc.parent || !numeric(old)) return false;
    const [start, end, last] = at;
    if (!NUMBERS.test(insert) || !NUMBERS.test(this.text.slice(start, end))) return false;
    const next = parseDocument(insert).contents as Node | null;
    if (!next || !numeric(next)) return false;
    this.forget();
    const by = insert.length - (end - start);
    visit(next, { Node: (_, n) => { const r = (n as Node).range; if (r) (n as Node).range = [r[0] + start, r[1] + start, r[2] + start]; } });
    next.range = [start, end + by, last + by];
    if (old.spaceBefore) next.spaceBefore = true;               // the blank line above stays known
    if (loc.pair) loc.pair.value = next;
    else (loc.parent.items as Node[])[loc.index] = next;
    if (by) {
      shiftRanges(this.doc.contents, end, by, next);
      const r = this.doc.range, on = (o: number) => (o >= end ? o + by : o);
      if (r) this.doc.range = [on(r[0]), on(r[1]), on(r[2])];
    }
    this.text = this.text.slice(0, start) + insert + this.text.slice(end);
    return true;
  }

  /** An entry added or removed is patched into the parsed file (#657, document-entries.ts); any other change parses
   *  the whole new text. */
  private splice(start: number, end: number, insert: string) {
    const text = this.text.slice(0, start) + insert + this.text.slice(end);
    if (!patchEntries(this.doc, this.text, start, end, insert)) return this.reparse(text);
    this.text = text;
    this.patched++;
    this.lastPatch = `${end > start ? 'removal' : insert.startsWith(',') ? 'flow entry' : 'lines'} at ${start}, ${Math.max(end - start, insert.length)} long`;
    this.forget();
    testHooks.afterPatch?.(this.doc);
  }

  /** The `-` of a block list entry. */
  private dashPos(item: Node): number {
    let p = item.range![0] - 1;
    while (p >= 0 && (this.text[p] === ' ' || this.text[p] === '\t')) p--;
    return this.text[p] === '-' ? p : -1;
  }

  /** Just after the indicator (`key:` or `-`) a value follows. */
  private indicatorEnd(loc: Loc): number {
    if (loc.pair && loc.pair.key && (loc.pair.key as Node).range) {
      const i = this.text.indexOf(':', (loc.pair.key as Node).range![1]);
      return i + 1;
    }
    return this.dashPos(loc.node!) + 1;
  }

  /** The column block content under loc's key or dash is indented to. */
  private childIndent(loc: Loc, seq: boolean): number {
    if (loc.pair && (loc.pair.key as Node)?.range) {
      const c = col(this.text, (loc.pair.key as Node).range![0]);
      return seq && !this.indentSeq ? c : c + 2;
    }
    if (loc.node?.range) {
      const d = this.dashPos(loc.node);
      if (d >= 0) return col(this.text, d) + 2;
    }
    return 2;
  }

  /** A value written after `key:` or `-`: " value" on the line, or a block on the lines below. A section
   *  (`section`: a top-level key such as `site`) that is a non-empty map is always a block. */
  private afterIndicator(value: unknown, indent: number, section = false): string {
    const block = section && isObj(value) && Object.keys(value).length > 0;
    if (!block && (!isCollection(new Document(value).contents) || leafy(value) || (Array.isArray(value) && value.length === 0) || (isObj(value) && !Object.keys(value).length))) {
      return ' ' + flowString(value);
    }
    return '\n' + ' '.repeat(indent) + this.blockString(value, indent);
  }

  /** A value as block YAML, its first line not indented, the others indented by `indent`. */
  private blockString(value: unknown, indent: number): string {
    const doc = new Document(rounded(value));
    visit(doc, {
      Collection: (_, n) => {
        if (n !== doc.contents) n.flow = leafy(n.toJSON());
      },
    });
    quoteAmbiguous(doc);
    const s = doc.toString({ lineWidth: 0, flowCollectionPadding: false, indentSeq: this.indentSeq }).replace(/\n+$/, '');
    return s.split('\n').map((l, i) => (i && l ? ' '.repeat(indent) + l : l)).join('\n');
  }

  // ---- edits (each one splices the text and parses it again)

  private assign(path: Path, value: unknown): void {
    if (!path.length) throw new HouseError('cannot replace the whole house file');
    const loc = this.locate(path);
    if (!loc) return this.addMissing(path, value);
    const node = loc.node;
    if (node && isMap(node) && !node.flow && isObj(value)) {
      const cur = node.items.map((p) => keyOf(p));
      for (const k of cur) if (!(k in value)) this.removeAt([...path, k]);
      for (const [k, v] of Object.entries(value)) this.assign([...path, k], v);
      return;
    }
    if (node && isSeq(node) && !node.flow && Array.isArray(value) && value.length) {
      const n = node.items.length;
      for (let i = 0; i < Math.min(n, value.length); i++) this.assign([...path, i], value[i]);
      for (let i = n - 1; i >= value.length; i--) this.removeAt([...path, i]);
      for (let i = n; i < value.length; i++) this.insertAt(path, i, value[i]);
      return;
    }
    const current = node ? (node as any).toJS?.(this.doc) ?? (node as any).toJSON?.() : null;
    if (deepEqual(current, value)) return;
    this.replace(loc, value);
  }

  /** Writes `value` in place of loc's value. */
  private replace(loc: Loc, value: unknown): void {
    const node = loc.node;
    const parentFlow = !!(loc.parent && (loc.parent as any).flow);
    if (!node || !node.range) {                                   // `key:` with nothing after it
      const at = this.indicatorEnd(loc);
      this.splice(at, at, parentFlow ? ' ' + flowString(value) : this.afterIndicator(value, this.childIndent(loc, Array.isArray(value))));
      return;
    }
    const [start, end] = node.range;
    if (isScalar(node) && node.value === null && start === end) {  // an empty value: `key:` (maybe a comment after it)
      const at = this.indicatorEnd(loc);
      const comment = this.text.slice(at, start).length && this.text[start] === '#';
      const body = parentFlow ? ' ' + flowString(value) : this.afterIndicator(value, this.childIndent(loc, Array.isArray(value)));
      if (body.startsWith('\n') && comment) {
        const eol = lineEndAfter(this.text, start) - 1;
        this.splice(eol, eol, body);
      } else this.splice(at, start, body + (comment ? ' ' : ''));
      return;
    }
    if (isCollection(node) && !node.flow) {                     // a block map or list becomes something else
      const at = this.indicatorEnd(loc);
      const stop = this.text[end - 1] === '\n' ? end - 1 : end;
      this.splice(at, stop, this.afterIndicator(value, this.childIndent(loc, Array.isArray(value))));
      return;
    }
    const text = flowString(value);
    if (!this.patchNumbers(loc, text)) this.splice(start, end, text);
  }

  private addMissing(path: Path, value: unknown): void {
    const parentPath = path.slice(0, -1);
    const key = path[path.length - 1];
    const ploc = parentPath.length ? this.locate(parentPath) : { node: this.doc.contents as Node | null, parent: null, index: -1 };
    if (!ploc || !ploc.node || (isScalar(ploc.node) && ploc.node.value === null)) {
      if (!parentPath.length) {                                     // an empty file (or only comments): they stay
        const head = this.text.trimEnd();
        this.reparse((head ? head + '\n' : '') + this.blockString({ [key]: value }, 0) + '\n');
        return;
      }
      if (typeof key === 'number') {
        if (key !== 0) throw new HouseError(`${pathText(path)}: there is no list here to add entry ${key} to`);
        return this.assign(parentPath, [value]);
      }
      return this.assign(parentPath, { [key]: value });
    }
    const parent = ploc.node;
    if (isSeq(parent)) {
      if (typeof key === 'number' && key === parent.items.length) return this.insertAt(parentPath, key, value);
      throw new HouseError(`${pathText(path)}: there is no entry ${key} in that list`);
    }
    if (!isMap(parent)) throw new HouseError(isAlias(parent) ? sharedText(parentPath, parent) : `${pathText(parentPath)} is not a mapping`);
    const k = flowString(String(key));
    if (parent.flow) {
      if (!parent.items.length) this.splice(parent.range![0], parent.range![1], flowString({ [key]: value }));
      else {
        const last = parent.items[parent.items.length - 1] as Pair;
        const endNode = (last.value as Node | null) ?? (last.key as Node);
        const at = endNode.range![1];
        this.splice(at, at, `, ${k}: ${flowString(value)}`);
      }
      return;
    }
    const first = parent.items[0] as Pair;
    const indent = col(this.text, (first.key as Node).range![0]);
    let at = parent.range![1];
    let pre = '';
    if (at > 0 && this.text[at - 1] !== '\n') pre = '\n';
    const body = this.afterIndicator(value, Array.isArray(value) && !this.indentSeq ? indent : indent + 2, parentPath.length === 0);
    this.splice(at, at, `${pre}${' '.repeat(indent)}${k}:${body}\n`);
  }

  private insertAt(path: Path, index: number, value: unknown): void {
    const loc = path.length ? this.locate(path) : null;
    if (!loc || !loc.node || (isScalar(loc.node) && loc.node.value === null)) {
      if (!loc) return this.addMissing(path, [value]);
      return this.replace(loc, [value]);
    }
    const seq = loc.node;
    if (!isSeq(seq)) throw new HouseError(isAlias(seq) ? sharedText(path, seq) : `${pathText(path)} is not a list`);
    const items = seq.items as Node[];
    const n = items.length;
    const i = Math.max(0, Math.min(index, n));
    if (seq.flow) {
      const v = flowString(value);
      if (!n) this.splice(seq.range![0], seq.range![1], `[${v}]`);
      else if (i < n) this.splice(items[i].range![0], items[i].range![0], `${v}, `);
      else this.splice(items[n - 1].range![1], items[n - 1].range![1], `, ${v}`);
      return;
    }
    const sibling = items[Math.min(i, n - 1)];
    const dash = this.dashPos(sibling);
    if (dash < 0) throw new HouseError(`${pathText(path)}: cannot find where its entries start`);
    const dcol = col(this.text, dash);
    // written like its siblings of the same kind (a map like the maps, a list like the lists); with none, by its size
    const kind = (x: unknown) => (Array.isArray(x) ? 'seq' : isObj(x) ? 'map' : 'scalar');
    const nodeKind = (x: Node) => (isSeq(x) ? 'seq' : isMap(x) ? 'map' : 'scalar');
    const order = [...items.slice(0, i).reverse(), ...items.slice(i)];
    const like = order.find((x) => nodeKind(x) === kind(value));
    const block = kind(value) !== 'scalar' && (like ? !(like as any).flow : !leafy(value));
    const body = block ? this.blockString(value, dcol + 2) : flowString(value);
    const entry = `${' '.repeat(dcol)}- ${body}\n`;
    if (i < n) {
      const at = lineStart(this.text, this.dashPos(items[i]));
      this.splice(at, at, entry);
    } else {
      const last = items[n - 1];
      let at = Math.max(seq.range![1], last.range![2] ?? last.range![1]);
      if (this.text[at - 1] !== '\n') at = lineEndAfter(this.text, at);
      this.splice(at, at, (this.text[at - 1] === '\n' || at === 0 ? '' : '\n') + entry);
    }
  }

  private removeAt(path: Path): void {
    const loc = this.locate(path);
    if (!loc) return;
    const parent = loc.parent;
    if (!parent) throw new HouseError('cannot remove the whole house file');
    const items = parent.items as (Pair | Node)[];
    const startOf = (it: Pair | Node) => (isMap(parent) ? ((it as Pair).key as Node).range![0] : (it as Node).range![0]);
    const endOf = (it: Pair | Node) => {
      const n = isMap(parent) ? (((it as Pair).value as Node | null) ?? ((it as Pair).key as Node)) : (it as Node);
      return n.range![1];
    };
    if ((parent as any).flow) {
      const i = loc.index;
      if (items.length === 1) this.splice(parent.range![0], parent.range![1], isMap(parent) ? '{}' : '[]');
      else if (i < items.length - 1) this.splice(startOf(items[i]), startOf(items[i + 1]), '');
      else this.splice(endOf(items[i - 1]), endOf(items[i]), '');
      return;
    }
    if (items.length === 1) {                                  // the last entry: the map or list becomes empty
      const ppath = path.slice(0, -1);
      const ploc = this.locate(ppath)!;
      this.replace(ploc, isMap(parent) ? {} : []);
      return;
    }
    const it = items[loc.index];
    const node = isMap(parent) ? ((it as Pair).value as Node | null) : (it as Node);
    const first = isMap(parent) ? ((it as Pair).key as Node).range![0] : this.dashPos(it as Node);
    const ls = lineStart(this.text, first);
    const onlyIndent = /^[ \t]*$/.test(this.text.slice(ls, first));
    let end = node?.range ? Math.max(node.range[1], node.range[2]) : ((it as Pair).key as Node).range![2];
    if (end > 0 && this.text[end - 1] !== '\n') end = lineEndAfter(this.text, end);
    if (onlyIndent) this.splice(ls, end, '');
    else {
      // the first key of a map that is a list entry (`- key: v`): the next key moves up after the dash
      const next = items[loc.index + 1] as Pair | undefined;
      if (next && isMap(parent)) this.splice(first, (next.key as Node).range![0], '');
      else this.splice(first, end, '');
    }
  }
}

function isScalarNode(n: unknown): n is Scalar {
  return isScalar(n);
}

function keyOf(p: Pair): string {
  const k = p.key as any;
  return String(isScalar(k) ? k.value : k);
}

/** Why a list or mapping that is written once and used again (`walls: *walls`) is not changed where it is used. */
function sharedText(path: Path, alias: { source: string }): string {
  return `${pathText(path)} is written once in the file and used again here (*${alias.source}), so it cannot be changed on its own: change it where it is written, or give this place its own copy in the file`;
}
function pathText(path: Path): string {
  return path.map((p, i) => (typeof p === 'number' ? `[${p}]` : i ? `.${p}` : p)).join('') || '(top)';
}

export { uidKey };
