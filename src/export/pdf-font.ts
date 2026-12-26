// Letters a PDF's built-in Helvetica does not have (ł, Cyrillic, Greek): part of a TrueType font put into the PDF
// (#720). The font keeps its glyph numbers and the outlines used are copied as they are, the rest left empty, so a
// drawing with a few such words grows by some kB. Pure: the caller loads the font files.

/** The two weights as TrueType files. */
export interface PdfFonts { regular: Uint8Array; bold: Uint8Array }

const KEEP = ['cvt ', 'fpgm', 'glyf', 'head', 'hhea', 'hmtx', 'loca', 'maxp', 'prep'];
const hex4 = (n: number) => n.toString(16).toUpperCase().padStart(4, '0');

export class PdfFont {
  private view: DataView;
  private tables = new Map<string, { at: number; length: number }>();
  private longLoca: boolean;
  private metrics: number;
  private glyphs: number;
  private segments: { from: number; to: number; delta: number; range: number; at: number }[] = [];
  /** The glyphs used so far, with the letters they stand for. */
  readonly used = new Map<number, string>();
  readonly unitsPerEm: number;

  constructor(private bytes: Uint8Array, readonly name: string) {
    const v = this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (v.getUint32(0) !== 0x00010000) throw Error('Not a TrueType font');
    for (let i = 0; i < v.getUint16(4); i++) {
      const at = 12 + i * 16;
      this.tables.set(String.fromCharCode(...bytes.subarray(at, at + 4)), { at: v.getUint32(at + 8), length: v.getUint32(at + 12) });
    }
    for (const t of ['cmap', 'glyf', 'head', 'hhea', 'hmtx', 'loca', 'maxp']) if (!this.tables.has(t)) throw Error(`The font has no ${t} table`);
    const at = (t: string) => this.tables.get(t)!.at;
    this.unitsPerEm = v.getUint16(at('head') + 18);
    this.longLoca = v.getInt16(at('head') + 50) === 1;
    this.metrics = v.getUint16(at('hhea') + 34);
    this.glyphs = v.getUint16(at('maxp') + 4);
    // the Unicode character map, format 4 (the basic plane)
    const cmap = at('cmap');
    for (let i = 0; i < v.getUint16(cmap + 2) && !this.segments.length; i++) {
      const sub = cmap + v.getUint32(cmap + 8 + i * 8), platform = v.getUint16(cmap + 4 + i * 8);
      if ((platform !== 0 && platform !== 3) || v.getUint16(sub) !== 4) continue;
      const x2 = v.getUint16(sub + 6);
      for (let s = 0; s < x2; s += 2) {
        const range = sub + 16 + 3 * x2 + s;
        this.segments.push({ to: v.getUint16(sub + 14 + s), from: v.getUint16(sub + 16 + x2 + s), delta: v.getUint16(sub + 16 + 2 * x2 + s), range: v.getUint16(range), at: range });
      }
    }
  }

  /** A character's glyph; 0 when the font does not have it. */
  glyph(char: string): number {
    const u = char.codePointAt(0)!, s = this.segments.find((x) => u <= x.to);
    if (u > 0xffff || !s || u < s.from) return 0;
    if (!s.range) return (u + s.delta) & 0xffff;
    const g = this.view.getUint16(s.at + s.range + 2 * (u - s.from));
    return g ? (g + s.delta) & 0xffff : 0;
  }
  /** Its width, per 1000 em. */
  width(glyph: number): number {
    return Math.round(this.view.getUint16(this.tables.get('hmtx')!.at + 4 * Math.min(glyph, this.metrics - 1)) * 1000 / this.unitsPerEm);
  }
  /** Marks a text's letters as used, and gives its glyphs. */
  use(chars: string[]): number[] {
    return chars.map((c) => { const g = this.glyph(c); if (!this.used.has(g)) this.used.set(g, c); return g; });
  }

  private outline(glyph: number): Uint8Array {
    const { at } = this.tables.get('loca')!, glyf = this.tables.get('glyf')!.at;
    const off = (g: number) => this.longLoca ? this.view.getUint32(at + 4 * g) : this.view.getUint16(at + 2 * g) * 2;
    return this.bytes.subarray(glyf + off(glyph), glyf + off(glyph + 1));
  }
  /** The glyphs an accented letter is put together from. */
  private parts(glyph: number): number[] {
    const o = this.outline(glyph), v = new DataView(o.buffer, o.byteOffset, o.byteLength), out: number[] = [];
    if (o.length < 10 || v.getInt16(0) >= 0) return out;
    for (let p = 10, flags = 0x20; flags & 0x20;) {
      flags = v.getUint16(p); out.push(v.getUint16(p + 2));
      p += 4 + (flags & 1 ? 4 : 2) + (flags & 8 ? 2 : flags & 0x40 ? 4 : flags & 0x80 ? 8 : 0);
    }
    return out;
  }

