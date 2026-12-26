// Letters outside a PDF's own Helvetica, and each text once (#720).
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { PdfFont, type PdfFonts } from '../src/export/pdf-font.ts';
import { lettersOutside, svgsToPdf } from '../src/export/pdf.ts';
import { writePdf } from '../src/export/pdf-write.ts';
import { pdfjsFiles } from '../src/app/pdfjs-server.ts';

const file = (n: string) => new Uint8Array(readFileSync(pdfjsFiles().get(`standard_fonts/LiberationSans-${n}.ttf`)!));
const fonts: PdfFonts = { regular: file('Regular'), bold: file('Bold') };
const page = (...texts: string[]) => `<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="50mm" viewBox="0 0 100 50">${texts.map((t, i) => `<text x="10" y="${10 + i * 6}" font-size="4">${t}</text>`).join('')}</svg>`;
const latin = (b: Uint8Array) => new TextDecoder('latin1').decode(b);
const none = async (): Promise<PdfFonts> => { throw Error('offline'); };

/** The PDF read back by pdf.js: each page's texts. */
async function read(bytes: Uint8Array): Promise<string[][]> {
  const warn = console.warn, log = console.log;
  console.warn = console.log = () => {};                         // it says that it has no canvas here
  try {
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const doc = await getDocument({ data: bytes.slice(), verbosity: 0 }).promise, out: string[][] = [];
    for (let i = 1; i <= doc.numPages; i++) out.push((await (await doc.getPage(i)).getTextContent()).items.flatMap((x) => ('str' in x && x.str.trim() ? [x.str] : [])));
    return out;
  } finally { console.warn = warn; console.log = log; }
}

test('Polish, Czech, Cyrillic and Greek are in the PDF as written, in part of a font', async () => {
  const words = ['Łódź', 'Žižkov', 'Кухня', 'Αθήνα'], { bytes, missing } = await writePdf([page(...words)], 'Łódź', async () => fonts);
  expect(missing).toEqual([]);
  expect(await read(bytes)).toEqual([words]);
  const raw = latin(bytes);
  expect(raw).toMatch(/\/FontName \/[A-Z]{6}\+LiberationSans /);
  expect(raw).not.toContain('+LiberationSans-Bold');             // only the weight that is used
  expect(raw).toContain('/Title <FEFF014100F30064017A>');
  expect(bytes.length).toBeLessThan(20_000);
});

test('the font is fetched only for letters outside the PDF’s own, and other PDFs stay as they were', async () => {
  let asked = 0;
  const { bytes } = await writePdf([page('Kök Žaluzie ≥ 1.9 m – “Škoda”')], 'Villa', async () => { asked++; return fonts; });
  expect(asked).toBe(0);
  expect(latin(bytes)).not.toContain('FontFile2');
  expect(bytes.length).toBeLessThan(1500);
  expect((await read(bytes))[0]).toEqual(['Kök Žaluzie >= 1.9 m – “Škoda”']);
  expect(lettersOutside([page('Kök &#322;', 'Z&#780;')])).toEqual(['ł']);     // a letter with its accent apart is one letter
});

test('without the font, or for a sign it lacks, the PDF is made and the letters are named', async () => {
  const off = await writePdf([page('Łódź 厨房')], 'x', none);
  expect(off.missing).toEqual(['Ł', 'ź', '厨', '房']);
  expect((await read(off.bytes))[0]).toEqual(['Lódz ??']);
  const on = await writePdf([page('Łódź 厨房')], 'x', async () => fonts);
  expect(on.missing).toEqual(['厨', '房']);
  expect((await read(on.bytes))[0]).toEqual(['Łódź ??']);
});

test('the part of the font keeps the outlines unchanged and leaves the others out', () => {
  const font = new PdfFont(fonts.regular, 'LiberationSans'), [g] = font.use(['Ż']);
  const part = new PdfFont(new Uint8Array([...fonts.regular]), 'x');
  expect(part.glyph('Ż')).toBe(g!);
  const out = font.subset(), v = new DataView(out.buffer);
  let sum = 0;
  for (let i = 0; i < out.length; i += 4) sum = (sum + v.getUint32(i)) >>> 0;
  expect(sum).toBe(0xb1b0afba);                                  // the file's own checksum adds up
  expect(out.length).toBeLessThan(fonts.regular.length / 8);
});

test('a text with a halo is in the PDF once, on a patch of the halo’s colour', async () => {
  const halo = '<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="50mm" viewBox="0 0 100 50"><text x="50" y="20" font-size="4" text-anchor="middle" fill="#112233" stroke="#fff" stroke-width="1" paint-order="stroke">Garage</text>' +
    '<text x="10" y="30" font-size="4" fill="#000" stroke="#f00" stroke-width=".1">Outlined</text></svg>';
  const bytes = svgsToPdf([halo]);
  expect(await read(bytes)).toEqual([['Garage', 'Outlined']]);
  const raw = latin(bytes);
  expect(raw.match(/\(Garage\) Tj/g)).toHaveLength(1);
  expect(raw).toMatch(/q 1 1 1 RG [\d.]+ w 1 J [\d. ]+ m [\d. ]+ l S Q\nq\n0\.067 0\.133 0\.2 rg\nBT/);
  expect(raw).toContain(' 2 Tr ');                               // a real outline is painted with the fill, once
});
