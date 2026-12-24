// Reads the one web page a person gave as a link for a task (#418, docs/agent-tasks.md). Only ever called with that
// link. The page is untrusted, and so is the address: it must not reach this computer or its network.
//   - http(s), default ports, no user or password in the address, at most 5 redirects, each checked anew
//   - the name is resolved here, every address must be public, and the connection goes to a checked address (with the
//     name kept for Host and TLS), so a second lookup cannot send it elsewhere (DNS rebinding)
//   - byte limits while reading, one time limit for the page and its picture, content types checked
//   - no cookies, no referrer, a User-Agent that says nothing; proxies from the environment are not used
// What comes back is a few short text fields and at most one picture without its metadata.
import { lookup } from 'node:dns/promises';
import { connect as tcpConnect, isIP } from 'node:net';
import { networkInterfaces } from 'node:os';
import type { Duplex, Readable } from 'node:stream';
import { checkServerIdentity, connect as tlsConnect } from 'node:tls';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import { jpegProblem } from './photos.ts';
import { TASK_LIMITS } from './task-protocol.ts';
import type { TaskImage } from './provider.ts';

/** A plain sentence for the person about why the link gave nothing. */
export class LinkFailure extends Error {}

export interface LinkPage {
  url: string;
  title: string;
  description?: string;
  /** JSON-LD Product fields, as the page states them */
  product?: Record<string, string>;
  /** lines of the visible text that speak of sizes and materials */
  text?: string;
  picture?: TaskImage;
  /** what was left out */
  note?: string;
}
export interface Address { address: string; family: 4 | 6 }
/** One request to one checked address. */
export interface LinkRequest { url: URL; address: Address; headers: Record<string, string>; signal: AbortSignal }
export interface LinkResponse { status: number; headers: Record<string, string>; body: AsyncIterable<Uint8Array>; close(): void }
export interface LinkOptions {
  /** name → addresses (default the system's resolver) */
  resolve?: (host: string) => Promise<Address[]>;
  /** the request itself (default a socket to the checked address) */
  request?: (r: LinkRequest) => Promise<LinkResponse>;
  /** this computer's networks, which are refused even where their addresses are public (default its interfaces) */
  local?: string[];
  ms?: number;
}

export const USER_AGENT = 'Mozilla/5.0 (compatible)';
const REDIRECTS = 5, MAX_HEAD = 32 * 1024, MAX_TEXT = 6_000;
/** the largest picture passed on as it is (the API takes about 5 MB of base64), and the longest side */
const PASS_PICTURE = 3_700_000, PASS_SIDE = 8000;

// ---- addresses ---------------------------------------------------------------------------------------------------

function v4Bytes(a: string): number[] | null {
  const p = a.split('.');
  return p.length === 4 && p.every((x) => /^\d{1,3}$/.test(x) && Number(x) <= 255) ? p.map(Number) : null;
}
function v6Bytes(a: string): number[] | null {
  if (isIP(a) !== 6 || a.includes('%')) return null;
  let s = a.toLowerCase();
  const dotted = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (dotted) {
    const b = v4Bytes(dotted[2]!);
    if (!b) return null;
    s = `${dotted[1]}${((b[0]! << 8) | b[1]!).toString(16)}:${((b[2]! << 8) | b[3]!).toString(16)}`;
  }
  const [head, tail] = s.split('::') as [string, string?];
  const left = head ? head.split(':') : [], right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return groups.length === 8 ? groups.flatMap((g) => { const n = parseInt(g, 16); return [n >> 8, n & 255]; }) : null;
}
export const addressBytes = (a: string) => v4Bytes(a) ?? v6Bytes(a);

function within(bytes: number[], net: number[], bits: number): boolean {
  if (bytes.length !== net.length) return false;
  for (let i = 0; i < bits; i += 8) {
    const mask = bits - i >= 8 ? 255 : (255 << (8 - (bits - i))) & 255;
    if ((bytes[i / 8]! & mask) !== (net[i / 8]! & mask)) return false;
  }
  return true;
}
const nets = (list: string[]) => list.map((c) => { const [a, n] = c.split('/'); return { net: addressBytes(a!)!, bits: Number(n) }; });
const SPECIAL_4 = nets(['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24',
  '192.0.2.0/24', '192.31.196.0/24', '192.52.193.0/24', '192.88.99.0/24', '192.168.0.0/16', '192.175.48.0/24', '198.18.0.0/15',
  '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4']);
