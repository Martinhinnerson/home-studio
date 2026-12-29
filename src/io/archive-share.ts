// What an archive leaves out (#819): "For someone else" (no place on the map, neighbours, links to other files, private
// files, nor anything else that says who or where) and "For myself" (everything but credentials, which never leave).
// The editor's Export and `home-studio pack` both use it. Pure: it changes the archive's own copy of the files, never
// the house they came from.
import { parse, parseDocument, stringify, visit, isMap, isScalar, isSeq, isPair, type Document } from 'yaml';
import { revisionOf } from '../core/sha256.ts';
import { viewPhotoFiles } from '../core/view-photo.ts';
import { withoutViewPhotos } from '../core/view-photo-text.ts';
import { cleanImage, pictureType } from './picture-clean.ts';
import { PROJECT_DIRS, cleanPath, contextFile, dependencyPaths, isPrivateName } from './project-deps.ts';
import { MANIFEST, isAltFile, manifestText, pdfSources, hasLocation, stripLinks, stripLocation, type ProjectManifest } from './project-format.ts';

/** The kinds of thing an archive says were left out of it: never which, where or how many. */
export const LEFT_KINDS = ['position', 'neighbours', 'maps', 'links', 'private', 'history', 'notes', 'comments', 'pictures', 'other'] as const;
export type LeftKind = (typeof LEFT_KINDS)[number];
/** Said to the person who exports, and not written in the archive. */
export type SaidKind = LeftKind | 'credentials' | 'unreadable';

/** What stays in. */
export interface Keep { position: boolean; private: boolean; history: boolean }
export const FOR_OTHERS: Keep = { position: false, private: false, history: false };
export const FOR_ME: Keep = { position: true, private: true, history: true };

/** What was left out, with the names of files and links where there are any (for the person who exports). */
export class LeftOut {
  private found = new Map<SaidKind, Set<string>>();
  add(kind: SaidKind, name?: string): void {
    const names = this.found.get(kind) ?? new Set<string>();
    this.found.set(kind, names);
    if (name) names.add(name);
  }
  has(kind: SaidKind): boolean { return this.found.has(kind); }
  names(kind: SaidKind): string[] { return [...this.found.get(kind) ?? []]; }
  /** In a fixed order. */
  get said(): SaidKind[] { return ([...LEFT_KINDS, 'credentials', 'unreadable'] as SaidKind[]).filter((k) => this.found.has(k)); }
  /** What the archive's own list says. */
  get kinds(): LeftKind[] { return LEFT_KINDS.filter((k) => this.found.has(k)); }
}
/** The list in an archive, which is not trusted: only the kinds that are known. */
export const leftKinds = (v: unknown): LeftKind[] => (Array.isArray(v) ? LEFT_KINDS.filter((k) => v.includes(k)) : []);

// ---- texts -------------------------------------------------------------------------------------------------------------