  /** The font file with only the used outlines. */
  subset(): Uint8Array {
    const keep = new Set<number>([0]), add = (g: number) => { if (!keep.has(g)) { keep.add(g); this.parts(g).forEach(add); } };
    for (const g of this.used.keys()) add(g);
    const outlines: Uint8Array[] = [], loca = new Uint8Array(4 * (this.glyphs + 1)), lv = new DataView(loca.buffer);
    let end = 0;
    for (let g = 0; g < this.glyphs; g++) {
      lv.setUint32(4 * g, end);
      if (keep.has(g)) { const o = this.outline(g); outlines.push(o); end += Math.ceil(o.length / 4) * 4; }
    }
    lv.setUint32(4 * this.glyphs, end);
    const glyf = new Uint8Array(end);
    let p = 0;
    for (const o of outlines) { glyf.set(o, p); p += Math.ceil(o.length / 4) * 4; }
    const data = KEEP.filter((t) => this.tables.has(t)).map((t): [string, Uint8Array] => {
      const { at, length } = this.tables.get(t)!, raw = this.bytes.slice(at, at + length);
      if (t === 'head') { const h = new DataView(raw.buffer); h.setInt16(50, 1); h.setUint32(8, 0); }     // long offsets
      return [t, t === 'glyf' ? glyf : t === 'loca' ? loca : raw];
    });
    const sum = (b: Uint8Array) => { let s = 0; for (let i = 0; i < b.length; i += 4) s = (s + ((b[i]! << 24 | (b[i + 1] ?? 0) << 16 | (b[i + 2] ?? 0) << 8 | (b[i + 3] ?? 0)) >>> 0)) >>> 0; return s; };
    const head = 12 + 16 * data.length, size = data.reduce((s, [, b]) => s + Math.ceil(b.length / 4) * 4, head), out = new Uint8Array(size), v = new DataView(out.buffer);
    const pow = Math.floor(Math.log2(data.length));
    v.setUint32(0, 0x00010000); v.setUint16(4, data.length); v.setUint16(6, 16 * 2 ** pow); v.setUint16(8, pow); v.setUint16(10, 16 * (data.length - 2 ** pow));
    let at = head, headAt = 0;
    data.forEach(([t, b], i) => {
      const e = 12 + 16 * i;
      [...t].forEach((c, j) => { out[e + j] = c.charCodeAt(0); });
      v.setUint32(e + 4, sum(b)); v.setUint32(e + 8, at); v.setUint32(e + 12, b.length);
      if (t === 'head') headAt = at;
      out.set(b, at); at += Math.ceil(b.length / 4) * 4;
    });
    v.setUint32(headAt + 8, (0xb1b0afba - sum(out)) >>> 0);
    return out;
  }

  /** The PDF objects of the font; `add` puts one in the file and gives its number. */
  objects(add: (s: string) => number): number {
    const file = this.subset(), v = this.view, head = this.tables.get('head')!.at, hhea = this.tables.get('hhea')!.at, em = (n: number) => Math.round(n * 1000 / this.unitsPerEm);
    let data = '';
    for (const b of file) data += String.fromCharCode(b);
    const stream = (s: string, more = '') => add(`<< /Length ${s.length}${more} >>\nstream\n${s}\nendstream`);
    const glyphs = [...this.used].sort((a, b) => a[0] - b[0]);
    // six letters that differ with the letters used, as the format asks of a part of a font
    let h = 7;
    for (const [g] of glyphs) h = (h * 31 + g) >>> 0;
    const tag = Array.from({ length: 6 }, (_, i) => String.fromCharCode(65 + Math.floor(h / 26 ** i) % 26)).join(''), name = `${tag}+${this.name}`;
    const box = [36, 38, 40, 42].map((o) => em(v.getInt16(head + o))).join(' ');
    const descriptor = add(`<< /Type /FontDescriptor /FontName /${name} /Flags 4 /FontBBox [${box}] /ItalicAngle 0 /Ascent ${em(v.getInt16(hhea + 4))} /Descent ${em(v.getInt16(hhea + 6))} /CapHeight 729 /StemV 80 /FontFile2 ${stream(data, ` /Length1 ${file.length}`)} 0 R >>`);
    const cid = add(`<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${descriptor} 0 R /CIDToGIDMap /Identity /DW 556 /W [${glyphs.map(([g]) => `${g} [${this.width(g)}]`).join(' ')}] >>`);
    // which letters the glyphs are, so the text can be searched and copied
    const chars = glyphs.filter(([g]) => g).map(([g, c]) => `<${hex4(g)}> <${hex4(c.charCodeAt(0))}>`), blocks: string[] = [];
    for (let i = 0; i < chars.length; i += 100) { const b = chars.slice(i, i + 100); blocks.push(`${b.length} beginbfchar\n${b.join('\n')}\nendbfchar`); }
    const map = stream(`/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n` +
      `1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${blocks.join('\n')}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`);
    return add(`<< /Type /Font /Subtype /Type0 /BaseFont /${name} /Encoding /Identity-H /DescendantFonts [${cid} 0 R] /ToUnicode ${map} 0 R >>`);
  }
}

export const glyphHex = (glyphs: number[]): string => `<${glyphs.map(hex4).join('')}>`;