// IPv6 is the other way round: only global unicast, 2000::/3, without what is set aside inside it. That leaves out ::,
// ::1, IPv4-mapped and -compatible, NAT64, unique local, link-local and multicast.
const GLOBAL_6 = nets(['2000::/3'])[0]!;
const SPECIAL_6 = nets(['2001::/23', '2001:db8::/32', '2002::/16', '2620:4f:8000::/48', '3fff::/20']);

/** Whether an address is on the public internet and not in one of this computer's own networks (`local`, CIDR). */
export function isPublicAddress(a: string, local: string[] = []): boolean {
  const b = addressBytes(a);
  if (!b) return false;
  if (b.length === 4 ? SPECIAL_4.some((n) => within(b, n.net, n.bits)) : !within(b, GLOBAL_6.net, GLOBAL_6.bits) || SPECIAL_6.some((n) => within(b, n.net, n.bits))) return false;
  return !nets(local).some((n) => n.net && within(b, n.net, n.bits));
}

const ownNetworks = () => Object.values(networkInterfaces()).flatMap((i) => i ?? []).flatMap((i) => (i.cidr ? [i.cidr.replace(/%[^/]*/, '')] : []));

/** The address as a URL that may be asked for, or why not. */
export function checkUrl(address: string, base?: URL): URL {
  let u: URL;
  try { u = new URL(address, base); } catch { throw new LinkFailure('That is not a web address.'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new LinkFailure('Only http and https links can be read.');
  if (u.username || u.password) throw new LinkFailure('A link with a user name or password in it is not read.');
  if (u.port) throw new LinkFailure('Only links to the usual web ports are read.');
  const host = u.hostname.replace(/\.$/, '').toLowerCase();
  if (!host || host === 'localhost' || /\.(localhost|local|internal|home\.arpa)$/.test(host)) throw new LinkFailure('That link leads to this computer or its network, which is not read.');
  return u;
}

async function addressFor(u: URL, o: LinkOptions): Promise<Address> {
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const literal = isIP(host) as 0 | 4 | 6;
  let found: Address[];
  if (literal) found = [{ address: host, family: literal }];
  else {
    try {
      found = o.resolve ? await o.resolve(host) : (await lookup(host, { all: true, verbatim: true })) as Address[];
    } catch { throw new LinkFailure('The site’s name could not be found.'); }
  }
  const local = o.local ?? ownNetworks();
  if (!found.length) throw new LinkFailure('The site’s name could not be found.');
  // one address that is not public and the name is not trusted at all
  if (!found.every((a) => isPublicAddress(a.address, local))) throw new LinkFailure('That link leads to this computer or its network, which is not read.');
  return found.find((a) => a.family === 4) ?? found[0]!;
}

// ---- the request -------------------------------------------------------------------------------------------------

/** Undoes chunked transfer coding; ends at the last chunk. */
async function* unchunk(source: AsyncIterable<Uint8Array>): AsyncGenerator<Uint8Array> {
  let buffer: Buffer = Buffer.alloc(0), left = 0, skip = 0;
  for await (const part of source) {
    buffer = Buffer.concat([buffer, part]);
    for (;;) {
      if (skip) { const n = Math.min(skip, buffer.length); buffer = buffer.subarray(n); skip -= n; if (skip) break; }
      if (left) {
        if (!buffer.length) break;
        const n = Math.min(left, buffer.length);
        yield buffer.subarray(0, n);
        buffer = buffer.subarray(n); left -= n;
        if (!left) skip = 2;
        continue;
      }
      const end = buffer.indexOf('\r\n');
      if (end < 0) { if (buffer.length > 1024) throw new LinkFailure('The site sent a broken answer.'); break; }
      const size = /^([0-9a-fA-F]{1,8})/.exec(buffer.toString('latin1', 0, end));
      if (!size) throw new LinkFailure('The site sent a broken answer.');
      buffer = buffer.subarray(end + 2); left = parseInt(size[1]!, 16);
      if (!left) return;
    }
  }
}

/** HTTP/1.1 over a socket to the checked address; for https the certificate must be for the name. Exported for its
 *  test against a local server: every address it is given has been checked by the caller. */
export function socketRequest(r: LinkRequest & { port?: number; ca?: string }): Promise<LinkResponse> {
  return new Promise((done, fail) => {
    const secure = r.url.protocol === 'https:', host = r.url.hostname.replace(/^\[|\]$/g, '');
    const port = r.port ?? (secure ? 443 : 80);
    let socket: Duplex;
    const send = () => {
      const headers = { host: r.url.host, ...r.headers, connection: 'close' };
      socket.write(`GET ${r.url.pathname}${r.url.search} HTTP/1.1\r\n${Object.entries(headers).map(([k, v]) => `${k}: ${v}\r\n`).join('')}\r\n`);
    };
    if (secure) {
      const t = tlsConnect({ host: r.address.address, port, ...(isIP(host) ? {} : { servername: host }), ...(r.ca ? { ca: r.ca } : {}), ALPNProtocols: ['http/1.1'], rejectUnauthorized: true }, () => {
        // checked again here rather than trusting the runtime's default: authorised, and for this name
        const wrong = !t.authorized || checkServerIdentity(host, t.getPeerCertificate());
        if (wrong) { t.destroy(); fail(new LinkFailure('The site’s certificate is not valid for its name.')); } else send();
      });
      socket = t;
    } else socket = tcpConnect({ host: r.address.address, port }, send);
    const stop = () => { socket.destroy(); fail(new LinkFailure('The site took too long.')); };
    const close = () => { r.signal.removeEventListener('abort', stop); socket.destroy(); };
    if (r.signal.aborted) return stop();
    r.signal.addEventListener('abort', stop, { once: true });
    socket.on('error', () => fail(new LinkFailure(secure ? 'The site could not be reached safely.' : 'The site could not be reached.')));

    const reader = (socket as Readable)[Symbol.asyncIterator]() as AsyncIterator<Uint8Array>;
    void (async () => {
      let head: Buffer = Buffer.alloc(0), end = -1;
      while (end < 0) {
        const next = await reader.next();
        if (next.done || head.length > MAX_HEAD) throw new LinkFailure('The site sent no usable answer.');
        head = Buffer.concat([head, next.value]);
        end = head.indexOf('\r\n\r\n');
      }
      const [first, ...rows] = head.toString('latin1', 0, end).split('\r\n');
      const status = Number(/^HTTP\/1\.[01] (\d{3})/.exec(first!)?.[1]);
      if (!status) throw new LinkFailure('The site sent no usable answer.');
      const headers: Record<string, string> = {};
      for (const row of rows) { const i = row.indexOf(':'); if (i > 0) headers[row.slice(0, i).trim().toLowerCase()] ??= row.slice(i + 1).trim(); }
      const rest = head.subarray(end + 4);
      async function* raw() {
        if (rest.length) yield rest as Uint8Array;
        for (;;) { const n = await reader.next(); if (n.done) return; yield n.value; }
      }
      done({ status, headers, body: /chunked/i.test(headers['transfer-encoding'] ?? '') ? unchunk(raw()) : raw(), close });
    })().catch((e) => { close(); fail(e instanceof LinkFailure ? e : new LinkFailure('The site could not be read.')); });
  });
}

interface Got { url: URL; type: string; charset?: string; bytes: Buffer; cut: boolean }

/** Follows redirects, each address checked anew, and reads at most `max` bytes (decoded). */
async function get(address: string, types: string[], max: (type: string) => number, signal: AbortSignal, o: LinkOptions, base?: URL): Promise<Got> {
  let url = checkUrl(address, base);
  for (let hop = 0; ; hop++) {
    const addr = await untilAborted(addressFor(url, o), signal);
    const res = await untilAborted((o.request ?? socketRequest)({
      url, address: addr, signal,
      headers: { 'user-agent': USER_AGENT, accept: types.join(', '), 'accept-encoding': 'identity' },
    }), signal);
    try {
      if ([301, 302, 303, 307, 308].includes(res.status) && res.headers.location) {
        if (hop >= REDIRECTS) throw new LinkFailure('The link redirects too many times.');
        url = checkUrl(res.headers.location, url);
        continue;
      }
      if ([401, 403, 429].includes(res.status)) throw new LinkFailure(`The site does not let the page be read this way (${res.status}).`);
      if (res.status !== 200) throw new LinkFailure(`The site answered ${res.status}.`);
      const [type = '', ...params] = (res.headers['content-type'] ?? '').split(';').map((s) => s.trim().toLowerCase());
      if (!types.includes(type)) throw new LinkFailure('The link is not a web page or a picture that can be read.');
      const charset = params.find((p) => p.startsWith('charset='))?.slice(8).replace(/"/g, '');
      return { url, type, charset, ...(await untilAborted(readCapped(res, max(type)), signal)) };
    } finally { res.close(); }
  }
}

function untilAborted<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((done, fail) => {
    const stop = () => fail(new LinkFailure('The site took too long.'));
    if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
    p.then(done, fail).finally(() => signal.removeEventListener('abort', stop));
  });
}

async function readCapped(res: LinkResponse, max: number): Promise<{ bytes: Buffer; cut: boolean }> {
  const encoding = (res.headers['content-encoding'] ?? 'identity').toLowerCase();
  let source: AsyncIterable<Uint8Array> = res.body;
  if (encoding !== 'identity') {
    const z = encoding === 'gzip' || encoding === 'x-gzip' ? createGunzip() : encoding === 'deflate' ? createInflate() : encoding === 'br' ? createBrotliDecompress() : null;
    if (!z) throw new LinkFailure('The site packed the page in a way that cannot be read.');
    z.on('error', () => {});   // the reader below gets it; after it has stopped there is no one to tell
    void (async () => {
      let packed = 0;
      for await (const chunk of res.body) {
        if ((packed += chunk.byteLength) > max || z.destroyed) break;
        if (!z.write(chunk)) await new Promise((go) => { z.once('drain', go); z.once('close', go); });
      }
      z.end();
    })().catch((e) => z.destroy(e));
    source = z;
  }
  const chunks: Uint8Array[] = []; let size = 0, cut = false;
  for await (const chunk of source) {
    chunks.push(chunk); size += chunk.byteLength;
    if (size > max) { cut = true; break; }
  }
  return { bytes: Buffer.concat(chunks).subarray(0, max), cut };
}

// ---- the picture -------------------------------------------------------------------------------------------------

/** A JPEG without Exif, XMP, comments or anything after its end; a colour profile and Adobe's colour flag stay. */
export function stripJpeg(b: Buffer): Buffer | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  const out: Buffer[] = [b.subarray(0, 2)];
  let i = 2, scan = false;
  while (i + 1 < b.length) {
    if (b[i] !== 0xff) {
      if (!scan) return null;
      let next = b.indexOf(0xff, i);
      if (next < 0) return null;
      out.push(b.subarray(i, next)); i = next;
      continue;
    }
    const m = b[i + 1]!;
    if (m === 0xd9) { out.push(b.subarray(i, i + 2)); const clean = Buffer.concat(out); return jpegProblem(clean) ? null : clean; }
    if (m === 0xff) { i++; continue; }
    if (m === 0x00 || m === 0x01 || (m >= 0xd0 && m <= 0xd8)) { out.push(b.subarray(i, i + 2)); i += 2; continue; }
    if (i + 4 > b.length) return null;
    const end = i + 2 + b.readUInt16BE(i + 2);
    if (end > b.length) return null;
    const tag = b.toString('latin1', i + 4, Math.min(i + 16, end));
    const colour = (m === 0xe2 && tag === 'ICC_PROFILE\0') || (m === 0xee && tag.startsWith('Adobe'));
    if (!((m >= 0xe1 && m <= 0xef) || m === 0xfe) || colour) out.push(b.subarray(i, end));
    if (m === 0xda) scan = true;
    i = end;
  }
  return null;
}

const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT']);
function stripPng(b: Buffer): { bytes: Buffer; side: number } | null {
  if (b.length < 33 || b.toString('latin1', 0, 8) !== '\x89PNG\r\n\x1a\n') return null;
  const out: Buffer[] = [b.subarray(0, 8)];
  let side = 0;
  for (let i = 8; i + 12 <= b.length;) {
    const end = i + 12 + b.readUInt32BE(i), type = b.toString('latin1', i + 4, i + 8);
    if (end > b.length) return null;
    if (type === 'IHDR') side = Math.max(b.readUInt32BE(i + 8), b.readUInt32BE(i + 12));
    if (PNG_KEEP.has(type)) out.push(b.subarray(i, end));
    if (type === 'IEND') return side ? { bytes: Buffer.concat(out), side } : null;
    i = end;
  }
  return null;
}

function stripWebp(b: Buffer): { bytes: Buffer; side: number } | null {
  if (b.length < 20 || b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WEBP') return null;
  const stop = Math.min(b.length, 8 + b.readUInt32LE(4)), out: Buffer[] = [];
  let side = 0, image = false;
  for (let i = 12; i + 8 <= stop;) {
    const size = b.readUInt32LE(i + 4), end = i + 8 + size + (size & 1), type = b.toString('latin1', i, i + 4);
    if (i + 8 + size > stop) return null;
    let chunk = b.subarray(i, Math.min(end, stop));
    if (type === 'VP8X' && size >= 10) {
      chunk = Buffer.from(chunk); chunk[8]! &= ~0x0c;   // says there is no Exif and no XMP
      side = 1 + Math.max(chunk.readUIntLE(12, 3), chunk.readUIntLE(15, 3));
    }
    if (type === 'VP8 ' && size >= 10) { image = true; side ||= Math.max(b.readUInt16LE(i + 14) & 0x3fff, b.readUInt16LE(i + 16) & 0x3fff); }
    if (type === 'VP8L' && size >= 5) { image = true; const v = b.readUInt32LE(i + 9); side ||= 1 + Math.max(v & 0x3fff, (v >> 14) & 0x3fff); }
    if (type === 'ANMF') image = true;
    if (['VP8X', 'ICCP', 'ANIM', 'ANMF', 'ALPH', 'VP8 ', 'VP8L'].includes(type)) out.push(chunk);
    i = end;
  }
  if (!image || !side) return null;
  const body = Buffer.concat(out), head = Buffer.from('RIFF\0\0\0\0WEBP', 'latin1');
  head.writeUInt32LE(body.length + 4, 4);
  return { bytes: Buffer.concat([head, body]), side };
}

function jpegSide(b: Buffer): number {
  for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xff) return 0;
    const m = b[i + 1]!;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return Math.max(b.readUInt16BE(i + 5), b.readUInt16BE(i + 7));
    if (m === 0xda) return 0;
    i += 2 + b.readUInt16BE(i + 2);
  }
  return 0;
}