const CREDENTIAL_KEY = /^(password|passwd|passcode|passphrase|secret|client_secret|token|api_?key|(access|refresh|auth)_token|bearer|(alarm|door|lock|gate|pin)_?code|lösenord|(larm|dörr|port)kod)$/i;
const PLACE_KEY = /^((street_?|postal_?)?address|(gatu|post)?adress|post(al_?code|code|nummer)|lat|lon|lng|latitude|longitude|latitud|longitud|gps|coordinates|koordinater|cadastral|property_designation|fastighet(sbeteckning)?)$/i;
const FREE_TEXT = /^(house|name|title|label|source|notes?|description|comments?|remarks?|text|links?|urls?|info|value|properties)$/i;
/** Two numbers that are a place on the earth, as a map link or a person writes them. */
const PLACE = /-?\d{1,3}\.\d{3,}°?\s*[NS]?\s*[,;/ ]\s*-?\d{1,3}\.\d{3,}°?\s*[EWÖ]?/g;
const MAP_LINK = /[?&#/](m?lat|m?lon|lng|ll|q|center|map|@)[=/]?[-\d./]*\d+\.\d+|@-?\d+\.\d+,-?\d+\.\d+/i;
const ROOTS = '(?:Users|home|Volumes|private|var|tmp|mnt|opt|root|srv)';
const WHOLE_PATH = new RegExp(`^(?:file://|~/|/${ROOTS}/[^/]+/|[a-z]:[\\\\/]|\\\\\\\\|\\.\\.[\\\\/])`, 'i');
const PATH_IN_TEXT = new RegExp(`(?:file://\\S*?|(?<![\\w.~/:])~|(?<![\\w./:])(?=/${ROOTS}/)|\\b[A-Za-z]:(?=\\\\))[\\\\/](?:[^\\s"'<>|;,]*[\\\\/])?`, 'g');
const LONG = 20_000;      // embedded data, not words

/** Passwords and tokens out of any text, comments too. */
export function withoutCredentials(text: string): string {
  return text
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^/\s@:"']+:[^/\s@"']+@/gi, '$1')
    .replace(/([?&](?:access_token|auth_?token|token|api_?key|auth|password|passwd|pwd|secret|signature|sig)=)[^&#\s"']+/gi, '$1')
    .replace(/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{5,}/g, '')
    .replace(/\bBearer\s+[\w.~+/-]{12,}=*/g, 'Bearer');
}

const lastPart = (p: string) => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? '';

class Cleaner {
  /** The house's own coordinates as they are written, to be found in other words. */
  private readonly known = new Set<string>();
  /** Some house in it says where it is, so the outline of the building an apartment is in goes too (#917). */
  private placed = false;
  constructor(readonly keep: Keep, readonly left: LeftOut) {}

  /** Remember the numbers that say where a house is. */
  learn(v: any): void {
    const note = (x: unknown) => {
      if (Array.isArray(x)) x.forEach(note);
      else if (x && typeof x === 'object') Object.values(x).forEach(note);
      else if (typeof x === 'number' && (/\.\d{3,}/.test(String(x)) || Math.abs(x) >= 10_000)) this.known.add(String(Math.abs(x)));
    };
    const site = v?.site;
    this.placed ||= hasLocation(v) || (Array.isArray(v?.ops) && v.ops.some((o: any) => o?.geo || o?.fields?.geo));
    if (site && typeof site === 'object') { note(site.geo?.lat); note(site.geo?.lon); note(site.latitude); note(site.longitude); note(site.registration?.controls?.map?.((c: any) => c?.survey)); }
    for (const op of Array.isArray(v?.ops) ? v.ops : []) if (op && typeof op === 'object') { note(op.geo?.lat); note(op.geo?.lon); note(op.latitude); note(op.longitude); }
    for (const t of [v?.base?.text, v?.text]) if (typeof t === 'string') try { this.learn(parse(t)); } catch { /* cleaned as words */ }
  }

  /** One string of a file. Null: it is nothing but a place, so it goes altogether. */
  words(s: string, key = ''): string | null {
    if (s.length > LONG) return s;
    let out = withoutCredentials(s);
    if (out !== s) this.left.add('credentials');
    if (!this.keep.private) {
      const was = out;
      out = WHOLE_PATH.test(out) && !out.includes('\n') ? lastPart(out) : out.replace(PATH_IN_TEXT, '');
      if (out !== was) this.left.add('links', lastPart(was.split('\n')[0]!) || undefined);
    }
    if (!this.keep.position) {
      const was = out;
      if (/^https?:/i.test(out) && (MAP_LINK.test(out) || out.search(PLACE) >= 0)) { this.left.add('position'); return null; }
      if (FREE_TEXT.test(key)) out = out.replace(PLACE, '…');
      for (const n of this.known) if (out.includes(n)) out = out.split(n).join('…');
      if (out !== was) this.left.add('position');
    }
    return out;
  }

  /** Does this key go, whatever it holds? */
  private drops(key: string, value: unknown): boolean {
    if (CREDENTIAL_KEY.test(key) && (typeof value === 'string' || typeof value === 'number')) { this.left.add('credentials'); return true; }
    if (!this.keep.position && PLACE_KEY.test(key) && value !== null && value !== undefined) { this.left.add('position'); return true; }
    if (!this.keep.position && this.known.size && (Array.isArray(value) ? value : [value]).some((n) => typeof n === 'number' && this.known.has(String(Math.abs(n))))) { this.left.add('position'); return true; }
    if (!this.keep.private && key === 'info' && (value as any)?.private === true) { this.left.add('notes'); return true; }
    return false;
  }

  /** Data without a place, a path or a password. The same object when nothing had to go. */
  data<T>(v: T, key = ''): T {
    if (typeof v === 'string') return (this.nested(v) ?? this.words(v, key) ?? '') as T;
    if (Array.isArray(v)) { const out = v.map((x) => this.data(x, key)); return (out.every((x, i) => x === v[i]) ? v : out) as T; }
    if (!v || typeof v !== 'object') return v;
    let changed = false;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      if (this.drops(k, x)) { changed = true; continue; }
      const next = this.data(x, k);
      if (next !== x) changed = true;
      out[k] = next;
    }
    return changed ? out as T : v;
  }
  /** A whole house written inside another file (an alternative, a building brought in). */
  private nested(s: string): string | null {
    if (!/(^|\n)(floors|site|house):/.test(s) || !s.includes('\n')) return null;
    try { const v = parse(s); return v && typeof v === 'object' ? this.house(s) : null; } catch { return null; }
  }

  /** A house file's text. What stays keeps its formatting; nothing to take out gives the text back as it is. */
  house(text: string): string {
    let out = withoutCredentials(text);
    if (out !== text) this.left.add('credentials');
    if (!this.keep.position) {
      const s = stripLocation(out, this.placed);
      out = s.text;
      for (const r of s.removed) this.left.add(r === 'site.context' ? 'neighbours' : 'position');
    }
    if (!this.keep.private) {
      const s = stripLinks(out);
      out = s.text;
      for (const l of s.links) this.left.add('links', l);
      out = withoutViewPhotos(out);      // the file itself is named in leaveOut (#934)
    }
    const doc = parseDocument(out);
    return this.document(doc) ? String(doc) : out;
  }

  /** The same for a parsed YAML text, in place. True when something was taken out. */
  private document(doc: Document): boolean {
    let changed = false;
    const plain = (n: unknown) => (n && typeof (n as any).toJS === 'function' ? (n as any).toJS(doc) : n);
    visit(doc, {
      Pair: (_, pair) => {
        const key = isScalar(pair.key) ? String(pair.key.value) : '';
        if (key && (isScalar(pair.value) || isMap(pair.value) || isSeq(pair.value)) && this.drops(key, plain(pair.value))) { changed = true; return visit.REMOVE; }
        if (isScalar(pair.value) && typeof pair.value.value === 'string') {
          const next = this.words(pair.value.value, key);
          if (next === null) { changed = true; return visit.REMOVE; }
          if (next !== pair.value.value) { changed = true; pair.value.value = next; }
        }
        return undefined;
      },
      Scalar: (_, node, path) => {
        if (typeof node.value !== 'string' || isPair(path.at(-1))) return undefined;      // a pair's own were done above
        const of = path.findLast((n) => isPair(n));      // a list's words are read as its key's
        const next = this.words(node.value, isPair(of) && isScalar(of.key) ? String(of.key.value) : '') ?? '';
        if (next !== node.value) { changed = true; node.value = next; }
        return undefined;
      },
    });
    if (!this.keep.private && dropComments(doc)) { changed = true; this.left.add('comments'); }
    return changed;
  }

  /** A design alternative: whole houses, and the edits made to them. */
  alternative(text: string): string {
    const a = parse(text) as { base: { revision?: string; text: string }; text?: string; ops?: unknown[] };
    const { base, text: whole, ops, ...rest } = a;
    const cleaned = this.house(base.text);
    // the base is still the house this archive holds: what goes by it goes on working
    const revision = base.revision === revisionOf(base.text) ? revisionOf(cleaned) : base.revision;
    const out: Record<string, unknown> = {};
    const others = this.data(rest) as Record<string, unknown>;
    for (const k of Object.keys(a)) {
      if (k === 'base') out.base = { ...this.data({ ...base, text: '' }), revision, text: cleaned };
      else if (k === 'text' && typeof whole === 'string') out.text = this.house(whole);
      else if (k === 'ops') out.ops = Array.isArray(ops) ? ops.map((o) => this.operation(o)) : ops;
      else if (k in others) out[k] = others[k];
    }
    const same = JSON.stringify(out) === JSON.stringify(a);
    if (same && (this.keep.private || !dropComments(parseDocument(text)))) return text;
    if (same) this.left.add('comments');
    return stringify(out, { lineWidth: 0 });
  }
  private operation(op: unknown): unknown {
    if (!op || typeof op !== 'object' || Array.isArray(op)) return this.data(op);
    let o = { ...(op as Record<string, unknown>) };
    if (!this.keep.private && o.op === 'building.import' && typeof o.file === 'string') { this.left.add('links', o.file); delete o.file; }
    if (!this.keep.private && /^view\./.test(String(o.op ?? ''))) delete o.photo;      // #934
    if (!this.keep.position && /^(site|terrain|geo|registration)/.test(String(o.op ?? ''))) {
      const place = (v: any): any => {
        if (Array.isArray(v)) return v.map(place);
        if (!v || typeof v !== 'object') return v;
        return Object.fromEntries(Object.entries(v).flatMap(([k, x]) => {
          const gone = ['geo', 'latitude', 'longitude', 'registration', 'datum', 'survey', 'crs'].includes(k) || (k === 'context' && typeof x === 'string') || (k === 'within' && this.placed);
          if (gone) this.left.add(k === 'context' ? 'neighbours' : 'position');
          return gone ? [] : [[k, place(x)]];
        }));
      };
      o = place(o);
    }
    return this.data(o);
  }

  /** project.yaml: for others only what the format itself has. */
  manifest(text: string): string {
    if (this.keep.private) return this.other(text);
    const m = parse(text) as ProjectManifest;
    if (!m || typeof m !== 'object') throw new Error(`${MANIFEST} is not a project's`);
    const known = ['format', 'version', 'id', 'name', 'house', 'units', 'settings', 'created'];
    const more = Object.keys(m).filter((k) => !known.includes(k));
    if (more.length) this.left.add('other', MANIFEST);
    return manifestText(this.data(Object.fromEntries(known.filter((k) => m[k] !== undefined).map((k) => [k, m[k]])) as ProjectManifest));
  }

  /** Some other YAML text. */
  other(text: string): string {
    const plain = withoutCredentials(text);
    if (plain !== text) this.left.add('credentials');
    const doc = parseDocument(plain);
    return this.document(doc) ? String(doc) : plain;
  }
  yaml(text: string): string {
    const v = parse(text);
    if (isAltFile(text)) return this.alternative(text);
    return v && typeof v === 'object' && !Array.isArray(v) && ('floors' in v || 'site' in v || 'house' in v) ? this.house(text) : this.other(text);
  }

  /** Null: it is a map, whose every number is a place. */
  json(text: string): string | null {
    const v = JSON.parse(text);
    if (!this.keep.position && /^(Topology|Feature|FeatureCollection|GeometryCollection|(Multi)?(Point|LineString|Polygon))$/.test(String(v?.type))) return null;
    const next = this.data(v);
    return next === v ? text : JSON.stringify(next, null, 2) + '\n';
  }

  /** A drawing program's own notes: its comments, the author, where the file was. */
  svg(text: string): string {
    const bare = text.replace(/<!--[\s\S]*?-->/g, '').replace(/<metadata\b[\s\S]*?<\/metadata>/gi, '')
      .replace(/\s(?:sodipodi:(?:docname|absref)|inkscape:export-filename)=("[^"]*"|'[^']*')/gi, '');
    if (bare !== text) this.left.add('pictures');
    return withoutCredentials(bare).replace(PATH_IN_TEXT, '');
  }
}

function dropComments(doc: Document): boolean {
  let any = false;
  const bare = (n: any) => { if (n && (n.comment || n.commentBefore)) { any = true; n.comment = undefined; n.commentBefore = undefined; } };
  bare(doc);
  visit(doc, { Node: (_, n) => bare(n), Pair: (_, p) => { bare(p.key); bare(p.value); } });
  return any;
}

// ---- files -------------------------------------------------------------------------------------------------------------

/** Files that hold places on the earth: neighbours, map outlines, height models and what places a picture on a map. */
const MAP_FILE = /\.(geojson|topojson|kml|kmz|gpx|gml|gpkg|tiff?|asc|shp|shx|dbf|prj|las|laz|tfw|pgw|jgw|wld)$/i;
const FOR_ANYONE = /\.(glb|gltf|bin|png|jpe?g|webp|gif|svg|ktx2|hdr|exr|pdf|json)$/i;
const ALT_PATH = /^(alts|[^/]+\.alts)\/[^/]+\.ya?ml$/i;
const isYaml = (p: string) => /\.ya?ml$/i.test(p);

export interface Packed { house: string; project?: string }

/** Takes out of `files` (paths in the archive, changed in place) what `keep` does not keep, and says what in `left`.
 *  The caller has not read the private files that stay behind; it names them in `left` itself. Throws when the house
 *  cannot be read, as what is in it cannot be told then. */
export function leaveOut(files: Map<string, Uint8Array>, at: Packed, keep: Keep, left = new LeftOut()): LeftOut {
  const clean = new Cleaner(keep, left), enc = new TextEncoder();
  const read = (b: Uint8Array): string | null => { try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return null; } };
  const prefix = at.house.slice(0, at.house.lastIndexOf('/') + 1), local = (p: string) => (p.startsWith(prefix) ? p.slice(prefix.length) : p);
  const house = read(files.get(at.house)!);
  if (house === null) throw new Error(`${at.house} is not a text`);

  // what the houses in it name, and where they say they are
  const named = new Set<string>(), context = new Set<string>(), photos = new Set<string>();
  const look = (v: any) => {
    clean.learn(v);
    for (const p of dependencyPaths(v)) named.add((prefix + p).toLowerCase());
    for (const r of pdfSources(v)) named.add((prefix + cleanPath(r.value.split('#')[0]!)).toLowerCase());
    for (const p of [...viewPhotoFiles(v), ...viewPhotoFiles({ views: Array.isArray(v?.ops) ? v.ops.map((o: any) => ({ ...o, id: '' })) : [] })]) photos.add((prefix + p).toLowerCase());
    const c = contextFile(v);
    if (c) context.add(cleanPath(prefix + c.path).toLowerCase());
  };
  for (const [path, bytes] of files) {
    if (!isYaml(path) || path === at.project || isPrivateName(path)) continue;
    let v: any;
    try { v = parse(read(bytes) ?? '{'); } catch (e) { if (path === at.house && !(keep.position && keep.private)) throw e; continue; }
    if (path !== at.house && !ALT_PATH.test(local(path))) continue;
    look(v);
    for (const t of [v?.base?.text, v?.text]) if (typeof t === 'string') try { look(parse(t)); } catch { /* cleaned as words */ }
  }

  for (const [path, bytes] of [...files]) {
    const low = path.toLowerCase(), near = local(path), secret = isPrivateName(path);
    const out = (kind: SaidKind, name = path) => { files.delete(path); left.add(kind, name); };
    if (!keep.position && path !== at.house) {
      if (context.has(low) || /\.context\.geojson$/i.test(path)) { out('neighbours'); continue; }
      if (MAP_FILE.test(path)) { out('maps'); continue; }
    }
    // what a saved view is compared with shows the home itself (#934); also one that no view names any more, where the editor puts them
    if (!keep.private && path !== at.house && !named.has(low) && (photos.has(low) || /^(assets\/)?views\/.*\.(png|jpe?g|webp)$/i.test(near))) { out('private'); continue; }
    if (!keep.private && !secret && path !== at.house && path !== at.project) {
      const placed = [...PROJECT_DIRS, 'assets'].some((d) => near.startsWith(`${d}/`)) || named.has(low);
      const map = context.has(low) || MAP_FILE.test(path);      // still here: the position stays, and these with it
      if (!ALT_PATH.test(near) && !map && !(FOR_ANYONE.test(path) && placed)) {
        files.delete(path);
        if (near !== '.gitignore') left.add('other', path);      // the project folder's own, made again with a new one
        continue;
      }
    }
    if (/^(.*\/)?([^/]+\.)?history\//i.test(path)) {
      // versions are kept by the fingerprint of their contents, so one cannot be changed: with a password in it none go
      const text = read(bytes);
      if (text !== null && (withoutCredentials(text) !== text || text.split('\n').some((l) => { const m = /^[\s-]*([\w-]+):\s*\S/.exec(l); return !!m && CREDENTIAL_KEY.test(m[1]!); }))) {
        for (const p of [...files.keys()]) if (/^(.*\/)?([^/]+\.)?history\//i.test(p)) files.delete(p);
        left.add('credentials'); left.add('history');
      }
      continue;
    }
    if (isYaml(path)) {
      const text = read(bytes);
      try {
        if (text === null) throw new Error(`${path} is not a text`);
        const next = path === at.project ? clean.manifest(text) : path === at.house ? clean.house(text) : clean.yaml(text);
        if (next !== text) files.set(path, enc.encode(next));
      } catch (e) {
        if (keep.position && keep.private) { const t = withoutCredentials(text ?? ''); if (text !== null && t !== text) { files.set(path, enc.encode(t)); left.add('credentials'); } }
        else if (path === at.house || path === at.project) throw e;
        else out('unreadable');
      }
    } else if (/\.(json|gltf)$/i.test(path)) {
      const text = read(bytes);
      try {
        const next = clean.json(text ?? '');
        if (next === null) out('maps');
        else if (next !== text) files.set(path, enc.encode(next));
      } catch { if (!keep.private && bytes.length) out('unreadable'); }
    } else if (!keep.private) {
      const text = /\.svg$/i.test(path) ? read(bytes) : null;
      if (text !== null) { const next = clean.svg(text); if (next !== text) files.set(path, enc.encode(next)); }
      else if (pictureType(bytes)) {
        // where and when it was taken, with what, by whom
        const bare = cleanImage(bytes, { keepTurn: true });
        if (!bare) out('unreadable');
        else if (bare.bytes.length !== bytes.length) { files.set(path, bare.bytes); if (hasNotes(bytes)) left.add('pictures'); }
      } else if (/\.(png|jpe?g|webp|gif)$/i.test(path) && hasNotes(bytes)) out('unreadable');      // another kind of picture under this name (a phone's HEIC)
    }
  }
  return left;
}

function hasNotes(b: Uint8Array): boolean {
  const words = new TextDecoder('latin1');
  const head = words.decode(b.subarray(0, 1 << 16)) + words.decode(b.subarray(Math.max(1 << 16, b.length - 4096)));
  return /^.{4}ftyp(hei|mif|avif)/s.test(head) || /Exif\0|EXIF|eXIf|ns\.adobe\.com|Photoshop|tEXt|iTXt|zTXt/.test(head);
}
