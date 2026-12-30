// A small XML reader for files from other programs (#504): elements and their attributes, nothing else. Pure and the same in
// the browser and in Bun. It never trusts the file: no entity is defined, expanded or fetched (a document type with its own
// declarations is refused), and depth, elements and attributes are limited. Text between tags is skipped.

export class XmlError extends Error {
  constructor(message: string) { super(message); this.name = 'XmlError'; }
}

export interface XmlNode { tag: string; attrs: Record<string, string>; kids: XmlNode[] }

export interface XmlLimits {
  maxDepth: number; maxNodes: number; maxAttrs: number;
  /** Refuse even a plain document type. */
  noDoctype?: boolean;
  /** Told of every element once its attributes are read; true: it is not kept in the tree (a mesh has a million of them). */
  take?: (node: XmlNode, parent: XmlNode | undefined) => boolean;
}
export const XML_LIMITS: XmlLimits = { maxDepth: 200, maxNodes: 1_000_000, maxAttrs: 5_000_000 };

/** The text of an XML file's bytes: UTF-8, or UTF-16 where a byte order mark says so. */
export function xmlText(bytes: Uint8Array): string {
  const enc = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  try { return new TextDecoder(enc, { fatal: true }).decode(bytes); } catch { throw new XmlError(`it is not ${enc} text`); }
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function plain(s: string): string {
  if (!s.includes('&')) return s;
  return s.replace(/&([^;&]{0,12})(;?)/g, (_, name: string, end: string) => {
    if (end && Object.hasOwn(NAMED, name)) return NAMED[name]!;
    const m = end ? /^#(?:x([0-9a-f]{1,6})|(\d{1,7}))$/i.exec(name) : null;
    const code = m ? (m[1] ? parseInt(m[1], 16) : Number(m[2])) : -1;
    if (code < 1 || code > 0x10ffff || (code >= 0xd800 && code < 0xe000)) throw new XmlError('it uses an entity that is not defined');
    return String.fromCodePoint(code);
  });
}

const NAME = /[^\s=/>"'<]+/y;
const SPACE = /\s*/y;

/** Reads a document and returns its root element. */
export function readXml(text: string, limits: Partial<XmlLimits> = {}): XmlNode {
  const L = { ...XML_LIMITS, ...limits };
  let i = 0, nodes = 0, attrs = 0;
  let root: XmlNode | null = null;
  const open: XmlNode[] = [];
  const past = (mark: string, what: string): void => {
    const e = text.indexOf(mark, i);
    if (e < 0) throw new XmlError(`${what} does not end`);
    i = e + mark.length;
  };
  const skip = () => { SPACE.lastIndex = i; SPACE.exec(text); i = SPACE.lastIndex; };
  const name = (): string => {
    NAME.lastIndex = i;
    const m = NAME.exec(text);
    if (!m) throw new XmlError('a tag is damaged');
    i = NAME.lastIndex;
    return m[0];
  };
  for (;;) {
    const lt = text.indexOf('<', i);
    if (lt < 0) break;
    i = lt;
    if (text.startsWith('<!--', i)) { i += 4; past('-->', 'a comment'); continue; }
    if (text.startsWith('<![CDATA[', i)) { i += 9; past(']]>', 'a text section'); continue; }
    if (text.startsWith('<?', i)) { i += 2; past('?>', 'an instruction'); continue; }
    if (text.startsWith('<!', i)) {
      // a plain document type is stepped over, and what it points at is never fetched; one with declarations could define entities
      const from = i;
      past('>', 'the document type');
      if (root || L.noDoctype || !/^<!DOCTYPE\s/i.test(text.slice(from, from + 10)) || text.slice(from, i).includes('[')) throw new XmlError('it declares entities, which are never read');
      continue;
    }
    if (text[i + 1] === '/') {
      i += 2;
      const tag = name(), top = open.pop();
      skip();
      if (!top || top.tag !== tag || text[i] !== '>') throw new XmlError('its tags do not match');
      i++;
      continue;
    }
    i++;
    const node: XmlNode = { tag: name(), attrs: Object.create(null) as Record<string, string>, kids: [] };
    if (++nodes > L.maxNodes) throw new XmlError('it has too many elements');
    const parent = open.at(-1);
    if (parent) parent.kids.push(node);
    else if (root) throw new XmlError('it has more than one root element');
    else root = node;
    for (;;) {
      skip();
      const c = text[i];
      if (c === '>') { i++; open.push(node); if (open.length > L.maxDepth) throw new XmlError('its elements are nested too deep'); break; }
      if (c === '/' && text[i + 1] === '>') { i += 2; break; }
      if (c === undefined) throw new XmlError('it ends in the middle of a tag');
      const key = name();
      skip();
      if (text[i] !== '=') throw new XmlError('a tag is damaged');
      i++;
      skip();
      const quote = text[i];
      if (quote !== '"' && quote !== "'") throw new XmlError('a tag is damaged');
      const end = text.indexOf(quote, i + 1);
      if (end < 0) throw new XmlError('it ends in the middle of a tag');
      if (++attrs > L.maxAttrs) throw new XmlError('it has too many attributes');
      node.attrs[key] = plain(text.slice(i + 1, end));
      i = end + 1;
    }
    if (parent && L.take?.(node, parent)) parent.kids.pop();
  }
  if (!root) throw new XmlError('it has no elements');
  if (open.length) throw new XmlError('it ends too early');
  return root;
}