/** What the bytes are (never what the server called them), without metadata; null when that cannot be done safely. */
export function cleanPicture(b: Buffer): TaskImage | null {
  let type: TaskImage['type'], clean: { bytes: Buffer; side: number } | null;
  if (b[0] === 0xff) { type = 'image/jpeg'; const bytes = stripJpeg(b); clean = bytes ? { bytes, side: jpegSide(bytes) } : null; }
  else if (b[0] === 0x89) { type = 'image/png'; clean = stripPng(b); }
  else { type = 'image/webp'; clean = stripWebp(b); }
  if (!clean || !clean.side || clean.side > PASS_SIDE || clean.bytes.length > PASS_PICTURE) return null;
  return { type, data: clean.bytes.toString('base64') };
}

// ---- the page ----------------------------------------------------------------------------------------------------

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', times: '×', aring: 'å', auml: 'ä', ouml: 'ö', Aring: 'Å', Auml: 'Ä', Ouml: 'Ö', eacute: 'é' };
const decode = (s: string) => s.replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|[a-zA-Z]{2,8});/g, (all, e: string) => {
  if (e[0] !== '#') return ENTITIES[e] ?? all;
  const n = e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
});
const tidy = (s: unknown, max: number) => decode(String(s ?? '')).replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\s]+/g, ' ').trim().slice(0, max);

interface Html { title: string; meta: Map<string, string>; ld: string[]; lines: string[] }
const SKIP = new Set(['script', 'style', 'noscript', 'template', 'svg', 'iframe', 'title', 'textarea']);
const BLOCK = new Set(['p', 'div', 'li', 'tr', 'br', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'dt', 'dd', 'table', 'ul', 'ol', 'section', 'article', 'header', 'footer', 'nav']);

/** One pass over the page, linear whatever it holds: nothing is run and no address in it is followed here. */
function scan(html: string): Html {
  const out: Html = { title: '', meta: new Map(), ld: [], lines: [] };
  const lower = html.replace(/[A-Z]+/g, (s) => s.toLowerCase());
  let line = '', i = 0;
  const flush = () => { const t = tidy(line, 400); if (t) out.lines.push(t); line = ''; };
  while (i < html.length) {
    const open = html.indexOf('<', i);
    if (open < 0) { line += html.slice(i); break; }
    if (line.length < 2000) line += html.slice(i, open);
    if (html.startsWith('<!--', open)) { const e = html.indexOf('-->', open + 4); if (e < 0) break; i = e + 3; continue; }
    let j = open + 1, quote = '';
    for (; j < html.length; j++) {
      const c = html[j]!;
      if (quote) { if (c === quote) quote = ''; } else if (c === '>') break; else if ((c === '"' || c === "'") && html[j - 1] === '=') quote = c;
    }
    const tag = html.slice(open + 1, Math.min(j, open + 8000));
    const name = /^\/?([a-zA-Z][a-zA-Z0-9]*)/.exec(tag)?.[1]?.toLowerCase() ?? '';
    i = j + 1;
    if (BLOCK.has(name)) flush(); else if (name) line += ' ';
    if (tag[0] === '/') continue;
    const attrs: Record<string, string> = {};
    if (name === 'meta' || name === 'script') {
      for (const m of tag.slice(name.length).matchAll(/([^\s=/>"']+)(?:=(?:"([^"]*)"|'([^']*)'|([^\s>"']+)))?/g)) attrs[m[1]!.toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
    }
    if (name === 'meta') {
      const key = (attrs.property ?? attrs.name ?? '').toLowerCase();
      if (key && attrs.content !== undefined && !out.meta.has(key)) out.meta.set(key, decode(attrs.content));
    }
    if (SKIP.has(name) && !tag.endsWith('/')) {
      let end = lower.indexOf(`</${name}`, i);
      if (end < 0) end = html.length;
      const inside = html.slice(i, end);
      if (name === 'title' && !out.title) out.title = tidy(inside, 200);
      if (name === 'script' && attrs.type?.toLowerCase() === 'application/ld+json' && out.ld.length < 20) out.ld.push(inside);
      const close = html.indexOf('>', end);
      i = close < 0 ? html.length : close + 1;
    }
  }
  flush();
  return out;
}

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The first JSON-LD Product anywhere in the page's blocks. */
function findProduct(blocks: string[]): Record<string, any> | null {
  for (const b of blocks) {
    let root: unknown;
    try { root = JSON.parse(b.trim()); } catch { continue; }
    const queue: unknown[] = [root];
    for (let n = 0; n < queue.length && n < 500; n++) {
      const v = queue[n];
      if (Array.isArray(v)) queue.push(...v.slice(0, 100));
      else if (isObj(v)) {
        if ([v['@type']].flat().some((t) => t === 'Product' || t === 'ProductGroup' || t === 'IndividualProduct')) return v;
        queue.push(...Object.values(v).filter((x) => x && typeof x === 'object'));
      }
    }
  }
  return null;
}

function productValue(v: unknown): string {
  if (Array.isArray(v)) return v.slice(0, 8).map(productValue).filter(Boolean).join(', ');
  if (isObj(v)) return [v.value ?? v.name ?? v.minValue, v.value === undefined && v.name !== undefined ? undefined : v.unitText ?? v.unitCode].filter((x) => x !== undefined && typeof x !== 'object').join(' ');
  return typeof v === 'string' || typeof v === 'number' ? String(v) : '';
}

const SIZES = /\d\s?(mm|cm|m|in|inch|inches|tum)\b|\d\s?["”]|\d\s?[×x]\s?\d|\b(width|height|depth|length|diameter|dimensions?|measurements?|material|upholstery|seat height|bredd|höjd|djup|längd|diameter|mått|material|klädsel|sitthöjd)\b|Ø/i;

export interface Extracted extends Omit<LinkPage, 'url' | 'picture' | 'note'> { image?: string }

/** The few fields of a page that say what the piece is. */
export function extractPage(html: string): Extracted {
  const page = scan(html), meta = page.meta, p = findProduct(page.ld);
  const out: Extracted = { title: tidy(meta.get('og:title') || page.title, 200) };
  const description = tidy(meta.get('og:description') || meta.get('description'), 800);
  if (description) out.description = description;
  let image: unknown = meta.get('og:image') || meta.get('og:image:url') || meta.get('twitter:image');
  if (p) {
    const product: Record<string, string> = {};
    const add = (k: string, v: unknown, max = 200) => { const s = tidy(productValue(v), max); if (k && s && Object.keys(product).length < 20) product[k] = s; };
    for (const k of ['name', 'description', 'width', 'height', 'depth', 'size', 'material', 'color']) add(k, p[k], k === 'description' ? 1000 : 200);
    for (const a of [p.additionalProperty ?? []].flat().slice(0, 30)) if (isObj(a)) add(tidy(a.name, 60), a.value === undefined ? '' : { value: productValue(a.value), unitText: a.unitText ?? a.unitCode });
    if (Object.keys(product).length) out.product = product;
    const first = [p.image].flat()[0];
    image = (isObj(first) ? first.url ?? first.contentUrl : first) || image;
  }
  if (typeof image === 'string' && image.trim() && image.length <= 2000) out.image = image.trim();
  // the lines about sizes, each with the one before and after it (tables put the word and the number apart)
  const keep = new Set<number>();
  page.lines.forEach((l, i) => { if (SIZES.test(l)) for (const k of [i - 1, i, i + 1]) keep.add(k); });
  let text = '';
  const seen = new Set<string>();
  const room = MAX_TEXT - JSON.stringify(out).length;
  for (const i of [...keep].sort((a, b) => a - b)) {
    const l = page.lines[i];
    if (!l || seen.has(l)) continue;
    if (text.length + l.length + 1 > room) break;
    seen.add(l); text += `${l}\n`;
  }
  if (text) out.text = text.trim();
  return out;
}

const PAGES = ['text/html', 'application/xhtml+xml'], PICTURES = ['image/jpeg', 'image/png', 'image/webp'];

/** Reads the person's link: the page's facts and its main picture. A link to a picture gives the picture. */
export async function readLink(link: string, signal: AbortSignal, o: LinkOptions = {}): Promise<LinkPage> {
  const limit = new AbortController();
  const stop = () => limit.abort();
  if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(stop, o.ms ?? TASK_LIMITS.linkMs);
  try {
    const got = await get(link, [...PAGES, ...PICTURES], (t) => (PICTURES.includes(t) ? TASK_LIMITS.picture : TASK_LIMITS.page), limit.signal, o);
    if (PICTURES.includes(got.type)) {
      const picture = !got.cut && cleanPicture(got.bytes);
      if (!picture) throw new LinkFailure('The linked picture is too large or not a picture that can be used.');
      return { url: got.url.href, title: '', picture };
    }
    const { bytes } = got;
    const charset = got.charset ?? /<meta[^>]{0,200}charset=["']?([\w-]{2,30})/i.exec(bytes.toString('latin1', 0, 4096))?.[1];
    let decoder: TextDecoder;
    try { decoder = new TextDecoder(charset ?? 'utf-8'); } catch { decoder = new TextDecoder(); }
    const { image, ...facts } = extractPage(decoder.decode(bytes));
    const out: LinkPage = { url: got.url.href, ...facts };
    let lost = '';
    if (image) {
      try {
        const p = await get(image, PICTURES, () => TASK_LIMITS.picture, limit.signal, o, got.url);
        const picture = !p.cut && cleanPicture(p.bytes);
        if (picture) out.picture = picture; else lost = 'The page’s picture is too large or cannot be used; add one if the look matters.';
      } catch { lost = 'The page’s picture could not be read; add one if the look matters.'; }
    } else lost = 'The page names no picture; add one if the look matters.';
    if (signal.aborted) throw new LinkFailure('stopped');
    if (!out.title && !out.description && !out.product && !out.text && !out.picture) throw new LinkFailure('The page says nothing that can be read without running it.');
    if (lost) out.note = lost;
    return out;
  } catch (e) {
    throw e instanceof LinkFailure ? e : new LinkFailure('The link could not be read.');
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}
